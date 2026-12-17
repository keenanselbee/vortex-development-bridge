"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const crypto = require("node:crypto");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { removeOutput } = require("../tools/mod-disable-native-acceptance");
const { main, options, fixtureSource, assertPreserved, qualification, createFileLock, FILE_LOCK_SOURCE } = require("../tools/artifact-cleanup-native-acceptance");

const IDS = { game: "vdb-acceptance-game", profile: "vdb-acceptance-active", protectedProfile: "vdb-acceptance-protected",
  target: "vdb-acceptance-target", unrelated: "vdb-acceptance-unrelated", holdingProfile: "vdb-cleanup-holding" };

test("native cleanup requires explicit scope and rejects live-data, output, profile, queue, and archive overrides", async () => {
  const executable = path.resolve("Vortex.exe");
  assert.deepEqual(options(["--run", "--vortex", executable]), { executable });
  for (const args of [[], ["--run"], ["--run", "--vortex", "relative/Vortex.exe"],
    ["--run", "--vortex", path.resolve("other.exe")],
    ...["--user-data", "--output", "--profile", "--bridge", "--archive"].map(key => ["--run", "--vortex", executable, key, "working"])]) {
    assert.throws(() => options(args), /Explicit native scope/);
  }
  await assert.rejects(main([]), /Explicit native scope/);
});

test("composed cleanup fixture rejects another instance before public actions or timers", () => {
  const source = fixtureSource({ data: path.resolve("isolated"), ids: IDS });
  const exports = {};
  vm.runInNewContext(source, { exports, require: name => name === "vortex-api"
    ? { util: { getVortexPath: () => path.resolve("working") } } : require(name) });
  assert.throws(() => exports.default({ api: {}, registerGame: () => assert.fail("Must validate instance first"),
    once: () => assert.fail("Must not schedule actions") }), /Fixture isolation mismatch/);
});

test("running Vortex and a stale exact candidate stop native acceptance before writable setup or launch", async () => {
  const filename = path.resolve(__dirname, "../tools/artifact-cleanup-native-acceptance.js");
  const source = fs.readFileSync(filename, "utf8");
  for (const failure of ["running-host", "stale-candidate"]) {
    const calls = [], module = { exports: {} };
    const requireMock = name => {
      if (name === "node:fs/promises") return new Proxy({}, { get: () => () => assert.fail("Preflight must precede filesystem mutation") });
      if (name === "../src/extensions/process") return { assertClosed: async () => {
        calls.push("closed"); if (failure === "running-host") throw new Error("running-host");
      } };
      if (name === "./release-acceptance") return { candidate: async () => { calls.push("candidate"); throw new Error("stale-candidate"); } };
      if (name === "./native-instance-settings") return { createNativeInstanceSettings: () => assert.fail("Must not create or launch an instance") };
      return require(name.startsWith(".") ? path.resolve(path.dirname(filename), name) : name);
    };
    vm.runInNewContext(source, { module, exports: module.exports, require: requireMock,
      __dirname: path.dirname(filename), __filename: filename });
    await assert.rejects(module.exports.main(["--run", "--vortex", path.resolve("Vortex.exe")]), new RegExp(failure));
    assert.deepEqual(calls, failure === "running-host" ? ["closed"] : ["closed", "candidate"]);
  }
});

function fixtureHarness() {
  const config = { data: path.resolve("isolated"), game: path.resolve("isolated/game"), staging: path.resolve("isolated/staging"), ids: IDS };
  const files = new Map(), timers = [], calls = [], events = new EventEmitter();
  const state = { app: { instanceId: "isolated" }, persistent: { profiles: {}, mods: { [IDS.game]: {} } },
    settings: { automation: {} }, session: { base: {}, notifications: { dialogs: [] } } };
  let active;
  const vortex = { util: { getVortexPath: () => config.data }, selectors: { activeGameId: () => IDS.game,
    activeProfile: () => state.persistent.profiles[active], installPathForGame: () => config.staging }, actions: {} };
  for (const name of ["setAutoDeployment", "addDiscoveredGame", "setInstallPath", "setActivator", "setProfile", "setNextProfile", "setModEnabled"]) {
    vortex.actions[name] = (...args) => ({ name, args });
  }
  const api = { getState: () => state, events, store: { dispatch(action) {
    calls.push(action);
    const [first, second, third] = action.args;
    if (action.name === "setProfile") state.persistent.profiles[first.id] = first;
    if (action.name === "setNextProfile") active = first;
    if (action.name === "setAutoDeployment") state.settings.automation.deploy = first;
    if (action.name === "setModEnabled") state.persistent.profiles[first].modState[second] = { enabled: third };
  } } };
  events.on("create-mod", (game, mod, callback) => { state.persistent.mods[game][mod.id] = mod; callback(null); });
  events.on("deploy-mods", callback => callback(null));
  const exports = {};
  vm.runInNewContext(fixtureSource(config), { exports, setInterval: callback => { timers.push(callback); return { unref() {} }; },
    setTimeout, clearTimeout, process: { pid: 123 },
    window: { api: { window: { getId: async () => "fixture-window", close: async () => calls.push({ name: "close" }) } } },
    require: name => name === "vortex-api" ? vortex : name === "node:fs" ? {
      writeFileSync: (file, contents) => files.set(file, contents), renameSync: (source, target) => { files.set(target, files.get(source)); files.delete(source); },
      existsSync: file => files.has(file), readFileSync: file => { if (!files.has(file)) throw new Error("Missing fixture file"); return files.get(file); },
    } : require(name) });
  exports.default({ api, registerGame: game => calls.push({ name: "register-game", game }), once: callback => callback() });
  let count = 0;
  async function command(action, prefix = "artifact-cleanup", session) {
    for (const tick of timers) await tick();
    const current = JSON.parse(files.get(path.join(config.data, prefix + "-heartbeat.json")));
    const id = `command-${++count}`;
    files.set(path.join(config.data, prefix + "-command.json"), JSON.stringify({ id, action, session: session || current.session }));
    for (const tick of timers) await tick();
    const output = files.get(path.join(config.data, prefix + "-command-result.json"));
    const result = output && JSON.parse(output);
    return result?.id === id ? result : undefined;
  }
  return { command, state, calls, timers };
}

test("native fixture creates only its holding profile and switches fixed profiles through public actions", async () => {
  const fixture = fixtureHarness();
  assert.equal((await fixture.command("setup", "mod-disable")).status, "completed");
  const protectedBefore = JSON.stringify(fixture.state.persistent.profiles[IDS.protectedProfile]);
  assert.equal((await fixture.command("create-holding")).status, "completed");
  assert.equal((await fixture.command("create-holding")).status, "failed", "Must not overwrite a retained profile");
  assert.equal((await fixture.command("switch-holding")).status, "completed");
  assert.equal((await fixture.command("switch-active")).status, "completed");
  const selected = fixture.calls.filter(call => call.name === "setNextProfile").map(call => call.args[0]);
  assert.deepEqual(selected, [IDS.profile, IDS.holdingProfile, IDS.profile]);
  assert.equal(JSON.stringify(fixture.state.persistent.profiles[IDS.protectedProfile]), protectedBefore);
  assert.equal((await fixture.command("select-other-profile")).status, "failed");
  assert.equal(await fixture.command("switch-holding", "artifact-cleanup", "old-session"), undefined);
  assert.deepEqual(fixture.calls.filter(call => call.name === "setNextProfile").map(call => call.args[0]), selected);
});

function snapshot() {
  return { profiles: { [IDS.profile]: { modState: { [IDS.target]: { enabled: true }, [IDS.unrelated]: { enabled: true } } },
    [IDS.protectedProfile]: { modState: { [IDS.target]: { enabled: true } } }, [IDS.holdingProfile]: { modState: {} } },
  mods: { [IDS.target]: { version: "1.0.0" }, [IDS.unrelated]: { rules: ["retained"] } },
  activeGameId: IDS.game, activeProfileId: IDS.profile, automaticDeployment: false, dialogs: 0 };
}

test("preservation allows authored build changes only outside protected fixture state", () => {
  const before = snapshot(), after = structuredClone(before);
  before.profiles[IDS.protectedProfile].features = {};
  after.mods.authored = { version: "1.0.1" };
  after.profiles[IDS.profile].modState.authored = { enabled: true };
  after.activeProfileId = IDS.holdingProfile;
  assert.doesNotThrow(() => assertPreserved(before, after));
  for (const mutate of [value => { value.profiles[IDS.protectedProfile].modState.authored = { enabled: false }; },
    value => { value.profiles[IDS.protectedProfile].features = { local_saves: true }; },
    value => { value.profiles[IDS.profile].modState[IDS.unrelated].enabled = false; },
    value => { value.profiles[IDS.holdingProfile].modState.authored = { enabled: false }; },
    value => { value.mods[IDS.unrelated].rules = []; }, value => { value.mods[IDS.target].version = "changed"; },
    value => { value.activeGameId = "other"; }, value => { value.automaticDeployment = true; }, value => { value.dialogs = 1; }]) {
    const changed = structuredClone(after); mutate(changed); assert.throws(() => assertPreserved(before, changed));
  }
});

test("native cleanup qualification requires each actual restart, resume, deployment, and rollback result", () => {
  const initial = qualification([]);
  assert.equal(initial.status, "held");
  assert.ok(initial.missing.includes("restart-preserves-pending"));
  assert.ok(initial.missing.includes("rollback-retained-stage"));
  assert.ok(initial.missing.includes("interrupted-retirement-recovery"));
  assert.ok(initial.missing.includes("cancelled-unused-intake"));
  const results = initial.missing.map(name => ({ name, result: { status: "passed" } }));
  assert.equal(qualification(results).status, "passed");
  results[0].result.status = "fixture-passed";
  assert.equal(qualification(results).status, "held");
  assert.match(initial.note, /legacy protocols.*separate evidence/);
});

test("native file-lock helper refuses arbitrary paths and cannot enable write or delete sharing", async () => {
  const noSpawn = () => assert.fail("Invalid scope must not launch a helper");
  await assert.rejects(createFileLock(path.resolve("working-user-data"), "a".repeat(24), noSpawn), /owned native run/);
  const owned = path.resolve(__dirname, "../.codex-temp/extension-native-" + crypto.randomUUID());
  await assert.rejects(createFileLock(owned, "../other", noSpawn), /exact fixture build/);
  await assert.rejects(createFileLock(path.relative(process.cwd(), owned), "a".repeat(24), noSpawn), /owned native run/);
  assert.match(FILE_LOCK_SOURCE, /\[IO.FileAccess\]::Read, \[IO.FileShare\]::Read\)/);
  assert.doesNotMatch(FILE_LOCK_SOURCE, /FileShare\]::(?:Delete|Write|ReadWrite)/);
  assert.match(FILE_LOCK_SOURCE, /finally.*\$stream.Dispose\(\)/);
  assert.match(FILE_LOCK_SOURCE, /AddMinutes\(5\)/);
});

test("file-lock startup and release use a hidden isolated child, wait for closure, and propagate failure", async t => {
  const parent = path.resolve(__dirname, "../.codex-temp"), buildId = "a".repeat(24);
  for (const exitCode of [0, 9]) {
    const root = path.join(parent, "extension-native-" + crypto.randomUUID());
    const target = path.join(root, "userdata/vortex-development-bridge/artifacts", buildId, "a-lock.txt");
    await fsp.mkdir(path.dirname(target), { recursive: true }); await fsp.writeFile(target, "Disposable unit fixture.\n");
    let timer, verified = false, invocation, childClosed = false;
    t.after(async () => {
      clearInterval(timer);
      if (verified) await removeOutput(parent, root); else t.diagnostic(`Retained failed native-helper fixture: ${root}`);
    });
    const spawnProcess = (executable, args, settings) => {
      invocation = { executable, args, settings };
      const child = new EventEmitter(); child.pid = 456; child.stdout = new PassThrough(); child.stderr = new PassThrough();
      const directory = path.dirname(args.at(-1));
      queueMicrotask(async () => {
        const config = JSON.parse(await fsp.readFile(path.join(directory, "config.json"), "utf8"));
        await fsp.writeFile(config.ready, JSON.stringify({ pid: child.pid, target: config.target, state: "locked" }));
        timer = setInterval(() => {
          if (!fs.existsSync(config.release)) return;
          clearInterval(timer); childClosed = true; child.emit("close", exitCode);
        }, 10);
      });
      return child;
    };
    const lease = await createFileLock(root, buildId, spawnProcess);
    assert.equal(lease.target, target); assert.equal(childClosed, false);
    assert.equal(invocation.settings.windowsHide, true); assert.equal(invocation.settings.shell, false);
    assert.ok(invocation.args.includes("-NonInteractive")); assert.ok(invocation.args.includes("-File"));
    assert.equal(invocation.settings.env.APPDATA, path.join(root, "environment/appdata"));
    assert.equal(invocation.settings.env.NODE_OPTIONS, undefined); assert.equal(invocation.settings.env.NODE_PATH, undefined);
    if (exitCode === 0) {
      const result = await lease.release(); assert.equal(result.code, 0); assert.equal(result.pid, 456);
      assert.deepEqual(await lease.release(), result, "Repeated release must not create a second signal or child");
    } else await assert.rejects(lease.release(), /did not close cleanly/);
    assert.equal(childClosed, true); verified = true;
  }
});
