"use strict";

// Explicit native acceptance only. Every writable path is a fresh repository-local
// instance. This runner never installs into the user's working Vortex profile.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { Lifecycle, register } = require("../src/extensions/lifecycle");
const { assertClosed } = require("../src/extensions/process");
const { createNativeInstanceSettings } = require("./native-instance-settings");
const { inventory, differences, atomicJson, hash } = require("../src/protocol/files");
const { createZip } = require("../src/protocol/archive");
const { buildInputs } = require("./build-inputs");

async function waitFor(action, timeout = 45000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const value = await action(); if (value) return value; }
    catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  throw new Error(`Native acceptance timed out: ${last?.message || "condition not observed"}`);
}

async function main(argv) {
  if (argv.length !== 3 || argv[0] !== "--run" || argv[1] !== "--vortex" || !path.isAbsolute(argv[2])) {
    throw new Error("Explicit native scope required: node tools/extension-native-acceptance.js --run --vortex <absolute Vortex.exe>");
  }
  await assertClosed();
  const repo = path.resolve(__dirname, "..");
  const build = JSON.parse(await fs.readFile(path.join(repo, "dist/latest.json"), "utf8"));
  if (JSON.stringify(await buildInputs(repo)) !== JSON.stringify(Object.keys(build.sourceHashes))) throw new Error("Candidate input list changed");
  for (const [file, expected] of Object.entries(build.sourceHashes)) if (await hash(path.join(repo, file)) !== expected) throw new Error(`Candidate is stale: ${file}`);
  if ((await fs.stat(build.archive)).size !== build.size || await hash(build.archive) !== build.sha256) throw new Error("Candidate archive changed");
  const source = path.join(build.run, "extension");
  if (differences(build.files, await inventory(source)).length) throw new Error("Candidate files changed");
  const root = path.join(repo, ".codex-temp", "extension-native-" + crypto.randomUUID());
  const data = path.join(root, "userdata"), plugins = path.join(data, "plugins");
  await fs.mkdir(plugins, { recursive: true });
  await fs.cp(source, path.join(plugins, "vortex-development-bridge"), { recursive: true, errorOnExist: true, force: false });
  const helper = path.join(plugins, "acceptance-control");
  await fs.mkdir(helper);
  await atomicJson(path.join(helper, "info.json"), { id: "acceptance-control", name: "Isolated acceptance control", author: "VDB tests",
    version: "1.0.0", vdbExtension: { kind: "utility", dependencies: [] } });
  await fs.writeFile(path.join(helper, "index.js"), `
const fs=require('fs'),path=require('path'),crypto=require('crypto'),vortex=require('vortex-api');
exports.default=function(context){context.once(()=>{
 const root=(context.api.getVortexPath||vortex.util.getVortexPath)('userData');
 const session=crypto.randomUUID();let closing=false;
 const timer=setInterval(()=>{
  fs.writeFileSync(path.join(root,'acceptance-heartbeat.json'),JSON.stringify({pid:process.pid,session,at:new Date().toISOString()}));
  try {const request=JSON.parse(fs.readFileSync(path.join(root,'acceptance-close.json'),'utf8'));
   if(!closing&&request.session===session){closing=true;Promise.resolve(window.api.window.getId()).then(id=>window.api.window.close(id));}
  }catch(e){}
 },500);timer.unref?.();
});return true;};
`);
  const bridge = path.join(data, "vortex-development-bridge");
  const instance = await register(bridge, data, argv[2], { isolated: true });
  const settings = createNativeInstanceSettings({ repo, root, instance, assertClosed });
  const lifecycle = new Lifecycle(bridge, { launch: target => settings.launch(target) });
  const evidence = { version: build.version, build: build.run, sourceHashes: build.sourceHashes,
    archive: { path: build.archive, sha256: build.sha256, size: build.size }, root,
    host: { executable: instance.executable, executableSha256: await hash(instance.executable),
      asarSha256: await hash(path.join(path.dirname(instance.executable), "resources/app.asar")) },
    startedAt: new Date().toISOString(), results: [] };
  const receipt = path.join(root, "native-acceptance.json");
  await atomicJson(path.join(repo, ".codex-temp/extension-native-current.json"), { root, data, bridge, instance, build: build.run, version: build.version });

  async function record(name, result) {
    evidence.results.push({ name, at: new Date().toISOString(), result });
    await atomicJson(receipt, evidence);
    console.log(name + ": " + (result.status || "passed"));
  }
  async function open() {
    let prior;
    try { prior = (await lifecycle.snapshot(false)).sessionId; } catch { /* First launch has no status. */ }
    await settings.launch(instance);
    return waitFor(async () => {
      const snapshot = await lifecycle.snapshot();
      return snapshot.sessionId !== prior && snapshot;
    });
  }
  async function close() {
    try { await assertClosed(); return; } catch { /* Close only this fixture's own window. */ }
    const heartbeat = await waitFor(async () => {
      const value = JSON.parse(await fs.readFile(path.join(data, "acceptance-heartbeat.json"), "utf8"));
      return Date.now() - Date.parse(value.at) < 3000 && value;
    });
    await atomicJson(path.join(data, "acceptance-close.json"), { session: heartbeat.session });
    await waitFor(async () => { await assertClosed(); return true; });
  }
  async function archive(id, version, failing = false) {
    const output = path.join(root, "inputs", `${id}-${version}`);
    await fs.mkdir(output, { recursive: true });
    await atomicJson(path.join(output, "info.json"), { id, name: `Acceptance ${id}`, author: "VDB tests", version,
      vdbExtension: { kind: "utility", dependencies: [] } });
    await fs.writeFile(path.join(output, "index.js"), failing ? "exports.default=function(){throw new Error('Deliberate isolated load failure');};\n"
      : `exports.default=function(){return true;}; // ${version}\n`);
    const zip = output + ".zip";
    await createZip(output, zip);
    return zip;
  }
  async function restartAndVerify(id) {
    await lifecycle.restart(id);
    return waitFor(async () => {
      const result = await lifecycle.verify(id);
      return result.status === "completed" && result;
    });
  }
  async function fileChange(name, operation, options) {
    const planned = await lifecycle.plan(operation, options);
    await close();
    await lifecycle.apply(planned.plan.id);
    const result = await restartAndVerify(planned.plan.id);
    await record(name, { status: result.status, operation: planned.plan.id });
    return planned.plan.id;
  }
  async function activation(name, enabled) {
    const plan = await lifecycle.plan(enabled ? "enable" : "disable", { id: "acceptance-alpha" });
    await lifecycle.apply(plan.plan.id);
    await waitFor(async () => (await lifecycle.status(plan.plan.id)).status === "restart-required");
    const result = await restartAndVerify(plan.plan.id);
    await record(name, { status: result.status, operation: plan.plan.id });
  }
  try {
    await record("isolated-settings", await settings.seed());
    const initial = await open();
    await record("bootstrap", { vortexVersion: initial.vortexVersion, capabilities: initial.capabilities });
    await fileChange("install", "install", { id: "acceptance-alpha", archive: await archive("acceptance-alpha", "1.0.0") });
    await fileChange("update", "install", { id: "acceptance-alpha", archive: await archive("acceptance-alpha", "1.0.1") });
    await activation("disable", false);
    const removal = await fileChange("remove-disabled", "remove", { id: "acceptance-alpha" });
    await close();
    const rollback = await lifecycle.rollback(removal);
    await open();
    await lifecycle.apply(rollback.plan.id);
    await waitFor(async () => (await lifecycle.status(rollback.plan.id)).status === "registration-prepared");
    await close();
    await lifecycle.apply(rollback.plan.id);
    await record("restore-disabled", { status: (await restartAndVerify(rollback.plan.id)).status, operation: rollback.plan.id });
    await activation("enable", true);
    const replacement = await fileChange("replace", "replace", { id: "acceptance-alpha", newId: "acceptance-beta", archive: await archive("acceptance-beta", "1.0.0") });
    await close();
    const undo = await lifecycle.rollback(replacement);
    await lifecycle.apply(undo.plan.id);
    await record("rollback-replacement", { status: (await restartAndVerify(undo.plan.id)).status, operation: undo.plan.id });
    const bad = await lifecycle.plan("install", { id: "acceptance-failure", archive: await archive("acceptance-failure", "1.0.0", true) });
    await close(); await lifecycle.apply(bad.plan.id); await lifecycle.restart(bad.plan.id);
    await waitFor(async () => (await lifecycle.snapshot()).sessionId !== bad.plan.sessionId);
    const failed = await lifecycle.verify(bad.plan.id);
    if (failed.status === "completed") throw new Error("A deliberately failing extension was reported as loaded");
    await record("load-failure-detected", { status: failed.status, operation: bad.plan.id });
    await close();
    const recovery = await lifecycle.rollback(bad.plan.id);
    await lifecycle.apply(recovery.plan.id);
    await record("recover-load-failure", { status: (await restartAndVerify(recovery.plan.id)).status, operation: recovery.plan.id });
    evidence.status = "passed";
  } catch (error) {
    evidence.status = "failed"; evidence.error = error.message;
    throw error;
  } finally {
    try { await close(); evidence.closed = true; }
    catch (error) { evidence.closeError = error.message; }
    evidence.finishedAt = new Date().toISOString();
    await atomicJson(receipt, evidence);
    console.log(JSON.stringify({ receipt, status: evidence.status, closed: evidence.closed }));
  }
  return evidence;
}

if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
