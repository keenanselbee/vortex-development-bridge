"use strict";

// Read-only evidence for explicit retirement. Receipt classification and producer
// quiescence belong to the caller; these checks never authorize automatic cleanup.
const fs = require("node:fs/promises");
const path = require("node:path");
const { readJson, fingerprint, inside } = require("../protocol/files");
const { identifier, VERSION, validateProject } = require("../protocol/config");
const { validateRequest } = require("../protocol/queue");
const { deploymentClaims } = require("./mod-types");
const { assertRealPath } = require("../extensions/archive");

const BUILD = /^[a-f0-9]{24}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const pathKey = value => path.resolve(value).toLowerCase();

function validateBuild(build, id) {
  if (!object(build) || !BUILD.test(id || "") || build.id !== id || !VERSION.test(build.version || "")
      || !SHA256.test(build.configHash || "") || !Array.isArray(build.files) || !build.files.length
      || build.files.length > 1000000) throw new Error("Invalid historical build identity");
  identifier(build.projectId, "project ID"); identifier(build.packageId, "package ID"); identifier(build.gameId, "game ID");
  const seen = new Set();
  for (const file of build.files) {
    if (!object(file) || typeof file.path !== "string" || /[\x00-\x1f]/.test(file.path)
        || !Number.isSafeInteger(file.size) || file.size < 0 || !SHA256.test(file.sha256 || "")
        || Object.keys(file).some(key => !["path", "size", "sha256"].includes(key))) throw new Error("Invalid historical file manifest");
    inside(__dirname, file.path);
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new Error("Ambiguous historical file manifest");
    seen.add(key);
  }
  if (fingerprint([...build.files].sort((a, b) => a.path.localeCompare(b.path, "en"))) !== fingerprint(build.files)) {
    throw new Error("Historical file manifest is not canonical");
  }
  const expected = fingerprint({ project: build.projectId, package: build.packageId, version: build.version,
    contentHash: fingerprint(build.files), configHash: build.configHash }).slice(0, 24);
  if (expected !== id || build.stagedId !== `vdb-${build.projectId}-${build.packageId}-${id}`) throw new Error("Historical deterministic build identity differs");
}

async function registration(engine, build) {
  const value = await readJson(path.join(engine.root, "projects", build.projectId + ".json"));
  const config = validateProject(value.config);
  if (config.id !== build.projectId || config.gameId !== build.gameId || !config.packages.some(pkg => pkg.id === build.packageId)) {
    throw new Error("Historical registration changed or is missing");
  }
  return config;
}

async function corroborateGame(engine, projectId, configHash, gameId) {
  let names;
  try { names = await fs.readdir(path.join(engine.root, "builds")); }
  catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
  const result = [];
  for (const name of names.filter(name => name.endsWith(".json")).sort()) {
    const record = await readJson(path.join(engine.root, "builds", name));
    if (record?.projectId !== projectId || record.configHash !== configHash) continue;
    if (name !== record.id + ".json") throw new Error("Historical corroborating filename differs");
    validateBuild(record, record.id);
    if (record.gameId !== gameId) throw new Error("Historical configuration has conflicting game identities");
    result.push({ buildId: record.id, recordHash: fingerprint(record), gameId: record.gameId });
  }
  if (!result.length) throw new Error("Historical registration changed without durable game corroboration");
  return result;
}

async function loadIdentity(engine, id) {
  if (!BUILD.test(id || "")) throw new Error("Invalid artifact build ID");
  let record;
  try { record = await readJson(path.join(engine.root, "builds", id + ".json")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (record !== undefined) {
    validateBuild(record, id); await registration(engine, record);
    return { build: record, recordHash: fingerprint(record) };
  }
  let names;
  try { names = await fs.readdir(path.join(engine.root, "requests")); }
  catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
  let build, corroboration;
  for (const name of names.filter(name => name.endsWith(".json")).sort()) {
    const request = await readJson(path.join(engine.root, "requests", name));
    if (!["stage", "finish"].includes(request.operation)) continue;
    const selections = request.operation === "stage" ? [request.payload] : request.payload?.builds;
    if (!Array.isArray(selections)) throw new Error("Malformed historical build selections");
    for (const selection of selections.filter(item => item?.buildId === id)) {
      const created = Date.parse(request.createdAt);
      if (name !== request.id + ".json" || !Number.isFinite(created)) throw new Error("Historical request identity differs");
      validateRequest(request, created);
      const packageId = selection.packageId || request.packageId;
      if (request.operation === "stage" && packageId !== request.packageId) throw new Error("Historical package identity differs");
      identifier(request.projectId, "project ID"); identifier(packageId, "package ID");
      const registered = await readJson(path.join(engine.root, "projects", request.projectId + ".json"));
      const config = validateProject(registered.config);
      const candidate = { id, projectId: request.projectId, packageId, gameId: config.gameId, configHash: request.configHash,
        stagedId: `vdb-${request.projectId}-${packageId}-${id}`, version: selection.version, files: selection.files };
      validateBuild(candidate, id); await registration(engine, candidate);
      if (fingerprint(config) !== candidate.configHash && !corroboration) {
        corroboration = await corroborateGame(engine, candidate.projectId, candidate.configHash, config.gameId);
      }
      if (selection.contentHash !== fingerprint(candidate.files) || build && fingerprint(build) !== fingerprint(candidate)) {
        throw new Error("Historical selections disagree about artifact identity");
      }
      build = candidate;
    }
  }
  if (!build) throw new Error("No exact historical build identity is available");
  return { build, recordHash: null, ...(corroboration ? { corroboration } : {}) };
}

async function verify(engine, build) {
  validateBuild(build, build?.id);
  const config = await registration(engine, build);
  if (typeof engine.adapter.artifactRetirementState !== "function") throw new Error("Artifact retirement state is unavailable");
  const state = engine.adapter.artifactRetirementState(build.gameId);
  if (!object(state?.allMods) || !object(state.profiles) || !object(state.roots) || !Object.keys(state.roots).length
      || typeof state.instanceId !== "string" || !state.instanceId) throw new Error("Incomplete artifact retirement state");
  const pkg = config.packages.find(item => item.id === build.packageId);
  if (!Object.hasOwn(state.roots, pkg.modType || "")) throw new Error("Configured package deployment root is unavailable");
  const stagePath = inside(state.stagingRoot, build.stagedId);
  for (const [gameId, mods] of Object.entries(state.allMods)) {
    if (!object(mods)) throw new Error("Malformed Vortex mod inventory");
    for (const [id, mod] of Object.entries(mods)) {
      if (!object(mod) || mod.attributes !== undefined && !object(mod.attributes)
          || mod.installationPath !== undefined && typeof mod.installationPath !== "string") throw new Error("Malformed Vortex mod identity");
      const installation = mod.installationPath;
      if (id.toLowerCase() === build.stagedId.toLowerCase() || mod.id?.toLowerCase() === build.stagedId.toLowerCase()
          || mod.attributes?.vdbBuildId === build.id || typeof installation === "string"
            && (installation.toLowerCase() === build.stagedId.toLowerCase()
              || gameId === build.gameId && pathKey(path.resolve(state.stagingRoot, installation)) === pathKey(stagePath))) {
        throw new Error("Vortex still claims this build or staging identity");
      }
    }
  }
  const profiles = [];
  for (const [id, profile] of Object.entries(state.profiles)) {
    if (!object(profile) || !object(profile.modState || {})) throw new Error("Malformed Vortex profile inventory");
    if (Object.keys(profile.modState || {}).some(key => key.toLowerCase() === build.stagedId.toLowerCase())) {
      throw new Error("A Vortex profile still retains this build");
    }
    profiles.push({ id, gameId: profile.gameId });
  }
  const directories = [];
  for (const directory of [...new Set([state.gameRoot, state.stagingRoot, ...Object.values(state.roots)])].sort()) {
    if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("Retirement requires absolute game directories");
    await assertRealPath(directory);
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Retirement directory is redirected or missing");
    directories.push({ path: directory, dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs });
  }
  try { await fs.lstat(stagePath); throw new Error("A canonical staging entry remains; review it in Vortex"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const manifests = await deploymentClaims(state, [{ installationPath: build.stagedId }]);
  if (fingerprint(manifests) !== fingerprint(await deploymentClaims(state, [{ installationPath: build.stagedId }]))) {
    throw new Error("Deployment ownership changed during retirement verification");
  }
  await assertRealPath(state.stagingRoot);
  try { await fs.lstat(stagePath); throw new Error("A canonical staging entry appeared during verification"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (fingerprint(state) !== fingerprint(engine.adapter.artifactRetirementState(build.gameId))) throw new Error("Vortex retirement state changed during verification");
  return { kind: "unstaged-retirement", instanceId: state.instanceId, gameId: build.gameId, buildId: build.id,
    configHash: fingerprint(config), stagingPath: stagePath, registeredClaims: [], profileMembership: [],
    profiles: profiles.sort((a, b) => a.id.localeCompare(b.id, "en")), roots: state.roots, directories, manifests };
}

module.exports = { loadIdentity, verify };
