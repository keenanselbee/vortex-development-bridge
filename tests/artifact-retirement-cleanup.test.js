"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { fixture } = require("./fixtures/finish-fixture");
const client = require("../src/client/client");
const { cancel } = require("../src/protocol/intents");
const { receipt } = require("../src/protocol/queue");
const { atomicJson, fingerprint, inventory, readJson } = require("../src/protocol/files");

async function unusedFixture(t) {
  let cleanup, passed = false;
  const f = await fixture({ after: action => { cleanup = action; } });
  t.after(async () => {
    if (!passed) { t.diagnostic(`Retained failed unused-cleanup fixture: ${f.root}`); return; }
    assert.equal(path.dirname(path.resolve(f.root)), path.resolve(".codex-temp/tests"));
    async function ordinary(directory) {
      assert.equal((await fs.lstat(directory)).isSymbolicLink(), false);
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false);
        if (entry.isDirectory()) await ordinary(path.join(directory, entry.name));
      }
    }
    await ordinary(f.root); await cleanup();
  });
  f.adapter.artifactRetirementState = () => ({ instanceId: "unused-cleanup-fixture", gameRoot: f.live,
    stagingRoot: f.staging, roots: { "": f.live }, allMods: f.state.persistent.mods,
    profiles: f.state.persistent.profiles });
  async function process(queued) {
    await f.engine.process(path.join(f.bridge, "requests", queued.id + ".json"));
    return receipt(f.bridge, queued.id);
  }
  async function preview(id) {
    return process(await client.submit(f.bridge, "demo", "one", "plan-artifact-cleanup",
      { buildIds: [id], discardUnused: true }));
  }
  async function apply(plan) {
    return process(await client.submit(f.bridge, "demo", "one", "apply-artifact-cleanup",
      { planId: plan.id, planHash: fingerprint(plan.result) }));
  }
  async function prepare(version = "1.0.1") {
    const input = await f.selection("one", version);
    const queued = await client.finish(f.bridge, "demo", [input], undefined, true);
    return { input, queued, artifact: path.join(f.bridge, "artifacts", queued.buildId),
      stagedId: `vdb-demo-one-${queued.buildId}` };
  }
  async function retireStage(build) {
    assert.equal(path.dirname(path.resolve(f.staging, build.stagedId)), f.staging);
    assert.equal((await fs.lstat(path.join(f.staging, build.stagedId))).isSymbolicLink(), false);
    await fs.rm(path.join(f.staging, build.stagedId), { recursive: true });
    delete f.state.persistent.mods.game[build.stagedId];
  }
  return { ...f, process, preview, apply, prepare, retireStage, done: () => { passed = true; } };
}

test("explicit unused cleanup deletes only exact intake and preserves identities, sources, profiles, and unrelated staging", async t => {
  const f = await unusedFixture(t), build = await f.prepare();
  assert.equal((await f.process(build.queued)).status, "completed");
  await f.retireStage(build);
  await fs.writeFile(path.join(f.staging, "old-one", "preserved.bin"), "retained rollback");
  await fs.writeFile(path.join(f.live, "preserved.bin"), "live output");
  const unrelated = path.join(f.bridge, "artifacts", "0".repeat(24));
  await fs.mkdir(unrelated); await fs.writeFile(path.join(unrelated, "unclassified.bin"), "keep");
  const metadataPaths = ["projects/demo.json", "prepared-versions.json", "intents/latest.json",
    `builds/${build.queued.buildId}.json`, `requests/${build.queued.id}.json`, `receipts/${build.queued.id}.json`];
  const metadata = await Promise.all(metadataPaths.map(name => fs.readFile(path.join(f.bridge, name), "utf8")));
  const state = structuredClone(f.state), source = await inventory(build.input.artifact);
  const staging = await inventory(f.staging), live = await inventory(f.live);
  const plan = await f.preview(build.queued.buildId);
  assert.equal(plan.status, "completed"); assert.deepEqual(plan.result.held, []);
  assert.equal(plan.result.eligible[0].disposition, "unused-intake");
  const applied = await f.apply(plan);
  assert.equal(applied.status, "completed");
  assert.equal(applied.result.reclaimedBytes, source.reduce((sum, file) => sum + file.size, 0));
  await assert.rejects(fs.access(build.artifact), { code: "ENOENT" });
  assert.deepEqual(await Promise.all(metadataPaths.map(name => fs.readFile(path.join(f.bridge, name), "utf8"))), metadata);
  assert.deepEqual(f.state, state); assert.deepEqual(await inventory(build.input.artifact), source);
  assert.deepEqual(await inventory(f.staging), staging); assert.deepEqual(await inventory(f.live), live);
  assert.equal(await fs.readFile(path.join(unrelated, "unclassified.bin"), "utf8"), "keep");
  assert.equal(f.deployments(), 0); f.done();
});

test("cancelled and superseded never-staged intake reconstructs from requests without creating durable build records", async t => {
  for (const status of ["cancelled", "superseded"]) await t.test(status, async t => {
    const f = await unusedFixture(t), build = await f.prepare();
    let newer;
    if (status === "cancelled") await cancel(f.bridge, build.queued.id);
    else {
      newer = await f.prepare("1.0.2");
      assert.equal((await f.process(build.queued)).status, "superseded");
    }
    const record = path.join(f.bridge, "builds", build.queued.buildId + ".json");
    await assert.rejects(fs.access(record), { code: "ENOENT" });
    const plan = await f.preview(build.queued.buildId);
    assert.deepEqual(plan.result.held, []); assert.equal(plan.result.eligible.length, 1);
    assert.equal(plan.result.eligible[0].recordHash, null);
    assert.equal(plan.result.eligible[0].disposition, "unused-intake");
    const applied = await f.apply(plan);
    assert.equal(applied.status, "completed"); await assert.rejects(fs.access(build.artifact), { code: "ENOENT" });
    await assert.rejects(fs.access(record), { code: "ENOENT" });
    assert.equal((await receipt(f.bridge, build.queued.id)).status, status);
    if (newer) await fs.access(path.join(newer.artifact, "one.bin"));
    assert.equal(f.deployments(), 0); f.done();
  });
});

test("failed and interrupted direct or indirect references hold unused intake without changing recovery evidence", async t => {
  for (const status of ["failed", "interrupted"]) for (const indirect of [false, true]) {
    await t.test(`${status} ${indirect ? "previousEnabled" : "direct"}`, async t => {
      const f = await unusedFixture(t), build = await f.prepare();
      await cancel(f.bridge, build.queued.id);
      const reference = indirect ? await f.prepare("1.0.2") : build;
      const request = await readJson(path.join(f.bridge, "requests", reference.queued.id + ".json"));
      const evidence = { id: request.id, requestHash: fingerprint(request), projectId: "demo", packageId: "one",
        operation: "finish", status, phase: "deploying", deploymentStarted: true,
        ...(indirect ? { selections: [{ target: reference.stagedId, previousEnabled: [build.stagedId] }] } : {}) };
      const evidencePath = path.join(f.bridge, "receipts", request.id + ".json");
      await atomicJson(evidencePath, evidence);
      const before = await inventory(build.artifact), state = structuredClone(f.state);
      const plan = await f.preview(build.queued.buildId);
      assert.equal(plan.status, "completed"); assert.equal(plan.result.eligible.length, 0);
      assert.equal(plan.result.held.length, 1);
      assert.match(plan.result.held[0].reason, indirect ? /Recovery reference/ : /Unresolved operation/);
      assert.equal((await f.apply(plan)).status, "completed");
      assert.deepEqual(await inventory(build.artifact), before);
      assert.deepEqual(await readJson(evidencePath), evidence); assert.deepEqual(f.state, state);
      assert.equal(f.deployments(), 0); f.done();
    });
  }
});

test("partial unused deletion resumes only the journal's remaining members and preserves request and version evidence", async t => {
  const f = await unusedFixture(t), input = await f.selection();
  await fs.writeFile(path.join(input.artifact, "two.bin"), "second payload");
  const queued = await client.finish(f.bridge, "demo", [input], undefined, true);
  await cancel(f.bridge, queued.id);
  const artifact = path.join(f.bridge, "artifacts", queued.buildId);
  const requestPath = path.join(f.bridge, "requests", queued.id + ".json");
  const originalRequest = await fs.readFile(requestPath, "utf8");
  const versionsPath = path.join(f.bridge, "prepared-versions.json");
  const reservations = await fs.readFile(versionsPath, "utf8");
  const state = structuredClone(f.state), plan = await f.preview(queued.buildId);
  assert.equal(plan.result.eligible.length, 1);
  const unlink = fs.unlink;
  fs.unlink = async filename => {
    if (String(filename).includes(".retiring-") && path.basename(filename) === "two.bin") {
      const error = new Error("Fixture second payload is locked"); error.code = "EPERM"; throw error;
    }
    return unlink(filename);
  };
  let failed;
  try { failed = await f.apply(plan); } finally { fs.unlink = unlink; }
  assert.equal(failed.status, "failed"); assert.match(failed.error, /locked/);
  const runDirectory = path.join(f.bridge, "artifact-cleanup", "runs");
  const journals = await fs.readdir(runDirectory); assert.equal(journals.length, 1);
  const journal = await readJson(path.join(runDirectory, journals[0]));
  assert.equal(journal.state, "deleting"); assert.equal(journal.selection.disposition, "unused-intake");
  const retired = path.join(f.bridge, "artifacts", journal.retiringName);
  await assert.rejects(fs.access(path.join(retired, "one.bin")), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(retired, "two.bin"), "utf8"), "second payload");
  const recovery = await f.preview(queued.buildId);
  assert.deepEqual(recovery.result.held, []); assert.equal(recovery.result.eligible.length, 1);
  assert.equal(recovery.result.eligible[0].recovery.journalId, journal.id);
  const applied = await f.apply(recovery);
  assert.equal(applied.status, "completed"); assert.equal(applied.result.reclaimedBytes, Buffer.byteLength("second payload"));
  await assert.rejects(fs.access(retired), { code: "ENOENT" });
  assert.equal((await readJson(path.join(runDirectory, journals[0]))).state, "completed");
  assert.equal(await fs.readFile(requestPath, "utf8"), originalRequest);
  assert.equal(await fs.readFile(versionsPath, "utf8"), reservations);
  assert.equal((await receipt(f.bridge, queued.id)).status, "cancelled");
  assert.deepEqual(f.state, state); assert.equal(f.deployments(), 0); f.done();
});
