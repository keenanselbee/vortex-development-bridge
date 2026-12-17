"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Lifecycle, register, CAPABILITY } = require("../src/extensions/lifecycle");
const { createExtensionPoll } = require("../src/extensions/poll");
const { createExtensionAdapter } = require("../src/extensions/adapter");
const { lock } = require("../src/protocol/files");

async function fixture(t) {
  const parent = path.join(__dirname, "../.codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "extension-restart-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const userData = path.join(directory, "userdata"), executable = path.join(directory, "Vortex.exe");
  const root = path.join(userData, "vortex-development-bridge");
  await fs.mkdir(path.join(userData, "plugins"), { recursive: true });
  await fs.writeFile(executable, "Isolated fixture; never execute");
  const instance = await register(root, userData, executable);
  const lifecycle = new Lifecycle(root, { assertClosed: async () => { throw new Error("Vortex is running"); } });
  const id = randomUUID();
  await fs.mkdir(lifecycle.location(id), { recursive: true });
  await lifecycle.savePlan(lifecycle.location(id), { id, instance, sessionId: "session", operation: "enable" });
  await lifecycle.journal(await lifecycle.status(id), "restart-required");
  let quits = 0;
  const adapter = {
    snapshot: async () => ({ schemaVersion: 1, instance, sessionId: "session", observedAt: new Date().toISOString(),
      capabilities: [CAPABILITY, "graceful-quit"], extensions: [], busy: false }),
    quit: async () => { quits++; },
  };
  const poll = createExtensionPoll(root, adapter, (_level, message, detail) => assert.fail(`${message}: ${detail?.error}`));
  await poll();
  const request = async expiresAt => lifecycle.journal(await lifecycle.status(id), "restart-required", {
    closeRequestedAt: new Date().toISOString(), closeSession: "session", closeExpiresAt: expiresAt,
  });
  return { lifecycle, adapter, poll, request, id, quits: () => quits };
}

test("poll discards expired and invalid shutdown requests without closing Vortex", async t => {
  const f = await fixture(t);
  for (const expiresAt of [new Date(Date.now() - 1000).toISOString(), "invalid", undefined]) {
    await f.request(expiresAt);
    await f.poll();
    const operation = await f.lifecycle.status(f.id);
    assert.equal(operation.closeRequestedAt, null);
    assert.equal(operation.closeExpiresAt, null);
    assert.match(operation.closeError, /expired/);
    assert.equal(f.quits(), 0);
  }
});

test("poll rechecks shutdown expiry after awaiting inventory", async t => {
  const f = await fixture(t);
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  await f.request(new Date(clock + 1000).toISOString());
  const snapshot = f.adapter.snapshot;
  let reads = 0;
  f.adapter.snapshot = async () => {
    const result = await snapshot();
    if (++reads === 2) clock += 2000;
    return result;
  };
  await f.poll();
  assert.equal(reads, 2);
  assert.equal(f.quits(), 0);
  assert.equal((await f.lifecycle.status(f.id)).closeRequestedAt, null);
});

test("poll rechecks shutdown expiry after persisting dispatch intent", async t => {
  const f = await fixture(t);
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  await f.request(new Date(clock + 1000).toISOString());
  const journal = Lifecycle.prototype.journal;
  t.mock.method(Lifecycle.prototype, "journal", async function (operation, status, detail) {
    const result = await journal.call(this, operation, status, detail);
    if (detail?.closeDispatchedAt) clock += 2000;
    return result;
  });
  await f.poll();
  assert.equal(f.quits(), 0);
  assert.equal((await f.lifecycle.status(f.id)).closeRequestedAt, null);
});

test("poll closes once for a live shutdown request", async t => {
  const f = await fixture(t);
  const deadline = Date.now() + 20000;
  const quit = f.adapter.quit;
  f.adapter.quit = async expiresAt => {
    assert.equal(expiresAt, deadline, "The native adapter must receive the original deadline");
    await quit();
  };
  await f.request(new Date(deadline).toISOString());
  await f.poll();
  await f.poll();
  assert.equal(f.quits(), 1);
});

test("a shutdown request delayed by busy work cannot close Vortex after expiry", async t => {
  const f = await fixture(t);
  let clock = Date.now(), busy = true;
  t.mock.method(Date, "now", () => clock);
  const snapshot = f.adapter.snapshot;
  f.adapter.snapshot = async () => ({ ...await snapshot(), busy });
  await f.request(new Date(clock + 20000).toISOString());
  await f.poll();
  assert.equal(f.quits(), 0);
  clock += 21000;
  busy = false;
  await f.poll();
  assert.equal(f.quits(), 0);
  assert.equal((await f.lifecycle.status(f.id)).closeRequestedAt, null);
});

function accelerateShutdownWait(t) {
  let clock = Date.now();
  const setTimeout = global.setTimeout;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(global, "setTimeout", (callback, delay, ...args) => {
    if (delay !== 500) return setTimeout(callback, delay, ...args);
    clock += delay;
    queueMicrotask(() => callback(...args));
  });
}

for (const stalled of ["getId", "close"]) {
  test(`a stalled native ${stalled} releases lifecycle and game-mod consumer locks`, { timeout: 10000 }, async t => {
    const f = await fixture(t);
    const previous = global.window;
    t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
    let resolveNative, calls = 0;
    const pending = new Promise(resolve => { resolveNative = resolve; });
    global.window = { api: { window: {
      getId: () => { calls++; return stalled === "getId" ? pending : Promise.resolve(7); },
      close: () => pending,
    } } };
    const api = { getState: () => ({ app: { appVersion: "2.9.0" }, session: { base: {} } }),
      getLoadedExtensions: () => [], store: { dispatch: () => {} } };
    const native = createExtensionAdapter(api, { actions: { setExtensionEnabled: () => {} } }, await f.lifecycle.instance());
    f.adapter.quit = native.quit;
    await f.request(new Date(Date.now() + 1500).toISOString());
    await f.poll();
    assert.equal(calls, 1);
    const operation = await f.lifecycle.status(f.id);
    assert.equal(operation.closeOutcome, stalled === "close" ? "uncertain" : "not-dispatched");
    assert.equal(operation.closeRequestedAt, null);
    await lock(path.join(f.lifecycle.root, "consumer"), () => lock(f.lifecycle.store, async () => {}));
    await f.poll();
    assert.equal(calls, 1, "The timed-out request must not be dispatched again");
    if (stalled === "close") {
      let launches = 0;
      f.lifecycle.controls.launch = async () => { launches++; return { pid: 123 }; };
      assert.match((await f.lifecycle.restart(f.id)).waiting, /uncertain/);
      assert.equal((await f.lifecycle.status(f.id)).closeRequestedAt, null);
      assert.equal(launches, 0);
      f.lifecycle.controls.assertClosed = async () => {};
      await f.lifecycle.restart(f.id);
      assert.equal(launches, 1, "Confirmed closure permits launch without another close request");
    }
    resolveNative(7);
    await new Promise(resolve => setImmediate(resolve));
  });
}

test("restart timeout cancels its persisted shutdown request and never launches", async t => {
  const f = await fixture(t);
  accelerateShutdownWait(t);
  let launches = 0, requestedExpiry;
  f.lifecycle.controls.launch = async () => { launches++; return { pid: 123 }; };
  const journal = f.lifecycle.journal;
  f.lifecycle.journal = async function (operation, status, detail) {
    if (detail?.closeRequestedAt) requestedExpiry = detail.closeExpiresAt;
    return journal.call(this, operation, status, detail);
  };
  const result = await f.lifecycle.restart(f.id);
  assert.match(result.waiting, /did not close/);
  assert.ok(Number.isFinite(Date.parse(requestedExpiry)));
  const operation = await f.lifecycle.status(f.id);
  assert.equal(operation.closeRequestedAt, null);
  assert.equal(operation.closeExpiresAt, null);
  assert.equal(operation.closeSession, null);
  await f.poll();
  assert.equal(f.quits(), 0);
  assert.equal(launches, 0);
});

test("successful restart clears its shutdown request before launching", async t => {
  const f = await fixture(t);
  accelerateShutdownWait(t);
  let checks = 0, launches = 0;
  f.lifecycle.controls.assertClosed = async () => { if (++checks === 1) throw new Error("Vortex is running"); };
  f.lifecycle.controls.launch = async () => {
    const operation = await f.lifecycle.status(f.id);
    assert.equal(operation.closeRequestedAt, null);
    assert.equal(operation.closeExpiresAt, null);
    launches++;
    return { pid: 123 };
  };
  await f.lifecycle.restart(f.id);
  assert.equal(launches, 1);
  assert.equal((await f.lifecycle.status(f.id)).launchedPid, 123);
});
