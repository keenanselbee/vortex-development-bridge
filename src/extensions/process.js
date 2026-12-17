"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const execute = promisify(execFile);

async function assertClosed() {
  if (process.platform !== "win32") throw new Error("Extension file operations currently require Windows process verification");
  const shell = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  // Conservatively exclude every Vortex instance, including another user-data root.
  const { stdout } = await execute(shell, ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop'; @(Get-Process -Name Vortex -ErrorAction SilentlyContinue).Count"],
  { windowsHide: true, timeout: 30000, maxBuffer: 4096 });
  if (stdout.trim() !== "0") throw new Error("Close every Vortex instance before changing extension files; no process will be force-closed");
}

async function launch(instance) {
  await assertClosed();
  const defaultData = process.env.APPDATA && path.resolve(process.env.APPDATA, "Vortex");
  if (!instance.isolated && (!defaultData || path.resolve(instance.userData).toLowerCase() !== defaultData.toLowerCase())) {
    throw new Error("Custom user-data launch requires registration with --isolated; --user-data alone does not isolate Vortex startup");
  }
  const environment = { ...process.env };
  // VS Code's terminal/agent can export this; an Electron GUI must not inherit it.
  delete environment.ELECTRON_RUN_AS_NODE;
  // Vortex 2.9.0 reads its initial persistence path before --user-data is applied.
  // Its explicit E2E path overrides take effect before that first read.
  if (instance.isolated) Object.assign(environment, { VORTEX_E2E: "1", ELECTRON_USERDATA: instance.userData,
    ELECTRON_APPDATA: path.join(instance.userData, "isolated-appdata") });
  else for (const key of ["VORTEX_E2E", "ELECTRON_USERDATA", "ELECTRON_APPDATA"]) delete environment[key];
  if (instance.isolated) await fs.mkdir(path.join(environment.ELECTRON_APPDATA, "Vortex"), { recursive: true });
  return new Promise((resolve, reject) => {
    // Passing --user-data equal to Electron's initial path opens its database twice
    // on Vortex 2.9.0. Early isolated overrides already select the correct path.
    const child = spawn(instance.executable, [], {
      detached: true, windowsHide: true, stdio: "ignore", shell: false, env: environment,
    });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve({ pid: child.pid }); });
  });
}

module.exports = { assertClosed, launch };
