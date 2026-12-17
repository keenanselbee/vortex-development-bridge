"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicJson, readJson, inventory, differences, fingerprint, inside, hash, lock } = require("../protocol/files");
const { identifier, VERSION } = require("../protocol/config");

const CAPABILITY = "artifact-cleanup-v1";
const BUILD = /^[a-f0-9]{24}$/;

async function optional(file) {
  try { return await readJson(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function names(root) {
  try { return (await fs.readdir(root)).sort(); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
}

async function noLinks(location) {
  const absolute = path.resolve(location), base = path.parse(absolute).root;
  let current = base;
  for (const part of absolute.slice(base.length).split(path.sep)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Redirected cleanup path: ${current}`);
  }
}

function identity(stat) {
  return { dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs };
}

// Capture directories as well as files: empty or replaced directories must not
// disappear through a recursive delete. Never traverse or unlink artifact links.
async function members(directory, hashFiles = true) {
  await noLinks(directory);
  const result = [];
  async function visit(full, relative) {
    const stat = await fs.lstat(full);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())
        || stat.isFile() && stat.nlink !== 1) throw new Error(`Artifact link or unsupported member: ${full}`);
    const item = { path: relative, directory: stat.isDirectory(), identity: identity(stat) };
    if (stat.isFile()) Object.assign(item, { size: stat.size, modifiedMs: stat.mtimeMs,
      ...(hashFiles ? { sha256: await hash(full) } : {}) });
    result.push(item);
    if (stat.isDirectory()) for (const name of await fs.readdir(full)) {
      const child = relative ? relative + "/" + name : name;
      await visit(inside(directory, child), child);
    }
  }
  await visit(directory, "");
  return result.sort((a, b) => a.path.localeCompare(b.path, "en"));
}

async function verifyStage(engine, build) {
  if (!build || !BUILD.test(build.id || "") || !VERSION.test(build.version || "")
      || !/^[a-f0-9]{64}$/.test(build.configHash || "") || !Array.isArray(build.files) || !build.files.length) throw new Error("Invalid durable build record");
  identifier(build.projectId, "project ID"); identifier(build.packageId, "package ID");
  const expectedId = fingerprint({ project: build.projectId, package: build.packageId, version: build.version,
    contentHash: fingerprint(build.files), configHash: build.configHash }).slice(0, 24);
  if (build.id !== expectedId || build.stagedId !== `vdb-${build.projectId}-${build.packageId}-${build.id}`) throw new Error("Durable build identity differs");
  const registration = await readJson(path.join(engine.root, "projects", build.projectId + ".json"));
  const pkg = registration.config.packages.find(p => p.id === build.packageId);
  if (registration.config.id !== build.projectId || registration.config.gameId !== build.gameId || !pkg) throw new Error("Build registration changed or is missing");
  const context = engine.adapter.context(build.gameId, undefined, true);
  const mod = context.mods[build.stagedId], attributes = mod?.attributes;
  if (!mod || mod.state !== "installed" || mod.installationPath !== build.stagedId || (mod.type || "") !== (pkg.modType || "")
      || attributes?.vdbBuildId !== build.id || attributes.vdbProjectId !== build.projectId
      || attributes.vdbPackageId !== build.packageId || attributes.version !== build.version) throw new Error("Registered staged identity changed or is missing");
  const stagePath = inside(context.stagingRoot, build.stagedId);
  await noLinks(stagePath);
  if (differences(build.files, await inventory(stagePath)).length) throw new Error("Staged payload has different bytes; intake retained");
  return { stagePath, registration: fingerprint({ installationPath: mod.installationPath, type: mod.type || "",
    buildId: attributes.vdbBuildId, projectId: attributes.vdbProjectId, packageId: attributes.vdbPackageId, version: attributes.version }) };
}

async function references(engine, build, requireTerminal = false) {
  const result = [];
  const snapshot = engine.cleanupReferenceState ||= await referenceState(engine);
  const requestNames = new Set(snapshot.requests.keys());
  for (const [name, request] of snapshot.requests) {
    const selections = request.payload?.builds || (request.payload?.buildId ? [request.payload] : []);
    const selected = selections.filter(item => item.buildId === build.id);
    if (!selected.length) continue;
    const submittedAt = Date.parse(request.createdAt);
    if (!Number.isFinite(submittedAt)) throw new Error("Unverifiable artifact request timestamp");
    require("../protocol/queue").validateRequest(request, submittedAt);
    if (name !== request.id + ".json" || request.projectId !== build.projectId) throw new Error("Ambiguous artifact request identity");
    for (const item of selected) {
      if ((item.packageId || request.packageId) !== build.packageId) throw new Error("Artifact package reference differs");
      if (["stage", "finish"].includes(request.operation) && (request.configHash !== build.configHash
          || item.version !== build.version || fingerprint(item.files) !== fingerprint(build.files)
          || item.contentHash !== fingerprint(build.files))) throw new Error("Artifact selection manifest differs");
    }
    const receipt = snapshot.receipts.get(name);
    if (requireTerminal && (!receipt || receipt.status === "pending")) throw new Error(`Unfinished operation still needs intake: ${request.id}`);
    if (receipt && (receipt.requestHash !== fingerprint(request)
        || !["completed", "pending", "cancelled", "expired", "superseded"].includes(receipt.status))) throw new Error(`Unresolved operation ${request.id}: ${receipt.status || "unknown"}`);
    if (receipt?.status === "expired" && (receipt.phase || receipt.deploymentStarted || receipt.recovery || receipt.history?.length)) throw new Error(`Expired operation needs recovery review: ${request.id}`);
    result.push({ id: request.id, requestHash: fingerprint(request), receiptHash: receipt ? fingerprint(receipt) : null });
  }
  const intents = snapshot.intents;
  for (const [key, requestId] of Object.entries(intents?.packages || {})) {
    const scope = JSON.parse(key);
    if (scope[0] === build.projectId && scope[2] === build.packageId && !requestNames.has(requestId + ".json")) throw new Error("Unpublished intent needs review before cleanup");
  }
  try {
    await fs.lstat(path.join(engine.root, "artifacts", build.id + ".preparing"));
    throw new Error("Interrupted preparation needs review before cleanup");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  for (const [name, receipt] of snapshot.receipts) {
    if (!JSON.stringify(receipt).includes(build.id)) continue;
    if (!requestNames.has(name)) throw new Error(`Orphan recovery receipt needs review: ${name}`);
    const request = snapshot.requests.get(name);
    if (receipt.requestHash !== fingerprint(request)) throw new Error(`Recovery receipt identity differs: ${name}`);
    // Cleanup's own progress is handled by its exact retirement journal. Other
    // receipts can name this build indirectly (previousEnabled, conflict rules,
    // or recovery checkpoints), even when their selected build was different.
    if (["plan-artifact-cleanup", "apply-artifact-cleanup"].includes(request.operation)) continue;
    if (!["completed", "pending", "cancelled", "expired", "superseded"].includes(receipt.status)
        || requireTerminal && receipt.status === "pending"
        || receipt.status === "expired" && (receipt.phase || receipt.deploymentStarted || receipt.recovery || receipt.history?.length)) {
      throw new Error(`Recovery reference needs review: ${name} (${receipt.status || "unknown"})`);
    }
    if (!result.some(item => item.id === request.id)) result.push({ id: request.id, requestHash: fingerprint(request), receiptHash: fingerprint(receipt) });
  }
  if (!result.length) throw new Error("No request identifies this historical artifact");
  return result;
}

async function referenceState(engine) {
  const result = { requests: new Map(), receipts: new Map() };
  for (const directory of ["requests", "receipts"]) {
    for (const name of await names(path.join(engine.root, directory))) {
      if (name.endsWith(".json")) result[directory].set(name, await readJson(path.join(engine.root, directory, name)));
    }
  }
  result.intents = await optional(path.join(engine.root, "intents", "latest.json"));
  return result;
}

// Caller owns consumer. Producers take prepare -> submit, including publication.
async function exclusive(engine, action) {
  return lock(path.join(engine.root, "prepare"), () => lock(path.join(engine.root, "submit"), async () => {
    // These locks freeze cooperating producers/consumers for the batch. Read the
    // small histories once, not once per multi-gigabyte artifact.
    delete engine.cleanupReferenceState;
    try { return await action(); } finally { delete engine.cleanupReferenceState; }
  }));
}

async function inspect(engine, id, discardUnused = false) {
  if (!BUILD.test(id || "")) throw new Error("Invalid artifact build ID");
  const { build, recordHash, corroboration } = await require("./artifact-retirement").loadIdentity(engine, id);
  if (build.id !== id) throw new Error("Build filename identity differs");
  let stage, disposition = "redundant-stage";
  try {
    if (!recordHash) throw new Error("No durable staged build record");
    stage = await verifyStage(engine, build);
  } catch (error) {
    if (!discardUnused) throw error;
    stage = await require("./artifact-retirement").verify(engine, build);
    disposition = "unused-intake";
  }
  const refs = await references(engine, build, disposition === "unused-intake");
  const artifact = inside(path.join(engine.root, "artifacts"), id);
  const entries = await members(artifact);
  const files = entries.filter(item => !item.directory).map(({ path: name, size, sha256 }) => ({ path: name, size, sha256 }));
  if (differences(build.files, files).length) throw new Error("Artifact contents differ from durable build");
  return { buildId: id, projectId: build.projectId, disposition, recordHash,
    corroborationHash: corroboration ? fingerprint(corroboration) : null, buildHash: fingerprint(build), references: refs, stage,
    entries, bytes: files.reduce((sum, item) => sum + item.size, 0) };
}

async function schedule(engine, build) {
  const artifact = path.join(engine.root, "artifacts", build.id);
  let stat;
  try { stat = await fs.lstat(artifact); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  const file = path.join(engine.root, "artifact-cleanup", "pending", build.id + ".json");
  const ticket = { buildId: build.id, artifactIdentity: identity(stat), expectedBytes: build.files.reduce((sum, item) => sum + item.size, 0) };
  const previous = await optional(file);
  if (!previous || fingerprint(previous.artifactIdentity) !== fingerprint(ticket.artifactIdentity)) await atomicJson(file, ticket);
}

async function remove(engine, selection, journalId = crypto.randomUUID(), verified = false) {
  if (!/^[a-f0-9-]{36}$/.test(journalId) || !BUILD.test(selection?.buildId || "")) throw new Error("Invalid cleanup journal identity");
  const directory = path.join(engine.root, "artifact-cleanup", "runs");
  const file = path.join(directory, journalId + ".json");
  let journal = await optional(file);
  const starting = !journal;
  const artifactRoot = path.join(engine.root, "artifacts");
  if (!journal) {
    if (!verified && fingerprint(await inspect(engine, selection.buildId, selection.disposition === "unused-intake")) !== fingerprint(selection)) throw new Error("Cleanup selection changed; make a new preview");
    journal = { id: journalId, state: "prepared", selection,
      retiringName: selection.buildId + ".retiring-" + journalId, removedBytes: 0 };
    await atomicJson(file, journal);
  }
  if (journal.state === "completed") return journal;
  if (journal.id !== journalId || fingerprint(journal.selection) !== fingerprint(selection)
      || journal.retiringName !== selection.buildId + ".retiring-" + journalId) throw new Error("Cleanup journal identity differs");
  const { build, recordHash, corroboration } = await require("./artifact-retirement").loadIdentity(engine, selection.buildId);
  if (recordHash !== selection.recordHash || (corroboration ? fingerprint(corroboration) : null) !== selection.corroborationHash
      || fingerprint(build) !== selection.buildHash) throw new Error("Cleanup build record changed");
  // A large batch's earlier inspection is not the final boundary: Vortex UI or
  // external editors can change a retained stage while intake is being hashed.
  // Recheck the preserving copy/absence proof for each retirement immediately
  // before its rename, even when the complete preview was already validated.
  await references(engine, build, selection.disposition === "unused-intake");
  const stage = selection.disposition === "unused-intake" ? await require("./artifact-retirement").verify(engine, build) : await verifyStage(engine, build);
  if (fingerprint(stage) !== fingerprint(selection.stage)) throw new Error("Cleanup staged registration changed");
  const retired = inside(artifactRoot, journal.retiringName);
  await noLinks(artifactRoot);
  if (journal.state === "prepared") {
    let renamed = false;
    try { await fs.lstat(retired); renamed = true; } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (!renamed) {
      const source = inside(artifactRoot, selection.buildId);
      const metadata = selection.entries.map(({ sha256, ...item }) => item);
      if (fingerprint(await members(source, false)) !== fingerprint(metadata)) throw new Error("Artifact changed before retirement");
      await fs.rename(source, retired);
    }
    journal.state = "deleting";
    await atomicJson(file, journal);
  }
  let exists = true;
  try { await fs.lstat(retired); } catch (error) { if (error.code !== "ENOENT") throw error; exists = false; }
  const remaining = exists ? await members(retired, !starting) : [];
  const expected = new Map(selection.entries.map(item => [item.path, item]));
  for (const item of remaining) {
    const original = expected.get(item.path);
    const comparison = starting && original ? (({ sha256, ...rest }) => rest)(original) : original;
    if (fingerprint(item) !== fingerprint(comparison)) throw new Error("Retired artifact changed; deletion stopped");
  }
  // All remaining members have been checked before any unlink. Never use recursive
  // removal: an unexpected file, locked file, or replaced directory stops the run.
  for (const item of [...remaining].sort((a, b) => b.path.split("/").length - a.path.split("/").length || b.path.length - a.path.length)) {
    const target = item.path ? inside(retired, item.path) : retired;
    await noLinks(target);
    const stat = await fs.lstat(target);
    if (fingerprint(identity(stat)) !== fingerprint(item.identity) || stat.isDirectory() !== item.directory
        || !item.directory && (stat.nlink !== 1 || stat.size !== item.size || stat.mtimeMs !== item.modifiedMs)) throw new Error("Artifact member changed during deletion");
    if (item.directory) await fs.rmdir(target); else await fs.unlink(target);
  }
  journal.state = "completed";
  journal.removedBytes = selection.bytes;
  journal.completedAt = new Date().toISOString();
  await atomicJson(file, journal);
  return journal;
}

async function inspectRecovery(engine, journalId) {
  if (!/^[a-f0-9-]{36}$/.test(journalId)) throw new Error("Invalid cleanup journal ID");
  const journal = await readJson(path.join(engine.root, "artifact-cleanup", "runs", journalId + ".json"));
  const selection = journal.selection;
  if (journal.id !== journalId || !BUILD.test(selection?.buildId || "")
      || !["prepared", "deleting"].includes(journal.state)
      || journal.retiringName !== selection.buildId + ".retiring-" + journalId) throw new Error("Invalid cleanup recovery identity");
  const { build, recordHash, corroboration } = await require("./artifact-retirement").loadIdentity(engine, selection.buildId);
  if (recordHash !== selection.recordHash || (corroboration ? fingerprint(corroboration) : null) !== selection.corroborationHash
      || fingerprint(build) !== selection.buildHash) throw new Error("Recovery build record changed");
  const refs = await references(engine, build, selection.disposition === "unused-intake");
  const stage = selection.disposition === "unused-intake" ? await require("./artifact-retirement").verify(engine, build) : await verifyStage(engine, build);
  if (fingerprint(stage) !== fingerprint(selection.stage)) throw new Error("Recovery stage changed");
  let target = inside(path.join(engine.root, "artifacts"), journal.retiringName), exists = true;
  try { await fs.lstat(target); } catch (error) { if (error.code !== "ENOENT") throw error; exists = false; }
  if (!exists && journal.state === "prepared") {
    target = inside(path.join(engine.root, "artifacts"), selection.buildId);
    await fs.lstat(target);
    exists = true;
  }
  const entries = exists ? await members(target) : [];
  const expected = new Map(selection.entries.map(item => [item.path, item]));
  for (const item of entries) if (fingerprint(item) !== fingerprint(expected.get(item.path))) throw new Error("Recovery artifact changed");
  return { buildId: selection.buildId, projectId: selection.projectId, recovery: { journalId, journalHash: fingerprint(journal) },
    entries, references: refs, stage, bytes: entries.reduce((sum, item) => sum + (item.size || 0), 0) };
}

async function plan(engine, projectId, ids, discardUnused = false) {
  if (typeof discardUnused !== "boolean") throw new Error("Invalid unused intake choice");
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length
      || ids.some(id => !BUILD.test(id))) throw new Error("Select 1-100 distinct artifact build IDs");
  return exclusive(engine, async () => {
    const eligible = [], held = [];
    const recoveryIds = new Map();
    for (const name of await names(path.join(engine.root, "artifact-cleanup", "runs"))) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
      const journal = await readJson(path.join(engine.root, "artifact-cleanup", "runs", name));
      if (!["prepared", "deleting"].includes(journal.state) || !ids.includes(journal.selection?.buildId)) continue;
      const id = journal.selection.buildId;
      recoveryIds.set(id, [...(recoveryIds.get(id) || []), name.slice(0, -5)]);
    }
    for (const id of ids) {
      for (const journalId of recoveryIds.get(id) || []) {
        try {
          const item = await inspectRecovery(engine, journalId);
          if (item.projectId !== projectId) throw new Error("Recovery belongs to another project");
          eligible.push(item);
        } catch (error) { held.push({ buildId: id, journalId, reason: error.message }); }
      }
      try {
        if (recoveryIds.has(id)) {
          let current;
          try { current = identity(await fs.lstat(inside(path.join(engine.root, "artifacts"), id))); }
          catch (error) { if (error.code === "ENOENT") continue; throw error; }
          // A prepared journal still owns this directory until its rename. Do not
          // also select it as an unrelated new intake copy.
          if (eligible.some(item => item.buildId === id && item.recovery
              && item.entries[0]?.identity && fingerprint(item.entries[0].identity)
                === fingerprint(current))) continue;
        }
        const item = await inspect(engine, id, discardUnused);
        if (item.projectId !== projectId) throw new Error("Artifact belongs to another project");
        eligible.push(item);
      } catch (error) { held.push({ buildId: id, reason: error.message }); }
    }
    return { bridgeRoot: path.resolve(engine.root), projectId, discardUnused, eligible, held,
      eligibleBytes: eligible.reduce((sum, item) => sum + item.bytes, 0) };
  });
}

async function apply(engine, request) {
  const previous = await readJson(path.join(engine.root, "receipts", request.payload.planId + ".json"));
  const preview = previous.result;
  if (previous.status !== "completed" || previous.operation !== "plan-artifact-cleanup"
      || previous.projectId !== request.projectId || preview?.projectId !== request.projectId
      || preview.bridgeRoot !== path.resolve(engine.root) || fingerprint(preview) !== request.payload.planHash) throw new Error("Select the exact completed artifact cleanup preview");
  return exclusive(engine, async () => {
    // Validate the complete reviewed selection before the first destructive action.
    for (const item of preview.eligible) {
      const fresh = item.recovery ? await inspectRecovery(engine, item.recovery.journalId) : await inspect(engine, item.buildId, preview.discardUnused);
      if (fingerprint(fresh) !== fingerprint(item)) throw new Error("Cleanup preview changed; no new deletion was started");
    }
    const completed = [];
    for (const item of preview.eligible) {
      const journal = item.recovery ? await readJson(path.join(engine.root, "artifact-cleanup", "runs", item.recovery.journalId + ".json")) : undefined;
      const result = await remove(engine, journal?.selection || item, journal?.id, !journal);
      completed.push({ buildId: item.buildId, bytes: item.bytes, journalId: result.id });
    }
    return { completed, reclaimedBytes: completed.reduce((sum, item) => sum + item.bytes, 0), held: preview.held };
  });
}

async function automatic(engine) {
  return exclusive(engine, async () => {
    const directory = path.join(engine.root, "artifact-cleanup");
    // Only this release's explicit tickets/runs are catch-up work, never the
    // historical artifact directory. One candidate per tick bounds disk work.
    for (const name of await names(path.join(directory, "runs"))) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
      let journal;
      try { journal = await readJson(path.join(directory, "runs", name)); }
      catch (error) { engine.cleanupError = `Cleanup journal ${name}: ${error.message}`; continue; }
      if (journal.held || !["prepared", "deleting"].includes(journal.state)) continue;
      try {
        const result = await remove(engine, journal.selection, journal.id);
        return { state: "reclaimed", buildId: journal.selection.buildId, reclaimedBytes: result.removedBytes };
      } catch (error) {
        await atomicJson(path.join(directory, "runs", name), { ...journal, held: true, reason: error.message });
        return { state: "held", buildId: journal.selection.buildId, expectedHeldBytes: journal.selection.bytes, reason: error.message };
      }
    }
    for (const name of await names(path.join(directory, "pending"))) {
      if (!/^[a-f0-9]{24}\.json$/.test(name)) continue;
      const file = path.join(directory, "pending", name);
      let ticket;
      try { ticket = await readJson(file); }
      catch (error) { engine.cleanupError = `Cleanup ticket ${name}: ${error.message}`; continue; }
      if (name !== ticket.buildId + ".json") { engine.cleanupError = `Cleanup ticket identity differs: ${name}`; continue; }
      if (ticket.held) continue;
      try {
        const artifact = inside(path.join(engine.root, "artifacts"), ticket.buildId);
        let stat;
        try { stat = await fs.lstat(artifact); } catch (error) { if (error.code !== "ENOENT") throw error; }
        if (!stat) { await fs.unlink(file); continue; }
        if (fingerprint(identity(stat)) !== fingerprint(ticket.artifactIdentity)) throw new Error("Prepared artifact was replaced; review cleanup again");
        const selection = await inspect(engine, ticket.buildId);
        const result = await remove(engine, selection, undefined, true);
        await fs.unlink(file);
        return { state: "reclaimed", buildId: ticket.buildId, reclaimedBytes: result.removedBytes };
      } catch (error) {
        await atomicJson(file, { ...ticket, held: true, reason: error.message });
        return { state: "held", buildId: ticket.buildId, expectedHeldBytes: ticket.expectedBytes, reason: error.message };
      }
    }
  });
}

module.exports = { CAPABILITY, verifyStage, schedule, inspect, plan, apply, automatic };
