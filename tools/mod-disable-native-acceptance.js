"use strict";

// Explicit native acceptance. The only launch target is a newly created local
// instance. Fixture actions use Vortex's public extension API and stock deployer.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { candidate, contained, boundedJson } = require("./release-acceptance");
const { createNativeInstanceSettings } = require("./native-instance-settings");
const { register } = require("../src/extensions/lifecycle");
const { assertClosed } = require("../src/extensions/process");
const { atomicJson, inventory, hash } = require("../src/protocol/files");
const client = require("../src/client/client");
const queue = require("../src/protocol/queue");

const IDS = { game: "vdb-acceptance-game", profile: "vdb-acceptance-active", protectedProfile: "vdb-acceptance-protected",
  target: "vdb-acceptance-target", unrelated: "vdb-acceptance-unrelated" };

async function waitFor(action, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const result = await action(); if (result) return result; }
    catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  throw new Error(`Native mod-disable acceptance timed out: ${last?.message || "condition not observed"}`);
}

function options(argv) {
  if (argv.length !== 3 || argv[0] !== "--run" || argv[1] !== "--vortex" || !path.isAbsolute(argv[2])
      || path.basename(argv[2]).toLowerCase() !== "vortex.exe") {
    throw new Error("Explicit native scope required: node tools/mod-disable-native-acceptance.js --run --vortex <absolute Vortex.exe>");
  }
  return { executable: argv[2] };
}

// Serialized into a disposable, independently authored fixture extension. It has
// no arbitrary evaluation or path-taking command and refuses other user data.
function fixtureExtension(context, config) {
  const fs = require("node:fs");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const vortex = require("vortex-api");
  const api = context.api;
  const userData = vortex.util.getVortexPath("userData");
  if (path.resolve(userData).toLowerCase() !== config.data.toLowerCase()) throw new Error("Fixture isolation mismatch");
  const ids = config.ids;
  context.registerGame({ id: ids.game, name: "VDB disposable acceptance game", mergeMods: true,
    queryPath: () => Promise.resolve(config.game), queryModPath: () => "mods",
    executable: () => "acceptance.exe", requiredFiles: ["acceptance.exe"], supportedTools: [],
    setup: () => Promise.resolve(), details: {} });
  context.once(() => {
    const session = crypto.randomUUID();
    let processing = false;
    let previous;
    let deployments = 0;
    api.events.on("deploy-mods", () => { deployments++; });
    const write = (name, value) => {
      const target = path.join(config.data, name), temporary = target + ".writing";
      fs.writeFileSync(temporary, JSON.stringify(value));
      fs.renameSync(temporary, target);
    };
    const snapshot = () => {
      const state = api.getState();
      return JSON.parse(JSON.stringify({ session, pid: process.pid, at: new Date().toISOString(),
        instanceId: state.app?.instanceId, activeGameId: vortex.selectors.activeGameId(state),
        activeProfileId: vortex.selectors.activeProfile(state)?.id, profiles: state.persistent?.profiles,
        mods: state.persistent?.mods?.[ids.game], deployment: state.persistent?.deployment,
        stagingRoot: vortex.selectors.installPathForGame(state, ids.game), deployments,
        activator: state.settings?.mods?.activator?.[ids.game],
        activity: state.session?.base?.activity, uiBlockers: state.session?.base?.uiBlockers,
        dialogs: state.session?.notifications?.dialogs?.length || 0,
        toolsRunning: state.session?.base?.toolsRunning, progress: state.session?.base?.progress,
        automaticDeployment: state.settings?.automation?.deploy }));
    };
    const settle = async predicate => {
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error("Fixture Vortex action did not settle");
    };
    const event = (name, args, first = false) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Fixture ${name} timed out; do not replay`)), 60000);
      const callback = error => { clearTimeout(timer); if (error) reject(error); else resolve(); };
      const emitted = first ? api.events.emit(name, callback, ...args) : api.events.emit(name, ...args, callback);
      if (emitted === false) { clearTimeout(timer); reject(new Error(`Missing Vortex ${name} handler`)); }
    });
    const enable = value => {
      api.store.dispatch(vortex.actions.setModEnabled(ids.profile, ids.target, value));
      api.events.emit("mods-enabled", [ids.target], value, ids.game, { allowAutoDeploy: false, reason: "user_manual" });
    };
    const setup = async () => {
      for (const name of ["setAutoDeployment", "addDiscoveredGame", "setInstallPath", "setActivator", "setProfile", "setNextProfile", "setModEnabled"]) {
        if (typeof vortex.actions[name] !== "function") throw new Error(`Missing supported action ${name}`);
      }
      api.store.dispatch(vortex.actions.setAutoDeployment(false));
      // This directory belongs only to this fresh fixture. Mark it with the
      // installed host's staging-tag format before Vortex evaluates deployers.
      fs.writeFileSync(path.join(config.staging, "__vortex_staging_folder"),
        JSON.stringify({ instance: api.getState().app.instanceId, game: ids.game }), { flag: "wx" });
      api.store.dispatch(vortex.actions.addDiscoveredGame(ids.game, { path: config.game, manual: true }));
      api.store.dispatch(vortex.actions.setInstallPath(ids.game, config.staging));
      api.store.dispatch(vortex.actions.setActivator(ids.game, "hardlink_activator"));
      api.store.dispatch(vortex.actions.setProfile({ id: ids.profile, gameId: ids.game, name: "Acceptance active", modState: {}, features: {} }));
      api.store.dispatch(vortex.actions.setProfile({ id: ids.protectedProfile, gameId: ids.game, name: "Acceptance protected", modState: {}, features: {} }));
      api.store.dispatch(vortex.actions.setNextProfile(ids.profile));
      await settle(() => vortex.selectors.activeProfile(api.getState())?.id === ids.profile);
      await settle(() => fs.existsSync(path.join(config.staging, "__vortex_staging_folder")));
      const tag = JSON.parse(fs.readFileSync(path.join(config.staging, "__vortex_staging_folder"), "utf8"));
      if (tag.instance !== api.getState().app.instanceId || tag.game !== ids.game) throw new Error("Fixture staging ownership mismatch");
      for (const id of [ids.target, ids.unrelated]) {
        await event("create-mod", [ids.game, { id, type: "", installationPath: id, state: "installed",
          attributes: { name: id, version: "1.0.0", source: "other" } }]);
        fs.writeFileSync(path.join(config.staging, id, id + ".txt"), id + "\n", { flag: "wx" });
        for (const profile of [ids.profile, ids.protectedProfile]) api.store.dispatch(vortex.actions.setModEnabled(profile, id, true));
      }
      api.events.emit("mods-enabled", [ids.target, ids.unrelated], true, ids.game, { allowAutoDeploy: false, reason: "user_manual" });
      await event("deploy-mods", [ids.profile, undefined, { manual: true }], true);
    };
    const timer = setInterval(async () => {
      try { write("mod-disable-heartbeat.json", snapshot()); } catch { /* A later tick retains diagnostics through the command result. */ }
      if (processing) return;
      let request;
      try { request = JSON.parse(fs.readFileSync(path.join(config.data, "mod-disable-command.json"), "utf8")); }
      catch { return; }
      if (request.session !== session || request.id === previous) return;
      previous = request.id;
      processing = true;
      try {
        if (request.action === "setup") await setup();
        else if (request.action === "enable-target") enable(true);
        else if (request.action === "disable-target") enable(false);
        else if (request.action === "deploy") await event("deploy-mods", [ids.profile, undefined, { manual: true }], true);
        else if (request.action === "snapshot") { /* Readback only. */ }
        else if (request.action === "close") {
          write("mod-disable-command-result.json", { id: request.id, status: "completed", snapshot: snapshot() });
          const id = await window.api.window.getId();
          await window.api.window.close(id);
          return;
        } else throw new Error("Unknown fixture action");
        write("mod-disable-command-result.json", { id: request.id, status: "completed", snapshot: snapshot() });
      } catch (error) { write("mod-disable-command-result.json", { id: request.id, status: "failed", error: error.message }); }
      finally { processing = false; }
    }, 250);
    timer.unref?.();
  });
  return true;
}

function fixtureSource(config) {
  return `"use strict";\nexports.default = function(context) { return (${fixtureExtension.toString()})(context, ${JSON.stringify(config)}); };\n`;
}

function protectedState(snapshot) {
  return { profile: snapshot.profiles[IDS.protectedProfile], unrelatedMod: snapshot.mods[IDS.unrelated],
    unrelatedSelection: snapshot.profiles[IDS.profile].modState[IDS.unrelated] };
}

async function ownership(game) {
  const root = path.join(game, "mods");
  const names = (await fs.readdir(root)).filter(name => /^vortex\.deployment.*\.json$/i.test(name));
  assert.ok(names.length > 0, "Actual Vortex deployment manifest is required");
  const manifests = [];
  for (const name of names.sort()) {
    const file = await contained(game, path.join(root, name));
    const document = await boundedJson(file, 32 * 1024 * 1024);
    assert.equal(document.version, 1);
    assert.ok(Array.isArray(document.files));
    manifests.push({ path: file, sha256: await hash(file), document });
  }
  return manifests;
}

async function removeOutput(root, target) {
  await contained(root, target);
  async function ordinary(directory) {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Refusing redirected cleanup directory");
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error("Refusing redirected cleanup entry");
      if (entry.isDirectory()) await ordinary(path.join(directory, entry.name));
    }
  }
  await ordinary(target);
  await fs.rm(target, { recursive: true });
}

async function main(argv) {
  const selected = options(argv);
  await assertClosed();
  const repo = path.resolve(__dirname, "..");
  const qualified = await candidate(repo);
  const build = await boundedJson(path.join(repo, "dist/latest.json"));
  const root = path.join(repo, ".codex-temp", "extension-native-" + crypto.randomUUID());
  await contained(repo, root);
  const data = path.join(root, "userdata"), plugins = path.join(data, "plugins");
  const game = path.join(root, "game"), staging = path.join(root, "staging");
  await fs.mkdir(plugins, { recursive: true });
  await fs.mkdir(path.join(game, "mods"), { recursive: true });
  await fs.mkdir(staging);
  await fs.writeFile(path.join(game, "acceptance.exe"), "Disposable marker; never execute.\n", { flag: "wx" });
  await fs.cp(path.join(build.run, "extension"), path.join(plugins, "vortex-development-bridge"), { recursive: true, force: false, errorOnExist: true });
  const helper = path.join(plugins, "mod-disable-acceptance-control");
  await fs.mkdir(helper);
  await atomicJson(path.join(helper, "info.json"), { id: "mod-disable-acceptance-control", name: "Isolated mod-disable acceptance control",
    author: "VDB tests", version: "1.0.0", vdbExtension: { kind: "game-support", dependencies: [] } });
  await fs.writeFile(path.join(helper, "index.js"), fixtureSource({ data, game, staging, ids: IDS }));
  const bridge = path.join(data, "vortex-development-bridge");
  const instance = await register(bridge, data, selected.executable, { isolated: true });
  const settings = createNativeInstanceSettings({ repo, root, instance, assertClosed });
  const receipt = path.join(root, "mod-disable-native-acceptance.json");
  const evidence = { schemaVersion: 1, status: "running", startedAt: new Date().toISOString(), root,
    candidate: qualified, sourceHashes: build.sourceHashes, runnerSha256: await hash(__filename),
    host: { executable: instance.executable, executableSha256: await hash(instance.executable),
      asarSha256: await hash(path.join(path.dirname(instance.executable), "resources/app.asar")) }, results: [],
    retainedPurpose: "Exact-candidate native mod-disable evidence and isolated Vortex recovery. Game/staging output removed only after successful verification and normal closure.",
    reproduction: `node tools/mod-disable-native-acceptance.js --run --vortex ${JSON.stringify(selected.executable)}` };
  await atomicJson(path.join(repo, ".codex-temp/mod-disable-native-current.json"), { root, data, bridge, receipt, version: build.version });
  const save = () => atomicJson(receipt, evidence);
  async function record(name, result) {
    evidence.results.push({ name, at: new Date().toISOString(), result });
    await save();
    console.log(`${name}: ${result.status || "passed"}`);
  }
  async function heartbeat() {
    return waitFor(async () => {
      const value = await boundedJson(path.join(data, "mod-disable-heartbeat.json"));
      return Date.now() - Date.parse(value.at) < 3000 && value;
    });
  }
  async function command(action) {
    const current = await heartbeat(), id = crypto.randomUUID();
    await atomicJson(path.join(data, "mod-disable-command.json"), { id, action, session: current.session });
    const result = await waitFor(async () => {
      const result = await boundedJson(path.join(data, "mod-disable-command-result.json"));
      return result.id === id && result;
    }, 120000);
    if (result.status !== "completed") throw new Error(`Fixture ${action}: ${result.error}`);
    return result.snapshot;
  }
  async function finish(request) {
    const result = await waitFor(async () => {
      const value = await queue.receipt(bridge, request.id);
      return !["pending", "running"].includes(value.status) && value;
    }, 120000);
    return result;
  }
  async function plan(deploy) {
    await waitFor(async () => {
      const current = await heartbeat();
      if (Object.values(current.activity || {}).some(value => Array.isArray(value) && value.length)
          || Object.keys(current.uiBlockers || {}).length || Object.keys(current.toolsRunning || {}).length || current.dialogs
          || Number.isFinite(current.progress?.profile?.deploying?.percent)) {
        throw new Error(`Fixture is busy: ${JSON.stringify({ activity: current.activity, uiBlockers: current.uiBlockers,
          toolsRunning: current.toolsRunning, progress: current.progress })}`);
      }
      return true;
    });
    const result = await finish(await client.modDisable(bridge, "native-disable", "main", { modId: IDS.target, profileId: IDS.profile, deploy }));
    assert.equal(result.status, "completed", JSON.stringify(result));
    return result;
  }
  async function apply(preview, expected = "completed") {
    const result = await finish(await client.modDisable(bridge, "native-disable", "main", { planId: preview.id }));
    assert.equal(result.status, expected, JSON.stringify(result));
    return result;
  }
  async function checkProtected(expected) {
    const current = await command("snapshot");
    assert.deepEqual(protectedState(current), expected);
    assert.equal(current.activeProfileId, IDS.profile);
    assert.equal(current.activeGameId, IDS.game);
    assert.equal(current.automaticDeployment, false);
    assert.equal(current.dialogs, 0, "The fixture must not leave modal dialogs pending");
    return current;
  }
  async function stagedPayloads() {
    return { target: await inventory(path.join(staging, IDS.target)),
      unrelated: await inventory(path.join(staging, IDS.unrelated)) };
  }
  let launched = false;
  try {
    await save();
    await record("isolated-settings", await settings.seed());
    await settings.launch(instance); launched = true;
    const status = await waitFor(async () => { const s = await client.status(bridge); return !s.stale && s.capabilities?.includes("mod-disable-v1") && s; });
    await record("bootstrap", { vortexVersion: status.vortexVersion, extensionVersion: status.extensionVersion });
    const initial = await command("setup"), protectedBefore = protectedState(initial);
    assert.equal(initial.activator, "hardlink_activator");
    await waitFor(async () => {
      const snapshot = await client.status(bridge);
      return !snapshot.stale && snapshot.activeGameId === IDS.game && snapshot.activeProfileId === IDS.profile;
    });
    const config = path.join(root, "vdb.json");
    await atomicJson(config, { schemaVersion: 1, id: "native-disable", gameId: IDS.game,
      packages: [{ id: "main", displayName: "Native disable acceptance", installation: "prepared-directory", modType: "" }] });
    await client.register(bridge, config);
    const deployedBefore = await inventory(path.join(game, "mods")), stagedBefore = await stagedPayloads();
    const claimsBefore = await ownership(game);
    assert.ok(claimsBefore.every(manifest => manifest.document.instance === initial.instanceId));
    for (const id of [IDS.target, IDS.unrelated]) {
      assert.ok(claimsBefore.some(m => m.document.files.some(file => file.source === id)), `Missing initial ownership for ${id}`);
      assert.equal(await hash(path.join(game, "mods", id + ".txt")), await hash(path.join(staging, id, id + ".txt")));
      const source = await fs.stat(path.join(staging, id, id + ".txt"), { bigint: true });
      const deployed = await fs.stat(path.join(game, "mods", id + ".txt"), { bigint: true });
      assert.equal(source.ino, deployed.ino, "Stock hardlink deployment must supply the fixture bytes");
    }
    await record("fixture-stock-deployment", { initial, stagedBefore, deployedBefore, claimsBefore });
    const disablePreview = await plan(false);
    assert.deepEqual(await inventory(path.join(game, "mods")), deployedBefore);
    const afterPreview = await checkProtected(protectedBefore);
    assert.deepEqual(afterPreview.profiles, initial.profiles, "Planning must not modify profiles");
    assert.deepEqual(afterPreview.mods, initial.mods, "Planning must not modify installed records");
    const disabled = await apply(disablePreview);
    assert.equal(disabled.result.changed, true);
    assert.equal(disabled.result.deployment, "not-requested");
    const disabledState = await checkProtected(protectedBefore);
    assert.equal(disabledState.profiles[IDS.profile].modState[IDS.target].enabled, false);
    assert.equal(disabledState.deployments, initial.deployments, "Disable-only must not deploy");
    assert.equal(disabledState.deployment.needToDeploy[IDS.game], true);
    assert.deepEqual(await inventory(path.join(game, "mods")), deployedBefore);
    assert.deepEqual(await stagedPayloads(), stagedBefore);
    await record("disable-only", { preview: disablePreview.id, apply: disabled.id, state: disabledState });
    const noop = await apply(await plan(false));
    assert.equal(noop.result.changed, false);
    const nooped = await checkProtected(protectedBefore);
    assert.deepEqual(nooped.profiles, disabledState.profiles, "No-op must not rewrite selection timestamps");
    assert.equal(nooped.deployments, disabledState.deployments);
    assert.deepEqual(await inventory(path.join(game, "mods")), deployedBefore);
    await record("already-disabled-noop", { request: noop.id, result: noop.result });
    await command("enable-target");
    const stale = await plan(false);
    const changed = await command("disable-target");
    const rejected = await apply(stale, "failed");
    assert.match(rejected.error, /changed|stale|differ|new plan/i);
    const afterRefusal = await checkProtected(protectedBefore);
    assert.deepEqual(afterRefusal.profiles, changed.profiles);
    assert.equal(afterRefusal.deployments, changed.deployments);
    assert.deepEqual(await inventory(path.join(game, "mods")), deployedBefore);
    await record("stale-plan-refused", { preview: stale.id, apply: rejected.id, error: rejected.error });
    await command("enable-target");
    await command("deploy");
    const beforeRemoval = await command("snapshot");
    const removal = await apply(await plan(true));
    assert.equal(removal.result.deployment, "verified");
    assert.equal(removal.result.deploymentCallbackCompleted, true);
    const afterRemoval = await checkProtected(protectedBefore);
    assert.equal(afterRemoval.profiles[IDS.profile].modState[IDS.target].enabled, false);
    assert.equal(afterRemoval.deployments, beforeRemoval.deployments + 1);
    await assert.rejects(fs.stat(path.join(game, "mods", IDS.target + ".txt")), { code: "ENOENT" });
    assert.equal(await hash(path.join(game, "mods", IDS.unrelated + ".txt")), await hash(path.join(staging, IDS.unrelated, IDS.unrelated + ".txt")));
    const claimsAfter = await ownership(game);
    assert.ok(claimsAfter.every(manifest => manifest.document.instance === initial.instanceId));
    assert.ok(claimsAfter.every(m => m.document.files.every(file => file.source !== IDS.target)));
    assert.ok(claimsAfter.some(m => m.document.files.some(file => file.source === IDS.unrelated)));
    assert.deepEqual(await stagedPayloads(), stagedBefore);
    await record("disable-and-deploy", { request: removal.id, result: removal.result, state: afterRemoval, claimsAfter,
      gameFiles: await inventory(game), stagingFiles: stagedBefore });
    const final = await candidate(repo);
    assert.equal(final.sha256, qualified.sha256, "Candidate changed during native acceptance");
    assert.equal(await hash(__filename), evidence.runnerSha256, "Runner changed during native acceptance");
    evidence.status = "passed";
  } catch (error) { evidence.status = "failed"; evidence.error = error.message; }
  finally {
    try {
      if (launched) { await command("close"); await waitFor(async () => { await assertClosed(); return true; }); }
      else await assertClosed();
      evidence.closed = true;
    } catch (error) { evidence.closeError = error.message; evidence.status = "failed"; }
    if (evidence.status === "passed" && evidence.closed) {
      try {
        await removeOutput(root, game);
        await removeOutput(root, staging);
        evidence.cleanup = { status: "completed", removed: [game, staging] };
      } catch (error) { evidence.cleanup = { status: "failed", error: error.message }; evidence.status = "failed"; }
    } else evidence.cleanup = { status: "retained", reason: "Failed or uncertain native run; inspect before disposal" };
    evidence.finishedAt = new Date().toISOString();
    await save();
    console.log(JSON.stringify({ receipt, status: evidence.status, closed: evidence.closed, cleanup: evidence.cleanup.status }));
  }
  return evidence;
}

if (require.main === module) main(process.argv.slice(2)).then(result => { process.exitCode = result.status === "passed" ? 0 : 1; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { main, options, fixtureSource, protectedState, ownership, removeOutput };
