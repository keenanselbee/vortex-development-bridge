"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Engine } = require("../src/extension/engine");
const { createAdapter } = require("../src/extension/adapter");
const client = require("../src/client/client");
const { atomicJson, readJson, inventory } = require("../src/protocol/files");
const { receipt } = require("../src/protocol/queue");

const TARGET = "eldenring-me3-game";

async function fixture(t) {
  const parent = path.resolve(__dirname, "../.codex-temp/mod-type-tests");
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
  const bridge = path.join(root, "bridge"), staging = path.join(root, "staging"), live = path.join(root, "live");
  for (const directory of [bridge, staging, live]) await fs.mkdir(directory);
  const config = { schemaVersion: 1, id: "sovereign", gameId: "eldenring", packages: [{ id: "main", displayName: "Sovereign",
    installation: "prepared-directory", modType: TARGET }] };
  const configPath = path.join(root, "vdb.json");
  await atomicJson(configPath, config);
  await client.register(bridge, configPath);
  const state = { app: { instanceId: "type-test-instance" }, persistent: { mods: { eldenring: {} }, profiles: {
    active: { id: "active", gameId: "eldenring", name: "Current", modState: {} },
    inactive: { id: "inactive", gameId: "eldenring", name: "Retained history", modState: {} },
    otherGame: { id: "otherGame", gameId: "other-game", modState: { unrelated: { enabled: true } } },
  } }, settings: { gameMode: { discovered: { eldenring: { path: live } } }, mods: { activator: { eldenring: "hardlink" } },
    automation: { deploy: true } }, session: { base: { activity: {}, toolsRunning: {} } } };
  const ids = ["retained-318", "retained-317"];
  for (const [index, id] of ids.entries()) {
    const buildId = String(index + 1).repeat(24);
    const directory = path.join(staging, id);
    await fs.mkdir(directory);
    await fs.writeFile(path.join(directory, "payload.txt"), `retained ${index}`);
    state.persistent.mods.eldenring[id] = { id, type: "", installationPath: id, state: "installed", archiveId: `archive-${index}`,
      attributes: { name: "Sovereign", version: index ? "3.1.7" : "3.1.8", logicalFileName: "Sovereign",
        vdbProjectId: "sovereign", vdbPackageId: "main", vdbBuildId: buildId, custom: { retained: true } },
      rules: [{ type: "after", reference: { id: "unrelated" } }], fileOverrides: [path.join(live, "user-choice.txt")] };
    await atomicJson(path.join(bridge, "builds", buildId + ".json"), { id: buildId, stagedId: id, projectId: "sovereign",
      packageId: "main", gameId: "eldenring", version: index ? "3.1.7" : "3.1.8", files: await inventory(directory) });
  }
  state.persistent.profiles.active.modState[ids[0]] = { enabled: false, enabledTime: 101, custom: "active history" };
  state.persistent.profiles.inactive.modState[ids[0]] = { enabled: false, enabledTime: 82 };
  state.persistent.profiles.inactive.modState[ids[1]] = { enabled: false, enabledTime: 70, custom: "inactive history" };
  state.persistent.mods.eldenring.unrelated = { id: "unrelated", type: "", state: "installed", installationPath: "unrelated",
    attributes: { name: "Unrelated", custom: 7 }, rules: [{ type: "before", reference: { id: ids[0] } }] };
  state.persistent.profiles.active.modState.unrelated = { enabled: true, enabledTime: 40 };
  await fs.writeFile(path.join(live, "unrelated.txt"), "preserve deployed bytes");
  const events = new EventEmitter();
  const emitted = [];
  const emit = events.emit.bind(events);
  events.emit = (name, ...args) => { emitted.push(name); return emit(name, ...args); };
  const dispatched = [];
  let gate = () => true;
  const api = { getState: () => state, events, store: { dispatch(action) {
    dispatched.push(structuredClone(action));
    if (gate(action)) state.persistent.mods[action.payload.gameId][action.payload.modId].type = action.payload.type;
    return action;
  } } };
  const roots = { "": live, [TARGET]: live };
  const game = { mergeMods: true, executable: () => "eldenring.exe", getModPaths: () => roots };
  const types = { [TARGET]: { options: { mergeMods: true } } };
  const vortex = { selectors: { activeGameId: () => "eldenring", activeProfile: () => state.persistent.profiles.active,
    installPathForGame: () => staging }, util: { getGame: () => game, getModType: id => types[id] },
    actions: { setModType: (gameId, modId, type) => ({ type: "SET_MOD_TYPE", payload: { gameId, modId, type } }) } };
  let processes = async () => [];
  const engine = new Engine(bridge, createAdapter(api, vortex, { runningProcesses: () => processes() }));
  await engine.tick();
  async function preview() {
    const request = await client.modType(bridge, config.id, "main");
    await engine.tick();
    return receipt(bridge, request.id);
  }
  async function apply(plan) {
    const request = await client.modType(bridge, config.id, "main", plan.id);
    await engine.tick();
    return receipt(bridge, request.id);
  }
  async function manifest(name = "vortex.deployment.json", files = [], extra = {}) {
    const filename = path.join(live, name);
    await atomicJson(filename, { version: 1, instance: state.app.instanceId, files, ...extra });
    return filename;
  }
  return { root, bridge, staging, live, config, configPath, state, ids, engine, api, roots, game, types, vortex,
    dispatched, emitted, preview, apply, manifest, gate: callback => { gate = callback; },
    processQuery: callback => { processes = callback; } };
}

test("explicit client preview and apply retype two disabled retained versions without changing profiles or files", async t => {
  const f = await fixture(t);
  const before = structuredClone(f.state);
  const stagingBefore = await inventory(f.staging), liveBefore = await inventory(f.live);
  const plan = await f.preview();
  assert.equal(plan.status, "completed");
  assert.deepEqual(plan.result.candidates.map(item => item.id), f.ids);
  assert.deepEqual(f.state, before, "preview must not mutate Vortex");
  assert.deepEqual(f.dispatched, []);
  const applied = await f.apply(plan);
  assert.equal(applied.status, "completed", applied.error);
  assert.deepEqual(applied.result.changed, f.ids);
  assert.deepEqual(applied.history.find(entry => entry.phase === "type-change-validated").changed, [], "later changes must not rewrite the earlier journal checkpoint");
  const expected = structuredClone(before);
  for (const id of f.ids) expected.persistent.mods.eldenring[id].type = TARGET;
  assert.deepEqual(f.state, expected, "only the requested type fields may change");
  assert.deepEqual(await inventory(f.staging), stagingBefore);
  assert.deepEqual(await inventory(f.live), liveBefore);
  assert.deepEqual(f.dispatched.map(action => action.type), ["SET_MOD_TYPE", "SET_MOD_TYPE"]);
  assert.deepEqual(f.emitted, [], "migration must not enable, deploy, purge, install, or launch");
  await f.engine.tick();
  assert.equal(f.dispatched.length, 2, "completed operations must not replay");
});

test("already matching enabled version remains unchanged while disabled retained siblings migrate", async t => {
  const f = await fixture(t);
  f.state.persistent.mods.eldenring.current = { id: "current", type: TARGET, state: "installed",
    attributes: { vdbProjectId: "sovereign", vdbPackageId: "main", version: "3.1.9" } };
  f.state.persistent.profiles.active.modState.current = { enabled: true, enabledTime: 500 };
  const current = structuredClone(f.state.persistent.mods.eldenring.current);
  const profiles = structuredClone(f.state.persistent.profiles);
  const plan = await f.preview();
  assert.equal(plan.status, "completed", plan.error);
  assert.deepEqual(plan.result.unchanged, ["current"]);
  assert.equal((await f.apply(plan)).status, "completed");
  assert.deepEqual(f.state.persistent.mods.eldenring.current, current);
  assert.deepEqual(f.state.persistent.profiles, profiles);
});

test("enabled retained version in an inactive profile blocks the whole migration", async t => {
  const f = await fixture(t);
  f.state.persistent.profiles.inactive.modState[f.ids[1]].enabled = true;
  const before = structuredClone(f.state);
  const plan = await f.preview();
  assert.equal(plan.status, "failed");
  assert.match(plan.error, /enabled in a profile/);
  assert.deepEqual(f.state, before);
  assert.deepEqual(f.dispatched, []);
});

test("silent Vortex action-check rejection fails without replay or profile edits", async t => {
  const f = await fixture(t);
  const before = structuredClone(f.state);
  const plan = await f.preview();
  f.gate(() => false);
  const failed = await f.apply(plan);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /Vortex rejected/);
  assert.deepEqual(f.state, before);
  await f.engine.tick();
  assert.equal(f.dispatched.length, 1);
});

test("final action rejects a profile edit made after readiness checks", async t => {
  const f = await fixture(t);
  const expected = f.engine.adapter.typeChangeState("eldenring");
  await f.engine.adapter.assertTypeChangeReady("eldenring");
  f.state.persistent.profiles.inactive.modState[f.ids[0]].enabled = true;
  await assert.rejects(f.engine.adapter.changeModType("eldenring", f.ids[0], "", TARGET, expected), /immediately before/);
  assert.deepEqual(f.dispatched, []);
  assert.equal(f.state.persistent.mods.eldenring[f.ids[0]].type, "");
});

for (const drift of ["changed", "missing", "malformed"]) {
  test(`final action rejects ${drift} registration during its last asynchronous readiness check`, async t => {
    const f = await fixture(t);
    const plan = await f.preview();
    const ready = f.engine.adapter.assertTypeChangeReady;
    let readinessChecks = 0;
    f.engine.adapter.assertTypeChangeReady = async (...args) => {
      await ready(...args);
      // Apply re-plans twice, checks before inventory, then checks immediately
      // before dispatch. Change registration during that final awaited check.
      if (++readinessChecks !== 4) return;
      const registrationPath = path.join(f.bridge, "projects", "sovereign.json");
      if (drift === "changed") {
        const registration = await readJson(registrationPath);
        registration.config.packages[0].modType = "another-type";
        await atomicJson(registrationPath, registration);
      } else if (drift === "missing") await fs.unlink(registrationPath);
      else await fs.writeFile(registrationPath, "malformed secret configuration contents");
    };
    // Process one exact request so tick's unrelated status enumeration does not
    // attempt to parse the deliberately malformed registration fixture afterward.
    const request = await client.modType(f.bridge, "sovereign", "main", plan.id);
    await f.engine.process(path.join(f.bridge, "requests", request.id + ".json"));
    const failed = await receipt(f.bridge, request.id);
    assert.equal(failed.status, "failed");
    assert.equal(readinessChecks, 4);
    assert.deepEqual(f.dispatched, [], "a changed or unreadable registration must reject before the first host action");
    assert.match(failed.error, /registered configuration.*immediately before/i);
    assert.equal(failed.error.includes("secret"), false);
    for (const id of f.ids) assert.equal(f.state.persistent.mods.eldenring[id].type, "");
  });
}

test("retained receipt drift during an apply action stops the remaining changes", async t => {
  const f = await fixture(t);
  const plan = await f.preview();
  const original = f.engine.adapter.changeModType;
  f.engine.adapter.changeModType = async (...args) => {
    await original(...args);
    const buildPath = path.join(f.bridge, "builds", "2".repeat(24) + ".json");
    await atomicJson(buildPath, { ...await readJson(buildPath), version: "changed" });
  };
  const failed = await f.apply(plan);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /build receipt changed/);
  assert.equal(f.dispatched.length, 1);
  assert.equal(f.state.persistent.mods.eldenring[f.ids[1]].type, "");
});

test("partial gate rejection retains an exact journal and does not replay or roll back accepted changes", async t => {
  const f = await fixture(t);
  const profiles = structuredClone(f.state.persistent.profiles);
  const plan = await f.preview();
  f.gate(action => action.payload.modId !== f.ids[1]);
  const failed = await f.apply(plan);
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.changed, [f.ids[0]]);
  assert.equal(failed.changing, f.ids[1]);
  assert.equal(f.state.persistent.mods.eldenring[f.ids[0]].type, TARGET);
  assert.equal(f.state.persistent.mods.eldenring[f.ids[1]].type, "");
  assert.deepEqual(f.state.persistent.profiles, profiles);
  await f.engine.tick();
  assert.equal(f.dispatched.length, 2);
  assert.equal((await f.apply(plan)).status, "failed", "the original plan cannot authorize recovery against changed state");
  assert.equal(f.dispatched.length, 2);
});

test("unexpected profile changes during a host action stop subsequent retained-version changes", async t => {
  const f = await fixture(t);
  const plan = await f.preview();
  f.gate(() => {
    f.state.persistent.profiles.inactive.modState[f.ids[1]].enabled = true;
    return true;
  });
  const failed = await f.apply(plan);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /profiles.*changed/i);
  assert.deepEqual(failed.changed, [f.ids[0]]);
  assert.equal(f.state.persistent.mods.eldenring[f.ids[1]].type, "");
  assert.equal(f.dispatched.length, 1);
  assert.equal(f.state.persistent.profiles.inactive.modState[f.ids[1]].enabled, true, "external changes must not be overwritten");
});

for (const drift of ["profile", "unrelated-mod", "config", "payload", "manifest"]) {
  test(`apply rejects ${drift} drift since the reviewed preview`, async t => {
    const f = await fixture(t);
    const manifest = await f.manifest();
    const plan = await f.preview();
    assert.equal(plan.status, "completed", plan.error);
    if (drift === "profile") f.state.persistent.profiles.inactive.modState[f.ids[1]].enabledTime++;
    if (drift === "unrelated-mod") f.state.persistent.mods.eldenring.unrelated.attributes.custom++;
    if (drift === "config") {
      f.config.packages[0].displayName = "Changed";
      await atomicJson(f.configPath, f.config);
      await client.register(f.bridge, f.configPath);
    }
    if (drift === "payload") await fs.writeFile(path.join(f.staging, f.ids[0], "payload.txt"), "changed retained bytes");
    if (drift === "manifest") await atomicJson(manifest, { version: 1, instance: f.state.app.instanceId, files: [], changed: true });
    const failed = await f.apply(plan);
    assert.equal(failed.status, "failed");
    assert.match(failed.error, /stale|drift/i);
    assert.deepEqual(f.dispatched, []);
  });
}

for (const kind of ["default", "stale-type", "second-root", "foreign-instance", "malformed"]) {
  test(`preview blocks ${kind} deployment ownership hazards`, async t => {
    const f = await fixture(t);
    if (kind === "malformed") await fs.writeFile(path.join(f.live, "vortex.deployment.json"), "{broken");
    else if (kind === "foreign-instance") await f.manifest(undefined, [], { instance: "another-instance" });
    else {
      const filename = kind === "default" ? "vortex.deployment.json" : "vortex.deployment.obsolete-type.json";
      const manifest = await f.manifest(filename, [{ source: f.ids[1].toUpperCase(), relPath: "payload.txt", time: 1 }]);
      if (kind === "second-root") {
        const other = path.join(f.root, "other-destination");
        await fs.mkdir(other);
        await fs.rename(manifest, path.join(other, filename));
        f.roots.other = other;
        f.types.other = { options: { mergeMods: true } };
      }
    }
    const plan = await f.preview();
    assert.equal(plan.status, "failed");
    assert.match(plan.error, /claims|schema|JSON|Expected/i);
    assert.deepEqual(f.dispatched, []);
  });
}

for (const layout of ["different-root", "default-per-mod", "target-per-mod", "dynamic-merge", "null-merge", "unknown-type"]) {
  test(`preview refuses ${layout} layouts`, async t => {
    const f = await fixture(t);
    if (layout === "different-root") {
      const other = path.join(f.root, "new-destination");
      await fs.mkdir(other);
      f.roots[TARGET] = other;
    }
    if (layout === "default-per-mod") f.game.mergeMods = false;
    if (layout === "target-per-mod") f.types[TARGET].options.mergeMods = false;
    if (layout === "dynamic-merge") f.types[TARGET].options.mergeMods = mod => mod.id;
    if (layout === "null-merge") f.types[TARGET].options.mergeMods = null;
    if (layout === "unknown-type") delete f.types[TARGET];
    const plan = await f.preview();
    assert.equal(plan.status, "failed");
    assert.match(plan.error, /destination|per-mod layout/);
    assert.deepEqual(f.dispatched, []);
  });
}

test("client requires a fresh capable host and an exact completed project/package preview", async t => {
  const f = await fixture(t);
  const statusPath = path.join(f.bridge, "status.json");
  const status = await readJson(statusPath);
  assert.ok(status.capabilities.includes("mod-type-change-v1"));
  await atomicJson(statusPath, { ...status, capabilities: [] });
  await assert.rejects(client.modType(f.bridge, "sovereign", "main"), /mod-type-change-v1/);
  await atomicJson(statusPath, { ...status, observedAt: new Date(0).toISOString() });
  await assert.rejects(client.modType(f.bridge, "sovereign", "main"), /mod-type-change-v1/);
  await f.engine.tick();
  const plan = await f.preview();
  await assert.rejects(client.modType(f.bridge, "another-project", "main", plan.id), /exact project and package/);
  const pending = await client.modType(f.bridge, "sovereign", "main");
  await assert.rejects(client.modType(f.bridge, "sovereign", "main", pending.id), /completed type-change plan/);
  assert.deepEqual(f.dispatched, []);
});

for (const busy of ["activity", "dialog", "game-tool", "process-query-unavailable", "game-process-running", "missing-action", "missing-type-api"]) {
  test(`preview refuses ${busy} state without modifying retained versions`, async t => {
    const f = await fixture(t);
    if (busy === "activity") f.state.session.base.activity.mods = ["deployment_pending"];
    if (busy === "dialog") f.state.session.base.uiBlockers = { review: true };
    if (busy === "game-tool") f.state.session.base.toolsRunning.game = { exePath: "eldenring.exe" };
    if (busy === "process-query-unavailable") f.processQuery(async () => { throw new Error("process inspection unavailable"); });
    if (busy === "game-process-running") f.processQuery(async () => [{ Name: "eldenring.exe", ExecutablePath: path.join(f.live, "eldenring.exe") }]);
    if (busy === "missing-action") delete f.vortex.actions.setModType;
    if (busy === "missing-type-api") delete f.vortex.util.getModType;
    const plan = await f.preview();
    assert.equal(plan.status, "failed");
    assert.match(plan.error, /Wait|Waiting|unavailable/);
    assert.deepEqual(f.dispatched, []);
  });
}
