"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Lifecycle, register } = require("../src/extensions/lifecycle");
const { createExtensionAdapter } = require("../src/extensions/adapter");
const { createExtensionPoll } = require("../src/extensions/poll");
const { createZip } = require("../src/protocol/archive");

async function fixture(t) {
  const parent = path.join(__dirname, "../.codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "extension-poll-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const userData = path.join(directory, "userdata");
  const executable = path.join(directory, "Vortex.exe");
  const root = path.join(userData, "vortex-development-bridge");
  await fs.mkdir(path.join(userData, "plugins"), { recursive: true });
  await fs.writeFile(executable, "Isolated fixture; never execute");
  const instance = await register(root, userData, executable);
  const state = { app: { appVersion: "2.9.0", extensions: {} }, session: { base: { extLoadFailures: {} } } };
  const loaded = [], dispatches = [], logs = [];
  let nextKey = 0;
  const f = { directory, root, instance, state, dispatches, logs, closed: false };
  const api = {
    getState: () => state, getLoadedExtensions: () => loaded,
    store: { dispatch: action => {
      dispatches.push(action);
      if (action.kind === "activation") state.app.extensions[action.key].enabled = action.enabled;
      else if (action.kind === "registration") state.app.extensions[`generated-${++nextKey}`] = action.registration;
      else assert.fail("Unknown mocked native action");
    } },
  };
  const vortex = {
    util: { getApplication: () => ({ version: "2.9.0" }) },
    selectors: { knownGames: () => [] },
    actions: {
      setExtensionEnabled: (key, enabled) => ({ kind: "activation", key, enabled }),
      addExtension: registration => ({ kind: "registration", registration }),
    },
  };
  f.lifecycle = new Lifecycle(root, { assertClosed: async () => {
    if (!f.closed) throw new Error("Mocked Vortex is still running");
  } });
  f.install = async (id, enabled = true, extra = {}) => {
    const location = path.join(instance.pluginsRoot, id);
    const manifest = { id, name: `Extension ${id}`, author: "Test author", description: "Retained description", version: "1.0.0",
      vdbExtension: { kind: "utility", dependencies: [] } };
    await fs.mkdir(location);
    await fs.writeFile(path.join(location, "info.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(location, "index.js"), "throw new Error('Do not execute fixture extension code');\n");
    state.app.extensions[`native-${id}`] = { ...manifest, path: location, infoJsonId: id, enabled, remove: false, endorsed: "Undecided", ...extra };
    return { location, manifest };
  };
  f.archive = async (id, dependencies = []) => {
    const source = path.join(directory, "archive-" + id);
    const manifest = { id, name: `Extension ${id}`, author: "New author", description: "New description", version: "2.0.0",
      vdbExtension: { kind: "utility", dependencies } };
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, "info.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(source, "index.js"), "throw new Error('Do not execute archive fixture code');\n");
    const archive = source + ".zip";
    await createZip(source, archive);
    return archive;
  };
  f.start = async () => {
    f.closed = false;
    loaded.length = 0;
    // Model the native startup behavior relevant to these contracts: missing
    // folders lose their registration; disabled folders are not initialized.
    for (const [key, value] of Object.entries(state.app.extensions)) {
      const exists = await fs.stat(value.path).catch(error => { if (error.code !== "ENOENT") throw error; });
      if (!exists) { delete state.app.extensions[key]; continue; }
      if (value.enabled) {
        const info = JSON.parse(await fs.readFile(path.join(value.path, "info.json"), "utf8"));
        loaded.push({ name: info.id, path: value.path, dynamic: true, info: { ...info, bundled: false } });
      }
    }
    f.adapter = createExtensionAdapter(api, vortex, instance);
    f.poll = createExtensionPoll(root, f.adapter, (...args) => logs.push(args));
    await f.poll();
  };
  return f;
}

for (const enabled of [false, true]) {
  test(`queued ${enabled ? "enable" : "disable"} persists activation but requires a new session before completion`, async t => {
    const f = await fixture(t);
    await f.install("utility", !enabled);
    await f.start();
    const { plan } = await f.lifecycle.plan(enabled ? "enable" : "disable", { id: "utility" });
    assert.equal((await f.lifecycle.apply(plan.id)).status, "queued");
    assert.equal(f.dispatches.length, 0);
    await f.poll();
    assert.deepEqual(f.dispatches, [{ kind: "activation", key: "native-utility", enabled }]);
    assert.equal(f.state.app.extensions["native-utility"].enabled, enabled);
    assert.equal((await f.lifecycle.status(plan.id)).status, "restart-required");
    assert.match((await f.lifecycle.verify(plan.id)).waiting, /Restart/);
    await f.poll();
    assert.equal(f.dispatches.length, 1, "redelivering a poll must not repeat the mutation");
    await f.start();
    assert.equal((await f.lifecycle.verify(plan.id)).status, "completed");
  });
}

test("queued activation rejects native UI state changes before dispatch", async t => {
  const f = await fixture(t);
  await f.install("utility");
  await f.start();
  const { plan } = await f.lifecycle.plan("disable", { id: "utility" });
  await f.lifecycle.apply(plan.id);
  f.state.app.extensions["native-utility"].remove = true;
  await f.poll();
  const operation = await f.lifecycle.status(plan.id);
  assert.equal(operation.status, "needs-recovery");
  assert.match(operation.error, /state changed/);
  assert.equal(f.dispatches.length, 0);
  assert.equal(f.state.app.extensions["native-utility"].enabled, true);
  assert.equal(f.state.app.extensions["native-utility"].remove, true);
});

test("queued activation rejects a different Vortex session without mutating state", async t => {
  const f = await fixture(t);
  await f.install("utility");
  await f.start();
  const { plan } = await f.lifecycle.plan("disable", { id: "utility" });
  await f.lifecycle.apply(plan.id);
  await f.start();
  assert.equal((await f.lifecycle.status(plan.id)).status, "needs-recovery");
  assert.equal(f.dispatches.length, 0);
  assert.equal(f.state.app.extensions["native-utility"].enabled, true);
});

test("disabled replacement prepares its new identity as disabled before any file swap", async t => {
  const f = await fixture(t);
  const old = await f.install("old-utility", false, { modId: 100, fileId: 200, endorsed: "Endorsed" });
  await f.start();
  const { plan } = await f.lifecycle.plan("replace", { id: "old-utility", newId: "new-utility", archive: await f.archive("new-utility") });
  assert.equal((await f.lifecycle.apply(plan.id)).status, "registration-queued");
  assert.equal(f.dispatches.length, 0);
  await f.poll();
  assert.equal((await f.lifecycle.status(plan.id)).status, "registration-prepared");
  assert.equal(f.dispatches.length, 1);
  const inserted = f.dispatches[0].registration;
  assert.equal(inserted.enabled, false);
  assert.equal(inserted.name, "Extension new-utility");
  assert.equal(inserted.version, "2.0.0");
  assert.equal(inserted.modId, undefined, "replacement must not inherit another identity's Nexus page");
  assert.equal(inserted.fileId, undefined);
  assert.equal(inserted.path, path.join(f.instance.pluginsRoot, "new-utility"));
  assert.ok(await fs.stat(old.location), "original stays installed until external file apply");
  await assert.rejects(fs.stat(inserted.path), { code: "ENOENT" });
  await f.poll();
  assert.equal(f.dispatches.length, 1);
  f.closed = true;
  assert.equal((await f.lifecycle.apply(plan.id)).status, "restart-required");
  await f.start();
  assert.equal((await f.lifecycle.verify(plan.id)).status, "completed");
  assert.equal(Object.values(f.state.app.extensions).find(value => value.path === inserted.path).enabled, false);
});

test("registration preparation refuses changed state rather than adopting a new plan baseline", async t => {
  const f = await fixture(t);
  const old = await f.install("old-utility", false);
  await f.start();
  const { plan } = await f.lifecycle.plan("replace", { id: "old-utility", newId: "new-utility", archive: await f.archive("new-utility") });
  await f.lifecycle.apply(plan.id);
  f.state.app.extensions["native-old-utility"].remove = true;
  await f.poll();
  const operation = await f.lifecycle.status(plan.id);
  assert.equal(operation.status, "needs-recovery");
  assert.match(operation.error, /changed before disabled registration/);
  assert.equal(f.dispatches.length, 0);
  assert.ok(await fs.stat(old.location));
  assert.equal(await f.lifecycle.revision(), plan.revision);
});

test("disabled removal rollback restores activation metadata through registration before files", async t => {
  const f = await fixture(t);
  const old = await f.install("utility", false, { modId: 100, fileId: 200, endorsed: "Endorsed" });
  await f.start();
  const removal = await f.lifecycle.plan("remove", { id: "utility" });
  f.closed = true;
  await f.lifecycle.apply(removal.plan.id);
  await f.start();
  assert.equal(Object.keys(f.state.app.extensions).length, 0, "native startup forgets missing folders");
  assert.equal((await f.lifecycle.verify(removal.plan.id)).status, "completed");
  f.closed = true;
  const recovery = await f.lifecycle.rollback(removal.plan.id);
  await f.start();
  assert.equal((await f.lifecycle.apply(recovery.plan.id)).status, "registration-queued");
  await f.poll();
  const inserted = f.dispatches.find(action => action.kind === "registration").registration;
  assert.equal(inserted.enabled, false);
  assert.equal(inserted.modId, 100);
  assert.equal(inserted.fileId, 200);
  assert.equal(inserted.endorsed, "Endorsed");
  assert.equal(inserted.description, "Retained description");
  await assert.rejects(fs.stat(old.location), { code: "ENOENT" });
  f.closed = true;
  await f.lifecycle.apply(recovery.plan.id);
  await f.start();
  assert.equal((await f.lifecycle.verify(recovery.plan.id)).status, "completed");
  assert.equal(Object.values(f.state.app.extensions)[0].enabled, false);
});

test("an offline dependency removal invalidates another plan from the unchanged status snapshot", async t => {
  const f = await fixture(t);
  const dependency = await f.install("dependency");
  await f.start();
  const removal = await f.lifecycle.plan("remove", { id: "dependency" });
  const install = await f.lifecycle.plan("install", { id: "consumer", archive: await f.archive("consumer", ["dependency"]) });
  assert.equal(removal.plan.revision, install.plan.revision);
  f.closed = true;
  await f.lifecycle.apply(removal.plan.id);
  await assert.rejects(f.lifecycle.apply(install.plan.id), /Another extension operation changed/);
  assert.equal((await f.lifecycle.status(install.plan.id)).status, "planned");
  await assert.rejects(fs.stat(dependency.location), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(f.instance.pluginsRoot, "consumer")), { code: "ENOENT" });
});

test("reopening for disabled recovery does not adopt unrelated activation changes", async t => {
  const f = await fixture(t);
  await f.install("utility", false);
  await f.install("unrelated", false);
  await f.start();
  const removal = await f.lifecycle.plan("remove", { id: "utility" });
  f.closed = true;
  await f.lifecycle.apply(removal.plan.id);
  await f.start();
  f.closed = true;
  const recovery = await f.lifecycle.rollback(removal.plan.id);
  f.state.app.extensions["native-unrelated"].enabled = true;
  await f.start();
  await assert.rejects(f.lifecycle.apply(recovery.plan.id), /inventory changed before recovery registration/);
  assert.equal((await f.lifecycle.status(recovery.plan.id)).status, "planned");
  assert.equal(f.dispatches.length, 0);
});

test("concurrent and repeated restart requests launch only once through the external supervisor", async t => {
  const f = await fixture(t);
  await f.start();
  const { plan } = await f.lifecycle.plan("install", { id: "utility", archive: await f.archive("utility") });
  f.closed = true;
  await f.lifecycle.apply(plan.id);
  let releaseLaunch, enteredLaunch;
  const entered = new Promise(resolve => { enteredLaunch = resolve; });
  const release = new Promise(resolve => { releaseLaunch = resolve; });
  let launches = 0;
  f.lifecycle.controls.launch = async instance => {
    assert.equal(instance.userData, f.instance.userData);
    launches++;
    enteredLaunch();
    await release;
    return { pid: 12345 };
  };
  const first = f.lifecycle.restart(plan.id);
  await entered;
  const competing = await Promise.allSettled([f.lifecycle.restart(plan.id)]);
  releaseLaunch();
  await first;
  assert.equal(competing[0].status, "rejected");
  assert.equal(competing[0].reason.code, "VDB_LOCK_BUSY");
  await f.lifecycle.restart(plan.id);
  assert.equal(launches, 1);
  const operation = await f.lifecycle.status(plan.id);
  assert.equal(operation.status, "verifying");
  assert.equal(operation.launchedPid, 12345);
});
