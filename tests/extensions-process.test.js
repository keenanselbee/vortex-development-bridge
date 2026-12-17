"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

const source = fs.readFileSync(path.join(__dirname, "../src/extensions/process.js"), "utf8");

function fixture(options = {}) {
  const environment = Object.freeze({ APPDATA: "C:\\Users\\Test\\AppData\\Roaming", SystemRoot: "C:\\Windows",
    ELECTRON_RUN_AS_NODE: "1", VORTEX_E2E: "stale", ELECTRON_USERDATA: "stale-data",
    ELECTRON_APPDATA: "stale-appdata", KEEP_ME: "inherited", ...options.env });
  const checks = [], directories = [], launches = [], events = [];
  const child = new EventEmitter();
  child.pid = 4321;
  child.unref = () => events.push("unref");
  const execFile = () => { throw new Error("Unmocked execFile call"); };
  const dependencies = {
    "node:path": path.win32,
    "node:fs/promises": { async mkdir(directory, settings) {
      directories.push({ directory, settings });
      events.push("mkdir");
      if (options.mkdirError) throw options.mkdirError;
    } },
    "node:child_process": { execFile, spawn(executable, args, settings) {
      launches.push({ executable, args, settings });
      events.push("launch");
      queueMicrotask(() => child.emit(options.spawnError ? "error" : "spawn", options.spawnError));
      return child;
    } },
    "node:util": { promisify(fn) {
      assert.equal(fn, execFile);
      return async (...args) => {
        checks.push(args);
        events.push("check");
        if (options.checkError) throw options.checkError;
        return { stdout: options.stdout === undefined ? "0\r\n" : options.stdout };
      };
    } },
  };
  const context = { module: { exports: {} }, process: { platform: options.platform || "win32", env: environment },
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected process dependency: ${name}`);
      return dependencies[name];
    } };
  vm.runInNewContext(source, context, { filename: "src/extensions/process.js" });
  const instance = { isolated: true, userData: "C:\\isolated user's data & test", executable: "C:\\Vortex App\\Vortex.exe" };
  return { ...context.module.exports, environment, instance, checks, directories, launches, events };
}

test("isolated launch removes Node mode and supplies child-only early Electron paths", async () => {
  const f = fixture();
  const result = await f.launch(f.instance);
  assert.equal(result.pid, 4321);
  const { executable, args, settings } = f.launches[0];
  assert.equal(executable, f.instance.executable);
  assert.deepEqual(Array.from(args), []);
  assert.equal(settings.shell, false);
  assert.equal(settings.detached, true);
  assert.equal(settings.windowsHide, true);
  assert.equal(settings.stdio, "ignore");
  assert.equal(Object.hasOwn(settings.env, "ELECTRON_RUN_AS_NODE"), false);
  assert.equal(settings.env.VORTEX_E2E, "1");
  assert.equal(settings.env.ELECTRON_USERDATA, f.instance.userData);
  assert.equal(settings.env.ELECTRON_APPDATA, path.win32.join(f.instance.userData, "isolated-appdata"));
  assert.equal(settings.env.KEEP_ME, "inherited");
  assert.notEqual(settings.env, f.environment);
  assert.equal(f.environment.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(f.environment.VORTEX_E2E, "stale");
  assert.equal(f.environment.ELECTRON_USERDATA, "stale-data");
  assert.equal(f.environment.ELECTRON_APPDATA, "stale-appdata");
  assert.equal(f.directories.length, 1);
  assert.equal(f.directories[0].directory, path.win32.join(settings.env.ELECTRON_APPDATA, "Vortex"));
  assert.equal(f.directories[0].settings.recursive, true);
  assert.deepEqual(f.events, ["check", "mkdir", "launch", "unref"]);
});

test("default launch strips stale isolation overrides without changing the parent environment", async () => {
  const f = fixture();
  await f.launch({ ...f.instance, isolated: false, userData: "c:\\users\\test\\appdata\\roaming\\VORTEX" });
  for (const key of ["ELECTRON_RUN_AS_NODE", "VORTEX_E2E", "ELECTRON_USERDATA", "ELECTRON_APPDATA"]) {
    assert.equal(Object.hasOwn(f.launches[0].settings.env, key), false);
    assert.ok(f.environment[key]);
  }
  assert.equal(f.directories.length, 0);
  assert.deepEqual(f.events, ["check", "launch", "unref"]);
});

test("custom nonisolated launch and an unknown default data root are refused", async () => {
  for (const env of [{}, { APPDATA: undefined }]) {
    const f = fixture({ env });
    await assert.rejects(f.launch({ ...f.instance, isolated: false }), /Custom user-data launch requires registration with --isolated/);
    assert.equal(f.checks.length, 1);
    assert.equal(f.directories.length, 0);
    assert.equal(f.launches.length, 0);
  }
});

test("Windows verification queries every Vortex process with bounded hidden execution", async () => {
  const f = fixture({ env: { SystemRoot: "D:\\Windows" } });
  await f.assertClosed();
  const [executable, args, settings] = f.checks[0];
  assert.equal(executable, "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  assert.deepEqual(Array.from(args.slice(0, 3)), ["-NoProfile", "-NonInteractive", "-Command"]);
  assert.equal(args[3], "$ErrorActionPreference='Stop'; @(Get-Process -Name Vortex -ErrorAction SilentlyContinue).Count");
  assert.equal(settings.windowsHide, true);
  assert.equal(settings.timeout, 30000);
  assert.equal(settings.maxBuffer, 4096);
  assert.equal(f.launches.length, 0);
});

test("Windows verification falls back to the Windows system directory", async () => {
  const f = fixture({ env: { SystemRoot: undefined } });
  await f.assertClosed();
  assert.equal(f.checks[0][0], "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
});

test("unsupported hosts cannot verify closure or launch Vortex", async () => {
  const f = fixture({ platform: "linux" });
  await assert.rejects(f.assertClosed(), /require Windows process verification/);
  await assert.rejects(f.launch(f.instance), /require Windows process verification/);
  assert.equal(f.checks.length, 0);
  assert.equal(f.directories.length, 0);
  assert.equal(f.launches.length, 0);
});

test("nonzero and unknown process counts block launch before filesystem changes", async () => {
  for (const stdout of ["1", "12\r\n", "", "unknown", "0\n1", "-1", "0.0"]) {
    const f = fixture({ stdout });
    await assert.rejects(f.launch(f.instance), /Close every Vortex instance/);
    assert.equal(f.checks.length, 1, JSON.stringify(stdout));
    assert.equal(f.directories.length, 0, JSON.stringify(stdout));
    assert.equal(f.launches.length, 0, JSON.stringify(stdout));
  }
});

test("failed process verification blocks launch without creating isolation directories", async () => {
  const failure = new Error("Process query timed out");
  const f = fixture({ checkError: failure });
  await assert.rejects(f.launch(f.instance), error => error === failure);
  assert.equal(f.directories.length, 0);
  assert.equal(f.launches.length, 0);
});

test("failed isolation directory creation blocks spawning", async () => {
  const failure = new Error("Access denied");
  const f = fixture({ mkdirError: failure });
  await assert.rejects(f.launch(f.instance), error => error === failure);
  assert.equal(f.directories.length, 1);
  assert.equal(f.launches.length, 0);
});

test("spawn errors reject the launch and do not unref a failed child", async () => {
  const failure = new Error("Executable unavailable");
  const f = fixture({ spawnError: failure });
  await assert.rejects(f.launch(f.instance), error => error === failure);
  assert.equal(f.launches.length, 1);
  assert.equal(f.events.includes("unref"), false);
});
