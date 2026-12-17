"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createInstallSession, createModInstallAdapter } = require("../src/extension/mod-install-adapter");
const { hash } = require("../src/protocol/files");

const VERSION_TEXT = "An older version of this mod is already installed. You can replace the existing one - which will update all profiles - or install this one alongside it. In the latter case both versions will be available and only the active profile will be updated. ";

async function fixture(t, options = {}) {
  const parent = path.resolve(__dirname, "../.codex-temp/mod-install-adapter-tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "run-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), parent);
    async function check(directory) {
      assert.equal((await fs.lstat(directory)).isSymbolicLink(), false);
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false);
        if (entry.isDirectory()) await check(path.join(directory, entry.name));
      }
    }
    await check(root);
    await fs.rm(root, { recursive: true });
  });
  const downloads = path.join(root, "downloads"), staging = path.join(root, "staging");
  await fs.mkdir(downloads);
  await fs.mkdir(staging);
  const source = path.join(root, "original.zip");
  await fs.writeFile(source, "harmless archive bytes for adapter contract tests");
  const archive = { path: source, originalName: "original.zip", size: (await fs.stat(source)).size,
    md5: await hash(source, "md5"), sha256: await hash(source) };
  const expectedModId = "vdb-import-" + archive.sha256;
  const copyPath = path.join(root, expectedModId + ".zip");
  await fs.copyFile(source, copyPath);
  const state = { app: { instanceId: "test-instance" }, persistent: {
    mods: { game: { old: { id: "old", state: "installed", installationPath: "old", archiveId: "old-download",
      attributes: { name: "Retained Mod", source: "nexus", modId: 10, fileId: 11, version: "1.0" } } } },
    profiles: { active: { id: "active", gameId: "game", modState: { old: { enabled: false, disabledTime: 10 } } },
      other: { id: "other", gameId: "game", modState: { old: { enabled: true, enabledTime: 20 } } } },
    downloads: { files: {} },
  }, session: { notifications: { dialogs: [] }, base: { uiBlockers: {} } } };
  const events = new EventEmitter(), asyncEvents = new Map(), closed = [], actions = [], checkpoints = [];
  let dialogResult;
  const api = { getState: () => state, events,
    onAsync(name, listener) {
      const listeners = asyncEvents.get(name) || [];
      listeners.push(listener);
      asyncEvents.set(name, listeners);
    },
    closeDialog(id, action, input) {
      closed.push({ id, action, input });
      state.session.notifications.dialogs = state.session.notifications.dialogs.filter(dialog => dialog.id !== id);
      dialogResult?.(action);
    },
    store: { dispatch(action) {
      actions.push(action);
      if (action.type === "block") {
        state.session.base.uiBlockers[action.id] = { icon: action.icon, description: action.description, mayCancel: action.mayCancel };
        return action;
      }
      if (action.type === "unblock") {
        delete state.session.base.uiBlockers[action.id];
        return action;
      }
      const record = state.persistent.downloads.files[action.id];
      record.modInfo ||= {};
      record.modInfo[action.key] = action.value;
      return action;
    } },
  };
  const session = createInstallSession(api);
  const snapshot = () => structuredClone({ instanceId: state.app.instanceId, stagingRoot: staging,
    roots: { "": path.join(root, "live") }, mods: state.persistent.mods.game, profiles: state.persistent.profiles,
    activeProfileId: "active", automaticDeployment: true });
  const base = { disableState: snapshot, async assertDisableReady() {
    if (state.session.notifications.dialogs.length) throw new Error("Native dialog is still active");
    if (Object.keys(state.session.base.uiBlockers).length) throw new Error("Native UI is blocked");
  } };
  const vortex = { selectors: { downloadPathForGame: () => downloads }, actions: {
    setDownloadModInfo: (id, key, value) => ({ id, key, value }),
    setUIBlocker: (id, icon, description, mayCancel) => ({ type: "block", id, icon, description, mayCancel }),
    clearUIBlocker: id => ({ type: "unblock", id }),
  } };
  const adapter = createModInstallAdapter(api, vortex, base, { session, timeoutMs: 150, settleMs: 2, pollMs: 2, ...options });
  let importCalls = 0, installCalls = 0;
  events.on("import-downloads", (paths, callback, silent) => {
    importCalls++;
    assert.equal(silent, true);
    void fs.copyFile(paths[0], path.join(downloads, path.basename(paths[0]))).then(() => {
      state.persistent.downloads.files.new = { game: ["game"], state: "finished", localPath: path.basename(paths[0]),
        fileMD5: archive.md5, size: archive.size };
      callback(["new"]);
    });
  });
  async function emitAsync(name, ...args) {
    for (const listener of asyncEvents.get(name) || []) await listener(...args);
  }
  async function finishInstall(callback, modId = expectedModId) {
    state.persistent.mods.game[modId] = { id: modId, installationPath: modId, archiveId: "new", state: "installed", attributes: {} };
    callback(null, modId);
    events.emit("did-install-mod", "game", "new", modId);
  }
  let installer = async (_downloadId, _installOptions, callback) => { await finishInstall(callback); };
  events.on("start-install-download", (downloadId, installOptions, callback) => {
    installCalls++;
    assert.deepEqual(installOptions, { allowAutoEnable: false, forceInstaller: "fallback", unattended: true, profileId: "active" });
    void emitAsync("will-install-mod", "game", downloadId, expectedModId, {}).then(() => installer(downloadId, installOptions, callback)).catch(callback);
  });
  async function assertCurrent() {
    session.assertClean();
    assert.deepEqual(state.persistent.profiles.active.modState, { old: { enabled: false, disabledTime: 10 } });
  }
  async function importArchive(metadata = null) {
    return adapter.importModArchive("game", "active", archive, copyPath, metadata, assertCurrent);
  }
  function plan() {
    return { gameId: "game", profileId: "active", archive, expectedModId, expectedState: adapter.installState("game", "active"),
      predecessors: [{ id: "old", record: structuredClone(state.persistent.mods.game.old) }] };
  }
  async function install(selectedPlan = plan()) {
    return adapter.installModArchive(selectedPlan, "new", async step => { checkpoints.push(step); }, assertCurrent);
  }
  function showVersionDialog(extra = {}) {
    state.session.notifications.dialogs = [{ id: "version-dialog", type: "question", title: "Retained Mod",
      content: { text: VERSION_TEXT }, actions: ["Cancel", "Update all profiles", "Update current profile"], ...extra }];
    return new Promise(resolve => { dialogResult = resolve; });
  }
  return { root, source, downloads, copyPath, archive, expectedModId, state, api, events, session, adapter, base,
    closed, actions, checkpoints, plan, importArchive, install, finishInstall, showVersionDialog, emitAsync,
    installer: callback => { installer = callback; }, counts: () => ({ importCalls, installCalls }) };
}

test("the early session taints external and repeated installer entry until process restart", async () => {
  const events = new EventEmitter(), handlers = {};
  const api = { events, onAsync(name, listener) { handlers[name] = listener; } };
  const session = createInstallSession(api);
  session.begin({ gameId: "game", downloadId: "archive", expectedModId: "mod" });
  events.emit("start-install-download", "archive");
  await handlers["will-install-mod"]("game", "archive", "mod");
  await assert.rejects(handlers["will-install-mod"]("game", "external", "external"), /external/);
  session.end();
  assert.equal(session.clean, false);
  assert.throws(() => session.begin({}), /external/);
  assert.equal(createInstallSession({ events: new EventEmitter(), onAsync() {} }).clean, true);
});

test("dependency entry taints a session even when no installation follows", async () => {
  for (const event of ["install-from-dependencies", "install-dependencies", "install-recommendations", "mod-enabled"]) {
    const events = new EventEmitter();
    const session = createInstallSession({ events, onAsync() {} });
    events.emit(event, "unrelated");
    assert.equal(session.clean, false, event);
  }
});

test("import uses the callback ID contract, preserves source bytes, and retains exact metadata", async t => {
  const f = await fixture(t);
  const metadata = { source: "nexus", details: { modId: 10, fileId: 12 }, fileMD5: f.archive.md5 };
  assert.equal(await f.importArchive(metadata), "new");
  assert.equal(await hash(f.source), f.archive.sha256);
  assert.deepEqual(f.actions, [{ id: "new", key: "meta", value: metadata }]);
  assert.equal(await f.importArchive(metadata), "new");
  assert.equal(f.counts().importCalls, 1);
});

test("download reuse rejects wrong game, different bytes, and noncanonical basenames", async t => {
  const f = await fixture(t);
  const originalName = "original.zip";
  await fs.copyFile(f.source, path.join(f.downloads, originalName));
  f.state.persistent.downloads.files.old = { game: ["other-game"], state: "finished", localPath: originalName,
    fileMD5: f.archive.md5, size: f.archive.size };
  assert.equal(await f.importArchive(), "new");
  assert.equal(f.state.persistent.downloads.files.old.game[0], "other-game");
  await fs.writeFile(path.join(f.downloads, path.basename(f.copyPath)), "tampered");
  await assert.rejects(f.importArchive(), /already recorded/);
});

test("import refuses occupied destinations before invoking Vortex", async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.downloads, path.basename(f.copyPath)), "unowned content");
  await assert.rejects(f.importArchive(), /already exists/);
  assert.deepEqual(f.counts(), { importCalls: 0, installCalls: 0 });
});

test("existing installation verification requires the canonical linked download and exact bytes", async t => {
  const f = await fixture(t);
  await f.importArchive();
  await f.adapter.verifyExistingInstall("game", "active", f.archive, "new");
  await assert.rejects(f.adapter.verifyExistingInstall("game", "active", f.archive, "missing"), /matching canonical archive/);
  f.state.persistent.downloads.files.new.game = ["other-game"];
  await assert.rejects(f.adapter.verifyExistingInstall("game", "active", f.archive, "new"), /matching canonical archive/);
  f.state.persistent.downloads.files.new.game = ["game"];
  await fs.writeFile(path.join(f.downloads, path.basename(f.copyPath)), "changed");
  await assert.rejects(f.adapter.verifyExistingInstall("game", "active", f.archive, "new"), /Archive bytes/);
});

test("post-import verification failure retains the returned download ID", async t => {
  const f = await fixture(t);
  f.api.store.dispatch = () => { throw new Error("Metadata write rejected"); };
  await assert.rejects(f.importArchive({ source: "nexus" }), error => {
    assert.equal(error.installation.downloadId, "new");
    return /Metadata write rejected/.test(error.message);
  });
  assert.equal(f.counts().importCalls, 1);
  assert.equal(f.counts().installCalls, 0);
});

test("a staging path appearing after preview prevents native installation", async t => {
  for (const suffix of ["", ".installing"]) {
    const f = await fixture(t);
    await f.importArchive();
    const plan = f.plan(), target = path.join(plan.expectedState.stagingRoot, f.expectedModId + suffix);
    await fs.mkdir(target);
    await fs.writeFile(path.join(target, "retained.txt"), "existing bytes");
    await assert.rejects(f.install(plan), /destination already exists/);
    assert.equal(f.counts().installCalls, 0);
    assert.equal(await fs.readFile(path.join(target, "retained.txt"), "utf8"), "existing bytes");
  }
});

test("install waits for native completion and retains both profiles and the old record", async t => {
  const f = await fixture(t);
  await f.importArchive();
  const profiles = structuredClone(f.state.persistent.profiles), old = structuredClone(f.state.persistent.mods.game.old);
  const result = await f.install();
  assert.equal(result.modId, f.expectedModId);
  assert.equal(result.didInstallObserved, true);
  assert.deepEqual(f.state.persistent.profiles, profiles);
  assert.deepEqual(f.state.persistent.mods.game.old, old);
  assert.equal(f.session.clean, true);
  assert.deepEqual(f.state.session.base.uiBlockers, {});
  const blocker = f.actions.find(action => action.type === "block");
  assert.equal(blocker.mayCancel, false);
  assert.equal(f.actions.some(action => action.type === "unblock" && action.id === blocker.id), true);
});

test("the exact native version dialog receives only the reviewed side-by-side action", async t => {
  const f = await fixture(t);
  await f.importArchive();
  f.installer(async (_id, _options, callback) => {
    assert.equal(await f.showVersionDialog(), "Update current profile");
    await f.finishInstall(callback);
  });
  await f.install();
  assert.deepEqual(f.closed, [{ id: "version-dialog", action: "Update current profile", input: { remember: false } }]);
  assert.equal(f.checkpoints.some(step => step.choice === "Update current profile"), true);
});

test("unexpected dialogs remain untouched and produce an uncertain retained outcome", async t => {
  const f = await fixture(t);
  await f.importArchive();
  f.installer(async () => { await f.showVersionDialog({ title: "Different installed mod" }); });
  await assert.rejects(f.install(), /Unexpected native/);
  assert.deepEqual(f.closed, []);
  assert.equal(f.state.session.notifications.dialogs.length, 1);
  assert.equal(f.session.clean, false);
});

test("duplicate display names cannot bind a native dialog to the reviewed predecessor", async t => {
  const f = await fixture(t);
  f.state.persistent.mods.game.unrelated = { id: "unrelated", state: "installed", installationPath: "unrelated",
    attributes: { name: "Retained Mod", modId: 200, fileId: 300 } };
  await f.importArchive();
  f.installer(async () => { await f.showVersionDialog(); });
  await assert.rejects(f.install(), /Unexpected native/);
  assert.deepEqual(f.closed, []);
});

test("enabled predecessors and single-profile hosts refuse before invoking the installer", async t => {
  const f = await fixture(t);
  await f.importArchive();
  const selected = f.plan();
  selected.expectedState.profiles.active.modState.old.enabled = true;
  await assert.rejects(f.install(selected), /enabled predecessor/);
  delete f.state.persistent.profiles.other;
  await assert.rejects(f.install(), /two existing game profiles/);
  assert.equal(f.counts().installCalls, 0);
});

test("an identity mismatch and activation event never become verified installation", async t => {
  const f = await fixture(t);
  await f.importArchive();
  f.installer(async (_id, _options, callback) => { await f.finishInstall(callback, "wrong-id"); });
  await assert.rejects(f.install(), /unowned|unreviewed/i);
  assert.equal(f.session.clean, false);
});

test("late successful callbacks cannot restore a timed-out installer session", async t => {
  const f = await fixture(t, { timeoutMs: 25 });
  await f.importArchive();
  let callback;
  f.installer(async (_id, _options, done) => { callback = done; });
  await assert.rejects(f.install(), /timed out/);
  callback(null, f.expectedModId);
  assert.equal(f.session.clean, false);
  assert.equal(f.session.active, null);
  assert.deepEqual(f.state.session.base.uiBlockers, {});
});

test("failure clears only the operation's UI blocker and retains a foreign blocker", async t => {
  const f = await fixture(t);
  await f.importArchive();
  f.installer(async (_id, _options, callback) => {
    f.state.session.base.uiBlockers.external = { icon: "settings", description: "External work", mayCancel: true };
    callback(new Error("fixture installation failed"));
  });
  await assert.rejects(f.install(), /installer returned an error/);
  assert.deepEqual(f.state.session.base.uiBlockers, { external: { icon: "settings", description: "External work", mayCancel: true } });
});

test("native dialog content and action tampering cannot select a replacement", async t => {
  for (const changed of [{ content: { text: VERSION_TEXT.trim() } }, { actions: ["Cancel", "Replace"] }]) {
    const f = await fixture(t);
    await f.importArchive();
    f.installer(async () => { await f.showVersionDialog(changed); });
    await assert.rejects(f.install(), /Unexpected native/);
    assert.deepEqual(f.closed, []);
    assert.deepEqual(f.state.session.base.uiBlockers, {});
  }
});

test("metadata verification delegates the exact original name and archive identity", async t => {
  let actual;
  let metadata;
  const f = await fixture(t, { nexusMetadata: async (...args) => { actual = args; return metadata; } });
  const nexus = { gameDomain: "game", gameScopedModId: 10, gameScopedFileId: 12 };
  metadata = { source: "nexus", gameId: "game", details: { modId: 10, fileId: 12 }, fileMD5: f.archive.md5,
    fileSizeBytes: f.archive.size, sourceURI: "nxm://game/mods/10/files/12" };
  assert.deepEqual(await f.adapter.resolveInstallMetadata("game", f.archive, nexus), metadata);
  assert.deepEqual(actual, ["game", { ...nexus, md5: f.archive.md5, size: f.archive.size, strictGame: true }, f.source, "original.zip"]);
  for (const changed of [{ gameId: "wrong-game" }, { sourceURI: "nxm://wrong-game/mods/10/files/12" }, { fileMD5: "0".repeat(32) }, { details: { modId: 10, fileId: 13 } }]) {
    const original = metadata;
    metadata = { ...metadata, ...changed };
    await assert.rejects(f.adapter.resolveInstallMetadata("game", f.archive, nexus), /exact reviewed archive/);
    metadata = original;
  }
  assert.equal(await f.adapter.resolveInstallMetadata("game", f.archive, null), null);
});
