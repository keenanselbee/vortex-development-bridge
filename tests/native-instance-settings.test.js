"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createNativeInstanceSettings, nativeEnvironment, executeCli } = require("../tools/native-instance-settings");

async function fixture(t, options = {}) {
  const repo = path.resolve(__dirname, "..");
  const parent = path.join(repo, ".codex-temp");
  const root = path.join(parent, "extension-native-" + randomUUID());
  const instance = { isolated: true, userData: path.join(root, "userdata"), executable: path.join(root, "Vortex.exe"),
    pluginsRoot: path.join(root, "userdata/plugins"), bridgeRoot: path.join(root, "userdata/vortex-development-bridge") };
  await fs.mkdir(instance.pluginsRoot, { recursive: true });
  await fs.mkdir(instance.bridgeRoot);
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), parent);
    async function ordinary(directory) {
      assert.equal((await fs.lstat(directory)).isSymbolicLink(), false);
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false);
        if (entry.isDirectory()) await ordinary(path.join(directory, entry.name));
      }
    }
    await ordinary(root);
    await fs.rm(root, { recursive: true });
  });
  const calls = [], launches = [], events = [];
  const values = {};
  const parentEnvironment = { Path: "system-path", SystemRoot: "C:\\Windows", NODE_OPTIONS: "--require injected.js",
    NODE_PATH: "injection-path", ELECTRON_RUN_AS_NODE: "1", ELECTRON_EXTRA_LAUNCH_ARGS: "--inspect",
    VORTEX_E2E: "stale", ELECTRON_USERDATA: "production", ELECTRON_APPDATA: "production",
    NEXUS_API_KEY: "credential", GITHUB_TOKEN: "credential", OPENAI_API_KEY: "credential", RANDOM_SECRET: "credential" };
  async function execute(executable, args, settings) {
    calls.push({ executable, args, settings });
    events.push(args[2]);
    if (options.failAt === calls.length) throw new Error("Injected command failure");
    if (args[2] === "--set") {
      const separator = args[3].indexOf("=");
      values[args[3].slice(0, separator)] = JSON.parse(args[3].slice(separator + 1));
      return { code: options.code || 0, stdout: options.badSet ? "ignored" : "changed" };
    }
    return { code: options.code || 0, stdout: `${args[3]} = ${JSON.stringify(options.badRead ? true : values[args[3]])}\r\n` };
  }
  function spawnGui(executable, args, settings) {
    launches.push({ executable, args, settings });
    events.push("gui");
    const child = new EventEmitter();
    child.pid = 123;
    child.unref = () => events.push("unref");
    queueMicrotask(() => child.emit("spawn"));
    return child;
  }
  const arguments_ = { repo, root, instance, environment: parentEnvironment, execute, spawnGui,
    assertClosed: async () => {
      events.push("closed");
      if (options.running) throw new Error("Vortex remains open");
    } };
  const settings = createNativeInstanceSettings(arguments_);
  return { root, repo, instance, settings, calls, launches, values, events, arguments_, parentEnvironment };
}

test("isolated CLI settings are individually seeded and read back before every GUI launch", async t => {
  const f = await fixture(t);
  await assert.rejects(f.settings.launch(f.instance), /Seed and verify/);
  assert.equal(f.launches.length, 0);
  const seeded = await f.settings.seed();
  assert.deepEqual(f.calls.map(call => call.args.slice(2)), [
    ["--set", "settings.nexus.associateNXM=false"], ["--set", 'settings.update.channel="none"'],
    ["--get", "settings.nexus.associateNXM"], ["--get", "settings.update.channel"],
  ]);
  for (const call of f.calls) {
    assert.equal(call.executable, f.instance.executable);
    assert.deepEqual(call.args.slice(0, 2), ["--user-data", f.instance.userData]);
    assert.equal(call.settings.cwd, f.root);
    assert.equal(call.settings.timeoutMs, 30000);
  }
  assert.equal((await f.settings.launch(f.instance)).pid, 123);
  assert.deepEqual(f.calls.slice(-2).map(call => call.args[2]), ["--get", "--get"]);
  assert.equal(f.launches.length, 1);
  const gui = f.launches[0];
  assert.deepEqual(gui.args, [], "GUI uses early paths without a duplicate --user-data open");
  assert.equal(gui.settings.shell, false);
  assert.equal(gui.settings.windowsHide, true);
  assert.equal(gui.settings.detached, true);
  assert.equal(gui.settings.stdio, "ignore");
  assert.equal(gui.settings.env.ELECTRON_USERDATA, f.instance.userData);
  assert.equal(gui.settings.env.VORTEX_E2E, "1");
  const journal = JSON.parse(await fs.readFile(seeded.evidence, "utf8"));
  assert.equal(journal.checks.length, 6);
  assert.ok(journal.checks.every(check => check.success));
  assert.equal(JSON.stringify(journal).includes("credential"), false);
  await assert.rejects(f.settings.seed(), /already seeded/);
});

test("child environment permits Windows basics and isolates all application/cache paths without inherited injection or credentials", () => {
  const root = path.resolve(".codex-temp/environment-test");
  const parent = { Path: "path", SystemRoot: "system", USERPROFILE: "profile", NODE_OPTIONS: "injected", NODE_PATH: "injected",
    ELECTRON_RUN_AS_NODE: "1", ELECTRON_EXTRA_LAUNCH_ARGS: "injected", NEXUS_API_KEY: "secret", GITHUB_TOKEN: "secret",
    OPENAI_API_KEY: "secret", AWS_SECRET_ACCESS_KEY: "secret", UNKNOWN_PASSWORD: "secret", APPDATA: "live", TEMP: "live" };
  const before = { ...parent };
  const environment = nativeEnvironment(root, path.join(root, "userdata"), parent);
  assert.equal(environment.Path, "path");
  assert.equal(environment.SystemRoot, "system");
  assert.equal(environment.USERPROFILE, "profile");
  for (const key of Object.keys(parent).filter(key => /NODE_|ELECTRON_|KEY|TOKEN|PASSWORD/.test(key))) assert.equal(Object.hasOwn(environment, key), false, key);
  assert.equal(environment.APPDATA, path.join(root, "appdata"));
  assert.equal(environment.LOCALAPPDATA, path.join(root, "localappdata"));
  assert.equal(environment.TEMP, path.join(root, "temp"));
  assert.equal(environment.TMP, environment.TEMP);
  assert.deepEqual(parent, before);
});

for (const failure of [{ failAt: 1 }, { failAt: 3 }, { code: 1 }, { badSet: true }, { badRead: true }]) {
  test(`failed or unverified settings never authorize GUI startup: ${JSON.stringify(failure)}`, async t => {
    const f = await fixture(t, failure);
    await assert.rejects(f.settings.seed(), /No GUI launch was authorized/);
    await assert.rejects(f.settings.launch(f.instance), /Seed and verify/);
    assert.equal(f.launches.length, 0);
    const journal = JSON.parse(await fs.readFile(path.join(f.root, "native-instance-settings.json"), "utf8"));
    assert.equal(journal.checks.at(-1).success, false);
  });
}

test("changed settings or a running process prevent subsequent native launches", async t => {
  const f = await fixture(t);
  await f.settings.seed();
  f.values["settings.nexus.associateNXM"] = true;
  await assert.rejects(f.settings.launch(f.instance), /No GUI launch was authorized/);
  assert.equal(f.launches.length, 0);
  const running = await fixture(t, { running: true });
  await assert.rejects(running.settings.seed(), /Vortex remains open/);
  assert.equal(running.calls.length, 0);
});

test("native settings refuse different, nonisolated, escaped, and aliased instance paths", async t => {
  const f = await fixture(t);
  for (const overrides of [{ root: path.dirname(f.root) }, { root: path.join(f.repo, "outside") },
    { instance: { ...f.instance, isolated: false } }, { instance: { ...f.instance, userData: path.dirname(f.root) } },
    { instance: { ...f.instance, pluginsRoot: path.join(f.root, "other") } }]) {
    assert.throws(() => createNativeInstanceSettings({ ...f.arguments_, ...overrides }), /exact isolated/);
  }
  await assert.rejects(f.settings.launch({ ...f.instance, bridgeRoot: path.join(f.root, "other") }), /different native instance/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.launches.length, 0);
});

test("redirected isolation directories are rejected before any native command", async t => {
  const f = await fixture(t);
  const destination = path.join(f.root, "redirect-target"), link = path.join(f.root, "appdata");
  await fs.mkdir(destination);
  await fs.symlink(destination, link, "junction");
  try {
    await assert.rejects(f.settings.seed(), /ordinary repository-local/);
    assert.equal(f.calls.length, 0);
    assert.equal(f.launches.length, 0);
  } finally { await fs.unlink(link); }
});

test("native CLI execution uses hidden argument-based spawn and captures bounded successful output", async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let actual;
  const result = executeCli("Vortex.exe", ["--get", "setting"], { cwd: "run", env: { SAFE: "1" } }, (executable, args, settings) => {
    actual = { executable, args, settings };
    queueMicrotask(() => { child.stdout.write("setting = false\n"); child.stderr.write("diagnostic"); child.emit("close", 0); });
    return child;
  });
  assert.deepEqual(await result, { code: 0, stdout: "setting = false\n" });
  assert.equal(actual.settings.shell, false);
  assert.equal(actual.settings.windowsHide, true);
  assert.deepEqual(actual.settings.stdio, ["ignore", "pipe", "pipe"]);
  assert.deepEqual(actual.args, ["--get", "setting"]);
});

for (const failure of ["timeout", "output-limit"]) {
  test(`native CLI ${failure} refuses continuation without terminating the process`, async () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => assert.fail("Uncertain native processes must not be terminated");
    const pending = executeCli("Vortex.exe", [], { cwd: "run", env: {}, timeoutMs: 10 }, () => child);
    if (failure === "output-limit") child.stdout.write(Buffer.alloc(65537));
    await assert.rejects(pending, /was not terminated/);
    child.emit("close", 0);
  });
}
