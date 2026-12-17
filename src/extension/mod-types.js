"use strict";

const fs = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { inventory, differences, fingerprint, readJson, inside } = require("../protocol/files");
const { matchingMods } = require("./mod-identity");

const CAPABILITY = "mod-type-change-v1";
const pathKey = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);

async function ordinaryDirectory(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("Type changes require absolute deployment and staging directories");
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || pathKey(await fs.realpath(directory)) !== pathKey(directory)) {
    throw new Error(`Type changes do not support redirected directories: ${directory}`);
  }
}

// Read ownership only. Vortex remains the sole writer of deployment manifests.
async function deploymentClaims(state, candidates) {
  const manifests = [];
  const sources = new Set(candidates.map(candidate => candidate.installationPath.toLowerCase()));
  for (const root of [...new Set(Object.values(state.roots))].sort()) {
    await ordinaryDirectory(root);
    const names = (await fs.readdir(root)).filter(name => /^vortex\.deployment(?:\.[^\\/]+)?\.json$/i.test(name)).sort();
    if (names.length > 100) throw new Error("Too many deployment manifests to verify safely");
    for (const name of names) {
      const filename = path.join(root, name);
      const stat = await fs.lstat(filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024) throw new Error(`Cannot verify deployment manifest: ${filename}`);
      const handle = await fs.open(filename, "r");
      let bytes;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.size !== stat.size || opened.dev !== stat.dev || opened.ino !== stat.ino) throw new Error("Deployment manifest changed during inspection");
        const buffer = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        bytes = buffer.subarray(0, offset);
      } finally { await handle.close(); }
      if (bytes.length !== stat.size) throw new Error("Deployment manifest changed during inspection");
      const manifest = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
      if (manifest.version !== 1 || manifest.instance !== state.instanceId
          || !Array.isArray(manifest.files) || manifest.files.length > 1000000
          || manifest.files.some(file => typeof file?.source !== "string" || !file.source)) {
        throw new Error(`Deployment manifest has an unsupported schema or belongs to another Vortex instance: ${filename}`);
      }
      const claimed = manifest.files.find(file => sources.has(file.source.toLowerCase()));
      if (claimed) throw new Error(`Retained mod '${claimed.source}' still has deployment claims in ${filename}. Clear its old deployment through Vortex before planning a type change.`);
      manifests.push({ path: filename, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
  }
  return manifests;
}

async function plan(engine, config, pkg) {
  await engine.adapter.assertTypeChangeReady(config.gameId);
  const state = engine.adapter.typeChangeState(config.gameId);
  const matches = matchingMods({ mods: state.mods }, config, pkg);
  const targetType = pkg.modType || "";
  if (!Object.hasOwn(state.roots, targetType)) throw new Error("The configured target mod type has no deployment destination");
  const candidates = [];
  const unchanged = [];
  await ordinaryDirectory(state.stagingRoot);
  for (const { id, mod, owned } of matches) {
    const from = mod.type || "";
    if (from === targetType) { unchanged.push(id); continue; }
    if (!owned) throw new Error(`Matching external mod '${id}' needs an explicit type change in Vortex; Bridge only migrates its own retained builds`);
    if (mod.state !== "installed" || typeof mod.installationPath !== "string"
        || mod.installationPath !== id || !/^[a-f0-9]{24}$/.test(mod.attributes?.vdbBuildId || "")) {
      throw new Error(`Retained mod '${id}' has an unsupported installation identity`);
    }
    if (Object.values(state.profiles).some(profile => profile.modState?.[id]?.enabled)) {
      throw new Error(`Retained mod '${id}' is enabled in a profile. Disable it and clear its old deployment through Vortex before planning a type change.`);
    }
    if (!state.roots[from] || pathKey(state.roots[from]) !== pathKey(state.roots[targetType])
        || state.merge[from] !== true || state.merge[targetType] !== true) {
      throw new Error(`Retained mod '${id}' would change its destination or uses an unsupported per-mod layout; migrate it through Vortex`);
    }
    const build = await readJson(path.join(engine.root, "builds", mod.attributes.vdbBuildId + ".json"));
    if (build.id !== mod.attributes.vdbBuildId || build.stagedId !== id || build.projectId !== config.id
        || build.packageId !== pkg.id || build.gameId !== config.gameId || !Array.isArray(build.files)) {
      throw new Error(`Retained build receipt does not match '${id}'`);
    }
    const directory = inside(state.stagingRoot, mod.installationPath);
    await ordinaryDirectory(directory);
    const files = await inventory(directory);
    if (differences(build.files, files).length) throw new Error(`Retained payload drift in '${id}'; no type was changed`);
    candidates.push({ id, from, to: targetType, installationPath: mod.installationPath, record: mod, files,
      buildHash: fingerprint(build) });
  }
  if (candidates.length > 100) throw new Error("Type changes support at most 100 retained builds per plan");
  const manifests = await deploymentClaims(state, candidates);
  await engine.adapter.assertTypeChangeReady(config.gameId);
  if (!isDeepStrictEqual(state, engine.adapter.typeChangeState(config.gameId))) throw new Error("Vortex state changed during type-change planning");
  if (!isDeepStrictEqual(manifests, await deploymentClaims(state, candidates))) throw new Error("Deployment ownership changed during type-change planning");
  if (!isDeepStrictEqual(state, engine.adapter.typeChangeState(config.gameId))) throw new Error("Vortex state changed during type-change planning");
  return { configHash: fingerprint(config), targetType, stateHash: fingerprint(state), candidates, unchanged, manifests,
    profileStates: state.profiles, note: "Preview only. Apply changes only the listed mod types; it never enables, deploys, purges, or relocates files." };
}

async function apply(engine, request, config, pkg, progress) {
  const { planId, planHash } = request.payload;
  if (!/^[a-f0-9-]{36}$/.test(planId || "") || !/^[a-f0-9]{64}$/.test(planHash || "")) throw new Error("Select an exact completed type-change plan");
  const preview = await readJson(path.join(engine.root, "receipts", planId + ".json"));
  if (preview.id !== planId || preview.operation !== "plan-mod-type" || preview.status !== "completed"
      || preview.projectId !== config.id || preview.packageId !== pkg.id || fingerprint(preview.result) !== planHash) {
    throw new Error("Type-change plan identity does not match the reviewed receipt");
  }
  const current = await plan(engine, config, pkg);
  if (!isDeepStrictEqual(current, preview.result)) throw new Error("Type-change plan is stale. Review a new preview; no type was changed.");
  const expected = engine.adapter.typeChangeState(config.gameId);
  if (fingerprint(expected) !== current.stateHash) throw new Error("Vortex state changed after type-change validation");
  const changed = [];
  const assertRegistrationCurrent = () => {
    try {
      const registration = JSON.parse(readFileSync(path.join(engine.root, "projects", config.id + ".json"), "utf8").replace(/^\uFEFF/, ""));
      if (fingerprint(registration.config) === request.configHash) return true;
    } catch { /* Do not expose registration contents or parser diagnostics. */ }
    throw new Error("Registered configuration changed or cannot be verified immediately before the Mod Type action; inspect the receipt");
  };
  const assertCurrent = async () => {
    const registration = await readJson(path.join(engine.root, "projects", config.id + ".json"));
    if (fingerprint(registration.config) !== request.configHash) throw new Error("Registered configuration changed during type migration; inspect the receipt");
    await engine.adapter.assertTypeChangeReady(config.gameId);
    if (!isDeepStrictEqual(expected, engine.adapter.typeChangeState(config.gameId))) throw new Error("Mods, profiles, or deployment paths changed during type migration; inspect the receipt");
    if (!isDeepStrictEqual(current.manifests, await deploymentClaims(expected, current.candidates))) throw new Error("Deployment ownership changed during type migration; inspect the receipt");
    for (const candidate of current.candidates) {
      const build = await readJson(path.join(engine.root, "builds", candidate.record.attributes.vdbBuildId + ".json"));
      if (fingerprint(build) !== candidate.buildHash) throw new Error(`Retained build receipt changed during type migration: ${candidate.id}`);
    }
    if (!isDeepStrictEqual(expected, engine.adapter.typeChangeState(config.gameId))) throw new Error("Vortex state changed while checking deployment ownership; inspect the receipt");
  };
  await progress({ phase: "type-change-validated", planId, changed: [...changed], candidates: current.candidates.map(({ id, from, to }) => ({ id, from, to })) });
  for (const candidate of current.candidates) {
    await assertCurrent();
    if (differences(candidate.files, await inventory(inside(expected.stagingRoot, candidate.installationPath))).length) throw new Error(`Retained payload changed: ${candidate.id}`);
    await progress({ phase: "changing-mod-type", changing: candidate.id, changed: [...changed] });
    await assertCurrent();
    await engine.adapter.changeModType(config.gameId, candidate.id, candidate.from, candidate.to, expected, assertRegistrationCurrent);
    expected.mods[candidate.id].type = candidate.to;
    changed.push(candidate.id);
    await progress({ phase: "mod-type-changed", changing: null, changed: [...changed] });
    await assertCurrent();
  }
  for (const candidate of current.candidates) {
    if (differences(candidate.files, await inventory(inside(expected.stagingRoot, candidate.installationPath))).length) throw new Error(`Retained payload changed after migration: ${candidate.id}`);
  }
  await assertCurrent();
  return { planId, targetType: current.targetType, changed, profiles: "unchanged", payloads: "verified", deployment: "not-requested" };
}

module.exports = { CAPABILITY, plan, apply, deploymentClaims };
