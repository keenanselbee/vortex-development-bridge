"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { lock, readJson } = require("../src/protocol/files");
const { ownerState, inspectOwner, processStart } = require("../src/protocol/locks");

async function fixture(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "locks-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

function child(t, root, mode) {
  const worker = fork(path.join(__dirname, "fixtures/lock-child.js"), [root, mode], { silent: true, windowsHide: true });
  const exited = once(worker, "exit");
  let stderr = "";
  worker.stderr.on("data", data => { stderr += data; });
  t.after(async () => { if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL"); await exited; });
  return { worker, exited, stderr: () => stderr };
}

test("active owners wait briefly, serialize actions, and release after errors", async t => {
  const root = await fixture(t);
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  let finish;
  const first = lock(root, async () => { entered(); await new Promise(resolve => { finish = resolve; }); });
  await ready;
  await assert.rejects(lock(root, () => assert.fail("live lock entered"), { waitMs: 0 }), { code: "VDB_LOCK_BUSY" });
  const second = lock(root, async () => "after first");
  finish();
  await first;
  assert.equal(await second, "after first");
  await assert.rejects(lock(root, () => { throw new Error("action failed"); }), /action failed/);
  await lock(root, () => {});
  assert.deepEqual(await fs.readdir(root), []);
});

test("a killed owner is recovered once and competing processes remain exclusive", async t => {
  const root = await fixture(t);
  const stopped = child(t, root, "hold");
  await once(stopped.worker, "message");
  stopped.worker.kill("SIGKILL");
  await stopped.exited;
  assert.equal(ownerState(stopped.worker.pid), "dead");
  const workers = Array.from({ length: 6 }, () => child(t, root, "race"));
  for (const worker of workers) assert.equal((await worker.exited)[0], 0, worker.stderr());
  const entries = await fs.readdir(root);
  assert.equal(entries.filter(name => name.startsWith("operation.lock.recovered-")).length, 1);
  assert.ok(!entries.includes("operation.lock") && !entries.includes("operation.lock.recovery") && !entries.includes("active"));
});

test("normal explicit process exit releases its owned lock", async t => {
  const root = await fixture(t);
  const worker = child(t, root, "exit");
  assert.equal((await worker.exited)[0], 0, worker.stderr());
  assert.deepEqual(await fs.readdir(root), []);
});

test("legacy dead owners recover, but old live and ambiguous owners are retained", async t => {
  const root = await fixture(t);
  const worker = child(t, root, "exit");
  await worker.exited;
  const location = path.join(root, "operation.lock");
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, "owner.json"), JSON.stringify({ pid: worker.worker.pid, startedAt: "2000-01-01T00:00:00Z" }));
  await lock(root, () => {});
  await fs.mkdir(location);
  const owner = { pid: process.pid, startedAt: new Date().toISOString(), token: "prior-owner" };
  await fs.writeFile(path.join(location, "owner.json"), JSON.stringify(owner));
  await assert.rejects(lock(root, () => assert.fail("live/reused PID entered"), { waitMs: 0 }), { code: "VDB_LOCK_BUSY" });
  assert.deepEqual(await readJson(path.join(location, "owner.json")), owner);
  await fs.writeFile(path.join(location, "owner.json"), "incomplete");
  await assert.rejects(lock(root, () => assert.fail("unknown owner entered"), { waitMs: 0 }), { code: "VDB_LOCK_UNVERIFIED" });
  assert.equal(await fs.readFile(path.join(location, "owner.json"), "utf8"), "incomplete");
  await fs.unlink(path.join(location, "owner.json"));
  await assert.rejects(lock(root, () => assert.fail("missing owner entered"), { waitMs: 0 }), { code: "VDB_LOCK_UNVERIFIED" });
});

test("process creation identity distinguishes reused PIDs and preserves unverifiable owners", async () => {
  const owner = { pid: process.pid, startedAt: "2026-09-13T08:21:57Z", processStartedAt: 1000 };
  assert.equal(await inspectOwner(owner, async () => 1000), "alive");
  assert.equal(await inspectOwner(owner, async () => 2000), "dead");
  assert.equal(await inspectOwner(owner, async () => null), "unknown");
  assert.equal(await inspectOwner(owner, async () => { throw new Error("Access denied"); }), "unknown");
  const legacy = { pid: process.pid, startedAt: owner.startedAt };
  assert.equal(await inspectOwner(legacy, async () => Date.parse("2026-09-13T17:48:09Z")), "dead");
  assert.equal(await inspectOwner(legacy, async () => Date.parse("2026-09-13T07:00:00Z")), "alive");
  assert.equal(await inspectOwner(legacy, async () => Date.parse(legacy.startedAt) + 500), "alive");
});

test("reused PID recovery preserves old evidence and rechecks identity under the guard", async t => {
  const root = await fixture(t);
  const location = path.join(root, "operation.lock");
  const owner = { pid: process.pid, startedAt: new Date().toISOString(), processStartedAt: 1000, token: "old-process" };
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, "owner.json"), JSON.stringify(owner));
  let inspections = 0, actions = 0;
  await lock(root, () => { actions++; }, { inspectStart: async () => { inspections++; return 2000; } });
  assert.equal(actions, 1);
  assert.equal(inspections, 2);
  const evidence = (await fs.readdir(root)).find(name => name.startsWith("operation.lock.recovered-"));
  assert.deepEqual(await readJson(path.join(root, evidence, "owner.json")), owner);
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, "owner.json"), JSON.stringify(owner));
  inspections = 0;
  await assert.rejects(lock(root, () => assert.fail("uncertain identity recovered"), {
    waitMs: 0, inspectStart: async () => ++inspections === 1 ? 2000 : null,
  }), { code: "VDB_LOCK_BUSY" });
  assert.deepEqual(await readJson(path.join(location, "owner.json")), owner);
});

test("Windows process query records the current process creation time in new locks", async t => {
  if (process.platform !== "win32") return;
  const started = await processStart(process.pid);
  assert.ok(Number.isSafeInteger(started) && started <= Date.now());
  const root = await fixture(t);
  await lock(root, async () => {
    const owner = await readJson(path.join(root, "operation.lock/owner.json"));
    assert.equal(owner.processStartedAt, started);
    assert.equal(await inspectOwner(owner), "alive");
  });
  const location = path.join(root, "operation.lock");
  const legacy = { pid: process.pid, startedAt: new Date(started - 60000).toISOString(), token: "legacy-reused-pid" };
  await fs.mkdir(location);
  await fs.writeFile(path.join(location, "owner.json"), JSON.stringify(legacy));
  let entered = false;
  await lock(root, () => { entered = true; });
  assert.ok(entered, "real Windows creation-time inspection recovers the legacy PID-reuse scenario");
  const evidence = (await fs.readdir(root)).find(name => name.startsWith("operation.lock.recovered-"));
  assert.deepEqual(await readJson(path.join(root, evidence, "owner.json")), legacy);
});

test("process inspection failures never establish a dead owner", () => {
  const kill = process.kill;
  try {
    for (const code of ["EPERM", "EACCES", "EINVAL"]) {
      process.kill = () => { throw Object.assign(new Error("unavailable"), { code }); };
      assert.equal(ownerState(123), "unknown");
    }
  } finally { process.kill = kill; }
});

test("an interrupted recovery guard is retained for inspection", async t => {
  const root = await fixture(t);
  const worker = child(t, root, "exit");
  await worker.exited;
  const owner = { pid: worker.worker.pid, startedAt: "2000-01-01T00:00:00Z" };
  for (const name of ["operation.lock", "operation.lock.recovery"]) {
    await fs.mkdir(path.join(root, name));
    await fs.writeFile(path.join(root, name, "owner.json"), JSON.stringify(owner));
  }
  await assert.rejects(lock(root, () => assert.fail("uncertain recovery entered"), { waitMs: 0 }), { code: "VDB_LOCK_UNVERIFIED" });
  assert.deepEqual(await fs.readdir(root), ["operation.lock", "operation.lock.recovery"]);
});
