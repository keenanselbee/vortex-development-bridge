"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { project, VERSION } = require("../protocol/config");
const { atomicJson, readJson, inventory, fingerprint, differences, inside, lock, renameWithRetry } = require("../protocol/files");
const { enqueue, makeRequest } = require("../protocol/queue");
const { versionKey, versionHistory, assertVersions } = require("../protocol/versions");

async function register(root, file) {
  const registration = await project(file);
  await atomicJson(path.join(root, "projects", registration.config.id + ".json"), registration);
  return { project: registration.config.id, packages: registration.config.packages.map(p => p.id), configHash: fingerprint(registration.config) };
}

async function registered(root, id) {
  const { identifier } = require("../protocol/config");
  identifier(id, "project ID");
  return readJson(path.join(root, "projects", id + ".json"));
}

async function describe(registration, { packageId, artifact, version }) {
  if (!VERSION.test(version || "")) throw new Error("Pass a semantic --version, for example 0.1.0");
  const id = registration.config.id;
  const pkg = registration.config.packages.find(p => p.id === packageId);
  if (!pkg) throw new Error("Package is not registered");
  const source = path.resolve(artifact);
  const files = await inventory(source);
  if (!files.length) throw new Error("Artifact is empty");
  const contentHash = fingerprint(files);
  const buildId = fingerprint({ project: id, package: packageId, version, contentHash, configHash: fingerprint(registration.config) }).slice(0, 24);
  return { source, packageId, buildId, version, files, contentHash };
}

async function prepare(root, registration, selections, fixedVersions, publish) {
  return lock(path.join(root, "prepare"), async () => {
    const descriptions = [];
    for (const selection of selections) descriptions.push(await describe(registration, selection));
    const history = await versionHistory(root, registration.config.id);
    if (fixedVersions) assertVersions(history, registration.config.id, descriptions);
    for (const { source, buildId, files } of descriptions) {
      const artifactRoot = path.join(root, "artifacts", buildId);
      let exists = false;
      try { await fs.stat(artifactRoot); exists = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (!exists) {
        const temporary = artifactRoot + ".preparing";
        await fs.mkdir(temporary, { recursive: true });
        if ((await fs.readdir(temporary)).length) throw new Error(`Interrupted preparation: ${temporary}; review before retrying`);
        for (const file of files) {
          const target = inside(temporary, file.path);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.copyFile(inside(source, file.path), target, fs.constants.COPYFILE_EXCL);
        }
        if (differences(files, await inventory(temporary)).length || differences(files, await inventory(source)).length) throw new Error("Artifact changed while preparing");
        await renameWithRetry(temporary, artifactRoot);
      }
      if (differences(files, await inventory(artifactRoot)).length) throw new Error("Existing prepared artifact differs");
    }
    // One atomic reservation for the complete batch, before publishing any intent.
    // Keep it even if submission is interrupted or its request is later cancelled.
    for (const build of descriptions) {
      const key = versionKey(registration.config.id, build);
      history[key] = [...new Set([...(history[key] || []), build.contentHash])];
    }
    await atomicJson(path.join(root, "prepared-versions.json"), history);
    // Publish while holding prepare: cleanup takes consumer -> prepare -> submit.
    // No producer takes consumer, and no prepared payload is exposed between locks.
    return publish(descriptions.map(({ source, ...build }) => build));
  });
}

async function stage(root, id, packageId, artifact, version, profileId) {
  const registration = await registered(root, id);
  const pkg = registration.config.packages.find(p => p.id === packageId);
  if (pkg?.activation === "replace-enabled-version" && !profileId) throw new Error("Automatic activation requires an explicit --profile");
  return prepare(root, registration, [{ packageId, artifact, version }], false, async ([build]) => {
    const request = makeRequest(registration, packageId, "stage", { ...build, profileId: profileId || null });
    await enqueue(root, request);
    return { id: request.id, buildId: build.buildId, status: "queued", files: build.files.length };
  });
}

async function finish(root, id, selections, profileId, stageOnly = false) {
  if (typeof stageOnly !== "boolean") throw new Error("Invalid stage-only choice");
  if (profileId !== undefined && profileId !== null && (typeof profileId !== "string" || !profileId.trim() || profileId === "*")) throw new Error("Invalid explicit profile ID");
  if (!Array.isArray(selections) || !selections.length || selections.length > 100) throw new Error("Finish needs 1-100 build selections");
  if (new Set(selections.map(b => b.packageId)).size !== selections.length) throw new Error("Finish selects multiple builds for one package");
  const registration = await registered(root, id);
  const snapshot = await status(root);
  const { CAPABILITY, enqueueFinish } = require("../protocol/intents");
  if (snapshot.status !== "unavailable" && !snapshot.stale && !snapshot.capabilities?.includes(CAPABILITY)) {
    throw new Error("The running Vortex extension does not support durable finish. Update the extension before queueing this operation.");
  }
  return prepare(root, registration, selections, true, async builds => {
    const request = await enqueueFinish(root, registration, builds, profileId, stageOnly);
    return { id: request.id, buildId: builds.length === 1 ? builds[0].buildId : undefined,
      builds: builds.map(({ packageId, buildId, version }) => ({ packageId, buildId, version })), status: "queued", protocolVersion: 3,
      profileScope: request.payload.profileScope, profileId: request.payload.profileId };
  });
}

async function submit(root, id, packageId, operation, payload) {
  const registration = await registered(root, id);
  if (!registration.config.packages.some(p => p.id === packageId)) throw new Error("Package is not registered");
  const request = makeRequest(registration, packageId, operation, payload);
  await enqueue(root, request);
  return { id: request.id, status: "queued" };
}

async function status(root) {
  try {
    const state = await readJson(path.join(root, "status.json"));
    const age = Date.now() - Date.parse(state.observedAt);
    return { ...state, stale: !Number.isFinite(age) || age < 0 || age > 20000 };
  } catch (error) {
    if (error.code === "ENOENT") return { status: "unavailable", reason: "Vortex has not written a status snapshot. Install/enable the extension and open Vortex." };
    throw error;
  }
}

async function promote(root, id, packageId, buildId, receiptPath) {
  const document = await readJson(path.resolve(receiptPath));
  const release = document.receipt || document;
  if (!/^[a-f0-9]{64}$/.test(release.sha256 || "") || !release.archive) throw new Error("Invalid release receipt");
  await storeRelease(root, release.archive, release);
  return submit(root, id, packageId, "promote", { buildId, release: { ...release, archive: undefined } });
}

async function storeRelease(root, sourcePath, release) {
  const { hash, releaseArchiveName } = require("../protocol/files");
  const source = path.resolve(sourcePath);
  if ((await fs.stat(source)).size !== Number(release.size) || await hash(source) !== release.sha256 || await hash(source, "md5") !== release.md5) {
    throw new Error("Release archive differs from its receipt");
  }
  const directory = path.join(root, "releases", release.sha256);
  await fs.mkdir(directory, { recursive: true });
  const destination = path.join(directory, releaseArchiveName(release.sha256));
  try { await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  if ((await fs.stat(destination)).size !== Number(release.size) || await hash(destination) !== release.sha256 || await hash(destination, "md5") !== release.md5) {
    throw new Error("Queued release archive differs");
  }
  return destination;
}

function reconcile(root, id, packageId) {
  return submit(root, id, packageId, "reconcile", {});
}

async function modType(root, id, packageId, planId) {
  const snapshot = await status(root);
  if (snapshot.status === "unavailable" || snapshot.stale || !snapshot.capabilities?.includes("mod-type-change-v1")) {
    throw new Error("Open Vortex with a Bridge version supporting mod-type-change-v1 before requesting a type change");
  }
  if (!planId) return submit(root, id, packageId, "plan-mod-type", {});
  const preview = await require("../protocol/queue").receipt(root, planId);
  if (preview.status !== "completed" || preview.operation !== "plan-mod-type"
      || preview.projectId !== id || preview.packageId !== packageId || !preview.result) {
    throw new Error("Select a completed type-change plan for this exact project and package");
  }
  return submit(root, id, packageId, "apply-mod-type", { planId, planHash: fingerprint(preview.result) });
}

async function modDisable(root, id, packageId, options) {
  const snapshot = await status(root);
  if (snapshot.status === "unavailable" || snapshot.stale || !snapshot.capabilities?.includes("mod-disable-v1")) {
    throw new Error("Open Vortex with a Bridge version supporting mod-disable-v1 before requesting mod disablement");
  }
  const registration = await registered(root, id);
  if (snapshot.activeGameId !== registration.config.gameId) throw new Error("Activate the registered project's game first");
  if (!options.planId) {
    if (snapshot.activeProfileId !== options.profileId) throw new Error("The named profile must already be active");
    return submit(root, id, packageId, "plan-mod-disable",
      { modId: options.modId, profileId: options.profileId, deploy: options.deploy });
  }
  const preview = await require("../protocol/queue").receipt(root, options.planId);
  if (preview.status !== "completed" || preview.operation !== "plan-mod-disable"
      || preview.projectId !== id || preview.packageId !== packageId || !preview.result) {
    throw new Error("Select a completed disable preview for this exact project and package");
  }
  if (snapshot.activeProfileId !== preview.result.profileId) throw new Error("The preview's profile is no longer active");
  return submit(root, id, packageId, "apply-mod-disable",
    { planId: options.planId, planHash: fingerprint(preview.result) });
}

async function installationContext(root, id, profileId) {
  const snapshot = await status(root), registration = await registered(root, id);
  if (snapshot.stale || !snapshot.capabilities?.includes("mod-install-v1")) throw new Error("Open Vortex with mod-install-v1 support before installing game mods");
  if (snapshot.activeGameId !== registration.config.gameId || snapshot.activeProfileId !== profileId) throw new Error("Activate the exact registered game and installation profile first");
  return snapshot;
}

async function listMods(root, id, packageId, profileId) {
  await installationContext(root, id, profileId);
  return submit(root, id, packageId, "list-mods", { profileId });
}

async function modInstall(root, id, packageId, options) {
  if (!options.planId) {
    const input = require("../extension/mod-install").validateInput(options);
    await installationContext(root, id, input.profileId);
    return submit(root, id, packageId, "plan-mod-install", input);
  }
  const preview = await require("../protocol/queue").receipt(root, options.planId);
  if (preview.status !== "completed" || preview.operation !== "plan-mod-install"
      || preview.projectId !== id || preview.packageId !== packageId || !preview.result) throw new Error("Select a completed installation preview for this exact context");
  await installationContext(root, id, preview.result.profileId);
  return submit(root, id, packageId, "apply-mod-install", { planId: options.planId, planHash: fingerprint(preview.result) });
}

async function artifactCleanup(root, id, packageId, options) {
  const snapshot = await status(root);
  if (snapshot.stale || !snapshot.capabilities?.includes("artifact-cleanup-v1")) throw new Error("Open Vortex with artifact-cleanup-v1 support before reviewing cleanup");
  if (!options.planId) return submit(root, id, packageId, "plan-artifact-cleanup", { buildIds: options.buildIds, discardUnused: options.discardUnused || false });
  const preview = await require("../protocol/queue").receipt(root, options.planId);
  if (preview.status !== "completed" || preview.operation !== "plan-artifact-cleanup" || preview.projectId !== id
      || preview.packageId !== packageId || !preview.result) throw new Error("Select the completed cleanup preview for this project");
  return submit(root, id, packageId, "apply-artifact-cleanup", { planId: options.planId, planHash: fingerprint(preview.result) });
}

module.exports = { register, registered, stage, finish, submit, status, promote, reconcile, modType, modDisable, modInstall, listMods, artifactCleanup };
