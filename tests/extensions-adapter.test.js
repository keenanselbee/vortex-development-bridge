"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createExtensionAdapter } = require("../src/extensions/adapter");
const HOST_VERSIONS = ["2.9.0", "2.9.1", "2.10.0", "3.0.0", null];

async function fixture(t, version = "2.9.0") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vdb-extension-adapter-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const options = { userData: root, pluginsRoot: path.join(root, "plugins"), executable: path.join(root, "Vortex.exe"), bridgeRoot: path.join(root, "bridge") };
  const extensionPath = path.join(options.pluginsRoot, "test-extension");
  await fs.mkdir(extensionPath, { recursive: true });
  await fs.writeFile(path.join(extensionPath, "info.json"), JSON.stringify({ id: "test-id", name: "Test extension", version: "1.0.0" }));
  await fs.writeFile(path.join(extensionPath, "index.js"), "throw new Error('Extension source must not be executed');");
  const state = { app: { appVersion: version, extensions: { shortKey: { path: extensionPath, name: "Test extension", version: "1.0.0", enabled: true } } }, session: { base: { extLoadFailures: {} } } };
  const registered = [{ name: "test-id", path: extensionPath, dynamic: true, info: { id: "test-id", name: "Test extension", version: "1.0.0", bundled: false } }];
  const actions = [];
  const api = {
    getState: () => state, getLoadedExtensions: () => registered,
    store: { dispatch: action => { actions.push(action); state.app.extensions[action.key].enabled = action.enabled; } },
  };
  const vortex = {
    util: { getApplication: () => ({ version }) },
    actions: { setExtensionEnabled: (key, enabled) => ({ key, enabled }) },
    selectors: { knownGames: () => [{ id: "test-game", extensionPath }] },
  };
  return { state, registered, api, vortex, options, extensionPath, actions };
}

for (const hostVersion of HOST_VERSIONS) test(`inventory separates registration, configured state, startup loading, and current files on ${hostVersion}`, async t => {
  const f = await fixture(t, hostVersion);
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const before = await adapter.snapshot();
  assert.deepEqual(before.capabilities, ["inventory", "activation", "extension-lifecycle-v1"]);
  assert.equal(before.vortexVersion, hostVersion);
  assert.equal(before.extensions[0].key, "shortKey");
  assert.equal(before.extensions[0].id, "test-extension");
  assert.equal(before.extensions[0].loadedVersion, "1.0.0");
  assert.deepEqual(before.extensions[0].gameIds, ["test-game"]);
  assert.equal(before.extensions[0].classificationKnown, false);
  f.registered[0].info.version = "9.9.9";
  await fs.writeFile(path.join(f.extensionPath, "info.json"), JSON.stringify({ version: "2.0.0" }));
  f.state.app.extensions.shortKey.version = "2.0.0";
  f.state.app.extensions.shortKey.enabled = false;
  const after = await adapter.snapshot();
  assert.equal(after.sessionId, before.sessionId);
  assert.equal(after.extensions[0].manifest.version, "2.0.0");
  assert.equal(after.extensions[0].configuredVersion, "2.0.0");
  assert.equal(after.extensions[0].loadedVersion, "1.0.0");
  assert.equal(after.extensions[0].enabled, false);
  assert.equal(after.extensions[0].loaded, true);
});

test("failed registered candidates are excluded from successful loading", async t => {
  const f = await fixture(t);
  f.state.session.base.extLoadFailures["test-id"] = [{ id: "dependency", args: { dependencyId: "required-extension", version: ">=1" } }];
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  f.state.session.base.extLoadFailures = {};
  const entry = (await adapter.snapshot()).extensions[0];
  assert.equal(entry.loaded, false);
  assert.equal(entry.loadedVersion, null);
  assert.equal(entry.enabled, true);
  assert.deepEqual(entry.dependencies, []);
  assert.deepEqual(entry.failures, [{ id: "dependency", args: { dependencyId: "required-extension", version: ">=1" } }]);
});

test("malformed on-disk metadata cannot erase evidence of the startup-loaded version", async t => {
  const f = await fixture(t);
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  await fs.writeFile(path.join(f.extensionPath, "info.json"), "not JSON");
  const entry = (await adapter.snapshot()).extensions[0];
  assert.equal(entry.manifest, null);
  assert.equal(entry.loadedVersion, "1.0.0");
  assert.equal(entry.failures[0].id, "inventory");
});

test("only explicit utility metadata declares complete classification, with game ownership taking precedence", async t => {
  const f = await fixture(t);
  f.vortex.selectors.knownGames = () => [];
  await fs.writeFile(path.join(f.extensionPath, "info.json"), JSON.stringify({ version: "1.0.0", vdbExtension: { kind: "utility", dependencies: ["required-extension"] } }));
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  let entry = (await adapter.snapshot()).extensions[0];
  assert.equal(entry.classificationKnown, true);
  assert.deepEqual(entry.dependencies, ["required-extension"]);
  f.vortex.selectors.knownGames = () => [{ id: "test-game", extensionPath: f.extensionPath }];
  entry = (await adapter.snapshot()).extensions[0];
  assert.equal(entry.classificationKnown, false);
  await fs.writeFile(path.join(f.extensionPath, "info.json"), JSON.stringify({ vdbExtension: { kind: "utility", dependencies: ["../escape"] } }));
  assert.equal((await adapter.snapshot()).extensions[0].classificationKnown, false);
});

for (const hostVersion of HOST_VERSIONS) test(`activation uses the persisted key, verifies state, and refuses moved/protected registrations on ${hostVersion}`, async t => {
  const f = await fixture(t, hostVersion);
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const entry = (await adapter.snapshot()).extensions[0];
  await adapter.setEnabled(entry, false);
  assert.deepEqual(f.actions, [{ key: "shortKey", enabled: false }]);
  f.api.store.dispatch = () => {};
  await assert.rejects(adapter.setEnabled(entry, true), /did not retain/);
  f.state.app.extensions.shortKey.path = path.join(f.options.userData, "other");
  await assert.rejects(adapter.setEnabled(entry, true), /registration changed/);
  f.state.app.extensions.shortKey.path = entry.path;
  f.state.app.extensions.shortKey.bundled = true;
  await assert.rejects(adapter.setEnabled(entry, true), /protected/);
});

for (const missing of ["getLoadedExtensions", "dispatch", "setExtensionEnabled", "addExtension", "getId", "close"]) test(`missing ${missing} disables only dependent capabilities`, async t => {
  const f = await fixture(t, "2.10.0");
  const previous = global.window;
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  global.window = { api: { window: { getId: async () => 7, close: async () => assert.fail("Unsupported quit must not close Vortex") } } };
  f.vortex.actions.addExtension = value => value;
  const owners = { getLoadedExtensions: f.api, dispatch: f.api.store,
    setExtensionEnabled: f.vortex.actions, addExtension: f.vortex.actions,
    getId: global.window.api.window, close: global.window.api.window };
  delete owners[missing][missing];
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const expected = {
    getLoadedExtensions: ["inventory", "graceful-quit"],
    dispatch: ["inventory", "graceful-quit"],
    setExtensionEnabled: ["inventory", "registration", "graceful-quit"],
    addExtension: ["inventory", "activation", "extension-lifecycle-v1", "graceful-quit"],
    getId: ["inventory", "activation", "extension-lifecycle-v1", "registration"],
    close: ["inventory", "activation", "extension-lifecycle-v1", "registration"],
  }[missing];
  const snapshot = await adapter.snapshot();
  assert.deepEqual(snapshot.capabilities, expected);
  if (!expected.includes("activation")) await assert.rejects(adapter.setEnabled({ key: "shortKey" }, false), /unsupported/);
  if (!expected.includes("registration")) await assert.rejects(adapter.ensureDisabledRegistration({}), /unsupported/);
  if (!expected.includes("graceful-quit")) await assert.rejects(adapter.quit(Date.now() + 20000), /close Vortex normally/);
  if (missing === "getLoadedExtensions") {
    assert.equal(snapshot.extensions[0].loadedVersion, null);
    assert.equal(snapshot.extensions[0].loaded, false);
  }
});

test("instance roots must match native Vortex paths and the user-data plugin directory", async t => {
  const f = await fixture(t);
  f.vortex.util.getVortexPath = name => name === "userData" ? path.join(f.options.userData, "different") : f.options.executable;
  assert.throws(() => createExtensionAdapter(f.api, f.vortex, f.options), /do not match/);
  delete f.vortex.util.getVortexPath;
  assert.throws(() => createExtensionAdapter(f.api, f.vortex, { ...f.options, pluginsRoot: path.join(f.options.userData, "different") }), /does not belong/);
});

for (const hostVersion of HOST_VERSIONS) test(`graceful quit uses native window close and blocks active Vortex work on ${hostVersion}`, async t => {
  const f = await fixture(t, hostVersion);
  const previous = global.window;
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  const closed = [];
  global.window = { api: { window: { getId: async () => 7, close: async id => closed.push(id) }, app: { exit: () => assert.fail("app.exit bypasses cleanup") } } };
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  assert.ok((await adapter.snapshot()).capabilities.includes("graceful-quit"));
  f.state.session.base.activity = { mods: ["deploying"] };
  assert.equal((await adapter.snapshot()).busy, true);
  await assert.rejects(adapter.quit(), /active work/);
  await assert.rejects(adapter.setEnabled((await adapter.snapshot()).extensions[0], false), /active work/);
  f.state.session.base.activity = {};
  await adapter.quit(Date.now() + 20000);
  assert.deepEqual(closed, [7]);
});

test("graceful quit rejects missing, invalid, and expired deadlines before requesting the window ID", async t => {
  const f = await fixture(t);
  const previous = global.window;
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  global.window = { api: { window: {
    getId: async () => assert.fail("An invalid request must not reach the native API"),
    close: async () => assert.fail("An invalid request must not close Vortex"),
  } } };
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  for (const deadline of [undefined, NaN, Infinity, "invalid", Date.now() - 1]) {
    await assert.rejects(adapter.quit(deadline), /expired/);
  }
});

for (const change of ["expiry", "activity"]) {
  test(`graceful quit rechecks ${change} after awaiting the native window ID`, async t => {
    const f = await fixture(t);
    const previous = global.window;
    t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
    let clock = Date.now(), resolveId;
    t.mock.method(Date, "now", () => clock);
    const pendingId = new Promise(resolve => { resolveId = resolve; });
    let requested = false;
    const closed = [];
    global.window = { api: { window: {
      getId: () => { requested = true; return pendingId; }, close: async id => closed.push(id),
    } } };
    const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
    const closing = adapter.quit(clock + 20000);
    assert.equal(requested, true);
    if (change === "expiry") clock += 21000;
    else f.state.session.base.activity = { mods: ["deploying"] };
    const rejected = assert.rejects(closing, change === "expiry" ? /expired/ : /active work/);
    resolveId(7);
    await rejected;
    assert.deepEqual(closed, []);
  });
}

for (const stalled of ["getId", "close"]) {
  test(`native ${stalled} timeout settles and ignores a late response`, { timeout: 3000 }, async t => {
    const f = await fixture(t);
    const previous = global.window;
    t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
    let resolveNative, closes = 0;
    const pending = new Promise(resolve => { resolveNative = resolve; });
    global.window = { api: { window: {
      getId: () => stalled === "getId" ? pending : Promise.resolve(7),
      close: () => { closes++; return pending; },
    } } };
    const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
    await assert.rejects(adapter.quit(Date.now() + 50), error => {
      assert.equal(error.code, "VDB_SHUTDOWN_TIMEOUT");
      assert.equal(error.closeOutcome, stalled === "close" ? "uncertain" : "not-dispatched");
      return true;
    });
    resolveNative(7);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closes, stalled === "close" ? 1 : 0, "Late completion must not initiate another close");
  });
}

for (const hostVersion of HOST_VERSIONS) test(`disabled recovery registration preserves supported metadata and verifies the native generated key on ${hostVersion}`, async t => {
  const f = await fixture(t, hostVersion);
  f.registered.length = 0;
  Object.assign(f.state.app.extensions.shortKey, { author: "Author", description: "Settings retained", enabled: false, endorsed: "Endorsed", modId: 50, fileId: 70 });
  f.vortex.actions.addExtension = value => ({ kind: "add", value });
  const actions = [];
  f.api.store.dispatch = action => { actions.push(action); f.state.app.extensions.newGeneratedKey = action.value; };
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const entry = (await adapter.snapshot()).extensions[0];
  assert.ok((await adapter.snapshot()).capabilities.includes("registration"));
  assert.equal(entry.registration.modId, 50);
  delete f.state.app.extensions.shortKey;
  await fs.rm(f.extensionPath, { recursive: true });
  const key = await adapter.ensureDisabledRegistration(entry);
  assert.equal(key, "newGeneratedKey");
  assert.equal(actions.length, 1);
  assert.equal(actions[0].value.enabled, false);
  assert.equal(actions[0].value.remove, false);
  assert.equal(actions[0].value.modId, 50);
  assert.equal(actions[0].value.fileId, 70);
  assert.equal(actions[0].value.endorsed, "Endorsed");
  assert.equal(actions[0].value.description, "Settings retained");
  assert.equal(await adapter.ensureDisabledRegistration(entry), key);
  assert.equal(actions.length, 1, "verified existing registration is not inserted twice");
  f.state.app.extensions.newGeneratedKey.enabled = true;
  await assert.rejects(adapter.ensureDisabledRegistration(entry), /not disabled/);
});

test("disabled recovery registration refuses loaded targets, ambiguous state, and unretained actions", async t => {
  const f = await fixture(t);
  f.vortex.actions.addExtension = value => ({ kind: "add", value });
  let adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const entry = { ...(await adapter.snapshot()).extensions[0], enabled: false };
  await assert.rejects(adapter.ensureDisabledRegistration(entry), /already loaded/);
  f.registered.length = 0;
  adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  f.state.app.extensions.shortKey.enabled = false;
  f.state.app.extensions.duplicate = { ...f.state.app.extensions.shortKey };
  await assert.rejects(adapter.ensureDisabledRegistration(entry), /ambiguous/);
  f.state.app.extensions = {};
  f.api.store.dispatch = () => {};
  await assert.rejects(adapter.ensureDisabledRegistration(entry), /did not retain/);
});

test("bridge startup identity remains protected after its disk manifest is renamed", async t => {
  const f = await fixture(t);
  f.registered[0].name = "vortex-development-bridge";
  f.registered[0].info.id = "vortex-development-bridge";
  const adapter = createExtensionAdapter(f.api, f.vortex, f.options);
  const entry = (await adapter.snapshot()).extensions[0];
  assert.equal(entry.protected, true);
  await assert.rejects(adapter.setEnabled(entry, false), /non-bundled/);
});
