"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const install = require("../src/extension/mod-install");
const { createZip } = require("../src/protocol/archive");
const { atomicJson, fingerprint, inventory } = require("../src/protocol/files");
const { assertRealPath } = require("../src/extensions/archive");

async function fixture(t, { fileVersion = "2.4", installedVersion = "2.4" } = {}) {
  const parent = path.resolve(__dirname, "../.codex-temp/mod-install-tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "run-"));
  t.after(async () => { await assertRealPath(root); assert.equal(path.dirname(root), parent); await fs.rm(root, { recursive: true }); });
  const stagingRoot = path.join(root, "staging"), live = path.join(root, "live"), source = path.join(root, "source");
  for (const dir of [stagingRoot, live, source]) await fs.mkdir(dir);
  await fs.writeFile(path.join(source, "plugin.txt"), "upstream bytes");
  const archivePath = path.join(root, "vendor.zip");
  await createZip(source, archivePath);
  await fs.mkdir(path.join(stagingRoot, "old"));
  await fs.writeFile(path.join(stagingRoot, "old", "plugin.txt"), "old bytes");
  const config = { schemaVersion: 1, id: "context", gameId: "game", packages: [{ id: "main", modType: "" }] };
  await atomicJson(path.join(root, "projects", "context.json"), { config });
  const state = { instanceId: "test", stagingRoot, roots: { "": live }, activeProfileId: "active",
    downloadRoot: path.join(root, "downloads"), session: { id: "session", clean: true, reason: null },
    mods: { old: { state: "installed", installationPath: "old", attributes: { source: "nexus", modId: 12, fileId: 1, version: "0.9" }, rules: [{ type: "after", reference: { id: "other" } }] } },
    profiles: { active: { id: "active", gameId: "game", name: "Active", modState: { old: { enabled: false, disabledTime: 10 } } },
      protected: { id: "protected", gameId: "game", modState: { old: { enabled: true, enabledTime: 20 } } } } };
  const calls = [], phases = [];
  let effect = async () => {}, imported = async () => {};
  const adapter = {
    installState: () => structuredClone(state),
    assertInstallReady: async () => { if (!state.session.clean) throw new Error("Unsafe session"); },
    verifyExistingInstall: async (_game, _profile, _archive, downloadId) => { assert.equal(downloadId, "download"); },
    resolveInstallMetadata: async (_game, archive, nexus) => nexus ? { source: "nexus", gameId: "game", fileMD5: archive.md5,
      fileSizeBytes: archive.size, fileVersion, details: { modId: 12, fileId: 2 } } : null,
    importModArchive: async (...args) => { args.at(-1)(); calls.push("import"); await imported(); return "download"; },
    installModArchive: async (plan, downloadId, _progress, check) => {
      check(); calls.push("install");
      await fs.mkdir(path.join(stagingRoot, plan.expectedModId));
      await fs.copyFile(path.join(source, "plugin.txt"), path.join(stagingRoot, plan.expectedModId, "plugin.txt"));
      state.mods[plan.expectedModId] = { state: "installed", installationPath: plan.expectedModId, type: "", archiveId: downloadId,
        attributes: plan.nexus ? { source: "nexus", modId: 12, fileId: 2, version: installedVersion } : { source: "other" } };
      await effect(plan);
      return { modId: plan.expectedModId };
    },
  };
  const engine = { root, adapter }, base = { projectId: "context", packageId: "main", configHash: fingerprint(config) };
  const input = { archivePath, profileId: "active", nexus: { gameDomain: "game", gameScopedModId: "12", gameScopedFileId: "2" } };
  async function preview() {
    const result = await install.plan(engine, { ...base, payload: input }, config, config.packages[0]);
    const receipt = { id: randomUUID(), status: "completed", operation: "plan-mod-install", ...base, result };
    await atomicJson(path.join(root, "receipts", receipt.id + ".json"), receipt);
    return receipt;
  }
  const apply = plan => install.apply(engine, { ...base, payload: { planId: plan.id, planHash: fingerprint(plan.result) } },
    config, config.packages[0], async value => { phases.push(value); });
  return { root, source, archivePath, stagingRoot, state, config, engine, base, input, calls, phases, preview, apply,
    effect: value => { effect = value; }, imported: value => { imported = value; } };
}

test("preview is read-only; install retains old payload/rules/profiles and verifies new inactive bytes", async t => {
  const f = await fixture(t), before = structuredClone(f.state), old = await inventory(path.join(f.stagingRoot, "old"));
  const plan = await f.preview();
  assert.deepEqual(f.state, before); assert.deepEqual(f.calls, []);
  const result = await f.apply(plan);
  assert.equal(result.status, "installed-disabled"); assert.equal(result.enabled, false); assert.equal(result.deployment, "not-requested");
  assert.deepEqual(f.state.profiles, before.profiles); assert.deepEqual(f.state.mods.old, before.mods.old);
  assert.deepEqual(await inventory(path.join(f.stagingRoot, "old")), old);
  assert.deepEqual(f.calls, ["import", "install"]);
  const repeated = await f.apply(await f.preview());
  assert.equal(repeated.status, "already-installed"); assert.deepEqual(f.calls, ["import", "install"]);
});

test("verified archive identity accepts distinct version labels and records both without changing them", async t => {
  for (const [fileVersion, installedVersion] of [
    ["19.0.0", "19"], ["19.0.0", "19.0"], ["19", "19.0.0"],
    ["1.0.1", "1.0.1a"], ["19.0.0-beta.1", "19.0.0-beta.2"], ["release-19", "19.1"],
  ]) {
    await t.test(`${fileVersion} lookup matches ${installedVersion} installation`, async t => {
      const f = await fixture(t, { fileVersion, installedVersion }), plan = await f.preview();
      assert.equal(plan.result.metadata.fileVersion, fileVersion);
      const result = await f.apply(plan);
      assert.equal(result.status, "installed-disabled");
      assert.equal(result.verification, "verified");
      assert.deepEqual(result.versionLabels, { nexus: fileVersion, installed: installedVersion });
      assert.deepEqual(f.state.mods[result.modId].attributes, { source: "nexus", modId: 12, fileId: 2, version: installedVersion });
      assert.equal(f.state.mods[result.modId].archiveId, "download");
      const retained = await f.preview();
      assert.equal(retained.result.metadata.fileVersion, fileVersion);
      assert.equal(retained.result.existing.attributes.version, installedVersion);
      const repeated = await f.apply(retained);
      assert.equal(repeated.status, "already-installed");
      assert.equal(repeated.verification, "verified");
      assert.deepEqual(repeated.versionLabels, { nexus: fileVersion, installed: installedVersion });
      assert.deepEqual(f.state.mods[result.modId].attributes, { source: "nexus", modId: 12, fileId: 2, version: installedVersion });
      assert.deepEqual(f.calls, ["import", "install"]);
    });
  }
});

test("distinct version labels retain Nexus and archive identity checks", async t => {
  for (const [field, value] of [["source", "other"], ["modId", 999], ["fileId", 999], ["archiveId", "other-download"]]) {
    await t.test(`changed ${field} is rejected`, async t => {
      const f = await fixture(t, { fileVersion: "19.0.0", installedVersion: "19" }), plan = await f.preview();
      f.effect(async current => {
        const mod = f.state.mods[current.expectedModId];
        if (field === "archiveId") mod.archiveId = value;
        else mod.attributes[field] = value;
      });
      await assert.rejects(() => f.apply(plan), /Installed Nexus metadata differs|Installed identity/);
      await assert.rejects(f.preview, field === "archiveId" ? /download/ : /incomplete or changed/);
      assert.deepEqual(f.calls, ["import", "install"]);
    });
  }
});

test("distinct version labels cannot verify changed installed payload bytes", async t => {
  const f = await fixture(t, { fileVersion: "1.0.1", installedVersion: "1.0.1a" }), plan = await f.preview();
  f.effect(async current => { await fs.writeFile(path.join(f.stagingRoot, current.expectedModId, "plugin.txt"), "different bytes"); });
  await assert.rejects(() => f.apply(plan), /Installed payload differs/);
  await assert.rejects(f.preview, /incomplete or changed/);
  assert.equal(f.phases.at(-1).phase, "mod-install-needs-inspection");
  assert.deepEqual(f.calls, ["import", "install"]);
});

test("changing an installed version label after review still invalidates the preview", async t => {
  const f = await fixture(t, { fileVersion: "1.0.1", installedVersion: "1.0.1a" });
  const installed = await f.apply(await f.preview()), plan = await f.preview();
  f.state.mods[installed.modId].attributes.version = "edited-label";
  await assert.rejects(() => f.apply(plan), /stale/);
  assert.deepEqual(f.calls, ["import", "install"]);
});

test("enabled predecessor and single-profile replacement paths stop before import", async t => {
  const f = await fixture(t);
  f.state.profiles.active.modState.old.enabled = true;
  await assert.rejects(f.preview, /Disable the previous/);
  f.state.profiles.active.modState.old.enabled = false;
  delete f.state.profiles.protected;
  await assert.rejects(f.preview, /at least two/);
  assert.deepEqual(f.calls, []);
});

test("same payload cannot adopt an existing installation with changed Nexus attribution", async t => {
  const f = await fixture(t);
  const result = await f.apply(await f.preview());
  f.state.mods[result.modId].attributes.fileId = 999;
  await assert.rejects(f.preview, /incomplete or changed/);
  assert.deepEqual(f.calls, ["import", "install"]);
});

test("an orphaned staging path is preserved and blocks planning before import", async t => {
  const f = await fixture(t), plan = await f.preview();
  const orphan = path.join(f.stagingRoot, plan.result.expectedModId);
  await fs.mkdir(orphan);
  await fs.writeFile(path.join(orphan, "retained.txt"), "partial prior installation");
  await assert.rejects(f.preview, /unregistered staging path/);
  assert.equal(await fs.readFile(path.join(orphan, "retained.txt"), "utf8"), "partial prior installation");
  assert.deepEqual(f.calls, []);
});

test("interrupted extraction is preserved instead of being deleted by the stock installer", async t => {
  const f = await fixture(t), plan = await f.preview();
  const target = path.join(f.stagingRoot, plan.result.expectedModId + ".installing");
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, "retained.txt"), "interrupted extraction");
  await assert.rejects(f.preview, /Retained extraction files/);
  assert.equal(await fs.readFile(path.join(target, "retained.txt"), "utf8"), "interrupted extraction");
  assert.deepEqual(f.calls, []);
});

test("space admission aggregates shared volumes and independently checks split volumes", async () => {
  const roots = ["bridge", "downloads", "staging"].map(name => path.resolve(name));
  let devices = [1, 1, 1], available = [99, 99, 99];
  const io = { stat: async directory => ({ dev: devices[roots.indexOf(directory)], isDirectory: () => true }),
    statfs: async directory => ({ bavail: available[roots.indexOf(directory)], bsize: 1 }) };
  const check = () => install.assertInstallSpace(roots[0], { downloadRoot: roots[1], stagingRoot: roots[2] }, { size: 10 }, [{ size: 40 }], io);
  await assert.rejects(check, /Insufficient space/); // One shared volume needs 10 + 10 + 80.
  available = [100, 100, 100];
  await check();
  devices = [1, 2, 3]; available = [100, 9, 100];
  await assert.rejects(check, /Insufficient space/);
  available = [10, 10, 80];
  await check();
});

test("stale profile, archive, registration and preview identities reject without effects", async t => {
  const f = await fixture(t), p = await f.preview();
  f.state.profiles.active.modState.old.disabledTime++;
  await assert.rejects(() => f.apply(p), /stale/);
  f.state.profiles.active.modState.old.disabledTime--;
  await fs.appendFile(f.archivePath, "changed");
  await assert.rejects(() => f.apply(p));
  assert.deepEqual(f.calls, []);
});

test("Nexus metadata mismatch, unexpected activation and changed retained bytes fail with affected IDs", async t => {
  for (const kind of ["identity", "enabled", "payload"]) {
    const f = await fixture(t), p = await f.preview();
    f.effect(async plan => {
      if (kind === "identity") f.state.mods[plan.expectedModId].attributes.fileId = 999;
      if (kind === "enabled") f.state.profiles.active.modState[plan.expectedModId] = { enabled: true };
      if (kind === "payload") await fs.writeFile(path.join(f.stagingRoot, "old", "plugin.txt"), "changed");
    });
    await assert.rejects(() => f.apply(p), /metadata|enabled|predecessor/);
    assert.equal(f.phases.at(-1).phase, "mod-install-needs-inspection");
    assert.equal(f.phases.at(-1).modId, p.result.expectedModId);
  }
});

test("protected profile and old-record changes during import prevent installation", async t => {
  const f = await fixture(t), p = await f.preview();
  f.imported(async () => { f.state.profiles.protected.modState.old.enabled = false; });
  await assert.rejects(() => f.apply(p), /Existing mods/);
  assert.deepEqual(f.calls, ["import"]);
  assert.equal(f.phases.at(-1).installStarted, false);
});

test("archive input refuses arbitrary queue options and invalid Nexus identities", () => {
  const input = { archivePath: path.resolve("safe.zip"), profileId: "active", nexus: null };
  assert.deepEqual(install.validateInput(input), input);
  for (const extra of [{ deploy: true }, { enable: true }, { command: "anything" }, { nexus: { gameDomain: "game", gameScopedModId: "bad", gameScopedFileId: "1" } }]) {
    assert.throws(() => install.validateInput({ ...input, ...extra }));
  }
});

test("previous-version scan catches newestFileId even when Nexus page differs", () => {
  const state = { mods: { other: { state: "installed", attributes: { modId: 999, fileId: 1, newestFileId: 2 } } } };
  assert.equal(install.predecessors(state, { gameScopedModId: "12", gameScopedFileId: "2" }, "new")[0].id, "other");
});
