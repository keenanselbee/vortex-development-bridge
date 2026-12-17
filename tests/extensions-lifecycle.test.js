"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Lifecycle, register, CAPABILITY } = require("../src/extensions/lifecycle");
const { createZip } = require("../src/protocol/archive");
const { inventory } = require("../src/protocol/files");

async function fixture(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "extension-lifecycle-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const userData = path.join(directory, "userdata"), executable = path.join(directory, "Vortex.exe");
  const root = path.join(userData, "vortex-development-bridge");
  await fs.mkdir(path.join(userData, "plugins"), { recursive: true });
  await fs.writeFile(executable, "isolated dummy executable; never launch");
  const instance = await register(root, userData, executable);
  const snapshot = { schemaVersion: 1, capabilities: [CAPABILITY], instance, sessionId: "session-before",
    observedAt: new Date().toISOString(), extensions: [], busy: false };
  async function saveSnapshot() {
    snapshot.observedAt = new Date().toISOString();
    snapshot.revision = await new Lifecycle(root).revision();
    await fs.writeFile(path.join(root, "extensions-status.json"), JSON.stringify(snapshot));
  }
  async function archive(id = "example", version = "1.0.0", extra = {}) {
    const source = path.join(directory, `source-${id}-${version}`);
    const manifest = { id, name: `Extension ${id}`, version, vdbExtension: { kind: "utility", dependencies: [] }, ...extra };
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, "info.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(source, "index.js"), `// ${id} ${version}\n`);
    const target = source + ".zip";
    await createZip(source, target);
    return target;
  }
  async function installed(id = "example", version = "1.0.0", extra = {}) {
    const location = path.join(instance.pluginsRoot, id);
    const manifest = { id, name: `Extension ${id}`, version };
    await fs.mkdir(location);
    await fs.writeFile(path.join(location, "info.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(location, "index.js"), `// installed ${id}\n`);
    const entry = { id, key: id, path: location, manifest, enabled: true, loaded: true, loadedVersion: version,
      failures: [], dependencies: [], gameIds: [], classificationKnown: true, bundled: false, ...extra };
    snapshot.extensions.push(entry);
    await saveSnapshot();
    return entry;
  }
  await saveSnapshot();
  let closedChecks = 0;
  const lifecycle = new Lifecycle(root, { assertClosed: async () => { closedChecks++; } });
  return { directory, root, instance, snapshot, saveSnapshot, archive, installed, lifecycle, closedChecks: () => closedChecks };
}

test("extension install binds a plan, requires closed Vortex, installs exact bytes, and blocks replay", async t => {
  const f = await fixture(t), archive = await f.archive();
  const planned = await f.lifecycle.plan("install", { id: "example", archive });
  assert.equal(planned.status, "planned");
  assert.equal(planned.plan.instance.userData, f.instance.userData);
  assert.equal(planned.plan.source.manifest.version, "1.0.0");
  const guarded = new Lifecycle(f.root, { assertClosed: async () => { throw new Error("Vortex is still running"); } });
  await assert.rejects(guarded.apply(planned.plan.id), /still running/);
  await assert.rejects(fs.lstat(path.join(f.instance.pluginsRoot, "example")), { code: "ENOENT" });
  assert.equal((await f.lifecycle.status(planned.plan.id)).status, "planned");
  const applied = await f.lifecycle.apply(planned.plan.id);
  assert.equal(applied.status, "restart-required");
  assert.ok(f.closedChecks() >= 2);
  assert.deepEqual(await inventory(path.join(f.instance.pluginsRoot, "example")), planned.plan.source.files);
  await assert.rejects(f.lifecycle.apply(planned.plan.id), /already been attempted/);
});

test("extension apply rejects changed retained payload and changed installed files before mutation", async t => {
  const f = await fixture(t), archive = await f.archive();
  const planned = await f.lifecycle.plan("install", { id: "example", archive });
  await fs.writeFile(path.join(f.lifecycle.location(planned.plan.id), "payload/index.js"), "modified payload");
  await assert.rejects(f.lifecycle.apply(planned.plan.id), /Files changed/);
  await assert.rejects(fs.lstat(path.join(f.instance.pluginsRoot, "example")), { code: "ENOENT" });
  const entry = await f.installed("other");
  const removal = await f.lifecycle.plan("remove", { id: "other" });
  await fs.writeFile(path.join(entry.path, "unknown.txt"), "later user data");
  await assert.rejects(f.lifecycle.apply(removal.plan.id), /Files changed/);
  assert.equal(await fs.readFile(path.join(entry.path, "unknown.txt"), "utf8"), "later user data");
});

test("extension planning rejects missing dependencies, builtins, bridge controls, and game-support changes", async t => {
  const f = await fixture(t);
  const archive = await f.archive("dependent", "1.0.0", { vdbExtension: { kind: "utility", dependencies: ["absent"] } });
  await assert.rejects(f.lifecycle.plan("install", { id: "dependent", archive }), /Dependency is not enabled and loaded/);
  await f.installed("builtin", "1.0.0", { bundled: true });
  await assert.rejects(f.lifecycle.plan("remove", { id: "builtin" }), /protected/);
  await assert.rejects(f.lifecycle.plan("disable", { id: "vortex-development-bridge" }), /protected/);
  await f.installed("support", "1.0.0", { gameIds: ["example-game"] });
  await assert.rejects(f.lifecycle.plan("remove", { id: "support" }), /migration adapter/);
  await f.installed("dependency");
  await f.installed("consumer", "1.0.0", { dependencies: ["dependency"] });
  await assert.rejects(f.lifecycle.plan("remove", { id: "dependency" }), /Enabled dependants/);
});

test("extension planning rejects stale, wrong-instance, duplicate, and unowned inventory", async t => {
  const f = await fixture(t), archive = await f.archive();
  f.snapshot.observedAt = "2000-01-01T00:00:00.000Z";
  await fs.writeFile(path.join(f.root, "extensions-status.json"), JSON.stringify(f.snapshot));
  await assert.rejects(f.lifecycle.plan("install", { id: "example", archive }), /stale/);
  f.snapshot.instance = { ...f.instance, userData: path.join(f.directory, "other-userdata") };
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.plan("install", { id: "example", archive }), /different instance/);
  f.snapshot.instance = f.instance;
  const existing = await f.installed();
  f.snapshot.extensions.push({ ...existing });
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.plan("remove", { id: "example" }), /absent or ambiguous/);
  f.snapshot.extensions = [];
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.plan("install", { id: "example", archive }), /without verified ownership/);
});

test("extension verification requires a new matching session and observes load failures before completing", async t => {
  const f = await fixture(t), archive = await f.archive();
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive });
  await f.lifecycle.apply(plan.id);
  await assert.rejects(f.lifecycle.verify(plan.id), /inventory predates a file change/);
  f.snapshot.sessionId = "session-after";
  f.snapshot.extensions = [{ id: "example", key: "example", path: path.join(f.instance.pluginsRoot, "example"),
    manifest: plan.source.manifest, enabled: true, loaded: false, loadedVersion: null, failures: ["initialization failed"],
    gameIds: [], dependencies: [], classificationKnown: true }];
  f.snapshot.instance = { ...f.instance, executable: path.join(f.directory, "different.exe") };
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.verify(plan.id), /different instance/);
  f.snapshot.instance = f.instance;
  await f.saveSnapshot();
  assert.equal((await f.lifecycle.verify(plan.id)).status, "verifying");
  Object.assign(f.snapshot.extensions[0], { loaded: true, loadedVersion: "1.0.0", failures: [] });
  await f.saveSnapshot();
  assert.equal((await f.lifecycle.verify(plan.id)).status, "completed");
});

test("extension verification preserves later edits and refuses to mark changed files completed", async t => {
  const f = await fixture(t), archive = await f.archive();
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive });
  await f.lifecycle.apply(plan.id);
  f.snapshot.sessionId = "session-after";
  f.snapshot.extensions = [{ id: "example", enabled: true, loaded: true, loadedVersion: "1.0.0", failures: [] }];
  await f.saveSnapshot();
  const file = path.join(f.instance.pluginsRoot, "example/index.js");
  await fs.writeFile(file, "later local edit");
  await assert.rejects(f.lifecycle.verify(plan.id), /Files changed/);
  assert.equal(await fs.readFile(file, "utf8"), "later local edit");
  assert.equal((await f.lifecycle.status(plan.id)).status, "restart-required");
});

test("extension removal retains an independent verified backup and rollback restores unknown files and activation", async t => {
  const f = await fixture(t), entry = await f.installed();
  await fs.writeFile(path.join(entry.path, "unknown.txt"), "preserved extension data");
  const original = await inventory(entry.path);
  const { plan } = await f.lifecycle.plan("remove", { id: "example" });
  assert.equal((await f.lifecycle.apply(plan.id)).status, "restart-required");
  const backup = path.join(f.lifecycle.location(plan.id), "backup/example");
  assert.deepEqual(await inventory(backup), original);
  await fs.writeFile(path.join(f.lifecycle.location(plan.id), "displaced/example/unknown.txt"), "changed displaced copy");
  assert.equal(await fs.readFile(path.join(backup, "unknown.txt"), "utf8"), "preserved extension data");
  await assert.rejects(fs.lstat(entry.path), { code: "ENOENT" });
  f.snapshot.sessionId = "session-removed";
  f.snapshot.extensions = [];
  await f.saveSnapshot();
  assert.equal((await f.lifecycle.verify(plan.id)).status, "completed");
  const rollback = await f.lifecycle.rollback(plan.id);
  assert.equal(rollback.plan.rollbackOf, plan.id);
  assert.equal((await f.lifecycle.apply(rollback.plan.id)).status, "restart-required");
  assert.deepEqual(await inventory(entry.path), original);
  f.snapshot.sessionId = "session-restored";
  f.snapshot.extensions = [entry];
  await f.saveSnapshot();
  assert.equal((await f.lifecycle.verify(rollback.plan.id)).status, "completed");
});

test("extension rollback rejects corrupt backups and preserves later edits to an installed update", async t => {
  const f = await fixture(t), entry = await f.installed();
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive: await f.archive("example", "2.0.0") });
  await f.lifecycle.apply(plan.id);
  const target = path.join(entry.path, "index.js");
  await fs.writeFile(target, "later edit after update");
  await assert.rejects(f.lifecycle.rollback(plan.id), /later edits/);
  assert.equal(await fs.readFile(target, "utf8"), "later edit after update");
  await fs.copyFile(path.join(f.lifecycle.location(plan.id), "payload/index.js"), target);
  await fs.writeFile(path.join(f.lifecycle.location(plan.id), "backup/example/index.js"), "corrupt backup");
  await assert.rejects(f.lifecycle.rollback(plan.id), /Files changed/);
  assert.equal(await fs.readFile(target, "utf8"), "// example 2.0.0\n");
});

test("extension interruption after displacement retains recovery and rollback restores the original installation", async t => {
  const f = await fixture(t), entry = await f.installed();
  const original = await inventory(entry.path);
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive: await f.archive("example", "2.0.0") });
  let checks = 0;
  const interrupted = new Lifecycle(f.root, { assertClosed: async () => {
    if (++checks === 3) throw new Error("Vortex opened during the swap");
  } });
  await assert.rejects(interrupted.apply(plan.id), /retained|recovery/);
  assert.equal((await f.lifecycle.status(plan.id)).status, "needs-recovery");
  assert.deepEqual(await inventory(path.join(f.lifecycle.location(plan.id), "backup/example")), original);
  const rollback = await f.lifecycle.rollback(plan.id);
  await f.lifecycle.apply(rollback.plan.id);
  assert.deepEqual(await inventory(entry.path), original);
});

test("replacement refuses an incoming dependency on the identity it removes", async t => {
  const f = await fixture(t), old = await f.installed("alpha");
  const archive = await f.archive("beta", "1.0.0", { vdbExtension: { kind: "utility", dependencies: ["alpha"] } });
  await assert.rejects(f.lifecycle.plan("replace", { id: "alpha", newId: "beta", archive }), /depends on the extension it removes/);
  assert.ok(await fs.stat(old.path));
  await assert.rejects(fs.stat(path.join(f.instance.pluginsRoot, "beta")), { code: "ENOENT" });
});

test("rollback of an installation refuses a subsequently enabled dependant", async t => {
  const f = await fixture(t);
  const { plan } = await f.lifecycle.plan("install", { id: "alpha", archive: await f.archive("alpha") });
  await f.lifecycle.apply(plan.id);
  f.snapshot.extensions.push({ id: "alpha", key: "alpha", path: path.join(f.instance.pluginsRoot, "alpha"), manifest: plan.source.manifest,
    enabled: true, loaded: true, loadedVersion: "1.0.0", failures: [], classificationKnown: true, dependencies: [], gameIds: [] });
  await f.installed("beta", "1.0.0", { dependencies: ["alpha"] });
  await assert.rejects(f.lifecycle.rollback(plan.id), /Recovery would leave beta without enabled dependency alpha/);
  assert.deepEqual(await inventory(path.join(f.instance.pluginsRoot, "alpha")), plan.source.files);
});

test("rollback apply refuses a dependant enabled through Vortex after planning", async t => {
  const f = await fixture(t);
  const { plan } = await f.lifecycle.plan("install", { id: "alpha", archive: await f.archive("alpha") });
  await f.lifecycle.apply(plan.id);
  const beta = await f.installed("beta", "1.0.0", { enabled: false, loaded: false, dependencies: ["alpha"] });
  const recovery = await f.lifecycle.rollback(plan.id);
  beta.enabled = true; beta.loaded = true;
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.apply(recovery.plan.id), /Recovery would leave beta without enabled dependency alpha/);
  assert.equal((await f.lifecycle.status(recovery.plan.id)).status, "planned");
  assert.deepEqual(await inventory(path.join(f.instance.pluginsRoot, "alpha")), plan.source.files);
});

test("rollback refuses later activation changes instead of silently restoring files with the wrong enabled state", async t => {
  const f = await fixture(t), entry = await f.installed();
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive: await f.archive("example", "2.0.0") });
  await f.lifecycle.apply(plan.id);
  entry.enabled = false; entry.loaded = false;
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.rollback(plan.id), /activation changed/);
  assert.deepEqual(await inventory(entry.path), plan.source.files);
});

test("rollback apply rejects unrelated inventory drift and a different session", async t => {
  const f = await fixture(t), entry = await f.installed();
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive: await f.archive("example", "2.0.0") });
  await f.lifecycle.apply(plan.id);
  await f.saveSnapshot();
  const recovery = await f.lifecycle.rollback(plan.id);
  f.snapshot.sessionId = "another-session";
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.apply(recovery.plan.id), /Vortex state changed/);
  f.snapshot.sessionId = recovery.plan.sessionId;
  await f.installed("unrelated");
  await assert.rejects(f.lifecycle.apply(recovery.plan.id), /Vortex state changed/);
  assert.deepEqual(await inventory(entry.path), plan.source.files);
});

test("a newly prepared install cannot reuse inventory from before an offline dependency removal", async t => {
  const f = await fixture(t);
  const dependency = await f.installed("dependency");
  const archive = await f.archive("consumer", "1.0.0", { vdbExtension: { kind: "utility", dependencies: ["dependency"] } });
  const removal = await f.lifecycle.plan("remove", { id: "dependency" });
  await f.lifecycle.apply(removal.plan.id);
  await assert.rejects(f.lifecycle.plan("install", { id: "consumer", archive }), /inventory predates a file change/);
  assert.equal((await f.lifecycle.list()).stale, true);
  await assert.rejects(fs.stat(dependency.path), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(f.instance.pluginsRoot, "consumer")), { code: "ENOENT" });
  f.snapshot.extensions = [];
  f.snapshot.sessionId = "fresh-session";
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.plan("install", { id: "consumer", archive }), /Dependency is not enabled and loaded/);
});

test("recovery cannot reuse a snapshot from before a different offline mutation", async t => {
  const f = await fixture(t);
  const dependency = await f.installed("dependency");
  await f.installed("consumer", "1.0.0", { dependencies: ["dependency"],
    manifest: { id: "consumer", name: "Extension consumer", version: "1.0.0", vdbExtension: { kind: "utility", dependencies: ["dependency"] } } });
  const consumerRemoval = await f.lifecycle.plan("remove", { id: "consumer" });
  await f.lifecycle.apply(consumerRemoval.plan.id);
  f.snapshot.extensions = [dependency];
  f.snapshot.sessionId = "after-consumer-removal";
  await f.saveSnapshot();
  const dependencyRemoval = await f.lifecycle.plan("remove", { id: "dependency" });
  await f.lifecycle.apply(dependencyRemoval.plan.id);
  await assert.rejects(f.lifecycle.rollback(consumerRemoval.plan.id), /Recovery inventory predates another file change/);
  await assert.rejects(fs.stat(path.join(f.instance.pluginsRoot, "consumer")), { code: "ENOENT" });
});

test("rollback verification checks an interrupted install target that was absent when recovery was planned", async t => {
  const f = await fixture(t);
  const { plan } = await f.lifecycle.plan("install", { id: "example", archive: await f.archive() });
  let checks = 0;
  const interrupted = new Lifecycle(f.root, { assertClosed: async () => {
    if (++checks === 3) throw new Error("Interrupted before placement");
  } });
  await assert.rejects(interrupted.apply(plan.id), /Interrupted before placement/);
  const recovery = await f.lifecycle.rollback(plan.id);
  assert.deepEqual(recovery.plan.absent, ["example"]);
  await f.lifecycle.apply(recovery.plan.id);
  const appeared = await f.installed("example");
  f.snapshot.sessionId = "after-recovery";
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.verify(recovery.plan.id), /still installed or loaded/);
  assert.equal((await f.lifecycle.status(recovery.plan.id)).status, "restart-required");
  appeared.loaded = false;
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.verify(recovery.plan.id), /still installed or loaded/);
});

test("rollback cannot restore an enabled extension whose original dependency is now absent", async t => {
  const f = await fixture(t);
  const dependency = await f.installed("dependency");
  const entry = await f.installed("consumer", "1.0.0", { dependencies: ["dependency"],
    manifest: { id: "consumer", name: "Extension consumer", version: "1.0.0", vdbExtension: { kind: "utility", dependencies: ["dependency"] } } });
  const { plan } = await f.lifecycle.plan("remove", { id: "consumer" });
  await f.lifecycle.apply(plan.id);
  f.snapshot.extensions = [];
  await f.saveSnapshot();
  await assert.rejects(f.lifecycle.rollback(plan.id), /Recovery would leave consumer without enabled dependency dependency/);
  await assert.rejects(fs.stat(entry.path), { code: "ENOENT" });
  assert.ok(await fs.stat(dependency.path));
});

test("enable and disable verification reject same-version file edits made after dispatch", async t => {
  for (const enabled of [true, false]) {
    const f = await fixture(t), entry = await f.installed("utility", "1.0.0", { enabled: !enabled,
      manifest: { id: "utility", name: "Extension utility", version: "1.0.0", vdbExtension: { kind: "utility", dependencies: [] } } });
    const { plan } = await f.lifecycle.plan(enabled ? "enable" : "disable", { id: "utility" });
    const operation = await f.lifecycle.status(plan.id);
    await f.lifecycle.journal(operation, "restart-required", { phase: "activation" });
    entry.enabled = enabled; entry.loaded = enabled;
    f.snapshot.sessionId = "after-activation";
    await f.saveSnapshot();
    await fs.writeFile(path.join(entry.path, "index.js"), "unreviewed same-version edit");
    await assert.rejects(f.lifecycle.verify(plan.id), /Files changed/);
    assert.equal((await f.lifecycle.status(plan.id)).status, "restart-required");
    await fs.writeFile(path.join(entry.path, "index.js"), "// installed utility\n");
    assert.equal((await f.lifecycle.verify(plan.id)).status, "completed");
  }
});
