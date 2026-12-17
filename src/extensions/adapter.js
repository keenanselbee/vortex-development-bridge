"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function canonical(value) {
  return typeof value === "string" && value ? path.resolve(value).toLowerCase() : null;
}

function metadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = {};
  for (const key of ["id", "name", "version", "author", "description", "namespace"]) {
    if (typeof value[key] === "string") result[key] = value[key];
  }
  const declaration = value.vdbExtension;
  if (declaration?.kind === "utility" && Array.isArray(declaration.dependencies)
      && declaration.dependencies.length <= 256
      && declaration.dependencies.every(id => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id))
      && new Set(declaration.dependencies).size === declaration.dependencies.length) {
    result.vdbExtension = { kind: "utility", dependencies: [...declaration.dependencies] };
  }
  return result;
}

function registration(value) {
  if (!value || typeof value !== "object") return null;
  const result = {};
  for (const key of ["name", "author", "description", "version", "path", "infoJsonId", "type", "endorsed"]) {
    if (typeof value[key] === "string") result[key] = value[key];
  }
  for (const key of ["enabled", "remove", "bundled", "nexusLinkDeclined"]) {
    if (typeof value[key] === "boolean") result[key] = value[key];
  }
  for (const key of ["modId", "fileId"]) {
    if (Number.isSafeInteger(value[key]) && value[key] > 0) result[key] = value[key];
  }
  return result;
}

function busy(state) {
  const base = state.session?.base;
  return Object.values(base?.activity || {}).some(value => Array.isArray(value) && value.length > 0)
    || Object.keys(base?.uiBlockers || {}).length > 0
    || Object.keys(base?.toolsRunning || {}).length > 0
    || Boolean(base?.progress?.profile?.deploying);
}

// Discover each operation's required APIs independently. Host versions are diagnostic;
// native qualification records tested behavior without blocking later Vortex releases.
function createExtensionAdapter(api, vortex, options) {
  const instance = {};
  for (const key of ["userData", "executable", "pluginsRoot", "bridgeRoot"]) {
    if (typeof options?.[key] !== "string" || !path.isAbsolute(options[key])) throw new Error(`An absolute instance ${key} is required`);
    instance[key] = path.resolve(options[key]);
  }
  if (canonical(instance.pluginsRoot) !== canonical(path.join(instance.userData, "plugins"))) throw new Error("The plugins directory does not belong to the registered user-data instance");
  const resolver = api.getVortexPath || vortex.util?.getVortexPath;
  if (typeof resolver === "function") {
    if (canonical(resolver.call(api, "userData")) !== canonical(instance.userData)
        || canonical(resolver.call(api, "exe")) !== canonical(instance.executable)) {
      throw new Error("The running Vortex paths do not match the registered instance");
    }
  }
  const sessionId = randomUUID();
  const initialState = api.getState();
  const vortexVersion = vortex.util?.getApplication?.().version || initialState.app?.appVersion || null;
  const inventoryAvailable = typeof api.getLoadedExtensions === "function";
  // Capture metadata at initialization, after Vortex has initialized extensions.
  // Later disk writes or mutation of the manager's objects cannot spoof a load.
  const registered = inventoryAvailable ? api.getLoadedExtensions().map(ext => ({
    name: ext.name, path: ext.path, dynamic: ext.dynamic === true,
    info: metadata(ext.info), bundled: ext.info?.bundled === true,
  })) : [];
  const startupFailures = JSON.parse(JSON.stringify(initialState.session?.base?.extLoadFailures || {}));
  const preload = typeof window !== "undefined" ? window.api : undefined;
  const capabilities = ["inventory"];
  if (inventoryAvailable && typeof api.store?.dispatch === "function"
      && typeof vortex.actions?.setExtensionEnabled === "function") capabilities.push("activation", "extension-lifecycle-v1");
  if (inventoryAvailable && typeof api.store?.dispatch === "function"
      && typeof vortex.actions?.addExtension === "function") capabilities.push("registration");
  if (typeof preload?.window?.getId === "function"
      && typeof preload?.window?.close === "function") capabilities.push("graceful-quit");

  async function snapshot() {
    const state = api.getState();
    const configured = Object.entries(state.app?.extensions || {});
    const paths = new Map();
    let directories = [];
    try { directories = await fs.readdir(instance.pluginsRoot, { withFileTypes: true }); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    for (const dir of directories) {
      if (dir.isDirectory() || dir.isSymbolicLink()) paths.set(canonical(path.join(instance.pluginsRoot, dir.name)), path.join(instance.pluginsRoot, dir.name));
    }
    for (const [, ext] of configured) if (ext.path) paths.set(canonical(ext.path), ext.path);
    for (const ext of registered) if (ext.path) paths.set(canonical(ext.path), ext.path);
    const games = typeof vortex.selectors?.knownGames === "function" ? vortex.selectors.knownGames(state) : [];
    const extensions = [];
    for (const [normalized, extensionPath] of paths) {
      const id = path.basename(extensionPath);
      const matches = configured.filter(([, ext]) => canonical(ext.path) === normalized);
      const loadedMatches = registered.filter(ext => canonical(ext.path) === normalized);
      const record = matches.length === 1 ? matches[0] : null;
      const loaded = loadedMatches.length === 1 ? loadedMatches[0] : null;
      const failures = [];
      for (const key of new Set([record?.[0], id, loaded?.name].filter(Boolean))) {
        failures.push(...(startupFailures[key] || []));
      }
      const startupFailed = failures.length > 0;
      let manifest = null;
      let installed = false;
      let unsafePath = false;
      try {
        const stat = await fs.lstat(extensionPath);
        unsafePath = stat.isSymbolicLink() || canonical(await fs.realpath(extensionPath)) !== normalized;
        installed = stat.isDirectory() && !unsafePath;
        if (installed) {
          const manifestPath = path.join(extensionPath, "info.json");
          const infoStat = await fs.lstat(manifestPath);
          if (infoStat.isSymbolicLink() || !infoStat.isFile() || infoStat.size > 1024 * 1024) throw new Error("Unsafe or oversized info.json");
          manifest = metadata(JSON.parse(await fs.readFile(manifestPath, "utf8")));
        }
      } catch (error) {
        if (error.code !== "ENOENT") failures.push({ id: "inventory", args: { message: error.message } });
      }
      if (unsafePath) failures.push({ id: "unsafe-path" });
      if (matches.length > 1 || loadedMatches.length > 1) failures.push({ id: "ambiguous-installation" });
      const loadedSuccessfully = Boolean(loaded) && !startupFailed && loadedMatches.length === 1 && inventoryAvailable;
      const gameIds = (games || []).filter(game => canonical(game.extensionPath) === normalized).map(game => game.id).sort();
      const declaration = manifest?.vdbExtension;
      extensions.push({
        id, key: record?.[0] || null, path: path.resolve(extensionPath), manifest, installed,
        registration: record ? registration(record[1]) : null,
        enabled: record ? record[1].enabled !== false && record[1].enabled !== "failed" : true,
        pendingRemoval: record?.[1].remove === true,
        configuredVersion: record?.[1].version || null,
        loadedVersion: loadedSuccessfully ? loaded.info?.version || null : null,
        loaded: loadedSuccessfully, failures, bundled: loaded?.bundled === true || record?.[1].bundled === true || loaded?.dynamic === false,
        protected: protectedPath(extensionPath, manifest),
        gameIds, dependencies: declaration?.dependencies || [],
        classificationKnown: Boolean(declaration) && gameIds.length === 0,
      });
    }
    return {
      schemaVersion: 1, instance: { ...instance }, sessionId, pid: process.pid,
      observedAt: new Date().toISOString(), vortexVersion, busy: busy(state),
      extensions: extensions.sort((a, b) => a.path.localeCompare(b.path)), capabilities: [...capabilities],
      limitations: [
        ...(!inventoryAvailable ? ["Vortex does not expose its loaded extension inventory"] : []),
        "Complete game ownership and extension dependencies are unavailable through the public inventory API",
        "Loaded metadata is captured at adapter initialization; native restart verification is still required",
      ],
    };
  }

  function protectedPath(extensionPath, manifest) {
    return path.basename(extensionPath).toLowerCase() === "vortex-development-bridge"
      || manifest?.id === "vortex-development-bridge" || manifest?.name === "Vortex Development Bridge"
      || registered.some(ext => canonical(ext.path) === canonical(extensionPath)
        && (ext.bundled || !ext.dynamic || ext.name === "vortex-development-bridge"
          || ext.info?.id === "vortex-development-bridge" || ext.info?.name === "Vortex Development Bridge"));
  }

  async function setEnabled(entry, enabled) {
    if (!capabilities.includes("activation")) throw new Error("Extension activation is unsupported by this Vortex host");
    if (typeof enabled !== "boolean" || !entry?.key || entry.bundled || protectedPath(entry.path, entry.manifest)) throw new Error("Activation requires one registered, non-bundled extension");
    if (busy(api.getState())) throw new Error("Vortex has active work; wait before changing extensions");
    const actual = api.getState().app?.extensions?.[entry.key];
    const relative = actual?.path && path.relative(instance.pluginsRoot, actual.path);
    if (!actual || actual.remove || actual.bundled || !relative || relative.includes(path.sep)
        || relative === ".." || path.isAbsolute(relative)
        || registered.some(ext => canonical(ext.path) === canonical(actual.path) && (ext.bundled || !ext.dynamic))
        || canonical(actual.path) !== canonical(entry.path)) throw new Error("The extension registration changed or is protected; prepare a fresh plan");
    await api.store.dispatch(vortex.actions.setExtensionEnabled(entry.key, enabled));
    const retained = api.getState().app?.extensions?.[entry.key];
    if (retained?.enabled !== enabled || canonical(retained.path) !== canonical(entry.path)) throw new Error("Vortex did not retain the requested extension activation state");
  }

  async function ensureDisabledRegistration(entry) {
    if (!capabilities.includes("registration")) throw new Error("Disabled extension registration is unsupported by this Vortex host");
    if (entry?.enabled !== false || !entry.path || entry.bundled || protectedPath(entry.path, entry.manifest)) throw new Error("Recovery requires an explicitly disabled, unprotected extension");
    const relative = path.relative(instance.pluginsRoot, entry.path);
    if (!relative || relative === ".." || relative.includes(path.sep) || path.isAbsolute(relative)) throw new Error("Recovery registration must name one direct plugin directory");
    if (busy(api.getState())) throw new Error("Vortex has active work; wait before registering recovery state");
    if (registered.some(ext => canonical(ext.path) === canonical(entry.path))
        || api.getLoadedExtensions().some(ext => canonical(ext.path) === canonical(entry.path))) {
      throw new Error("The recovery target is already loaded; close Vortex and inspect its state");
    }
    const retained = registration(entry.registration) || {};
    if (retained.path && canonical(retained.path) !== canonical(entry.path)) throw new Error("Retained registration belongs to another path");
    const desired = {
      ...retained,
      name: retained.name || entry.manifest?.name,
      author: retained.author || entry.manifest?.author || "<unknown>",
      description: retained.description || entry.manifest?.description || "<missing>",
      version: retained.version || entry.manifest?.version,
      path: path.resolve(entry.path), enabled: false, remove: false,
      endorsed: retained.endorsed || "Undecided",
    };
    if (!desired.infoJsonId && entry.manifest?.id) desired.infoJsonId = entry.manifest.id;
    if (!desired.name || !desired.version || desired.bundled) throw new Error("Recovery registration lacks a safe extension identity");
    const sameIdentity = value => value.name === desired.name && value.version === desired.version
      && (value.infoJsonId || entry.manifest?.id || null) === (desired.infoJsonId || null);
    let matches = Object.entries(api.getState().app?.extensions || {}).filter(([, value]) => canonical(value.path) === canonical(entry.path));
    if (matches.length > 1) throw new Error("Recovery registration is ambiguous");
    if (matches.length === 1) {
      const [key, existing] = matches[0];
      if (existing.enabled !== false || existing.remove || existing.bundled || !sameIdentity(existing)) throw new Error("Existing recovery registration changed or is not disabled");
      return key;
    }
    if (Object.values(api.getState().app?.extensions || {}).some(value => canonical(value.path) !== canonical(entry.path)
        && (value.name === desired.name || (desired.infoJsonId && value.infoJsonId === desired.infoJsonId)))) {
      throw new Error("The recovery identity is registered at another path");
    }
    await api.store.dispatch(vortex.actions.addExtension(desired));
    matches = Object.entries(api.getState().app?.extensions || {}).filter(([, value]) => canonical(value.path) === canonical(entry.path));
    if (matches.length !== 1 || matches[0][1].enabled !== false || matches[0][1].remove
        || !sameIdentity(matches[0][1])) throw new Error("Vortex did not retain one disabled recovery registration");
    return matches[0][0];
  }

  async function waitForWindow(call, expiresAt, closeDispatched = false) {
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(closeDispatched
            ? "Native close response timed out; shutdown outcome is uncertain. Inspect Vortex before continuing"
            : "Native window lookup timed out; no close request was sent");
          error.code = "VDB_SHUTDOWN_TIMEOUT";
          reject(error);
        }, Math.max(0, expiresAt - Date.now()));
      });
      return await Promise.race([call(), timeout]);
    } catch (error) {
      error.closeOutcome = closeDispatched ? "uncertain" : "not-dispatched";
      throw error;
    } finally { clearTimeout(timer); }
  }

  async function quit(expiresAt) {
    if (!capabilities.includes("graceful-quit")) throw new Error("Graceful Vortex shutdown is unavailable; close Vortex normally and retry");
    if (busy(api.getState())) throw new Error("Vortex has active work; wait before closing it");
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) throw new Error("The restart shutdown request expired; run restart again");
    const windowId = await waitForWindow(() => preload.window.getId(), expiresAt);
    // Resolving the native ID can stall. Recheck immediately before dispatch,
    // without another await between these guards and the close request.
    if (Date.now() >= expiresAt) throw new Error("The restart shutdown request expired; run restart again");
    if (busy(api.getState())) throw new Error("Vortex has active work; wait before closing it");
    // Native window close follows Vortex's write finalization path. app.exit,
    // including util.getApplication().quit(), bypasses it on this host version.
    await waitForWindow(() => preload.window.close(windowId), expiresAt, true);
  }

  return { snapshot, setEnabled, ensureDisabledRegistration, quit };
}

module.exports = { createExtensionAdapter };
