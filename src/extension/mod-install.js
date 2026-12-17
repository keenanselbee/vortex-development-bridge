"use strict";

const fs = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { inspectArchive } = require("./mod-install-archive");
const { fingerprint, readJson, inventory, differences, hash, inside } = require("../protocol/files");
const { assertRealPath } = require("../extensions/archive");

const CAPABILITY = "mod-install-v1";
const json = value => JSON.parse(JSON.stringify(value));

function validateInput(input) {
  if (!input || Object.keys(input).some(key => !["archivePath", "profileId", "nexus", "expectedSha256"].includes(key))
      || typeof input.archivePath !== "string" || !path.isAbsolute(input.archivePath)
      || typeof input.profileId !== "string" || !input.profileId.trim() || input.profileId.length > 256
      || (input.expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(input.expectedSha256))) {
    throw new Error("Installation needs an absolute ZIP path, exact active profile, and optional archive SHA-256");
  }
  const nexus = input.nexus;
  if (nexus !== null && nexus !== undefined && (typeof nexus !== "object" || Array.isArray(nexus)
      || Object.keys(nexus).some(key => !["gameDomain", "gameScopedModId", "gameScopedFileId"].includes(key))
      || typeof nexus.gameDomain !== "string" || typeof nexus.gameScopedModId !== "string" || typeof nexus.gameScopedFileId !== "string"
      || !/^[a-z0-9][a-z0-9-]*$/.test(nexus.gameDomain || "")
      || !/^[1-9][0-9]*$/.test(nexus.gameScopedModId || "") || !/^[1-9][0-9]*$/.test(nexus.gameScopedFileId || ""))) {
    throw new Error("Nexus association requires exact game-domain, game-scoped page and file IDs");
  }
  return { archivePath: input.archivePath, profileId: input.profileId, nexus: nexus || null,
    ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256 } : {}) };
}

function predecessors(state, nexus, expectedModId) {
  if (!nexus) return [];
  const fileId = String(nexus.gameScopedFileId), pageId = String(nexus.gameScopedModId);
  return Object.entries(state.mods).filter(([id, mod]) => id !== expectedModId && mod.state === "installed"
    && ((String(mod.attributes?.newestFileId) === fileId && String(mod.attributes?.fileId) !== fileId)
      || String(mod.attributes?.modId) === pageId)).map(([id, record]) => ({ id, record }));
}

async function deploymentEvidence(roots) {
  const result = [];
  for (const root of [...new Set(Object.values(roots))].sort()) {
    const stat = await fs.lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink() || path.resolve(await fs.realpath(root)).toLowerCase() !== path.resolve(root).toLowerCase()) {
      throw new Error("Installation requires ordinary deployment roots");
    }
    for (const name of (await fs.readdir(root)).filter(name => /^vortex\.deployment(?:\.[^\\/]+)?\.json$/i.test(name)).sort()) {
      const file = path.join(root, name), info = await fs.lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 32 * 1024 ** 2) throw new Error("Unsupported deployment ownership evidence");
      result.push({ path: file, sha256: await hash(file) });
    }
  }
  return result;
}

async function assertInstallSpace(bridgeRoot, state, archive, files, io = fs) {
  const expanded = files.reduce((sum, file) => sum + file.size, 0);
  const volumes = new Map();
  for (const [target, bytes] of [[bridgeRoot, archive.size], [state.downloadRoot, archive.size], [state.stagingRoot, expanded * 2]]) {
    let directory = path.resolve(target), stat;
    while (!stat) {
      try { stat = await io.stat(directory); }
      catch (error) {
        if (error.code !== "ENOENT" || path.dirname(directory) === directory) throw error;
        directory = path.dirname(directory);
      }
    }
    if (!stat.isDirectory()) throw new Error("Installation storage must use directories");
    const key = String(stat.dev), space = await io.statfs(directory);
    const previous = volumes.get(key) || { required: 0, available: space.bavail * space.bsize };
    previous.required += bytes;
    previous.available = Math.min(previous.available, space.bavail * space.bsize);
    volumes.set(key, previous);
  }
  for (const volume of volumes.values()) {
    if (volume.available < volume.required) throw new Error("Insufficient space for archive copies and extraction across the bridge, download, and staging volumes");
  }
}

function assertPreserved(expected, actual, newId) {
  const allowed = json(actual);
  if (!Object.hasOwn(expected.mods, newId)) delete allowed.mods[newId];
  for (const [id, profile] of Object.entries(allowed.profiles)) {
    const previous = expected.profiles[id];
    if (!previous) throw new Error("A profile was added during installation; inspect the receipt");
    if (id === expected.activeProfileId && !Object.hasOwn(previous.modState || {}, newId)) {
      const selection = profile.modState?.[newId];
      if (selection?.enabled) throw new Error("Vortex unexpectedly enabled the installation");
      if (selection) delete profile.modState[newId];
    }
  }
  if (!isDeepStrictEqual(expected, allowed)) throw new Error("Existing mods, profile selections, installer session, or deployment settings changed; inspect before recovery");
}

async function list(engine, request, config) {
  const state = engine.adapter.installState(config.gameId, request.payload.profileId);
  return { gameId: config.gameId, profileId: state.activeProfileId, instanceId: state.instanceId, session: state.session,
    mods: Object.entries(state.mods).map(([id, mod]) => ({ id, state: mod.state, type: mod.type || "",
      installationPath: mod.installationPath, archiveId: mod.archiveId, name: mod.attributes?.name,
      version: mod.attributes?.version, source: mod.attributes?.source, modId: mod.attributes?.modId,
      fileId: mod.attributes?.fileId, logicalFileName: mod.attributes?.logicalFileName,
      selection: state.profiles[state.activeProfileId]?.modState?.[id] || null,
      rules: mod.rules || [], fileOverrides: mod.fileOverrides || [] })) };
}

async function plan(engine, request, config, pkg) {
  const input = validateInput(request.payload);
  await engine.adapter.assertInstallReady(config.gameId, input.profileId);
  const state = engine.adapter.installState(config.gameId, input.profileId);
  await assertRealPath(state.stagingRoot);
  if (Object.values(state.profiles).filter(p => p.gameId === config.gameId && !p.pendingRemove).length < 2) {
    throw new Error("Safe inactive updates require at least two existing game profiles; Vortex replaces old versions automatically with one profile");
  }
  const inspected = await inspectArchive(input.archivePath, { expectedSha256: input.expectedSha256 });
  const expectedModId = `vdb-import-${inspected.archive.sha256}`;
  const metadata = await engine.adapter.resolveInstallMetadata(config.gameId, inspected.archive, input.nexus);
  const previous = predecessors(state, input.nexus, expectedModId);
  if (previous.some(item => state.profiles[input.profileId]?.modState?.[item.id]?.enabled)) {
    throw new Error("Disable the previous versions in the active profile before planning this inactive installation");
  }
  const retained = [];
  for (const item of previous) {
    if (!item.record.installationPath) throw new Error("A retained predecessor has no installation path");
    retained.push({ id: item.id, installationPath: item.record.installationPath,
      files: await inventory(inside(state.stagingRoot, item.record.installationPath)) });
  }
  const existing = state.mods[expectedModId];
  const deploymentRoot = state.roots[pkg.modType || ""];
  if (!deploymentRoot) throw new Error("Registered context has no supported deployment destination");
  if (existing) {
    if (existing.state !== "installed" || existing.installationPath !== expectedModId
        || !existing.archiveId || path.resolve(state.roots[existing.type || ""] || "") !== path.resolve(deploymentRoot)
        || (input.nexus && (existing.attributes?.source !== "nexus"
          || String(existing.attributes?.modId) !== input.nexus.gameScopedModId
          || String(existing.attributes?.fileId) !== input.nexus.gameScopedFileId))
        || differences(inspected.outputFiles, await inventory(inside(state.stagingRoot, existing.installationPath))).length) {
      throw new Error("This archive's installation already exists but is incomplete or changed; inspect it before retrying");
    }
    await engine.adapter.verifyExistingInstall(config.gameId, input.profileId, inspected.archive, existing.archiveId);
  } else {
    try {
      await fs.lstat(inside(state.stagingRoot, expectedModId));
      throw new Error("An unregistered staging path already exists for this archive; inspect the prior installation before recovery");
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  try {
    await fs.lstat(inside(state.stagingRoot, expectedModId + ".installing"));
    throw new Error("Retained extraction files already exist for this archive; inspect the interrupted installation before recovery");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  const deployment = await deploymentEvidence(state.roots);
  await engine.adapter.assertInstallReady(config.gameId, input.profileId);
  if (!isDeepStrictEqual(state, engine.adapter.installState(config.gameId, input.profileId))) throw new Error("Vortex changed during preview; no import was started");
  return { input, configHash: fingerprint(config), gameId: config.gameId, profileId: input.profileId,
    profileName: state.profiles[input.profileId]?.name || input.profileId, instanceId: state.instanceId,
    archive: inspected.archive, files: inspected.files, outputFiles: inspected.outputFiles,
    metadata: metadata ? json(metadata) : null, nexus: input.nexus, expectedModId, predecessors: previous,
    retained, expectedState: state, deployment, deploymentRoot, existing: existing ? json(existing) : null,
    mode: "stock-copy-inactive", note: "Import and install only. Retain previous versions and all existing selections. Do not enable, deploy, or install dependencies." };
}

async function apply(engine, request, config, pkg, progress) {
  const { planId, planHash } = request.payload;
  const preview = await readJson(path.join(engine.root, "receipts", planId + ".json"));
  if (preview.status !== "completed" || preview.operation !== "plan-mod-install" || preview.projectId !== config.id
      || preview.packageId !== pkg.id || preview.id !== planId || fingerprint(preview.result) !== planHash
      || preview.result.configHash !== request.configHash) throw new Error("Select the exact completed installation preview");
  const reviewed = preview.result;
  const current = await plan(engine, { ...request, payload: reviewed.input }, config, pkg);
  if (!isDeepStrictEqual(reviewed, current)) throw new Error("Installation preview is stale; review a fresh plan");
  const check = () => {
    const registered = JSON.parse(readFileSync(path.join(engine.root, "projects", config.id + ".json"), "utf8").replace(/^\uFEFF/, ""));
    if (fingerprint(registered.config) !== request.configHash) throw new Error("Registered installation context changed");
    assertPreserved(current.expectedState, engine.adapter.installState(config.gameId, current.profileId), current.expectedModId);
    return true;
  };
  let downloadId = null, modId = null, importStarted = false, installStarted = false;
  await progress({ phase: "mod-install-validated", planId, archiveSha256: current.archive.sha256,
    gameId: config.gameId, profileId: current.profileId, previousVersions: current.predecessors.map(p => p.id) });
  if (current.existing) {
    check();
    return { status: "already-installed", modId: current.expectedModId, archiveSha256: current.archive.sha256,
      enabled: !!current.expectedState.profiles[current.profileId]?.modState?.[current.expectedModId]?.enabled,
      ...(current.metadata ? { versionLabels: { nexus: current.metadata.fileVersion ?? null,
        installed: current.existing.attributes?.version ?? null } } : {}),
      activation: "unchanged", deployment: "not-requested", gameplay: "not-run", verification: "verified" };
  }
  try {
    await assertRealPath(current.expectedState.downloadRoot);
    await assertInstallSpace(engine.root, current.expectedState, current.archive, current.outputFiles);
    const directory = path.join(engine.root, "imports", current.archive.sha256);
    await assertRealPath(directory);
    await fs.mkdir(directory, { recursive: true });
    await assertRealPath(directory);
    const copyPath = path.join(directory, current.expectedModId + ".zip");
    try { await fs.copyFile(current.archive.path, copyPath, fs.constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    if ((await fs.stat(copyPath)).size !== current.archive.size || await hash(copyPath) !== current.archive.sha256) throw new Error("Owned archive copy differs; no Vortex import started");
    await engine.adapter.assertInstallReady(config.gameId, current.profileId);
    check();
    importStarted = true;
    await progress({ phase: "mod-import-started", importStarted, copyPath });
    downloadId = await engine.adapter.importModArchive(config.gameId, current.profileId, current.archive, copyPath, current.metadata, check);
    await progress({ phase: "mod-download-verified", downloadId, importStarted });
    check();
    installStarted = true;
    await progress({ phase: "mod-install-started", downloadId, installStarted });
    const result = await engine.adapter.installModArchive(current, downloadId, progress, check);
    modId = result.modId;
    await progress({ phase: "mod-installed-unverified", downloadId, modId, installStarted });
    check();
    const state = engine.adapter.installState(config.gameId, current.profileId), installed = state.mods[modId];
    if (modId !== current.expectedModId || installed?.state !== "installed" || installed.installationPath !== modId
        || installed.archiveId !== downloadId || path.resolve(state.roots[installed.type || ""] || "") !== path.resolve(current.deploymentRoot)) {
      throw new Error("Installed identity, archive link, type, or destination differs from the preview");
    }
    if (current.nexus && (installed.attributes?.source !== "nexus"
        || String(installed.attributes?.modId) !== current.nexus.gameScopedModId
        || String(installed.attributes?.fileId) !== current.nexus.gameScopedFileId)) {
      throw new Error("Installed Nexus metadata differs from the verified archive identity; inspect before recovery");
    }
    if (differences(current.outputFiles, await inventory(inside(state.stagingRoot, installed.installationPath))).length) throw new Error("Installed payload differs from the reviewed stock-copy mapping");
    for (const item of current.retained) {
      if (differences(item.files, await inventory(inside(state.stagingRoot, item.installationPath))).length) throw new Error("A retained predecessor's files changed");
    }
    if (!isDeepStrictEqual(current.deployment, await deploymentEvidence(state.roots))) throw new Error("Deployment ownership changed during installation");
    if (await hash(current.archive.path) !== current.archive.sha256) throw new Error("Original archive changed during installation");
    check();
    return { status: "installed-disabled", modId, downloadId, archiveSha256: current.archive.sha256,
      ...(current.metadata ? { versionLabels: { nexus: current.metadata.fileVersion ?? null,
        installed: installed.attributes?.version ?? null } } : {}),
      fileCount: current.outputFiles.length, verification: "verified", enabled: false,
      activation: "unchanged", deployment: "not-requested", dependencies: "not-installed", gameplay: "not-run" };
  } catch (error) {
    modId ||= error.installation?.modId || null;
    downloadId ||= error.installation?.downloadId || null;
    await progress({ phase: "mod-install-needs-inspection", importStarted, installStarted, downloadId, modId,
      recovery: "Inspect Vortex and the retained IDs before a new preview. No automatic replay, deletion, or rollback." });
    throw error;
  }
}

module.exports = { CAPABILITY, validateInput, predecessors, assertPreserved, deploymentEvidence, assertInstallSpace, list, plan, apply };
