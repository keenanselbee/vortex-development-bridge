"use strict";

// Opt-in acceptance uses the exact built candidate and a fresh isolated host.
// Target installations always enter the public stock archive installer.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { candidate, contained, boundedJson, isolatedEnvironment } = require("./release-acceptance");
const { createNativeInstanceSettings } = require("./native-instance-settings");
const { register } = require("../src/extensions/lifecycle");
const { assertClosed } = require("../src/extensions/process");
const { atomicJson, inventory, hash, differences } = require("../src/protocol/files");
const { createZip } = require("../src/protocol/archive");
const client = require("../src/client/client");
const queue = require("../src/protocol/queue");
const execute = promisify(execFile);

const IDS = { game: "vdb-install-acceptance-game", profile: "vdb-install-active", protectedProfile: "vdb-install-protected",
  old: "vdb-install-retained", unrelated: "vdb-install-unrelated", cancelA: "vdb-install-cancel-a", cancelB: "vdb-install-cancel-b" };

function options(argv) {
  if (argv.length !== 3 || argv[0] !== "--run" || argv[1] !== "--vortex" || !path.isAbsolute(argv[2])
      || path.basename(argv[2]).toLowerCase() !== "vortex.exe") {
    throw new Error("Explicit native scope required: node tools/mod-install-native-acceptance.js --run --vortex <absolute Vortex.exe>");
  }
  return { executable: argv[2] };
}

async function waitFor(action, timeout = 120000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const value = await action(); if (value) return value; }
    catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  throw new Error(`Native installer acceptance timed out: ${last?.message || "condition not observed"}`);
}

// Serialized into a fixed-purpose disposable fixture. Commands cannot name
// another game, archive, profile, executable, or user-data directory.
function fixtureExtension(context, config) {
  const fs = require("node:fs");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const vortex = require("vortex-api");
  const api = context.api;
  if (path.resolve(vortex.util.getVortexPath("userData")).toLowerCase() !== config.data.toLowerCase()) {
    throw new Error("Fixture isolation mismatch");
  }
  const ids = config.ids;
  context.registerGame({ id: ids.game, name: "VDB disposable installer acceptance game", mergeMods: true,
    queryPath: () => Promise.resolve(config.game), queryModPath: () => "mods", executable: () => "acceptance.exe",
    requiredFiles: ["acceptance.exe"], supportedTools: [], setup: () => Promise.resolve(), details: {} });
  context.once(() => {
    const session = crypto.randomUUID();
    let processing = false, previous, interruptArmed = false, interruptRequested = false;
    const events = [];
    for (const name of ["import-downloads", "start-install-download", "will-install-mod", "did-install-mod", "deploy-mods",
      "install-dependencies", "install-recommendations", "install-from-dependencies", "install-collections", "mod-enabled", "mods-enabled"]) {
      api.events.on(name, (...args) => {
        events.push({ name, at: new Date().toISOString(), args: args.filter(value => typeof value === "string" || typeof value === "boolean") });
        if (events.length > 500) events.shift();
      });
    }
    const write = (name, value) => {
      const target = path.join(config.data, name), temporary = target + ".writing";
      fs.writeFileSync(temporary, JSON.stringify(value));
      fs.renameSync(temporary, target);
    };
    const snapshot = () => {
      const state = api.getState();
      return JSON.parse(JSON.stringify({ session, pid: process.pid, at: new Date().toISOString(),
        instanceId: state.app?.instanceId, activeGameId: vortex.selectors.activeGameId(state),
        activeProfileId: vortex.selectors.activeProfile(state)?.id, profiles: state.persistent?.profiles || {},
        mods: state.persistent?.mods?.[ids.game] || {}, downloads: state.persistent?.downloads?.files || {},
        automation: state.settings?.automation, stagingRoot: vortex.selectors.installPathForGame(state, ids.game),
        downloadRoot: vortex.selectors.downloadPathForGame(state, ids.game), events,
        activity: state.session?.base?.activity, uiBlockers: state.session?.base?.uiBlockers,
        dialogs: state.session?.notifications?.dialogs || [], toolsRunning: state.session?.base?.toolsRunning,
        progress: state.session?.base?.progress, activator: state.settings?.mods?.activator?.[ids.game] }));
    };
    api.events.on("did-install-mod", (gameId, downloadId, modId) => {
      if (!interruptArmed || interruptRequested || gameId !== ids.game || modId !== config.interruptionModId) return;
      interruptArmed = false;
      interruptRequested = true;
      setImmediate(async () => {
        try {
          const receipts = path.join(config.data, "vortex-development-bridge", "receipts");
          const matches = fs.readdirSync(receipts).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).flatMap(name => {
            try {
              const value = JSON.parse(fs.readFileSync(path.join(receipts, name), "utf8"));
              return value.status === "running" && value.operation === "apply-mod-install"
                && value.gameId === gameId && value.expectedModId === modId
                && value.archiveSha256 === config.interruptionSha256 && value.downloadId === downloadId
                && value.importStarted === true && value.installStarted === true ? [value] : [];
            } catch { return []; }
          });
          if (matches.length !== 1) throw new Error("No exact running installation checkpoint was available before normal close");
          write("mod-install-interruption.json", { status: "normal-close-requested", session, at: new Date().toISOString(),
            expectedModId: modId, downloadId, archiveSha256: config.interruptionSha256, receipt: matches[0], snapshot: snapshot() });
          const id = await window.api.window.getId();
          await window.api.window.close(id);
        } catch (error) {
          write("mod-install-interruption.json", { status: "failed", session, error: error.message, at: new Date().toISOString() });
        }
      });
    });
    const settle = async (predicate, label = "Vortex action") => {
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        if (await predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error(`Fixture ${label} did not settle`);
    };
    const event = (name, args) => new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => finish(new Error(`Fixture ${name} timed out; inspect before retrying`)), 60000);
      const finish = (error, result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (error) reject(error); else resolve(result);
      };
      if (api.events.emit(name, ...args, finish) === false) finish(new Error(`Missing Vortex ${name} handler`));
    });
    const setup = async () => {
      for (const name of ["setAutoDeployment", "setAutoInstall", "setAutoEnable", "setDownloadPath", "addDiscoveredGame", "setInstallPath",
        "setActivator", "setProfile", "setNextProfile", "setModEnabled"]) {
        if (typeof vortex.actions[name] !== "function") throw new Error(`Missing supported action ${name}`);
      }
      api.store.dispatch(vortex.actions.setAutoDeployment(true));
      api.store.dispatch(vortex.actions.setAutoInstall(true));
      api.store.dispatch(vortex.actions.setAutoEnable(true));
      fs.writeFileSync(path.join(config.downloads, "__vortex_downloads_folder"),
        JSON.stringify({ instance: api.getState().app.instanceId }), { flag: "wx" });
      api.store.dispatch(vortex.actions.setDownloadPath(config.downloads));
      fs.writeFileSync(path.join(config.staging, "__vortex_staging_folder"),
        JSON.stringify({ instance: api.getState().app.instanceId, game: ids.game }), { flag: "wx" });
      api.store.dispatch(vortex.actions.addDiscoveredGame(ids.game, { path: config.game, manual: true }));
      api.store.dispatch(vortex.actions.setInstallPath(ids.game, config.staging));
      api.store.dispatch(vortex.actions.setActivator(ids.game, "hardlink_activator"));
      api.store.dispatch(vortex.actions.setProfile({ id: ids.profile, gameId: ids.game, name: "Installer active", modState: {}, features: {} }));
      api.store.dispatch(vortex.actions.setProfile({ id: ids.protectedProfile, gameId: ids.game, name: "Installer protected", modState: {}, features: {} }));
      api.store.dispatch(vortex.actions.setNextProfile(ids.profile));
      await settle(() => vortex.selectors.activeProfile(api.getState())?.id === ids.profile);
      const downloadRoot = vortex.selectors.downloadPathForGame(api.getState(), ids.game);
      if (!path.resolve(downloadRoot).toLowerCase().startsWith(config.downloads.toLowerCase() + path.sep)) {
        throw new Error("Fixture download directory escaped its isolated root");
      }
      fs.mkdirSync(downloadRoot, { recursive: true });
      // Only old/unrelated baselines are seeded. Every archive target enters
      // start-install-download and must produce a downstream did-install-mod.
      for (const id of [ids.old, ids.unrelated]) {
        await event("create-mod", [ids.game, { id, type: "", installationPath: id, state: "installed",
          attributes: id === ids.old ? { name: "Synthetic installer collision", version: "1.0.0", source: "nexus",
            modId: 91001, fileId: 91002, newestFileId: 91003, logicalFileName: "Synthetic installer collision" }
            : { name: id, version: "1.0.0", source: "other" }, rules: [] }]);
        fs.writeFileSync(path.join(config.staging, id, id + ".txt"), id + " retained bytes\n", { flag: "wx" });
        api.store.dispatch(vortex.actions.setModEnabled(ids.profile, id, id === ids.unrelated));
        api.store.dispatch(vortex.actions.setModEnabled(ids.protectedProfile, id, true));
      }
    };
    const waitForMetadata = async (metadata, lookup, phase) => {
      let attempts = 0, diagnostic;
      await settle(async () => {
        const matches = await lookup();
        const observed = matches.slice(0, 10).map(item => {
          const value = item.value || item;
          return { resultKeys: Object.keys(item), source: value.source, gameId: value.gameId, fileMD5: value.fileMD5,
            fileSizeBytes: value.fileSizeBytes, fileName: value.fileName, fileVersion: value.fileVersion,
            sourceURI: value.sourceURI, details: value.details };
        });
        diagnostic = { phase, at: new Date().toISOString(), attempts: ++attempts, expected: metadata, observed };
        write("mod-install-metadata.json", diagnostic);
        return matches.some(item => {
          const value = item.value || item;
          return value.source === "nexus" && value.gameId === ids.game && value.fileMD5 === metadata.fileMD5
            && value.fileSizeBytes === metadata.fileSizeBytes && value.fileName === metadata.fileName
            && value.fileVersion === metadata.fileVersion && value.sourceURI === metadata.sourceURI
            && String(value.details?.modId) === String(metadata.details.modId) && String(value.details?.fileId) === String(metadata.details.fileId);
        });
      }, `${phase} for ${metadata.fileName}`);
      return diagnostic;
    };
    const seedMetadata = async () => {
      if (["saveModMeta", "lookupModMeta", "lookupModReference"].some(name => typeof api[name] !== "function")) {
        throw new Error("Supported metadata cache APIs are unavailable for the synthetic collision fixture");
      }
      const barriers = [];
      for (const metadata of [config.syntheticMetadata, config.cancelMetadata]) {
        await api.saveModMeta(metadata);
        // saveModMeta resolves before insert. The name index is written only
        // after the hash record, and expression misses neither blacklist nor
        // overwrite that record. Observe it before permitting normal closure.
        barriers.push(await waitForMetadata(metadata, () => api.lookupModReference({ fileExpression: metadata.fileName, versionMatch: "*" }),
          "seed-name-index-visible"));
      }
      write("mod-install-metadata.json", { phase: "seeded-awaiting-normal-restart", at: new Date().toISOString(),
        expected: [config.syntheticMetadata, config.cancelMetadata], barriers });
    };
    const verifyMetadata = async () => {
      for (const [archive, metadata] of [[config.collisionArchive, config.syntheticMetadata], [config.cancelArchive, config.cancelMetadata]]) {
        await waitForMetadata(metadata, () => api.lookupModMeta({ fileName: metadata.fileName, filePath: archive,
          fileMD5: metadata.fileMD5, fileSize: metadata.fileSizeBytes, gameId: ids.game }, true), "lookup-after-normal-restart");
      }
    };
    const seedCancellation = async () => {
      for (const [index, id] of [ids.cancelA, ids.cancelB].entries()) {
        await event("create-mod", [ids.game, { id, type: "", installationPath: id, state: "installed", rules: [],
          attributes: { name: "Synthetic cancellation collision", logicalFileName: "Synthetic cancellation collision",
            source: "nexus", version: "1.0.0", modId: 92001, fileId: 92004 + index, newestFileId: 92003 } }]);
        fs.writeFileSync(path.join(config.staging, id, id + ".txt"), "Retained cancellation fixture\n", { flag: "wx" });
        api.store.dispatch(vortex.actions.setModEnabled(ids.profile, id, false));
        api.store.dispatch(vortex.actions.setModEnabled(ids.protectedProfile, id, true));
      }
    };
    const externalInstall = async () => {
      const downloadId = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("External fixture import timed out; inspect before retrying")), 60000);
        if (api.events.emit("import-downloads", [config.externalArchive], ids => {
          clearTimeout(timer);
          if (!Array.isArray(ids) || ids.length !== 1) reject(new Error("External fixture import returned ambiguous IDs"));
          else resolve(ids[0]);
        }, true) === false) { clearTimeout(timer); reject(new Error("Missing public archive import handler")); }
      });
      await event("start-install-download", [downloadId, { allowAutoEnable: false, forceInstaller: "fallback", unattended: true, profileId: ids.profile }]);
      await settle(() => events.some(item => item.name === "did-install-mod" && item.args[1] === downloadId));
    };
    const timer = setInterval(async () => {
      try { write("mod-install-heartbeat.json", snapshot()); } catch { /* Preserve diagnostics on the next tick. */ }
      if (processing) return;
      let request;
      try { request = JSON.parse(fs.readFileSync(path.join(config.data, "mod-install-command.json"), "utf8")); }
      catch { return; }
      if (request.session !== session || request.id === previous) return;
      previous = request.id;
      processing = true;
      try {
        if (request.action === "setup") await setup();
        else if (request.action === "seed-metadata") await seedMetadata();
        else if (request.action === "verify-metadata") await verifyMetadata();
        else if (request.action === "enable-old") api.store.dispatch(vortex.actions.setModEnabled(ids.profile, ids.old, true));
        else if (request.action === "disable-old") api.store.dispatch(vortex.actions.setModEnabled(ids.profile, ids.old, false));
        else if (request.action === "seed-cancellation") await seedCancellation();
        else if (request.action === "arm-interruption") {
          if (interruptArmed || interruptRequested) throw new Error("The native interruption fixture can only be armed once per session");
          interruptArmed = true;
        }
        else if (request.action === "cancel-native-dialog") {
          const dialogs = api.getState().session?.notifications?.dialogs || [];
          const dialog = dialogs[0];
          if (dialogs.length !== 1 || dialog.type !== "question" || dialog.title !== "Synthetic cancellation collision"
              || JSON.stringify(dialog.actions) !== JSON.stringify(["Cancel", "Update all profiles", "Update current profile"])) {
            throw new Error("Refusing to dismiss an unexpected native dialog");
          }
          api.closeDialog(dialog.id, "Cancel", { remember: false });
        } else if (request.action === "page-smoke") {
          if (typeof api.awaitUI === "function") await api.awaitUI();
          if (api.events.emit("show-main-page", "vortex-development-bridge") === false) throw new Error("Missing public page navigation handler");
          await settle(() => document.body.innerText.includes("Install a game mod"));
          const heading = Array.from(document.querySelectorAll("h3")).find(element => element.textContent === "Install a game mod");
          if (!heading || !heading.getBoundingClientRect().height) throw new Error("Installer page heading is not rendered");
        } else if (request.action === "external-install") await externalInstall();
        else if (request.action === "snapshot") { /* Readback only. */ }
        else if (request.action === "close") {
          write("mod-install-command-result.json", { id: request.id, status: "completed", snapshot: snapshot() });
          const id = await window.api.window.getId();
          await window.api.window.close(id);
          return;
        } else throw new Error("Unknown fixture action");
        write("mod-install-command-result.json", { id: request.id, status: "completed", snapshot: snapshot() });
      } catch (error) { write("mod-install-command-result.json", { id: request.id, status: "failed", error: error.message, snapshot: snapshot() }); }
      finally { processing = false; }
    }, 250);
    timer.unref?.();
  });
  return true;
}

function fixtureSource(config) {
  return `"use strict";\nexports.default = function(context) { return (${fixtureExtension.toString()})(context, ${JSON.stringify(config)}); };\n`;
}

function downloadIdentity(download) {
  assert.ok(download, "A retained download ID disappeared");
  const info = download.modInfo || {}, meta = info.meta || {}, ids = info.nexus?.ids || {};
  const attributed = info.source && info.source !== "unknown" || meta.source && meta.source !== "unknown"
    || Object.keys(ids).length || meta.sourceURI;
  if (!attributed) {
    if (meta.fileMD5 !== undefined) assert.equal(meta.fileMD5.toLowerCase(), download.fileMD5?.toLowerCase(), "Local metadata hash changed");
    if (meta.fileSizeBytes !== undefined) assert.equal(meta.fileSizeBytes, download.size, "Local metadata size changed");
    if (meta.gameId !== undefined) assert.ok([].concat(download.game || []).includes(meta.gameId), "Local metadata game changed");
  } else {
    for (const key of ["modId", "fileId"]) {
      if (meta.details?.[key] !== undefined && ids[key] !== undefined) {
        assert.equal(String(ids[key]), String(meta.details[key]), "Download Nexus identities conflict");
      }
    }
    if (meta.gameId !== undefined && ids.gameId !== undefined) assert.equal(ids.gameId, meta.gameId, "Download Nexus games conflict");
  }
  return { id: download.id, game: download.game, localPath: download.localPath, fileMD5: download.fileMD5,
    size: download.size, received: download.received, state: download.state, installed: download.installed,
    association: attributed ? { source: meta.source || info.source, gameId: meta.gameId || ids.gameId,
      modId: String(meta.details?.modId ?? ids.modId ?? ""), fileId: String(meta.details?.fileId ?? ids.fileId ?? ""),
      sourceURI: meta.sourceURI, fileMD5: meta.fileMD5, fileSizeBytes: meta.fileSizeBytes,
      fileVersion: meta.fileVersion, fileName: meta.fileName } : null };
}

function assertPreserved(before, after, newIds = []) {
  const mods = JSON.parse(JSON.stringify(after.mods)), profiles = JSON.parse(JSON.stringify(after.profiles));
  for (const id of newIds) {
    if (!Object.hasOwn(before.mods, id)) delete mods[id];
    const selection = profiles[IDS.profile]?.modState?.[id];
    if (!Object.hasOwn(before.profiles[IDS.profile]?.modState || {}, id) && selection) {
      assert.equal(selection.enabled, false, "New installation must stay inactive");
      delete profiles[IDS.profile].modState[id];
    }
  }
  assert.deepEqual(profiles, before.profiles, "Every prior selection and other profile must remain byte-for-byte equivalent");
  assert.deepEqual(mods, before.mods, "Existing installed records and rules must remain unchanged");
  for (const [id, download] of Object.entries(before.downloads)) {
    assert.deepEqual(downloadIdentity(after.downloads[id]), downloadIdentity(download), "Existing download bytes and attribution must retain their identity");
  }
  assert.deepEqual(after.automation, before.automation, "Global automation settings must remain unchanged");
  assert.equal(after.activeGameId, before.activeGameId);
  assert.equal(after.activeProfileId, before.activeProfileId);
  assert.equal(after.dialogs.length, 0, "Unexpected native dialogs require inspection");
  for (const name of ["deploy-mods", "install-dependencies", "install-recommendations", "install-from-dependencies", "install-collections", "mod-enabled", "mods-enabled"]) {
    assert.equal(after.events.filter(item => item.name === name).length, before.events.filter(item => item.name === name).length,
      `Unexpected ${name} event`);
  }
}

function qualification(results) {
  const required = ["flat-stock-install", "nested-stock-install", "local-second-version", "identical-reapply", "stale-archive-refused",
    "override-instructions-refused", "failed-installer-no-replay", "external-installer-session-refused", "restart-clears-session", "normal-close-interrupted-no-replay",
    "native-nexus-version-collision", "enabled-predecessor-refused", "cancellation-and-late-callback", "page-cli-smoke"];
  const missing = required.filter(name => !results.some(item => item.name === name && item.result.status === "passed"));
  return { status: missing.length ? "held" : "passed", missing,
    note: "Local native installer checks and synthetic metadata do not establish official Nexus identity or gameplay compatibility." };
}

async function invokeCli(clientPath, args, cwd, executeCommand = execute) {
  let result;
  try {
    result = await executeCommand(process.execPath, [clientPath, ...args], { cwd, windowsHide: true, shell: false,
      env: isolatedEnvironment(cwd), timeout: 30000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (error.code !== 2 || !error.stdout) throw error;
    result = error;
  }
  const request = JSON.parse(result.stdout);
  if (!["queued", "pending"].includes(request.status) || typeof request.id !== "string") throw new Error("The bundled CLI did not return a queued installation request");
  return request;
}

async function main(argv) {
  const selected = options(argv);
  await assertClosed();
  const repo = path.resolve(__dirname, "..");
  const qualified = await candidate(repo), build = await boundedJson(path.join(repo, "dist/latest.json"));
  const root = path.join(repo, ".codex-temp", "extension-native-" + crypto.randomUUID());
  await contained(repo, root);
  const data = path.join(root, "userdata"), plugins = path.join(data, "plugins"), game = path.join(root, "game");
  const staging = path.join(root, "staging"), downloads = path.join(root, "downloads");
  for (const directory of [plugins, path.join(game, "mods"), staging, downloads]) await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(game, "acceptance.exe"), "Disposable marker; never execute.\n", { flag: "wx" });
  await fs.writeFile(path.join(game, "save-and-config.fixture"), "Preserved user-state fixture.\n", { flag: "wx" });
  await fs.cp(path.join(build.run, "extension"), path.join(plugins, "vortex-development-bridge"), { recursive: true, force: false, errorOnExist: true });
  async function archive(name, files) {
    const source = path.join(root, "inputs", name);
    for (const [relative, bytes] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(source, relative)), { recursive: true });
      await fs.writeFile(path.join(source, relative), bytes, { flag: "wx" });
    }
    const file = source + ".zip";
    const entries = await createZip(source, file);
    return { path: file, sha256: await hash(file), files: entries };
  }
  const archives = {
    flat: await archive("flat-v1", { "Fixture.dll": "Flat mod fixture version one\n" }),
    nested: await archive("nested-assets", { "Wrapper/Fixture.dll": "Nested fixture\n", "Wrapper/assets/icon.bin": "Nested asset\n" }),
    second: await archive("flat-v2", { "Fixture.dll": "Flat mod fixture version two\n" }),
    stale: await archive("stale", { "Stale.dll": "Original disposable stale input\n" }),
    unsafe: await archive("override", { "vortex_override_instructions.json": "[]", "Unsafe.dll": "Never install\n" }),
    cancellation: await archive("cancel-collision", { "Cancellation.dll": "Native cancellation fixture\n" }),
    interruption: await archive("normal-close-interruption", { "Interruption.dll": "Normal-close interruption fixture\n" }),
    external: await archive("external-installer-fixture", { "External.dll": "External stock pipeline fixture\n" }),
    collision: await archive("synthetic-version-collision", { "Collision.dll": "Synthetic side-by-side collision fixture\n" }),
  };
  const syntheticMetadata = { source: "nexus", gameId: IDS.game, fileMD5: await hash(archives.collision.path, "md5"),
    fileSizeBytes: (await fs.stat(archives.collision.path)).size, fileName: path.basename(archives.collision.path),
    logicalFileName: "Synthetic installer collision", fileVersion: "2.0.0",
    sourceURI: `nxm://${IDS.game}/mods/91001/files/91003`, details: { modId: 91001, fileId: 91003 } };
  const cancelMetadata = { source: "nexus", gameId: IDS.game, fileMD5: await hash(archives.cancellation.path, "md5"),
    fileSizeBytes: (await fs.stat(archives.cancellation.path)).size, fileName: path.basename(archives.cancellation.path),
    logicalFileName: "Synthetic cancellation collision", fileVersion: "2.0.0",
    sourceURI: `nxm://${IDS.game}/mods/92001/files/92003`, details: { modId: 92001, fileId: 92003 } };
  const helper = path.join(plugins, "mod-install-acceptance-control");
  await fs.mkdir(helper);
  await atomicJson(path.join(helper, "info.json"), { id: "mod-install-acceptance-control", name: "Isolated installer acceptance control",
    author: "VDB tests", version: "1.0.0", vdbExtension: { kind: "game-support", dependencies: [] } });
  await fs.writeFile(path.join(helper, "index.js"), fixtureSource({ data, game, staging, downloads, externalArchive: archives.external.path,
    collisionArchive: archives.collision.path, syntheticMetadata, cancelArchive: archives.cancellation.path, cancelMetadata,
    interruptionModId: "vdb-import-" + archives.interruption.sha256, interruptionSha256: archives.interruption.sha256, ids: IDS }));
  const bridge = path.join(data, "vortex-development-bridge");
  const instance = await register(bridge, data, selected.executable, { isolated: true });
  const settings = createNativeInstanceSettings({ repo, root, instance, assertClosed });
  const receipt = path.join(root, "mod-install-native-acceptance.json");
  const evidence = { schemaVersion: 1, status: "running", startedAt: new Date().toISOString(), root, candidate: qualified,
    sourceHashes: build.sourceHashes, runnerSha256: await hash(__filename), archives, results: [], syntheticMetadata, cancelMetadata,
    syntheticMetadataNotice: "Independently authored offline fixture metadata inserted through public saveModMeta. No official Nexus verification is claimed.",
    host: { executable: instance.executable, executableSha256: await hash(instance.executable),
      asarSha256: await hash(path.join(path.dirname(instance.executable), "resources/app.asar")) },
    retainedPurpose: "Exact-candidate isolated stock installer evidence. Retain imported archives, source fixtures, user data, and uncertain outcomes for reconciliation.",
    reproduction: `node tools/mod-install-native-acceptance.js --run --vortex ${JSON.stringify(selected.executable)}` };
  await atomicJson(path.join(repo, ".codex-temp/mod-install-native-current.json"), { root, data, bridge, receipt, version: build.version });
  const save = () => atomicJson(receipt, evidence);
  async function record(name, result) {
    evidence.results.push({ name, at: new Date().toISOString(), result });
    await save();
    console.log(`${name}: ${result.status || "passed"}`);
  }
  async function heartbeat(prior) {
    return waitFor(async () => {
      const value = await boundedJson(path.join(data, "mod-install-heartbeat.json"));
      return Date.now() - Date.parse(value.at) < 3000 && value.session !== prior && value;
    });
  }
  async function command(action) {
    const current = await heartbeat(), id = crypto.randomUUID();
    await atomicJson(path.join(data, "mod-install-command.json"), { id, action, session: current.session });
    const result = await waitFor(async () => {
      const value = await boundedJson(path.join(data, "mod-install-command-result.json"));
      return value.id === id && value;
    });
    if (result.status !== "completed") throw new Error(`Fixture ${action} failed: ${result.error}`);
    return result.snapshot;
  }
  async function finish(request) {
    return waitFor(async () => {
      const result = await queue.receipt(bridge, request.id);
      return !["pending", "running"].includes(result.status) && result;
    });
  }
  async function idle() {
    await waitFor(async () => {
      const current = await heartbeat();
      return !Object.values(current.activity || {}).some(value => Array.isArray(value) && value.length)
        && !Object.keys(current.uiBlockers || {}).length && !Object.keys(current.toolsRunning || {}).length && !current.dialogs.length
        && !Number.isFinite(current.progress?.profile?.deploying?.percent);
    });
  }
  async function preview(input, expected = "completed", nexus = null) {
    await idle();
    const result = await finish(await client.modInstall(bridge, "native-install", "main",
      { archivePath: input.path, expectedSha256: input.sha256, profileId: IDS.profile, nexus }));
    assert.equal(result.status, expected, JSON.stringify(result));
    return result;
  }
  async function apply(plan, expected = "completed") {
    const result = await finish(await client.modInstall(bridge, "native-install", "main", { planId: plan.id }));
    assert.equal(result.status, expected, JSON.stringify(result));
    return result;
  }
  async function cli(args) {
    const result = await invokeCli(path.join(build.run, "extension/client/vdb.cjs"),
      [...args, "--project", "native-install", "--package", "main", "--bridge", bridge, "--json"], root);
    return finish(result);
  }
  async function open(prior) {
    await settings.launch(instance);
    launched = true;
    await heartbeat(prior);
    return waitFor(async () => {
      const status = await client.status(bridge);
      return !status.stale && status.capabilities?.includes("mod-install-v1") && status;
    });
  }
  async function close() {
    await command("close");
    await waitFor(async () => { await assertClosed(); return true; });
    launched = false;
  }
  let launched = false;
  try {
    await save();
    await record("isolated-settings", await settings.seed());
    const status = await open();
    await record("bootstrap", { vortexVersion: status.vortexVersion, extensionVersion: status.extensionVersion });
    const setupState = await command("setup");
    await close();
    await open(setupState.session);
    await idle();
    const initial = await command("snapshot");
    assert.equal(initial.automation?.enable, true);
    assert.equal(initial.automation?.deploy, true);
    assert.equal(initial.automation?.install, true);
    assert.equal(initial.activator, "hardlink_activator");
    const baselineFiles = { game: await inventory(game), old: await inventory(path.join(staging, IDS.old)),
      unrelated: await inventory(path.join(staging, IDS.unrelated)) };
    const retainedDownloads = new Map();
    const config = path.join(root, "vdb.json");
    await atomicJson(config, { schemaVersion: 1, id: "native-install", gameId: IDS.game,
      packages: [{ id: "main", displayName: "Native installer acceptance", installation: "prepared-directory", modType: "" }] });
    await client.register(bridge, config);
    await waitFor(async () => {
      const current = await client.status(bridge);
      return !current.stale && current.activeGameId === IDS.game && current.activeProfileId === IDS.profile;
    });
    await command("page-smoke");
    async function verifyBaseline() {
      assert.deepEqual(await inventory(game), baselineFiles.game);
      assert.deepEqual(await inventory(path.join(staging, IDS.old)), baselineFiles.old);
      assert.deepEqual(await inventory(path.join(staging, IDS.unrelated)), baselineFiles.unrelated);
      for (const [name, input] of Object.entries(archives)) {
        if (name !== "stale") assert.equal(await hash(input.path), input.sha256, `Original ${name} archive must be retained unchanged`);
      }
      const current = await command("snapshot");
      for (const [id, expected] of retainedDownloads) assert.deepEqual(downloadIdentity(current.downloads[id]), expected, "Retained download identity changed across operations or restart");
      const knownHashes = new Set(Object.values(archives).map(input => input.sha256));
      for (const [id, download] of Object.entries(current.downloads)) {
        assert.equal(path.basename(download.localPath), download.localPath);
        const file = await contained(current.downloadRoot, path.join(current.downloadRoot, download.localPath));
        assert.equal((await fs.stat(file)).size, download.size);
        assert.equal(await hash(file, "md5"), download.fileMD5?.toLowerCase(), "Retained download payload changed");
        assert.ok(knownHashes.has(await hash(file)), "Retained download bytes are not one of the fixture archives");
        if (!retainedDownloads.has(id)) retainedDownloads.set(id, downloadIdentity(download));
      }
    }
    async function install(name, input, nexus = null) {
      await idle();
      const before = await command("snapshot");
      const useCli = name === "flat-stock-install";
      const inputPath = path.join(root, "cli-install-input.json");
      if (useCli) await atomicJson(inputPath, { archivePath: input.path, expectedSha256: input.sha256, profileId: IDS.profile, nexus });
      const plan = useCli ? await cli(["plan-mod-install", "--input", inputPath]) : await preview(input, "completed", nexus);
      assert.equal(plan.status, "completed", JSON.stringify(plan));
      const planned = await command("snapshot");
      assertPreserved(before, planned);
      assert.deepEqual(Object.keys(planned.downloads).sort(), Object.keys(before.downloads).sort(), "Preview must not create or remove downloads");
      const result = useCli ? await cli(["apply-mod-install", "--plan", plan.id]) : await apply(plan);
      assert.equal(result.status, "completed", JSON.stringify(result));
      assert.equal(result.result.status, "installed-disabled");
      assert.equal(result.result.verification, "verified");
      const after = await command("snapshot");
      assertPreserved(before, after, [result.result.modId]);
      const starts = after.events.filter(item => item.name === "start-install-download");
      assert.equal(starts.length, before.events.filter(item => item.name === "start-install-download").length + 1);
      assert.equal(after.events.filter(item => item.name === "did-install-mod").length,
        before.events.filter(item => item.name === "did-install-mod").length + 1);
      assert.ok(after.events.some(item => item.name === "did-install-mod" && item.args[1] === result.result.downloadId && item.args[2] === result.result.modId));
      if (nexus) {
        assert.ok(plan.result.predecessors.some(item => item.id === IDS.old));
        assert.ok(result.history.some(step => step.phase === "awaiting-input" && step.choice === "Update current profile" && step.predecessorId === IDS.old),
          "The native side-by-side dialog must actually be observed and resolved through the qualified choice");
      }
      const actual = await inventory(path.join(staging, after.mods[result.result.modId].installationPath));
      assert.deepEqual(differences(input.files, actual), []);
      await verifyBaseline();
      await record(name, { status: "passed", preview: plan.id, apply: result.id, result: result.result, before, after, files: actual });
      return { result, after };
    }
    const flat = await install("flat-stock-install", archives.flat);
    await record("page-cli-smoke", { status: "passed", page: "Actual isolated renderer DOM heading readback",
      cli: "Candidate bundled client submitted the first flat archive preview and apply", request: flat.result.id });
    await install("nested-stock-install", archives.nested);
    await install("local-second-version", archives.second);
    const metadataSession = await command("seed-metadata");
    await record("synthetic-metadata-name-index", { status: "passed", diagnostic: await boundedJson(path.join(data, "mod-install-metadata.json")) });
    await close();
    await open(metadataSession.session);
    await idle();
    await command("verify-metadata");
    await record("synthetic-metadata-md5-after-restart", { status: "passed", diagnostic: await boundedJson(path.join(data, "mod-install-metadata.json")) });
    const syntheticNexus = { gameDomain: IDS.game, gameScopedModId: "91001", gameScopedFileId: "91003" };
    const enabledSession = await command("enable-old");
    await close();
    await open(enabledSession.session);
    await idle();
    const enabledBefore = await command("snapshot"), enabledHeld = await preview(archives.collision, "failed", syntheticNexus);
    assert.match(enabledHeld.error, /previous|predecessor|disable/i);
    const enabledAfter = await command("snapshot");
    assertPreserved(enabledBefore, enabledAfter);
    assert.deepEqual(enabledAfter.events, enabledBefore.events);
    await record("enabled-predecessor-refused", { status: "passed", request: enabledHeld.id, error: enabledHeld.error });
    const disabledSession = await command("disable-old");
    await close();
    await open(disabledSession.session);
    await idle();
    await install("native-nexus-version-collision", archives.collision, syntheticNexus);
    const beforeReuse = await command("snapshot"), reused = await apply(await preview(archives.flat));
    assert.equal(reused.result.status, "already-installed");
    assert.equal(reused.result.modId, flat.result.result.modId);
    const afterReuse = await command("snapshot");
    assertPreserved(beforeReuse, afterReuse);
    assert.deepEqual(afterReuse.events, beforeReuse.events);
    await record("identical-reapply", { status: "passed", request: reused.id, result: reused.result });
    const stale = await preview(archives.stale), beforeStale = await command("snapshot");
    await fs.appendFile(archives.stale.path, "Disposable changed archive input\n");
    const refused = await apply(stale, "failed"), afterStale = await command("snapshot");
    assertPreserved(beforeStale, afterStale);
    assert.deepEqual(afterStale.events, beforeStale.events);
    await record("stale-archive-refused", { status: "passed", request: refused.id, error: refused.error });
    const beforeUnsafe = await command("snapshot"), unsafe = await preview(archives.unsafe, "failed");
    const afterUnsafe = await command("snapshot");
    assertPreserved(beforeUnsafe, afterUnsafe);
    assert.deepEqual(afterUnsafe.events, beforeUnsafe.events);
    await record("override-instructions-refused", { status: "passed", request: unsafe.id, error: unsafe.error });
    const cancelSession = await command("seed-cancellation");
    await close();
    await open(cancelSession.session);
    await idle();
    const cancelNexus = { gameDomain: IDS.game, gameScopedModId: "92001", gameScopedFileId: "92003" };
    const failurePlan = await preview(archives.cancellation, "completed", cancelNexus), beforeFailure = await command("snapshot");
    const cancelFiles = { a: await inventory(path.join(staging, IDS.cancelA)), b: await inventory(path.join(staging, IDS.cancelB)) };
    const failed = await apply(failurePlan, "failed");
    assert.ok(failed.history.some(step => step.phase === "awaiting-input" && step.reason), "The native cancellation case must reach the guarded stock dialog");
    const held = await command("snapshot");
    assert.equal(held.dialogs.length, 1, "The actual stock version-choice dialog must remain awaiting explicit cancellation");
    const terminalBeforeCancel = await queue.receipt(bridge, failed.id);
    await command("cancel-native-dialog");
    await idle();
    await new Promise(resolve => setTimeout(resolve, 1500));
    const afterFailure = await command("snapshot"), failedId = failurePlan.result.expectedModId;
    assertPreserved(beforeFailure, afterFailure);
    assert.equal(afterFailure.mods[failedId], undefined, "Cancelling the native version choice must not create a target installation");
    assert.deepEqual(await inventory(path.join(staging, IDS.cancelA)), cancelFiles.a);
    assert.deepEqual(await inventory(path.join(staging, IDS.cancelB)), cancelFiles.b);
    assert.deepEqual(await queue.receipt(bridge, failed.id), terminalBeforeCancel, "Late native cancellation cannot overwrite a terminal bridge receipt");
    await record("cancellation-and-late-callback", { status: "passed", request: failed.id, dialog: held.dialogs[0],
      before: beforeFailure, after: afterFailure, terminalReceipt: terminalBeforeCancel, retainedFiles: cancelFiles });
    const startsAfterFailure = afterFailure.events.filter(item => item.name === "start-install-download").length;
    const blocked = await preview(archives.flat, "failed");
    assert.match(blocked.error, /session|restart|inspection/i);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal((await command("snapshot")).events.filter(item => item.name === "start-install-download").length, startsAfterFailure);
    await verifyBaseline();
    await record("failed-installer-no-replay", { status: "passed", request: failed.id, failed, blocked: blocked.id, state: afterFailure });
    const oldSession = afterFailure.session;
    await close();
    await open(oldSession);
    const fresh = await preview(archives.flat);
    await record("restart-clears-session", { status: "passed", preview: fresh.id, priorSession: oldSession, newSession: (await heartbeat()).session });
    const interruptionPlan = await preview(archives.interruption), beforeInterruption = await command("snapshot");
    await command("arm-interruption");
    const interruptionRequest = await client.modInstall(bridge, "native-install", "main", { planId: interruptionPlan.id });
    await waitFor(async () => { await assertClosed(); return true; }, 60000);
    launched = false;
    const checkpoint = await boundedJson(path.join(data, "mod-install-interruption.json"));
    assert.equal(checkpoint.status, "normal-close-requested", JSON.stringify(checkpoint));
    assert.equal(checkpoint.receipt.id, interruptionRequest.id);
    assert.equal(checkpoint.receipt.status, "running");
    assert.equal(checkpoint.receipt.importStarted, true);
    assert.equal(checkpoint.receipt.installStarted, true);
    assert.equal(checkpoint.archiveSha256, archives.interruption.sha256);
    assert.equal(checkpoint.expectedModId, interruptionPlan.result.expectedModId);
    assert.equal(checkpoint.receipt.downloadId, checkpoint.downloadId);
    assert.equal(checkpoint.snapshot.mods[checkpoint.expectedModId]?.archiveId, checkpoint.downloadId);
    assertPreserved(beforeInterruption, checkpoint.snapshot, [checkpoint.expectedModId]);
    const stoppedReceipt = await queue.receipt(bridge, interruptionRequest.id);
    assert.equal(stoppedReceipt.status, "running", "A completed or failed operation before closure does not qualify as interrupted");
    await record("normal-close-interruption-checkpoint", { status: "observed", request: interruptionRequest.id, checkpoint, stoppedReceipt });
    await open(checkpoint.session);
    const interrupted = await finish(interruptionRequest);
    assert.equal(interrupted.status, "interrupted", JSON.stringify(interrupted));
    assert.equal(interrupted.requestHash, stoppedReceipt.requestHash);
    assert.deepEqual(interrupted.history, stoppedReceipt.history, "Restart must retain the exact pre-close effect history");
    assert.equal(interrupted.downloadId, checkpoint.downloadId);
    const restarted = await command("snapshot");
    assertPreserved(beforeInterruption, restarted, [checkpoint.expectedModId]);
    const retainedTarget = restarted.mods[checkpoint.expectedModId];
    assert.equal(retainedTarget?.state, "installed");
    assert.equal(retainedTarget.installationPath, checkpoint.expectedModId);
    assert.equal(retainedTarget.archiveId, checkpoint.downloadId);
    const interruptedFiles = await inventory(path.join(staging, retainedTarget.installationPath));
    assert.deepEqual(differences(archives.interruption.files, interruptedFiles), []);
    await new Promise(resolve => setTimeout(resolve, 1500));
    const settledAfterRestart = await command("snapshot");
    assertPreserved(restarted, settledAfterRestart);
    assert.equal(settledAfterRestart.events.filter(item => ["import-downloads", "start-install-download", "did-install-mod"].includes(item.name)).length, 0,
      "Restart must never replay the interrupted archive installation");
    assert.deepEqual(await queue.receipt(bridge, interruptionRequest.id), interrupted);
    await verifyBaseline();
    await record("normal-close-interrupted-no-replay", { status: "passed", request: interruptionRequest.id, interrupted,
      before: beforeInterruption, after: settledAfterRestart, files: interruptedFiles,
      boundary: "Normal window close after the real did-install-mod event and before the bridge's final settlement receipt" });
    await command("external-install");
    const beforeExternalRefusal = await command("snapshot"), externalBlocked = await preview(archives.flat, "failed");
    assert.match(externalBlocked.error, /session|restart|external|another installer/i);
    assert.deepEqual((await command("snapshot")).events, beforeExternalRefusal.events);
    await verifyBaseline();
    await record("external-installer-session-refused", { status: "passed", request: externalBlocked.id, error: externalBlocked.error, state: beforeExternalRefusal });
    const listed = await finish(await client.listMods(bridge, "native-install", "main", IDS.profile));
    assert.equal(listed.status, "completed");
    await record("installed-inventory", { status: "passed", request: listed.id, result: listed.result });
    assert.equal((await candidate(repo)).sha256, qualified.sha256);
    assert.equal(await hash(__filename), evidence.runnerSha256);
    evidence.qualification = qualification(evidence.results);
    evidence.status = evidence.qualification.status;
  } catch (error) { evidence.status = "failed"; evidence.error = error.message; }
  finally {
    try {
      if (launched) await close(); else await assertClosed();
      evidence.closed = true;
    } catch (error) { evidence.closeError = error.message; evidence.status = "failed"; }
    evidence.cleanup = { status: "retained", reason: "Native installer evidence and possible partial installations remain available for reconciliation" };
    evidence.finishedAt = new Date().toISOString();
    await save();
    console.log(JSON.stringify({ receipt, status: evidence.status, closed: evidence.closed, qualification: evidence.qualification }));
  }
  return evidence;
}

if (require.main === module) main(process.argv.slice(2)).then(result => { process.exitCode = result.status === "passed" ? 0 : 1; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { main, options, fixtureSource, assertPreserved, qualification, invokeCli };
