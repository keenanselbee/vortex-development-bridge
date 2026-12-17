"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { atomicJson } = require("../src/protocol/files");

const SETTINGS = { "settings.nexus.associateNXM": false, "settings.update.channel": "none" };
const inheritedKeys = new Set(["systemroot", "windir", "comspec", "path", "pathext", "programdata", "programfiles",
  "programfiles(x86)", "programw6432", "commonprogramfiles", "commonprogramfiles(x86)", "commonprogramw6432",
  "userprofile", "homedrive", "homepath", "username", "userdomain", "os", "processor_architecture", "number_of_processors"]);

function nativeEnvironment(root, userData, parent = process.env) {
  const environment = Object.fromEntries(Object.entries(parent).filter(([key]) => inheritedKeys.has(key.toLowerCase())));
  return Object.assign(environment, { VORTEX_E2E: "1", ELECTRON_USERDATA: userData,
    ELECTRON_APPDATA: path.join(root, "appdata"), APPDATA: path.join(root, "appdata"),
    LOCALAPPDATA: path.join(root, "localappdata"), TEMP: path.join(root, "temp"), TMP: path.join(root, "temp") });
}

// Timeout and excess output reject the run without terminating an uncertain host.
// The caller retains its directory and refuses to launch another Vortex process.
function executeCli(executable, args, options, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(executable, args, { cwd: options.cwd, env: options.env,
      shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", size = 0, settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error("Isolated Vortex CLI timed out; its process was not terminated. Inspect the retained run before continuing.")), options.timeoutMs || 30000);
    for (const [stream, retain] of [[child.stdout, true], [child.stderr, false]]) {
      stream.on("data", chunk => {
        size += chunk.length;
        if (size > 64 * 1024) finish(new Error("Isolated Vortex CLI exceeded its output limit; its process was not terminated."));
        if (!settled && retain) stdout += chunk.toString("utf8");
      });
    }
    child.once("error", error => finish(error));
    child.once("close", code => finish(null, { code, stdout }));
  });
}

function samePath(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

async function ordinary(directory) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(directory), directory)) {
    throw new Error("Native settings require ordinary repository-local directories");
  }
}

function createNativeInstanceSettings({ repo, root, instance, assertClosed, execute = executeCli, spawnGui = spawn, environment = process.env }) {
  const parent = path.join(repo, ".codex-temp");
  if (![repo, root, instance?.userData, instance?.executable].every(value => typeof value === "string" && path.isAbsolute(value))
      || !samePath(path.dirname(root), parent) || !/^extension-native-[a-f0-9-]{36}$/.test(path.basename(root))
      || !samePath(instance.userData, path.join(root, "userdata")) || instance.isolated !== true
      || !samePath(instance.pluginsRoot, path.join(instance.userData, "plugins"))
      || !samePath(instance.bridgeRoot, path.join(instance.userData, "vortex-development-bridge"))
      || path.basename(instance.executable).toLowerCase() !== "vortex.exe" || typeof assertClosed !== "function") {
    throw new Error("Native settings must target this runner's exact isolated repository instance");
  }
  const journal = { schemaVersion: 1, userData: instance.userData, settings: SETTINGS, checks: [] };
  const evidence = path.join(root, "native-instance-settings.json");
  const childEnvironment = nativeEnvironment(root, instance.userData, environment);
  let seeded = false;

  async function validate() {
    for (const directory of [repo, parent, root, instance.userData, instance.pluginsRoot, instance.bridgeRoot]) await ordinary(directory);
    for (const leaf of ["appdata", "appdata/Vortex", "localappdata", "temp"]) {
      const directory = path.join(root, leaf);
      await fs.mkdir(directory, { recursive: true });
      await ordinary(directory);
    }
  }

  async function command(action, key, value) {
    await assertClosed();
    await validate();
    let success = false, code = null;
    try {
      // CLI mode exits before regular GUI startup. Explicitly name the database;
      // normal GUI launch instead uses only the early Electron path overrides.
      const args = ["--user-data", instance.userData, action === "set" ? "--set" : "--get",
        action === "set" ? `${key}=${JSON.stringify(value)}` : key];
      const result = await execute(instance.executable, args, { cwd: root, env: childEnvironment, timeoutMs: 30000 });
      code = result.code;
      success = code === 0 && (action === "set" ? /changed/i.test(result.stdout || "")
        : String(result.stdout).split(/\r?\n/).some(line => line.trim() === `${key} = ${JSON.stringify(value)}`));
      if (!success) throw new Error("CLI exit status or setting readback did not match");
      await assertClosed();
    } catch {
      success = false;
      throw new Error(`Isolated Vortex settings ${action} failed for ${key}; inspect ${evidence}. No GUI launch was authorized.`);
    } finally {
      journal.checks.push({ action, key, success, code, at: new Date().toISOString() });
      journal.checks = journal.checks.slice(-100);
      await atomicJson(evidence, journal);
    }
  }

  async function verify() {
    if (!seeded) throw new Error("Seed and verify isolated settings before launching Vortex");
    for (const [key, value] of Object.entries(SETTINGS)) await command("get", key, value);
    return { evidence, settings: { ...SETTINGS } };
  }

  return {
    async seed() {
      if (seeded) throw new Error("Isolated settings were already seeded; use verification instead");
      for (const [key, value] of Object.entries(SETTINGS)) await command("set", key, value);
      seeded = true;
      try { return await verify(); }
      catch (error) { seeded = false; throw error; }
    },
    verify,
    async launch(target) {
      if (!target || ["userData", "executable", "pluginsRoot", "bridgeRoot"].some(key => !samePath(target[key] || ".", instance[key]))
          || target.isolated !== true) throw new Error("Refusing to launch a different native instance");
      await verify();
      await assertClosed();
      await validate();
      return new Promise((resolve, reject) => {
        const child = spawnGui(instance.executable, [], { cwd: root, env: childEnvironment,
          detached: true, windowsHide: true, stdio: "ignore", shell: false });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve({ pid: child.pid }); });
      });
    },
  };
}

module.exports = { createNativeInstanceSettings, nativeEnvironment, executeCli };
