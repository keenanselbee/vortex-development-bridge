"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { loadIdentity, verify } = require("../src/extension/artifact-retirement");
const { createAdapter } = require("../src/extension/adapter");
const { atomicJson, fingerprint, inventory } = require("../src/protocol/files");
const { makeRequest } = require("../src/protocol/queue");

async function fixture(t) {
  const parent = path.resolve(__dirname, "../.codex-temp/tests");
  const root = path.join(parent, "artifact-retirement-" + crypto.randomUUID());
  const bridge = path.join(root, "bridge"), staging = path.join(root, "staging"), live = path.join(root, "live"), other = path.join(root, "other");
  let passed = false;
  t.after(async () => {
    if (!passed) { t.diagnostic(`Retained failed retirement fixture: ${root}`); return; }
    assert.equal(path.dirname(path.resolve(root)), parent);
    async function ordinary(directory) {
      assert.equal((await fs.lstat(directory)).isSymbolicLink(), false);
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false);
        if (entry.isDirectory()) await ordinary(path.join(directory, entry.name));
      }
    }
    await ordinary(root); await fs.rm(root, { recursive: true });
  });
  for (const directory of [bridge, staging, live, other]) await fs.mkdir(directory, { recursive: true });
  const config = { schemaVersion: 1, id: "demo", gameId: "game", packages: [{ id: "main", displayName: "Retirement fixture", installation: "prepared-directory" }] };
  const registration = { config }, configPath = path.join(bridge, "projects/demo.json");
  await atomicJson(configPath, registration);
  const files = [{ path: "one.txt", size: 3, sha256: "a".repeat(64) }], contentHash = fingerprint(files), configHash = fingerprint(config);
  const id = fingerprint({ project: "demo", package: "main", version: "1.0.0", contentHash, configHash }).slice(0, 24);
  const build = { id, projectId: "demo", packageId: "main", gameId: "game", configHash, stagedId: `vdb-demo-main-${id}`, version: "1.0.0", files };
  const selection = { buildId: id, packageId: "main", version: build.version, files, contentHash };
  const state = { app: { instanceId: "retirement-fixture" }, persistent: { mods: { game: {}, other: {} },
    profiles: { active: { id: "active", gameId: "other", modState: {} }, inactive: { id: "inactive", gameId: "game", modState: {} } } },
    settings: { profiles: { nextProfileId: "active" }, gameMode: { discovered: { game: { path: live } } } },
    session: { base: { activity: {}, uiBlockers: {}, toolsRunning: {}, progress: { profile: { deploying: { percent: null } } } }, notifications: { dialogs: [] } } };
  const roots = { "": live, extra: other };
  const api = { getState: () => state, store: { dispatch: () => assert.fail("Retirement cannot dispatch") },
    events: { emit: () => assert.fail("Retirement cannot emit events") } };
  const vortex = { selectors: { activeGameId: () => "other", activeProfile: () => state.persistent.profiles.active,
    installPathForGame: () => staging }, util: { getGame: () => ({ getModPaths: () => roots }) }, actions: {} };
  const engine = { root: bridge, adapter: createAdapter(api, vortex) };
  async function request(operation = "stage", protocolVersion = 1) {
    const value = operation === "stage" ? makeRequest(registration, "main", "stage", selection) : {
      protocolVersion, id: crypto.randomUUID(), operation: "finish", projectId: "demo", packageId: "main", configHash,
      createdAt: new Date().toISOString(), generation: 1,
      payload: { builds: [selection], stageOnly: true, profileId: null, ...(protocolVersion === 3 ? { profileScope: "stage-only" } : {}) },
    };
    const file = path.join(bridge, "requests", value.id + ".json"); await atomicJson(file, value);
    return { value, file };
  }
  return { root, bridge, staging, live, other, engine, config, configPath, build, selection, state, roots, request,
    record: () => atomicJson(path.join(bridge, "builds", id + ".json"), build), done: () => { passed = true; } };
}

test("existing deterministic records survive metadata configuration changes and do not scan unrelated request history", async t => {
  const f = await fixture(t); await f.record();
  const original = fingerprint(f.build);
  f.config.packages[0].displayName = "New display label"; await atomicJson(f.configPath, { config: f.config });
  await fs.mkdir(path.join(f.bridge, "requests")); await fs.writeFile(path.join(f.bridge, "requests/broken.json"), "malformed");
  const result = await loadIdentity(f.engine, f.build.id);
  assert.deepEqual(result, { build: f.build, recordHash: original });
  assert.equal(result.build.configHash, f.build.configHash); f.done();
});

test("missing records reconstruct only unanimous exact stage and both Finish protocol manifests without writing a build", async t => {
  const f = await fixture(t), staged = await f.request();
  staged.value.createdAt = "2026-01-01T00:00:00.000Z"; staged.value.expiresAt = "2026-01-01T00:30:00.000Z";
  await atomicJson(staged.file, staged.value); await f.request("finish", 2); await f.request("finish", 3);
  const before = await inventory(f.bridge), result = await loadIdentity(f.engine, f.build.id);
  assert.deepEqual(result, { build: f.build, recordHash: null });
  assert.deepEqual(await inventory(f.bridge), before);
  await assert.rejects(fs.access(path.join(f.bridge, "builds", f.build.id + ".json")), { code: "ENOENT" }); f.done();
});

test("missing identity, malformed records, mismatched registration, and disagreeing historical selections hold", async t => {
  const f = await fixture(t);
  await assert.rejects(loadIdentity(f.engine, f.build.id), /No exact historical/);
  const request = await f.request();
  f.config.packages[0].displayName = "Changed"; await atomicJson(f.configPath, { config: f.config });
  await assert.rejects(loadIdentity(f.engine, f.build.id), /registration changed/);
  f.config.packages[0].displayName = "Retirement fixture"; await atomicJson(f.configPath, { config: f.config });
  request.value.payload.contentHash = "b".repeat(64); await atomicJson(request.file, request.value);
  await assert.rejects(loadIdentity(f.engine, f.build.id), /selections disagree/);
  await f.record();
  f.build.files = [...f.build.files, { ...f.build.files[0], path: "ONE.TXT" }]; await f.record();
  await assert.rejects(loadIdentity(f.engine, f.build.id), /Ambiguous historical/); f.done();
});

test("obsolete request configuration reconstructs only with unanimous valid durable game identities", async t => {
  const f = await fixture(t); await f.request();
  f.config.packages[0].displayName = "Updated label"; await atomicJson(f.configPath, { config: f.config });
  const corroborator = { ...f.build, version: "1.0.1" };
  corroborator.id = fingerprint({ project: corroborator.projectId, package: corroborator.packageId, version: corroborator.version,
    contentHash: fingerprint(corroborator.files), configHash: corroborator.configHash }).slice(0, 24);
  corroborator.stagedId = `vdb-demo-main-${corroborator.id}`;
  const file = path.join(f.bridge, "builds", corroborator.id + ".json"); await atomicJson(file, corroborator);
  const before = await inventory(f.bridge), result = await loadIdentity(f.engine, f.build.id);
  assert.deepEqual(result.build, f.build); assert.equal(result.recordHash, null);
  assert.deepEqual(result.corroboration, [{ buildId: corroborator.id, recordHash: fingerprint(corroborator), gameId: "game" }]);
  assert.deepEqual(await inventory(f.bridge), before);
  corroborator.gameId = "other"; await atomicJson(file, corroborator);
  await assert.rejects(loadIdentity(f.engine, f.build.id), /conflicting game identities/);
  corroborator.gameId = "game"; delete corroborator.files; await atomicJson(file, corroborator);
  await assert.rejects(loadIdentity(f.engine, f.build.id), /Invalid historical build identity/); f.done();
});

test("inactive-game retirement proves all roots and stable absence without changing Vortex or disk", async t => {
  const f = await fixture(t); await f.record();
  const beforeState = structuredClone(f.state), beforeFiles = await inventory(f.root);
  const proof = await verify(f.engine, f.build);
  assert.equal(proof.kind, "unstaged-retirement"); assert.equal(proof.instanceId, f.state.app.instanceId);
  assert.deepEqual(proof.roots, f.roots); assert.equal(proof.directories.length, 3);
  assert.deepEqual(proof.registeredClaims, []); assert.deepEqual(proof.profileMembership, []);
  assert.deepEqual(await verify(f.engine, f.build), proof);
  assert.deepEqual(f.state, beforeState); assert.deepEqual(await inventory(f.root), beforeFiles); f.done();
});

test("any registered claim, disabled profile membership, or unregistered canonical staging entry holds retirement", async t => {
  const f = await fixture(t);
  for (const [game, id, mod] of [["game", f.build.stagedId, {}], ["other", "alias", { id: f.build.stagedId }],
    ["other", "alias", { attributes: { vdbBuildId: f.build.id } }], ["game", "alias", { installationPath: f.build.stagedId }],
    ["game", "alias", { installationPath: path.join(f.staging, f.build.stagedId) }]]) {
    f.state.persistent.mods[game][id] = mod;
    await assert.rejects(verify(f.engine, f.build), /Vortex still claims/); delete f.state.persistent.mods[game][id];
  }
  f.state.persistent.profiles.inactive.modState[f.build.stagedId] = { enabled: false };
  await assert.rejects(verify(f.engine, f.build), /profile still retains/);
  delete f.state.persistent.profiles.inactive.modState[f.build.stagedId];
  const canonical = path.join(f.staging, f.build.stagedId); await fs.mkdir(canonical);
  await assert.rejects(verify(f.engine, f.build), /canonical staging entry remains/);
  await fs.rmdir(canonical); f.done();
});

test("every deployment root is checked for claims, foreign or malformed manifests, and proof changes", async t => {
  const f = await fixture(t), filename = path.join(f.other, "vortex.deployment.extra.json");
  const document = { version: 1, instance: f.state.app.instanceId, files: [{ source: f.build.stagedId }] };
  await atomicJson(filename, document); await assert.rejects(verify(f.engine, f.build), /deployment claims/);
  document.files = []; document.instance = "foreign"; await atomicJson(filename, document);
  await assert.rejects(verify(f.engine, f.build), /another Vortex instance/);
  document.instance = f.state.app.instanceId; document.files = [{ unknown: true }]; await atomicJson(filename, document);
  await assert.rejects(verify(f.engine, f.build), /unsupported schema/);
  document.files = []; await atomicJson(filename, document);
  const first = await verify(f.engine, f.build); assert.equal(first.manifests.length, 1);
  document.files = [{ source: "unrelated" }]; await atomicJson(filename, document);
  assert.notDeepEqual((await verify(f.engine, f.build)).manifests, first.manifests); f.done();
});

test("busy, transitioning, missing-instance, and incomplete-root states withhold retirement", async t => {
  const f = await fixture(t), baseline = structuredClone(f.state);
  for (const mutate of [value => { value.session.base.activity = { install: ["active"] }; },
    value => { value.session.base.uiBlockers = { native: true }; }, value => { value.session.base.toolsRunning = { game: true }; },
    value => { value.session.notifications.dialogs = [{}]; }, value => { value.session.base.progress.profile.deploying.percent = 0; },
    value => { value.settings.profiles.nextProfileId = "inactive"; }, value => { delete value.app.instanceId; },
    value => { delete value.persistent.profiles; }, value => { delete value.session.base; }]) {
    mutate(f.state); assert.throws(() => f.engine.adapter.artifactRetirementState("game"));
    for (const key of Object.keys(f.state)) delete f.state[key]; Object.assign(f.state, structuredClone(baseline));
  }
  f.roots.extra = "relative"; assert.throws(() => f.engine.adapter.artifactRetirementState("game"), /complete retirement destinations/);
  f.roots.extra = f.other; delete f.roots[""];
  await assert.rejects(verify(f.engine, f.build), /package deployment root/);
  f.done();
});

test("redirected staging roots hold instead of following a junction", async t => {
  const f = await fixture(t); await fs.rmdir(f.staging); await fs.symlink(f.live, f.staging, "junction");
  try { await assert.rejects(verify(f.engine, f.build), /Links and reparse/); }
  finally { await fs.unlink(f.staging); }
  f.done();
});
