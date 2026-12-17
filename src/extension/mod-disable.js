"use strict";

const fs = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { inside, inventory, fingerprint, readJson } = require("../protocol/files");

const CAPABILITY = "mod-disable-v1";
const pathKey = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);

async function ordinaryDirectory(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("Mod disable requires absolute deployment and staging directories");
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || pathKey(await fs.realpath(directory)) !== pathKey(directory)) {
    throw new Error(`Mod disable does not support redirected directories: ${directory}`);
  }
}

// Ownership is authoritative here: another enabled conflict winner may still
// supply the same live filename. Never require blanket live-file absence.
async function ownership(state, installationPath) {
  const manifests = [];
  const claims = [];
  for (const root of [...new Set(Object.values(state.roots))].sort()) {
    await ordinaryDirectory(root);
    const names = (await fs.readdir(root)).filter(name => /^vortex\.deployment(?:\.[^\\/]+)?\.json$/i.test(name)).sort();
    if (names.length > 100) throw new Error("Too many deployment manifests to verify safely");
    for (const name of names) {
      const filename = path.join(root, name);
      const before = await fs.lstat(filename);
      if (!before.isFile() || before.isSymbolicLink() || before.size > 32 * 1024 * 1024) throw new Error("Cannot verify deployment manifest safely");
      const handle = await fs.open(filename, "r");
      let bytes;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("Deployment manifest changed during inspection");
        const buffer = Buffer.alloc(before.size + 1);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        bytes = buffer.subarray(0, offset);
        const after = await handle.stat();
        if (bytes.length !== before.size || after.size !== before.size || after.mtimeMs !== opened.mtimeMs) throw new Error("Deployment manifest changed during inspection");
      } finally { await handle.close(); }
      const manifest = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
      if (manifest.version !== 1 || manifest.instance !== state.instanceId || !Array.isArray(manifest.files)
          || manifest.files.length > 1000000 || manifest.files.some(file => typeof file?.source !== "string" || !file.source)) {
        throw new Error("Deployment manifest has an unsupported schema or belongs to another Vortex instance");
      }
      manifests.push({ path: filename, sha256: createHash("sha256").update(bytes).digest("hex") });
      const count = manifest.files.filter(file => file.source.toLowerCase() === installationPath.toLowerCase()).length;
      if (count) claims.push({ path: filename, count });
    }
  }
  return { manifests, claims };
}

async function plan(engine, request, config) {
  const { modId, profileId, deploy = false } = request.payload || {};
  if (typeof modId !== "string" || !modId || modId.length > 512 || typeof profileId !== "string" || !profileId
      || typeof deploy !== "boolean") throw new Error("Select one exact installed mod ID, an active profile ID, and an explicit deployment choice");
  await engine.adapter.assertDisableReady(config.gameId, profileId);
  const state = engine.adapter.disableState(config.gameId, profileId);
  const mod = state.mods[modId];
  const profile = state.profiles[profileId];
  if (!mod || mod.state !== "installed" || (mod.id !== undefined && mod.id !== modId)
      || typeof mod.installationPath !== "string" || !mod.installationPath
      || !profile || profile.gameId !== config.gameId || state.activeProfileId !== profileId) {
    throw new Error("The exact installed mod or active game/profile identity cannot be verified");
  }
  await ordinaryDirectory(state.stagingRoot);
  const directory = inside(state.stagingRoot, mod.installationPath);
  await ordinaryDirectory(directory);
  const files = await inventory(directory);
  const deploymentOwnership = await ownership(state, mod.installationPath);
  await engine.adapter.assertDisableReady(config.gameId, profileId);
  if (!isDeepStrictEqual(state, engine.adapter.disableState(config.gameId, profileId))
      || !isDeepStrictEqual(deploymentOwnership, await ownership(state, mod.installationPath))
      || !isDeepStrictEqual(state, engine.adapter.disableState(config.gameId, profileId))) {
    throw new Error("Vortex state or deployment ownership changed during mod-disable planning");
  }
  return { configHash: fingerprint(config), gameId: config.gameId, modId, profileId, deploy,
    name: mod.attributes?.name || modId, version: mod.attributes?.version || null, profileName: profile.name || profileId,
    previousEnabled: profile.modState?.[modId]?.enabled === true, previousModState: profile.modState?.[modId] || null,
    record: mod, files, stateHash: fingerprint(state), deploymentOwnership,
    note: "Apply disables only this installed mod in this active profile. Files, installation, and other profiles are retained. Deployment occurs only when listed in this preview." };
}

async function apply(engine, request, config, progress) {
  const { planId, planHash } = request.payload || {};
  if (!/^[a-f0-9-]{36}$/.test(planId || "") || !/^[a-f0-9]{64}$/.test(planHash || "")) throw new Error("Select an exact completed mod-disable plan");
  const preview = await readJson(path.join(engine.root, "receipts", planId + ".json"));
  if (preview.id !== planId || preview.operation !== "plan-mod-disable" || preview.status !== "completed"
      || preview.projectId !== request.projectId || preview.projectId !== config.id || preview.packageId !== request.packageId
      || fingerprint(preview.result) !== planHash || preview.result.configHash !== request.configHash) {
    throw new Error("Mod-disable plan identity does not match the reviewed project/package receipt");
  }
  const reviewed = preview.result;
  const pinnedRequest = { ...request, payload: { modId: reviewed.modId, profileId: reviewed.profileId, deploy: reviewed.deploy } };
  const current = await plan(engine, pinnedRequest, config);
  if (!isDeepStrictEqual(current, reviewed)) throw new Error("Mod-disable plan is stale. Review a new preview; no mod was disabled.");
  let expected = engine.adapter.disableState(config.gameId, current.profileId);
  if (fingerprint(expected) !== current.stateHash) throw new Error("Vortex state changed after mod-disable validation");
  const assertRegistrationCurrent = () => {
    try {
      const registration = JSON.parse(readFileSync(path.join(engine.root, "projects", config.id + ".json"), "utf8").replace(/^\uFEFF/, ""));
      if (fingerprint(registration.config) === request.configHash) return true;
    } catch { /* Keep registration contents out of diagnostics. */ }
    throw new Error("Registered configuration changed or cannot be verified immediately before the mod-disable action; inspect the receipt");
  };
  const assertCurrent = async (checkOwnership = true) => {
    assertRegistrationCurrent();
    await engine.adapter.assertDisableReady(config.gameId, current.profileId);
    if (!isDeepStrictEqual(expected, engine.adapter.disableState(config.gameId, current.profileId))) throw new Error("Vortex mods, profiles, identity, or deployment paths changed during mod disable; inspect the receipt");
    if (!isDeepStrictEqual(current.files, await inventory(inside(expected.stagingRoot, current.record.installationPath)))) throw new Error("Installed mod files changed during mod disable; inspect the receipt");
    if (checkOwnership && !isDeepStrictEqual(current.deploymentOwnership, await ownership(expected, current.record.installationPath))) throw new Error("Deployment ownership changed before the requested action; inspect the receipt");
    if (!isDeepStrictEqual(expected, engine.adapter.disableState(config.gameId, current.profileId))) throw new Error("Vortex state changed during mod-disable checks; inspect the receipt");
    // Finish asynchronous inspection with a fresh game/process readiness check.
    await engine.adapter.assertDisableReady(config.gameId, current.profileId);
    if (!isDeepStrictEqual(expected, engine.adapter.disableState(config.gameId, current.profileId))) throw new Error("Vortex state changed during final mod-disable readiness checks; inspect the receipt");
    assertRegistrationCurrent();
  };
  let disableAttempted = false, deploymentStarted = false, deploymentCallbackCompleted = false, disabled = !current.previousEnabled;
  await progress({ phase: "mod-disable-validated", planId, modId: current.modId, profileId: current.profileId,
    previousEnabled: current.previousEnabled, previousModState: current.previousModState, disabled, disableAttempted, deploymentStarted,
    deployment: current.deploy ? "requested" : "not-requested" });
  try {
    await assertCurrent();
    if (current.previousEnabled) {
      await progress({ phase: "disabling-mod", disableAttempted: true });
      await assertCurrent();
      disableAttempted = true;
      expected = await engine.adapter.disableMod(config.gameId, current.profileId, current.modId, expected, assertRegistrationCurrent);
      disabled = true;
      await progress({ phase: "mod-disabled", disabled: true });
      await assertCurrent();
    }
    let deploymentVerification = { status: "not-requested" };
    if (current.deploy) {
      await progress({ phase: "deploying-disabled-mod", deploymentStarted: true });
      await assertCurrent();
      deploymentStarted = true;
      await engine.adapter.deployDisabledMod(config.gameId, current.profileId, current.modId, expected, assertRegistrationCurrent);
      deploymentCallbackCompleted = true;
      await assertCurrent(false);
      try {
        const actual = await ownership(expected, current.record.installationPath);
        if (actual.claims.length) throw new Error("The disabled mod still owns deployed files; inspect Vortex before explicit recovery");
        const type = current.record.type || "";
        const targetRoot = expected.roots[type];
        const expectedManifest = targetRoot && path.join(targetRoot, `vortex.deployment${type ? "." + type : ""}.json`);
        deploymentVerification = expectedManifest && actual.manifests.some(item => pathKey(item.path) === pathKey(expectedManifest))
          ? { status: "verified", ...actual }
          : { status: "pending", reason: "Vortex completed its deployment callback, but the selected mod type's ownership manifest is unavailable to verify removal" };
      } catch (error) {
        if (/still owns deployed files/.test(error.message)) throw error;
        deploymentVerification = { status: "pending", reason: `Vortex completed its deployment callback, but ownership cannot be verified: ${error.message}` };
      }
      await assertCurrent(false);
    }
    await progress({ phase: "mod-disable-complete", disabled: true, deploymentVerification });
    return { planId, modId: current.modId, profileId: current.profileId, previousEnabled: current.previousEnabled,
      disabled: true, changed: current.previousEnabled, deployment: current.deploy ? deploymentVerification.status === "verified" ? "verified" : "pending-verification" : "not-requested",
      deploymentVerification, deploymentCallbackCompleted, profiles: "other-profiles-unchanged", payloads: "verified" };
  } catch (error) {
    try {
      const actual = engine.adapter.disableState(config.gameId, current.profileId);
      disabled = isDeepStrictEqual(actual.mods[current.modId], current.record)
        ? actual.profiles[current.profileId]?.modState?.[current.modId]?.enabled !== true : null;
    }
    catch { disabled = null; }
    await progress({ phase: disableAttempted || deploymentStarted ? "mod-disable-failed-partial" : "mod-disable-failed",
      disabled, disableAttempted, deploymentStarted, deploymentCallbackCompleted,
      deployment: deploymentStarted ? deploymentCallbackCompleted ? "verification-failed" : "failed-or-unknown" : current.deploy ? "not-started" : "not-requested",
      recovery: "Inspect the retained receipt and Vortex state before a new explicit operation; no automatic replay or rollback." });
    throw error;
  }
}

module.exports = { CAPABILITY, plan, apply };
