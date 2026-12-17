"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { options, fixtureSource, assertPreserved, qualification, invokeCli, main } = require("../tools/mod-install-native-acceptance");

const IDS = { game: "vdb-install-acceptance-game", profile: "vdb-install-active", protectedProfile: "vdb-install-protected",
  old: "vdb-install-retained", unrelated: "vdb-install-unrelated", cancelA: "vdb-install-cancel-a", cancelB: "vdb-install-cancel-b" };

test("native installer runner requires explicit scope and accepts no instance, queue, profile, or archive redirection", async () => {
  const executable = path.resolve("Vortex.exe");
  assert.deepEqual(options(["--run", "--vortex", executable]), { executable });
  for (const args of [[], ["--run"], ["--run", "--vortex", "relative/Vortex.exe"],
    ["--run", "--vortex", executable, "--userdata", "working"], ["--run", "--vortex", executable, "--archive", "working.zip"],
    ["--run", "--vortex", path.resolve("other.exe")]]) {
    assert.throws(() => options(args), /Explicit native scope/);
  }
  await assert.rejects(main([]), /Explicit native scope/);
});

test("native installer fixture rejects another instance before registering or scheduling actions", () => {
  const source = fixtureSource({ data: path.resolve("isolated"), ids: IDS });
  const exports = {};
  vm.runInNewContext(source, { exports, require: name => name === "vortex-api"
    ? { util: { getVortexPath: () => path.resolve("working") } } : require(name) });
  assert.throws(() => exports.default({ api: {}, registerGame: () => assert.fail("Must validate isolation first"),
    once: () => assert.fail("Must not schedule fixture actions") }), /Fixture isolation mismatch/);
});

function snapshot() {
  return { activeGameId: IDS.game, activeProfileId: IDS.profile, mods: { old: { state: "installed", rules: [{ type: "after", reference: "retained" }] } },
    profiles: { [IDS.profile]: { modState: { old: { enabled: false, enabledTime: 123 } } },
      [IDS.protectedProfile]: { name: "Protected", modState: { old: { enabled: true, enabledTime: 456 } } } },
    downloads: { original: { localPath: "retained.zip", fileMD5: "original" } }, automation: { enable: true, deploy: true }, dialogs: [], events: [] };
}

test("preservation accepts only an inactive new active-profile selection while retaining every prior field", () => {
  const before = snapshot(), after = structuredClone(before);
  after.mods.new = { state: "installed" };
  after.profiles[IDS.profile].modState.new = { enabled: false };
  after.downloads.new = { localPath: "new.zip" };
  assert.doesNotThrow(() => assertPreserved(before, after, ["new"]));
  assert.deepEqual(before, snapshot());
  for (const mutate of [value => { value.profiles[IDS.profile].modState.new.enabled = true; },
    value => { value.profiles[IDS.protectedProfile].modState.new = { enabled: false }; },
    value => { value.profiles[IDS.profile].modState.old.enabledTime++; },
    value => { value.mods.old.rules = []; }, value => { value.downloads.original.localPath = "changed.zip"; },
    value => { value.automation.enable = false; }, value => { value.activeProfileId = IDS.protectedProfile; },
    value => { value.dialogs.push({ title: "Replace existing mod" }); },
    value => { value.events.push({ name: "install-dependencies" }); }, value => { value.events.push({ name: "deploy-mods" }); },
    value => { value.events.push({ name: "mods-enabled" }); }]) {
    const changed = structuredClone(after);
    mutate(changed);
    assert.throws(() => assertPreserved(before, changed, ["new"]));
  }
});

test("native qualification stays held until collision, cancellation, and page/CLI gates have actual results", () => {
  const initial = qualification([]);
  assert.equal(initial.status, "held");
  assert.ok(initial.missing.includes("native-nexus-version-collision"));
  assert.ok(initial.missing.includes("cancellation-and-late-callback"));
  assert.ok(initial.missing.includes("page-cli-smoke"));
  assert.ok(initial.missing.includes("normal-close-interrupted-no-replay"));
  const passed = initial.missing.map(name => ({ name, result: { status: "passed" } }));
  assert.equal(qualification(passed).status, "passed");
  passed[0].result.status = "failed";
  assert.equal(qualification(passed).status, "held");
});

test("download preservation allows unknown local metadata and expiry refresh while rejecting byte, ID, game, path, or Nexus identity changes", () => {
  const before = snapshot();
  before.downloads.original = { id: "original", game: [IDS.game], localPath: "retained.zip", fileMD5: "abc123", size: 123,
    received: 123, state: "finished", installed: { gameId: IDS.game, modId: "retained-mod" }, modInfo: {} };
  before.downloads.nexus = { id: "nexus", game: [IDS.game], localPath: "verified.zip", fileMD5: "def456", size: 456,
    received: 456, state: "finished", modInfo: { source: "nexus", meta: { source: "nexus", gameId: IDS.game,
      fileMD5: "def456", fileSizeBytes: 456, fileVersion: "1.0.0", fileName: "verified.zip", expires: 100,
      sourceURI: `nxm://${IDS.game}/mods/10/files/20`, details: { modId: 10, fileId: 20 } } } };
  const after = structuredClone(before);
  after.downloads.original.modInfo = { source: "unknown", meta: { gameId: IDS.game, fileMD5: "abc123", fileSizeBytes: 123,
    fileVersion: "", sourceURI: "", expires: 200 } };
  after.downloads.nexus.modInfo.meta.expires = 300;
  after.downloads.nexus.modInfo.nexus = { ids: { gameId: IDS.game, modId: "10", fileId: "20" } };
  assert.doesNotThrow(() => assertPreserved(before, after));
  for (const mutate of [value => { delete value.downloads.original; }, value => { value.downloads.original.id = "changed"; },
    value => { value.downloads.original.game = ["other-game"]; }, value => { value.downloads.original.localPath = "changed.zip"; },
    value => { value.downloads.original.fileMD5 = "changed"; }, value => { value.downloads.original.size++; },
    value => { value.downloads.original.installed.modId = "other-mod"; }, value => { value.downloads.original.modInfo.meta.fileMD5 = "changed"; },
    value => { value.downloads.nexus.modInfo.meta.details.fileId++; }, value => { value.downloads.nexus.modInfo.nexus.ids.modId = "999"; },
    value => { value.downloads.nexus.modInfo.meta.sourceURI = "nxm://other-game/mods/10/files/20"; }]) {
    const changed = structuredClone(after);
    mutate(changed);
    assert.throws(() => assertPreserved(before, changed));
  }
});

function fixtureHarness({ referenceMisses = 0 } = {}) {
  const data = path.resolve("isolated-test-instance"), files = new Map(), calls = [], events = new EventEmitter();
  const config = { data, ids: IDS, game: path.join(data, "game"), staging: path.join(data, "staging"), downloads: path.join(data, "downloads"),
    externalArchive: path.join(data, "external.zip"), collisionArchive: path.join(data, "collision.zip"),
    syntheticMetadata: { fileMD5: "synthetic-md5", fileName: "collision.zip", fileSizeBytes: 10, details: { fileId: 91003 } },
    cancelArchive: path.join(data, "cancel.zip"),
    cancelMetadata: { fileMD5: "cancel-md5", fileName: "cancel.zip", fileSizeBytes: 20, details: { fileId: 92003 } },
    interruptionSha256: "a".repeat(64), interruptionModId: "vdb-import-" + "a".repeat(64) };
  const state = { app: { instanceId: "isolated" }, persistent: { profiles: {}, mods: { [IDS.game]: {} }, downloads: { files: {} } },
    settings: { automation: {}, mods: { activator: {} } }, session: { notifications: { dialogs: [] } } };
  const selectors = { activeGameId: () => IDS.game, activeProfile: () => state.persistent.profiles[IDS.profile],
    installPathForGame: () => config.staging, downloadPathForGame: () => path.join(config.downloads, IDS.game) };
  const actions = Object.fromEntries(["setAutoDeployment", "setAutoInstall", "setAutoEnable", "setDownloadPath", "addDiscoveredGame", "setInstallPath",
    "setActivator", "setProfile", "setNextProfile", "setModEnabled"].map(name => [name, (...args) => ({ name, args })]));
  const api = { events, getState: () => state, onAsync: (name, callback) => { calls.push({ name: "onAsync", event: name, callback }); },
    closeDialog: (id, action, choices) => { calls.push({ name: "closeDialog", id, action, choices }); state.session.notifications.dialogs = []; },
    saveModMeta: value => { calls.push({ name: "saveModMeta", value }); },
    lookupModReference: async reference => {
      calls.push({ name: "lookupModReference", reference });
      if (referenceMisses > 0) { referenceMisses--; return []; }
      return [{ key: "native-name-index", value: { source: "nexus", gameId: IDS.game,
        ...(reference.fileExpression === "cancel.zip" ? config.cancelMetadata : config.syntheticMetadata) } }];
    },
    lookupModMeta: async input => {
      calls.push({ name: "lookupModMeta", input });
      return [{ value: { source: "nexus", gameId: IDS.game,
        ...(input.fileMD5 === "cancel-md5" ? config.cancelMetadata : config.syntheticMetadata) } }];
    },
    store: { dispatch: ({ name, args }) => {
      calls.push({ name, args });
      if (name === "setProfile") state.persistent.profiles[args[0].id] = args[0];
      else if (name === "setModEnabled") state.persistent.profiles[args[0]].modState[args[1]] = { enabled: args[2] };
      else if (name === "setAutoEnable") state.settings.automation.enable = args[0];
      else if (name === "setAutoDeployment") state.settings.automation.deploy = args[0];
      else if (name === "setAutoInstall") state.settings.automation.install = args[0];
      else if (name === "setActivator") state.settings.mods.activator[args[0]] = args[1];
    } } };
  events.on("create-mod", (game, mod, callback) => { calls.push({ name: "create-mod", mod }); state.persistent.mods[game][mod.id] = mod; callback(null); });
  events.on("import-downloads", (archives, callback, silent) => { calls.push({ name: "import-downloads", archives, silent }); callback(["external-download"]); });
  events.on("start-install-download", (downloadId, options, callback) => {
    calls.push({ name: "start-install-download", downloadId, options });
    callback(null, "external-target");
    events.emit("did-install-mod", IDS.game, downloadId, "external-target");
  });
  events.on("show-main-page", id => calls.push({ name: "show-main-page", id }));
  const page = { height: 24 };
  let tick;
  const exports = {}, source = fixtureSource(config);
  vm.runInNewContext(source, { exports, Buffer, process, setTimeout, clearTimeout, setImmediate,
    window: { api: { window: { getId: async () => "isolated-window", close: async id => calls.push({ name: "normal-close", id }) } } },
    document: { body: { innerText: "Install a game mod" }, querySelectorAll: () => [
      { textContent: "Install a game mod", getBoundingClientRect: () => ({ height: page.height }) }] },
    setInterval: callback => { tick = callback; return { unref() {} }; },
    require: name => name === "vortex-api" ? { util: { getVortexPath: () => data }, selectors, actions }
      : name === "node:fs" ? { writeFileSync: (target, bytes) => { calls.push({ name: "write-file", target }); files.set(target, bytes); },
        renameSync: (source, target) => { files.set(target, files.get(source)); files.delete(source); },
        readdirSync: directory => [...files.keys()].filter(file => path.dirname(file) === directory).map(file => path.basename(file)),
        readFileSync: target => { if (!files.has(target)) throw new Error("Missing fixture file"); return files.get(target); }, mkdirSync() {} }
        : require(name) });
  exports.default({ api, registerGame: game => calls.push({ name: "registerGame", game }), once: callback => callback() });
  let commandCount = 0;
  async function command(action) {
    await tick();
    const heartbeat = JSON.parse(files.get(path.join(data, "mod-install-heartbeat.json")));
    const id = `test-${++commandCount}-${action}`;
    files.set(path.join(data, "mod-install-command.json"), JSON.stringify({ action, id, session: heartbeat.session }));
    await tick();
    return JSON.parse(files.get(path.join(data, "mod-install-command-result.json")));
  }
  return { command, calls, state, config, page, files, events };
}

test("fixture setup seeds only retained records and both profiles through public actions with automation enabled", async () => {
  const harness = fixtureHarness();
  const result = await harness.command("setup");
  assert.equal(result.status, "completed", result.error);
  assert.deepEqual(harness.calls.filter(call => call.name === "create-mod").map(call => call.mod.id), [IDS.old, IDS.unrelated]);
  assert.equal(harness.calls.filter(call => call.name === "start-install-download").length, 0);
  assert.deepEqual(harness.state.settings.automation, { deploy: true, install: true, enable: true });
  assert.equal(harness.state.persistent.profiles[IDS.profile].modState[IDS.old].enabled, false);
  assert.equal(harness.state.persistent.profiles[IDS.protectedProfile].modState[IDS.old].enabled, true);
  assert.equal(harness.calls.filter(call => call.name === "saveModMeta").length, 0, "Basic installation coverage must precede synthetic metadata work");
  assert.equal(harness.calls.filter(call => call.name === "lookupModMeta").length, 0);
  const marker = path.join(harness.config.downloads, "__vortex_downloads_folder");
  assert.deepEqual(JSON.parse(harness.files.get(marker)), { instance: "isolated" });
  assert.ok(harness.calls.findIndex(call => call.name === "write-file" && call.target === marker)
    < harness.calls.findIndex(call => call.name === "setDownloadPath"));
  assert.equal(harness.state.persistent.mods[IDS.game][IDS.old].attributes.newestFileId, 91003);
});

test("metadata seeding waits for the public name index before closure and defers MD5 lookups until the separate verification phase", async () => {
  const harness = fixtureHarness({ referenceMisses: 1 });
  assert.equal((await harness.command("setup")).status, "completed");
  const seedResult = await harness.command("seed-metadata");
  assert.equal(seedResult.status, "completed", seedResult.error);
  assert.equal(harness.calls.filter(call => call.name === "saveModMeta").length, 2);
  const nameLookups = harness.calls.filter(call => call.name === "lookupModReference");
  assert.equal(nameLookups.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(nameLookups[0].reference)), { fileExpression: "collision.zip", versionMatch: "*" });
  assert.deepEqual(JSON.parse(JSON.stringify(nameLookups.at(-1).reference)), { fileExpression: "cancel.zip", versionMatch: "*" });
  assert.equal(harness.calls.filter(call => call.name === "lookupModMeta").length, 0, "The insertion barrier must never poll the poisonable MD5 path");
  const seeded = JSON.parse(harness.files.get(path.join(harness.config.data, "mod-install-metadata.json")));
  assert.equal(seeded.phase, "seeded-awaiting-normal-restart");
  assert.equal(seeded.barriers.length, 2);
  assert.equal(seeded.barriers[0].phase, "seed-name-index-visible");
  assert.equal(seeded.barriers[0].attempts, 2);
  assert.equal(seeded.barriers[1].observed[0].fileMD5, "cancel-md5");
  const verified = await harness.command("verify-metadata");
  assert.equal(verified.status, "completed", verified.error);
  assert.equal(harness.calls.filter(call => call.name === "lookupModMeta").length, 2);
  const observed = JSON.parse(harness.files.get(path.join(harness.config.data, "mod-install-metadata.json")));
  assert.equal(observed.phase, "lookup-after-normal-restart");
  assert.equal(observed.expected.details.fileId, 92003);
  assert.equal(observed.observed[0].fileMD5, "cancel-md5");
});

test("external fixture operation uses the actual public import/install event contract and cannot select another archive", async () => {
  const harness = fixtureHarness();
  const result = await harness.command("external-install");
  assert.equal(result.status, "completed", result.error);
  const imported = harness.calls.find(call => call.name === "import-downloads");
  assert.deepEqual(Array.from(imported.archives), [harness.config.externalArchive]);
  assert.equal(imported.silent, true);
  const installed = harness.calls.find(call => call.name === "start-install-download");
  assert.equal(installed.downloadId, "external-download");
  assert.equal(installed.options.allowAutoEnable, false);
  assert.equal(installed.options.forceInstaller, "fallback");
  assert.ok(result.snapshot.events.some(item => item.name === "did-install-mod" && item.args[1] === "external-download"));
  const refused = await harness.command("arbitrary-install");
  assert.equal(refused.status, "failed");
  assert.equal(refused.error, "Unknown fixture action");
  assert.equal(harness.calls.filter(call => call.name === "start-install-download").length, 1);
});

test("cancellation fixture preserves two retained versions and dismisses only its exact native dialog with Cancel", async () => {
  const harness = fixtureHarness();
  assert.equal((await harness.command("setup")).status, "completed");
  assert.equal((await harness.command("seed-cancellation")).status, "completed");
  assert.equal(harness.state.persistent.mods[IDS.game][IDS.cancelA].attributes.newestFileId, 92003);
  assert.equal(harness.state.persistent.mods[IDS.game][IDS.cancelB].attributes.newestFileId, 92003);
  harness.state.session.notifications.dialogs = [{ id: "unexpected", type: "question", title: "Replace user data", actions: ["Cancel", "Replace"] }];
  assert.equal((await harness.command("cancel-native-dialog")).status, "failed");
  assert.equal(harness.calls.filter(call => call.name === "closeDialog").length, 0);
  harness.state.session.notifications.dialogs = [{ id: "native-cancel", type: "question", title: "Synthetic cancellation collision",
    actions: ["Cancel", "Update all profiles", "Update current profile"] }];
  assert.equal((await harness.command("cancel-native-dialog")).status, "completed");
  const closed = harness.calls.find(call => call.name === "closeDialog");
  assert.equal(closed.id, "native-cancel");
  assert.equal(closed.action, "Cancel");
  assert.equal(closed.choices.remember, false);
  assert.equal(harness.calls.filter(call => call.name === "start-install-download").length, 0);
});

test("bundled CLI smoke accepts only queued JSON and propagates genuine child failures", async () => {
  const client = path.resolve("candidate/client/vdb.cjs"), cwd = path.resolve("isolated");
  const request = { id: "queued-native", status: "pending" };
  let invocation;
  const result = await invokeCli(client, ["plan-mod-install", "--input", "fixture.json"], cwd, async (...args) => {
    invocation = args;
    throw Object.assign(new Error("Queued exit code"), { code: 2, stdout: JSON.stringify(request) });
  });
  assert.deepEqual(result, request);
  assert.equal(invocation[0], process.execPath);
  assert.deepEqual(invocation[1], [client, "plan-mod-install", "--input", "fixture.json"]);
  assert.equal(invocation[2].cwd, cwd);
  assert.equal(invocation[2].shell, false);
  assert.equal(invocation[2].windowsHide, true);
  const queued = { id: "queued-native", status: "queued" };
  assert.deepEqual(await invokeCli(client, [], cwd, async () => ({ stdout: JSON.stringify(queued) })), queued);
  await assert.rejects(invokeCli(client, [], cwd, async () => { throw Object.assign(new Error("Actual failure"), { code: 1 }); }), /Actual failure/);
  await assert.rejects(invokeCli(client, [], cwd, async () => ({ stdout: JSON.stringify({ status: "completed", id: "wrong" }) })), /queued installation/);
});

test("page smoke navigates the bridge page and requires its installer heading to have visible geometry", async () => {
  const harness = fixtureHarness();
  assert.equal((await harness.command("page-smoke")).status, "completed");
  assert.equal(harness.calls.find(call => call.name === "show-main-page").id, "vortex-development-bridge");
  harness.page.height = 0;
  const hidden = await harness.command("page-smoke");
  assert.equal(hidden.status, "failed");
  assert.match(hidden.error, /not rendered/);
});

function interruptionReceipt(harness, status = "running") {
  const receipt = { id: "11111111-1111-4111-8111-111111111111", status, operation: "apply-mod-install", gameId: IDS.game,
    archiveSha256: harness.config.interruptionSha256, expectedModId: harness.config.interruptionModId,
    downloadId: "interrupted-download", importStarted: true, installStarted: true, phase: "install-started" };
  const file = path.join(harness.config.data, "vortex-development-bridge", "receipts", receipt.id + ".json");
  harness.files.set(file, JSON.stringify(receipt));
  return { file, receipt };
}

test("normal-close interruption observes only the armed exact installed identity and preserves its running checkpoint", async () => {
  const harness = fixtureHarness(), original = interruptionReceipt(harness);
  assert.equal((await harness.command("arm-interruption")).status, "completed");
  assert.equal((await harness.command("arm-interruption")).status, "failed");
  harness.events.emit("did-install-mod", "wrong-game", "interrupted-download", harness.config.interruptionModId);
  harness.events.emit("did-install-mod", IDS.game, "interrupted-download", "wrong-mod");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.calls.filter(call => call.name === "normal-close").length, 0);
  harness.events.emit("did-install-mod", IDS.game, "interrupted-download", harness.config.interruptionModId);
  await new Promise(resolve => setImmediate(resolve));
  const checkpoint = JSON.parse(harness.files.get(path.join(harness.config.data, "mod-install-interruption.json")));
  assert.equal(checkpoint.status, "normal-close-requested");
  assert.deepEqual(checkpoint.receipt, original.receipt);
  assert.equal(checkpoint.downloadId, "interrupted-download");
  assert.equal(checkpoint.expectedModId, harness.config.interruptionModId);
  assert.equal(harness.files.get(original.file), JSON.stringify(original.receipt), "The fixture must never change the candidate's receipt");
  assert.equal(harness.calls.filter(call => call.name === "normal-close").length, 1);
  harness.events.emit("did-install-mod", IDS.game, "interrupted-download", harness.config.interruptionModId);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.calls.filter(call => call.name === "normal-close").length, 1);
});

test("normal-close interruption refuses a completed operation and retains a diagnostic without closing", async () => {
  const harness = fixtureHarness(), original = interruptionReceipt(harness, "completed");
  assert.equal((await harness.command("arm-interruption")).status, "completed");
  harness.events.emit("did-install-mod", IDS.game, "interrupted-download", harness.config.interruptionModId);
  await new Promise(resolve => setImmediate(resolve));
  const checkpoint = JSON.parse(harness.files.get(path.join(harness.config.data, "mod-install-interruption.json")));
  assert.equal(checkpoint.status, "failed");
  assert.match(checkpoint.error, /exact running installation checkpoint/);
  assert.equal(harness.calls.filter(call => call.name === "normal-close").length, 0);
  assert.equal(harness.files.get(original.file), JSON.stringify(original.receipt));
});
