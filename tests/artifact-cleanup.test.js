"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { fixture } = require("./fixtures/finish-fixture");
const client = require("../src/client/client");
const cleanup = require("../src/extension/artifact-cleanup");
const { Engine } = require("../src/extension/engine");
const { receipt } = require("../src/protocol/queue");
const { readJson, atomicJson, fingerprint } = require("../src/protocol/files");

async function staged(t, auto = true) {
  const f = await fixture(t);
  const input = await f.selection();
  const queued = await client.finish(f.bridge, "demo", [input], undefined, true);
  if (auto) await f.engine.tick();
  else await f.engine.process(path.join(f.bridge, "requests", queued.id + ".json"));
  assert.equal((await receipt(f.bridge, queued.id)).status, "completed");
  return { ...f, input, queued, artifact: path.join(f.bridge, "artifacts", queued.buildId),
    record: await readJson(path.join(f.bridge, "builds", queued.buildId + ".json")) };
}

test("successful staging removes intake and preserves rollback, source, and version reservations", async t => {
  const f = await staged(t);
  await assert.rejects(fs.access(f.artifact), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(f.input.artifact, "one.bin"), "utf8"), "1.0.1");
  await fs.access(path.join(f.staging, f.record.stagedId, "one.bin"));
  await fs.access(path.join(f.bridge, "prepared-versions.json"));
  const rollback = await client.submit(f.bridge, "demo", "one", "deploy", { buildId: f.queued.buildId, profileId: "p1", rollback: true });
  await new Engine(f.bridge, f.adapter).tick();
  assert.equal((await receipt(f.bridge, rollback.id)).result.verification.deployed, "verified");
  assert.equal(f.deployments(), 1);
  await fs.writeFile(path.join(f.input.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [f.input], undefined, true), /version/i);
});

test("all-profile finish resumes after cleanup and restart without enabling absent profiles", async t => {
  const f = await fixture(t);
  f.state.persistent.profiles.p2 = { id: "p2", gameId: "game", modState: { "old-one": { enabled: true } } };
  f.state.persistent.profiles.p3 = { id: "p3", gameId: "game", modState: {} };
  const queued = await client.finish(f.bridge, "demo", [await f.selection()]);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, queued.id)).status, "pending");
  await assert.rejects(fs.access(path.join(f.bridge, "artifacts", queued.buildId)), { code: "ENOENT" });
  f.active("game", f.state.persistent.profiles.p2);
  await new Engine(f.bridge, f.adapter).tick();
  assert.equal((await receipt(f.bridge, queued.id)).status, "completed");
  assert.deepEqual(f.state.persistent.profiles.p3.modState, {});
  assert.equal(f.deployments(), 2);
});

test("legacy stage retry uses the registered copy and still performs requested activation", async t => {
  const f = await staged(t);
  Object.assign(f.state.persistent.mods.game["old-one"].attributes, { vdbProjectId: "demo", vdbPackageId: "one" });
  const queued = await client.stage(f.bridge, "demo", "one", f.input.artifact, f.input.version, "p1");
  // This is the state after a cooperating cleanup while a legacy caller was
  // between preparation and enqueue. The retained stage is the retry source.
  await fs.rm(f.artifact, { recursive: true });
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, queued.id)).status, "completed");
  assert.equal(f.deployments(), 1);
});

test("missing or drifting registered stages fail reuse even if intake is recreated", async t => {
  const f = await staged(t);
  await fs.writeFile(path.join(f.staging, f.record.stagedId, "one.bin"), "drift");
  const retry = await client.finish(f.bridge, "demo", [f.input], undefined, true);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, retry.id)).status, "failed");
  await fs.access(f.artifact);
  assert.equal(f.deployments(), 0);
});

test("manual preview holds failed references and missing build records", async t => {
  const f = await staged(t, false);
  const file = path.join(f.bridge, "receipts", f.queued.id + ".json");
  const completed = await readJson(file);
  await atomicJson(file, { ...completed, status: "interrupted" });
  const preview = await cleanup.plan(f.engine, "demo", [f.queued.buildId, "0".repeat(24)]);
  assert.equal(preview.eligible.length, 0);
  assert.match(preview.held[0].reason, /Unresolved operation/);
  await fs.access(f.artifact);
});

test("manual apply rechecks the complete selection before deleting", async t => {
  const f = await staged(t, false);
  const queued = await client.submit(f.bridge, "demo", "one", "plan-artifact-cleanup", { buildIds: [f.queued.buildId] });
  await f.engine.process(path.join(f.bridge, "requests", queued.id + ".json"));
  const preview = (await receipt(f.bridge, queued.id)).result;
  assert.equal(preview.eligible.length, 1);
  await fs.writeFile(path.join(f.artifact, "extra.bin"), "unexpected");
  await assert.rejects(cleanup.apply(f.engine, { projectId: "demo", payload: { planId: queued.id, planHash: fingerprint(preview) } }), /differ|changed/);
  await fs.access(path.join(f.artifact, "one.bin"));
});

test("artifact hardlinks are held while legitimate staged hardlinks are allowed", async t => {
  const f = await staged(t, false);
  const linked = path.join(f.root, "linked.bin");
  await fs.link(path.join(f.artifact, "one.bin"), linked);
  assert.match((await cleanup.plan(f.engine, "demo", [f.queued.buildId])).held[0].reason, /link/);
  await fs.unlink(linked);
  await fs.link(path.join(f.staging, f.record.stagedId, "one.bin"), linked);
  assert.equal((await cleanup.plan(f.engine, "demo", [f.queued.buildId])).eligible.length, 1);
});

test("cleanup failure preserves successful operation and reports the retained copy", async t => {
  const f = await staged(t, false);
  await fs.writeFile(path.join(f.artifact, "extra.bin"), "unexpected");
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, f.queued.id)).status, "completed");
  const state = await readJson(path.join(f.bridge, "status.json"));
  assert.equal(state.artifactCleanup.state, "held");
  assert.match(state.artifactCleanup.reason, /differ/);
});

test("interrupted removal resumes only its retired tree and never a recreated intake directory", async t => {
  const f = await staged(t, false);
  const unlink = fs.unlink;
  fs.unlink = async file => {
    if (String(file).includes(".retiring-") && String(file).endsWith("one.bin")) {
      const error = new Error("Fixture file is locked"); error.code = "EPERM"; throw error;
    }
    return unlink(file);
  };
  try {
    await f.engine.tick();
    // A persistent failure is held rather than retried on every poll.
    await f.engine.tick();
  } finally { fs.unlink = unlink; }
  const journals = await fs.readdir(path.join(f.bridge, "artifact-cleanup", "runs"));
  const journal = await readJson(path.join(f.bridge, "artifact-cleanup", "runs", journals[0]));
  assert.equal(journal.state, "deleting");
  assert.equal(journal.held, true);
  await fs.cp(f.input.artifact, f.artifact, { recursive: true });
  const replacementIdentity = (await fs.stat(f.artifact)).ino;
  const previewRequest = await client.submit(f.bridge, "demo", "one", "plan-artifact-cleanup", { buildIds: [f.queued.buildId] });
  await f.engine.process(path.join(f.bridge, "requests", previewRequest.id + ".json"));
  const preview = (await receipt(f.bridge, previewRequest.id)).result;
  assert.equal(preview.eligible.length, 2, "recovery and newly recreated intake are distinct reviewed entries");
  // Resume only the original automatic run. Its old identity cannot include the
  // freshly prepared directory at the canonical build path.
  await atomicJson(path.join(f.bridge, "artifact-cleanup", "runs", journals[0]), { ...journal, held: false });
  const result = await cleanup.automatic(new Engine(f.bridge, f.adapter));
  assert.equal(result.state, "reclaimed");
  assert.equal((await fs.stat(f.artifact)).ino, replacementIdentity);
  assert.equal(f.deployments(), 0);
  await assert.rejects(fs.access(path.join(f.bridge, "artifacts", journal.retiringName)), { code: "ENOENT" });
});

test("an explicit cleanup preview can resume a held partial removal", async t => {
  const f = await staged(t, false);
  const unlink = fs.unlink;
  fs.unlink = async file => {
    if (String(file).includes(".retiring-") && String(file).endsWith("one.bin")) throw new Error("Fixture locked file");
    return unlink(file);
  };
  try { await f.engine.tick(); await f.engine.tick(); } finally { fs.unlink = unlink; }
  const queued = await client.submit(f.bridge, "demo", "one", "plan-artifact-cleanup", { buildIds: [f.queued.buildId] });
  await f.engine.process(path.join(f.bridge, "requests", queued.id + ".json"));
  const preview = (await receipt(f.bridge, queued.id)).result;
  assert.equal(preview.eligible.length, 1);
  assert.ok(preview.eligible[0].recovery);
  const applied = await cleanup.apply(f.engine, { projectId: "demo", payload: { planId: queued.id, planHash: fingerprint(preview) } });
  assert.equal(applied.completed.length, 1);
  assert.equal((await fs.readdir(path.join(f.bridge, "artifacts"))).length, 0);
  assert.equal(f.deployments(), 0);
});

test("automatic cleanup does not sweep historical or replaced directories", async t => {
  const f = await staged(t, false);
  const old = path.join(f.bridge, "artifacts", "0".repeat(24));
  await fs.mkdir(old); await fs.writeFile(path.join(old, "historical.bin"), "unclassified");
  await fs.rename(f.artifact, path.join(f.root, "original-intake"));
  await fs.cp(f.input.artifact, f.artifact, { recursive: true });
  await f.engine.tick();
  await fs.access(path.join(old, "historical.bin"));
  await fs.access(path.join(f.artifact, "one.bin"));
  assert.match((await readJson(path.join(f.bridge, "status.json"))).artifactCleanup.reason, /replaced/);
});

test("expired effects, unknown protocols, and orphan recovery records all hold intake", async t => {
  const f = await staged(t, false);
  const requestPath = path.join(f.bridge, "requests", f.queued.id + ".json");
  const receiptPath = path.join(f.bridge, "receipts", f.queued.id + ".json");
  const request = await readJson(requestPath), result = await readJson(receiptPath);
  await atomicJson(receiptPath, { ...result, status: "expired", phase: "deploying", deploymentStarted: true });
  assert.match((await cleanup.plan(f.engine, "demo", [f.queued.buildId])).held[0].reason, /recovery review/);
  await atomicJson(receiptPath, result);
  await atomicJson(requestPath, { ...request, protocolVersion: 99 });
  assert.match((await cleanup.plan(f.engine, "demo", [f.queued.buildId])).held[0].reason, /Unsupported/);
  await atomicJson(requestPath, request);
  await atomicJson(path.join(f.bridge, "receipts", require("node:crypto").randomUUID() + ".json"), { status: "interrupted", buildId: f.queued.buildId });
  assert.match((await cleanup.plan(f.engine, "demo", [f.queued.buildId])).held[0].reason, /Orphan recovery/);
});

test("stage reuse rejects modified durable and registered identities", async t => {
  for (const field of ["id", "projectId", "packageId", "gameId", "configHash", "stagedId", "version"]) {
    await t.test(field, async t => {
      const f = await staged(t);
      const recordPath = path.join(f.bridge, "builds", f.queued.buildId + ".json");
      await atomicJson(recordPath, { ...f.record, [field]: field === "configHash" ? "0".repeat(64) : "changed" });
      const retry = await client.finish(f.bridge, "demo", [f.input], undefined, true);
      await f.engine.tick();
      assert.equal((await receipt(f.bridge, retry.id)).status, "failed");
      await fs.access(f.artifact);
    });
  }
});

test("preparation holds its lock through request publication while cleanup waits", async t => {
  const f = await staged(t, false);
  let entered, release;
  const publishing = new Promise(resolve => { entered = resolve; });
  const proceed = new Promise(resolve => { release = resolve; });
  const rename = fs.rename;
  fs.rename = async (source, destination) => {
    if (String(destination).startsWith(path.join(f.bridge, "requests") + path.sep)) {
      entered(); await proceed;
    }
    return rename(source, destination);
  };
  try {
    const producer = client.finish(f.bridge, "demo", [f.input], undefined, true);
    await publishing;
    await fs.access(path.join(f.bridge, "prepare", "operation.lock", "owner.json"));
    const consumer = cleanup.automatic(f.engine).catch(error => ({ error }));
    release();
    const submitted = await producer;
    await fs.access(path.join(f.bridge, "requests", submitted.id + ".json"));
    const result = await consumer;
    if (result.error) {
      assert.ok(["VDB_LOCK_BUSY", "VDB_LOCK_UNVERIFIED"].includes(result.error.code),
        "Cleanup must hold when the producer is live or Windows cannot verify its process identity in time");
      assert.equal((await cleanup.automatic(f.engine)).state, "reclaimed");
    } else assert.equal(result.state, "reclaimed");
    await f.engine.tick();
    assert.equal((await receipt(f.bridge, submitted.id)).status, "completed");
  } finally { release(); fs.rename = rename; }
});

test("retained protocol-2 waiting finish resumes without intake after restart", async t => {
  const f = await fixture(t);
  f.running([{ Name: "game.exe", ExecutablePath: path.join(f.live, "game.exe") }]);
  const queued = await client.finish(f.bridge, "demo", [await f.selection()], "p1");
  const file = path.join(f.bridge, "requests", queued.id + ".json");
  const request = await readJson(file);
  request.protocolVersion = 2;
  delete request.payload.profileScope;
  await atomicJson(file, request);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, queued.id)).status, "pending");
  await assert.rejects(fs.access(path.join(f.bridge, "artifacts", queued.buildId)), { code: "ENOENT" });
  f.running([]);
  await new Engine(f.bridge, f.adapter).tick();
  assert.equal((await receipt(f.bridge, queued.id)).status, "completed");
  assert.equal(f.deployments(), 1);
});

test("apply rechecks stage bytes and retired profile absence at each removal boundary", async t => {
  for (const retired of [false, true]) await t.test(retired ? "retired profile claim" : "stage drift", async t => {
    const f = await staged(t, false);
    if (retired) {
      await fs.rm(path.join(f.staging, f.record.stagedId), { recursive: true });
      delete f.state.persistent.mods.game[f.record.stagedId];
      f.adapter.artifactRetirementState = () => ({ instanceId: "fixture", gameRoot: f.live,
        stagingRoot: f.staging, roots: { "": f.live }, allMods: f.state.persistent.mods,
        profiles: f.state.persistent.profiles });
    }
    const queued = await client.submit(f.bridge, "demo", "one", "plan-artifact-cleanup",
      { buildIds: [f.queued.buildId], discardUnused: retired });
    await f.engine.process(path.join(f.bridge, "requests", queued.id + ".json"));
    const preview = (await receipt(f.bridge, queued.id)).result;
    assert.equal(preview.eligible.length, 1);
    const rename = fs.rename;
    let changed = false;
    fs.rename = async (source, destination) => {
      if (!changed && String(destination).startsWith(path.join(f.bridge, "artifact-cleanup", "runs") + path.sep)) {
        changed = true;
        if (retired) f.profile.modState[f.record.stagedId] = { enabled: false };
        else await fs.writeFile(path.join(f.staging, f.record.stagedId, "one.bin"), "changed after batch validation");
      }
      return rename(source, destination);
    };
    try {
      await assert.rejects(cleanup.apply(f.engine, { projectId: "demo", payload: { planId: queued.id, planHash: fingerprint(preview) } }),
        retired ? /profile still retains/ : /different bytes/);
    } finally { fs.rename = rename; }
    assert.ok(changed);
    await fs.access(path.join(f.artifact, "one.bin"));
    assert.equal(f.deployments(), 0);
  });
});
