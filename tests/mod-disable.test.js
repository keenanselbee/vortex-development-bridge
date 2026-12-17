"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createModDisableAdapter } = require("../src/extension/mod-disable-adapter");
const modDisable = require("../src/extension/mod-disable");
const { atomicJson, readJson, fingerprint, inventory } = require("../src/protocol/files");

async function fixture(t) {
  const parent = path.resolve(__dirname, "../.codex-temp/mod-disable-tests");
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
  const staging = path.join(root, "staging"), live = path.join(root, "live");
  await fs.mkdir(path.join(staging, "third-party"), { recursive: true });
  await fs.mkdir(live);
  await fs.writeFile(path.join(staging, "third-party", "shared.txt"), "retained third-party payload");
  await fs.writeFile(path.join(live, "shared.txt"), "other mod's winning payload");
  const config = { schemaVersion: 1, id: "registered-project", gameId: "game", packages: [{ id: "main" }] };
  const registrationPath = path.join(root, "projects", config.id + ".json");
  await atomicJson(registrationPath, { config });
  const state = { app: { instanceId: "disable-test" }, persistent: {
    mods: { game: { "third-party": { id: "third-party", state: "installed", type: "", installationPath: "third-party",
      archiveId: "keep-archive", attributes: { name: "External mod", source: "nexus", version: "2.4", modId: 99 },
      rules: [{ type: "after", reference: { id: "winner" } }], fileOverrides: ["shared.txt"] },
    winner: { id: "winner", state: "installed", installationPath: "winner", attributes: { keep: true } } } },
    profiles: { active: { id: "active", gameId: "game", name: "Named active profile", modState: {
      "third-party": { enabled: true, enabledTime: 42, custom: "keep" }, winner: { enabled: true } } },
    inactive: { id: "inactive", gameId: "game", modState: { "third-party": { enabled: true, enabledTime: 18 } } },
    otherGame: { id: "otherGame", gameId: "different", modState: { "third-party": { enabled: true } } } },
  }, settings: { gameMode: { discovered: { game: { path: live } } }, mods: { activator: { game: "hardlink" } },
    automation: { deploy: true } }, session: { base: { activity: {}, toolsRunning: {} } } };
  const roots = { "": live };
  let activeProfileId = "active", activeGameId = "game", actionGate = () => true, readiness = async () => {};
  let deployment = async callback => {
    await manifest([{ source: "winner", relPath: "shared.txt" }]);
    callback();
  };
  let notify = () => {};
  const actions = [], events = [];
  const api = { getState: () => state, store: { dispatch(action) {
    actions.push(structuredClone(action));
    if (actionGate(action)) {
      const entry = state.persistent.profiles[action.profileId].modState[action.modId];
      entry.enabled = action.enabled;
      entry.disabledTime = 1000;
    }
    return action;
  } }, events: { emit(name, ...args) {
    events.push({ name, args: args.map(arg => typeof arg === "function" ? "callback" : arg) });
    if (name === "deploy-mods") void deployment(args[0], ...args.slice(1)).catch(args[0]);
    else notify(name, ...args);
    return true;
  } } };
  const vortex = { util: { getGame: () => ({ getModPaths: () => roots }) }, actions: {
    setModEnabled: (profileId, modId, enabled) => ({ type: "SET_MOD_ENABLED", profileId, modId, enabled }),
  } };
  function context(gameId, profileId) {
    if (gameId !== activeGameId || (profileId && profileId !== activeProfileId)) throw new Error("The requested game/profile is not active");
    return { state, mods: state.persistent.mods[gameId], stagingRoot: staging, profile: state.persistent.profiles[activeProfileId] };
  }
  const engine = { root, adapter: createModDisableAdapter(api, vortex, context, (...args) => readiness(...args)) };
  const requestBase = { projectId: config.id, packageId: "main", configHash: fingerprint(config) };
  const checkpoints = [];
  let checkpoint = async () => {};
  async function progress(step) {
    checkpoints.push(structuredClone(step));
    await checkpoint(step);
  }
  async function preview(deploy = false, payload = {}) {
    const request = { ...requestBase, payload: { modId: "third-party", profileId: "active", deploy, ...payload } };
    const result = await modDisable.plan(engine, request, config);
    const plan = { id: randomUUID(), projectId: config.id, packageId: "main", status: "completed", operation: "plan-mod-disable", result };
    await atomicJson(path.join(root, "receipts", plan.id + ".json"), plan);
    return plan;
  }
  async function apply(plan, extra = {}) {
    return modDisable.apply(engine, { ...requestBase, payload: { planId: plan.id, planHash: fingerprint(plan.result) }, ...extra }, config, progress);
  }
  async function manifest(files, extra = {}, filename = "vortex.deployment.json", directory = live) {
    await atomicJson(path.join(directory, filename), { version: 1, instance: state.app.instanceId, files, ...extra });
  }
  await manifest([{ source: "third-party", relPath: "old.txt" }, { source: "winner", relPath: "shared.txt" }]);
  return { root, staging, live, config, state, roots, api, vortex, engine, actions, events, checkpoints, registrationPath,
    preview, apply, manifest, gate: callback => { actionGate = callback; }, readiness: callback => { readiness = callback; },
    checkpoint: callback => { checkpoint = callback; }, deployment: callback => { deployment = callback; },
    notify: callback => { notify = callback; }, activeProfile: id => { activeProfileId = id; }, activeGame: id => { activeGameId = id; } };
}

test("idle deployment progress permits planning but active progress and activity still block it", async t => {
  const f = await fixture(t);
  f.state.session.base.progress = { profile: { deploying: { percent: null } } };
  await f.preview();
  f.state.session.base.progress.profile.deploying.percent = NaN;
  await f.preview();
  f.state.session.base.progress.profile.deploying.percent = 0;
  await assert.rejects(f.preview(), /Wait for Vortex/);
  f.state.session.base.progress.profile.deploying.percent = null;
  f.state.session.base.activity.mods = ["deploying"];
  await assert.rejects(f.preview(), /Wait for Vortex/);
  f.state.session.base.activity.mods = [];
  f.state.session.notifications = { dialogs: [{ id: "needs-attention" }] };
  await assert.rejects(f.preview(), /Wait for Vortex/);
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.events, []);
});

test("preview and disable one exact third-party mod while retaining other profiles, settings, archives, and files", async t => {
  const f = await fixture(t);
  const before = structuredClone(f.state), staged = await inventory(f.staging), live = await inventory(f.live);
  const preview = await f.preview();
  assert.deepEqual(f.state, before);
  assert.deepEqual(f.actions, []);
  assert.equal(preview.result.previousEnabled, true);
  assert.equal(preview.result.profileName, "Named active profile");
  assert.equal(preview.result.name, "External mod");
  assert.equal(preview.result.deploymentOwnership.claims.length, 1);
  f.checkpoint(async step => {
    if (step.phase === "disabling-mod") {
      assert.equal(f.state.persistent.profiles.active.modState["third-party"].enabled, true);
      assert.equal(f.checkpoints[0].previousEnabled, true);
      assert.deepEqual(f.checkpoints[0].previousModState, before.persistent.profiles.active.modState["third-party"]);
    }
  });
  const result = await f.apply(preview);
  assert.equal(result.disabled, true);
  assert.equal(result.deployment, "not-requested");
  const expected = structuredClone(before);
  expected.persistent.profiles.active.modState["third-party"].enabled = false;
  expected.persistent.profiles.active.modState["third-party"].disabledTime = 1000;
  assert.deepEqual(f.state, expected);
  assert.deepEqual(await inventory(f.staging), staged);
  assert.deepEqual(await inventory(f.live), live);
  assert.deepEqual(f.events.map(event => event.name), ["mods-enabled"]);
  assert.equal(f.events[0].args[3].allowAutoDeploy, false);
  await assert.rejects(f.apply(preview), /stale/);
  assert.equal(f.actions.length, 1, "the old plan cannot replay a completed transition");
});

test("explicit reviewed deployment verifies ownership while another mod's conflict-winning file remains", async t => {
  const f = await fixture(t);
  const result = await f.apply(await f.preview(true));
  assert.equal(result.deployment, "verified");
  assert.equal(result.deploymentCallbackCompleted, true);
  assert.deepEqual(result.deploymentVerification.claims, []);
  assert.equal(await fs.readFile(path.join(f.live, "shared.txt"), "utf8"), "other mod's winning payload");
  assert.deepEqual(f.events.map(event => event.name), ["mods-enabled", "deploy-mods"]);
  assert.deepEqual(f.events[1].args, ["callback", "active", undefined, { manual: true }]);
});

test("an already disabled or absent profile selection remains unchanged without a disable action", async t => {
  for (const absent of [false, true]) {
    const f = await fixture(t);
    if (absent) delete f.state.persistent.profiles.active.modState["third-party"];
    else f.state.persistent.profiles.active.modState["third-party"].enabled = false;
    const before = structuredClone(f.state);
    const result = await f.apply(await f.preview());
    assert.equal(result.previousEnabled, false);
    assert.equal(result.changed, false);
    assert.deepEqual(f.state, before);
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.events, []);
  }
});

for (const drift of ["mod-identity", "mod-type", "other-profile", "selected-profile", "settings", "instance", "files", "ownership", "config"]) {
  test(`a reviewed plan rejects ${drift} drift before any host action`, async t => {
    const f = await fixture(t);
    const preview = await f.preview();
    if (drift === "mod-identity") f.state.persistent.mods.game["third-party"].archiveId = "replaced";
    if (drift === "mod-type") f.state.persistent.mods.game["third-party"].type = "other-type";
    if (drift === "other-profile") f.state.persistent.profiles.inactive.modState["third-party"].enabled = false;
    if (drift === "selected-profile") f.state.persistent.profiles.active.modState["third-party"].enabled = false;
    if (drift === "settings") f.state.settings.automation.deploy = false;
    if (drift === "instance") f.state.app.instanceId = "different-instance";
    if (drift === "files") await fs.writeFile(path.join(f.staging, "third-party", "shared.txt"), "drift");
    if (drift === "ownership") await f.manifest([]);
    if (drift === "config") f.config.packages[0].displayName = "changed";
    await assert.rejects(f.apply(preview), /stale|instance|identity/);
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.events, []);
  });
}

for (const drift of ["registration", "identity", "profile", "game-running"]) {
  test(`a ${drift} race at the durable pre-effect checkpoint stops the disable`, async t => {
    const f = await fixture(t);
    const preview = await f.preview();
    f.checkpoint(async step => {
      if (step.phase !== "disabling-mod") return;
      if (drift === "registration") await atomicJson(f.registrationPath, { config: { ...f.config, gameId: "changed" } });
      if (drift === "identity") f.state.persistent.mods.game["third-party"].attributes.version = "3.0";
      if (drift === "profile") f.activeProfile("inactive");
      if (drift === "game-running") f.readiness(async () => { throw new Error("Waiting for running game to close"); });
    });
    await assert.rejects(f.apply(preview), /changed|not active|running game/i);
    assert.deepEqual(f.actions, []);
    assert.deepEqual(f.events, []);
    assert.equal(f.checkpoints.at(-1).phase, "mod-disable-failed");
  });
}

test("an action creator race is rejected by the adapter's synchronous identity guard", async t => {
  const f = await fixture(t);
  const preview = await f.preview();
  const original = f.vortex.actions.setModEnabled;
  f.vortex.actions.setModEnabled = (...args) => {
    f.state.persistent.mods.game["third-party"].attributes.version = "changed just before dispatch";
    return original(...args);
  };
  await assert.rejects(f.apply(preview), /immediately before/);
  assert.deepEqual(f.actions, []);
});

test("a rejected public action is journaled without deployment or automatic rollback", async t => {
  const f = await fixture(t);
  const preview = await f.preview(true);
  f.gate(() => false);
  await assert.rejects(f.apply(preview), /rejected/);
  assert.equal(f.checkpoints.at(-1).phase, "mod-disable-failed-partial");
  assert.equal(f.checkpoints.at(-1).disabled, false);
  assert.deepEqual(f.events, []);
  assert.equal(f.actions.length, 1);
});

test("deployment failure retains the disabled transition and exact previous state for explicit recovery", async t => {
  const f = await fixture(t);
  const preview = await f.preview(true);
  f.deployment(async callback => callback(new Error("native deployment rejected")));
  await assert.rejects(f.apply(preview), /native deployment rejected/);
  const final = f.checkpoints.at(-1);
  assert.equal(final.phase, "mod-disable-failed-partial");
  assert.equal(final.disabled, true);
  assert.equal(final.deploymentStarted, true);
  assert.equal(final.deployment, "failed-or-unknown");
  assert.equal(f.state.persistent.profiles.active.modState["third-party"].enabled, false);
  assert.equal(f.checkpoints[0].previousModState.enabled, true);
  await assert.rejects(f.apply(preview), /stale/);
  assert.equal(f.actions.length, 1);
  assert.equal(f.events.filter(event => event.name === "deploy-mods").length, 1);
});

test("remaining ownership claims fail deployment verification and retain partial state", async t => {
  const f = await fixture(t);
  f.deployment(async callback => callback());
  await assert.rejects(f.apply(await f.preview(true)), /still owns deployed files/);
  assert.equal(f.checkpoints.at(-1).phase, "mod-disable-failed-partial");
  assert.equal(f.checkpoints.at(-1).disabled, true);
  assert.equal(f.checkpoints.at(-1).deployment, "verification-failed");
});

test("a removed or replaced installed identity after the action records disablement as unknown", async t => {
  const f = await fixture(t);
  const preview = await f.preview();
  f.notify(() => { delete f.state.persistent.mods.game["third-party"]; });
  await assert.rejects(f.apply(preview), /state changed/);
  assert.equal(f.checkpoints.at(-1).phase, "mod-disable-failed-partial");
  assert.equal(f.checkpoints.at(-1).disabled, null);
  assert.equal(f.checkpoints.at(-1).deployment, "not-requested");
});

for (const kind of ["missing", "malformed", "foreign-instance", "wrong-type-only"]) {
  test(`${kind} post-deployment ownership reports terminal pending verification rather than a verified removal`, async t => {
    const f = await fixture(t);
    f.deployment(async callback => {
      const filename = path.join(f.live, "vortex.deployment.json");
      if (kind === "missing" || kind === "wrong-type-only") await fs.unlink(filename);
      if (kind === "wrong-type-only") await f.manifest([], {}, "vortex.deployment.unrelated.json");
      if (kind === "malformed") await fs.writeFile(filename, "{broken");
      if (kind === "foreign-instance") await f.manifest([], { instance: "foreign" });
      callback();
    });
    const result = await f.apply(await f.preview(true));
    assert.equal(result.disabled, true);
    assert.equal(result.deploymentCallbackCompleted, true);
    assert.equal(result.deployment, "pending-verification");
    assert.equal(result.deploymentVerification.status, "pending");
    assert.equal(result.pending, undefined, "receipt must remain terminal so it cannot automatically redeploy");
  });
}

test("an unexpected other-profile mutation after the action is retained and stops deployment", async t => {
  const f = await fixture(t);
  const preview = await f.preview(true);
  f.notify(() => { f.state.persistent.profiles.inactive.modState["third-party"].enabled = false; });
  await assert.rejects(f.apply(preview), /state changed/);
  assert.equal(f.checkpoints.at(-1).disabled, true);
  assert.equal(f.state.persistent.profiles.inactive.modState["third-party"].enabled, false);
  assert.equal(f.events.some(event => event.name === "deploy-mods"), false);
});

test("reviewed deployment and exact profile choices cannot be added through the apply payload", async t => {
  const f = await fixture(t);
  const preview = await f.preview(false);
  const result = await f.apply(preview, { payload: { planId: preview.id, planHash: fingerprint(preview.result), deploy: true, profileId: "inactive" } });
  assert.equal(result.deployment, "not-requested");
  assert.equal(result.profileId, "active");
  assert.equal(f.events.some(event => event.name === "deploy-mods"), false);
});

test("a preview from another package or unverified receipt cannot authorize the action", async t => {
  const f = await fixture(t);
  const preview = await f.preview();
  await assert.rejects(f.apply(preview, { packageId: "different" }), /identity/);
  const saved = await readJson(path.join(f.root, "receipts", preview.id + ".json"));
  await atomicJson(path.join(f.root, "receipts", preview.id + ".json"), { ...saved, status: "running" });
  await assert.rejects(f.apply(preview), /identity/);
  assert.deepEqual(f.actions, []);
});
