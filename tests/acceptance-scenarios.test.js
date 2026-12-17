"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { fixture } = require("./fixtures/finish-fixture");
const client = require("../src/client/client");
const { receipt } = require("../src/protocol/queue");
const { cancel } = require("../src/protocol/intents");
const { readJson, inventory } = require("../src/protocol/files");

test("TG-06: latest submitted version wins even when numerically lower than an older pending request", async t => {
  const f = await fixture(t);
  const older = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.7")], "p1");
  const newer = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.6")], "p1");
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, older.id)).status, "superseded");
  assert.equal((await receipt(f.bridge, newer.id)).status, "completed");
  assert.equal(await fs.readFile(path.join(f.live, "one.bin"), "utf8"), "1.0.6");
  assert.equal(f.deployments(), 1);
});

test("TG-06: cancelling the newest queued request does not revive its superseded predecessor", async t => {
  const f = await fixture(t);
  const old = await client.finish(f.bridge, "demo", [await f.selection()], "p1");
  const next = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.2")], "p1");
  await cancel(f.bridge, next.id);
  await f.engine.tick(); await f.engine.tick();
  assert.equal((await receipt(f.bridge, old.id)).status, "superseded");
  assert.equal((await receipt(f.bridge, next.id)).status, "cancelled");
  assert.equal(f.profile.modState["old-one"].enabled, true);
  assert.equal(f.deployments(), 0);
});

test("TG-07: cancelling remaining profiles preserves completed effects without another deployment", async t => {
  const f = await fixture(t);
  const other = { id: "p2", gameId: "game", modState: { "old-one": { enabled: true } } };
  f.state.persistent.profiles.p2 = other;
  const job = await client.finish(f.bridge, "demo", [await f.selection()]);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, job.id)).status, "pending");
  const completed = structuredClone(f.profile), live = await inventory(f.live);
  const result = await cancel(f.bridge, job.id);
  assert.equal(result.result.profiles.find(p => p.profileId === "p1").status, "completed");
  f.active("game", other); await f.engine.tick();
  assert.deepEqual(f.profile, completed);
  assert.equal(other.modState["old-one"].enabled, true);
  assert.deepEqual(await inventory(f.live), live);
  assert.equal(f.deployments(), 1);
});

test("TG-07: a newer all-profile request supersedes older specific requests and preserves absent profiles", async t => {
  const f = await fixture(t);
  f.state.persistent.profiles.p2 = { id: "p2", gameId: "game", modState: { "old-one": { enabled: false } } };
  const absent = { id: "protected", gameId: "game", modState: {} };
  f.state.persistent.profiles.protected = structuredClone(absent);
  const old = await client.finish(f.bridge, "demo", [await f.selection()], "p1");
  const next = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.2")]);
  await f.engine.tick();
  assert.notEqual((await receipt(f.bridge, old.id)).status, "failed");
  const result = await receipt(f.bridge, next.id);
  assert.equal(result.status, "completed", result.error);
  assert.deepEqual(f.state.persistent.profiles.protected, absent);
  assert.equal(await fs.readFile(path.join(f.live, "one.bin"), "utf8"), "1.0.2");
  assert.equal(f.deployments(), 1);
});

test("TG-04: changed same-version bytes are rejected before preparation or queue changes", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.finish(f.bridge, "demo", [selection], "p1");
  await f.engine.tick();
  const selected = structuredClone(f.profile), live = await inventory(f.live);
  const prepared = await inventory(f.bridge);
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "different same-version contents");
  await assert.rejects(client.finish(f.bridge, "demo", [selection], "p1"), /Bump the version/);
  await assert.rejects(client.finish(f.bridge, "demo", [selection], undefined, true), /Bump the version/);
  assert.deepEqual(await inventory(f.bridge), prepared);
  assert.equal((await receipt(f.bridge, first.id)).status, "completed");
  assert.deepEqual(f.profile, selected); assert.deepEqual(await inventory(f.live), live);
  assert.equal(f.deployments(), 1);
});

test("version reservations reuse identical builds across scope, cancellation and configuration edits", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.finish(f.bridge, "demo", [selection]);
  await cancel(f.bridge, first.id);
  const retry = await client.finish(f.bridge, "demo", [selection], undefined, true);
  assert.equal(retry.buildId, first.buildId);
  assert.equal((await fs.readdir(path.join(f.bridge, "artifacts"))).length, 1);
  const registration = await client.registered(f.bridge, "demo");
  registration.config.packages[0].displayName = "Renamed";
  const { atomicJson } = require("../src/protocol/files");
  await atomicJson(path.join(f.bridge, "projects", "demo.json"), registration);
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [selection], "p1"), /Bump the version/);
  const bumped = await client.finish(f.bridge, "demo", [{ ...selection, version: "1.0.2" }]);
  assert.notEqual(bumped.buildId, first.buildId);
});

test("a conflicting batch member leaves every package, reservation and pending intent unchanged", async t => {
  const f = await fixture(t), one = await f.selection(), two = await f.selection("two");
  const original = await client.finish(f.bridge, "demo", [one]);
  const before = await inventory(f.bridge);
  await fs.writeFile(path.join(one.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [two, one]), /Bump the version/);
  assert.deepEqual(await inventory(f.bridge), before);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, original.id)).status, "completed");
});

test("separate client processes serialize conflicting and identical version submissions", async t => {
  const f = await fixture(t), one = await f.selection();
  const other = path.join(f.root, "other"); await fs.mkdir(other);
  await fs.writeFile(path.join(other, "one.bin"), "different");
  const { execFile } = require("node:child_process");
  const { promisify } = require("node:util");
  const run = artifact => promisify(execFile)(process.execPath, [path.resolve("src/client/cli.js"), "finish",
    "--bridge", f.bridge, "--project", "demo", "--package", "one", "--artifact", artifact,
    "--version", one.version, "--stage-only"], { windowsHide: true, timeout: 15000 });
  const outcomes = await Promise.allSettled([run(one.artifact), run(other)]);
  assert.equal(outcomes.filter(x => x.status === "fulfilled").length, 1);
  assert.match(outcomes.find(x => x.status === "rejected").reason.stderr, /Bump the version/);
  const winner = outcomes[0].status === "fulfilled" ? one.artifact : other;
  const retries = await Promise.all([run(winner), run(winner)]);
  assert.equal(JSON.parse(retries[0].stdout).buildId, JSON.parse(retries[1].stdout).buildId);
  assert.equal((await fs.readdir(path.join(f.bridge, "artifacts"))).length, 1);
});

test("legacy retained variants remain usable but do not authorize a new same-version payload", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.stage(f.bridge, "demo", "one", selection.artifact, selection.version, "p1");
  await f.engine.tick();
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "historical variant");
  const second = await client.stage(f.bridge, "demo", "one", selection.artifact, selection.version, "p1");
  await f.engine.tick();
  // Reproduce an upgrade from before reservations existed; only build records remain.
  await fs.unlink(path.join(f.bridge, "prepared-versions.json"));
  for (const job of [first, second]) await fs.unlink(path.join(f.bridge, "requests", job.id + ".json"));
  const exact = await client.finish(f.bridge, "demo", [selection], undefined, true);
  assert.equal(exact.buildId, second.buildId);
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "third variant");
  await assert.rejects(client.finish(f.bridge, "demo", [selection]), /Bump the version/);
  const rollback = await client.submit(f.bridge, "demo", "one", "deploy", { buildId: first.buildId, profileId: "p1" });
  await f.engine.tick();
  const rollbackResult = await receipt(f.bridge, rollback.id);
  assert.equal(rollbackResult.status, "completed", JSON.stringify(rollbackResult));
  assert.equal(await fs.readFile(path.join(f.live, "one.bin"), "utf8"), selection.version);
});

test("old queued builds reserve a version before Vortex has staged it", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.finish(f.bridge, "demo", [selection]);
  await fs.unlink(path.join(f.bridge, "prepared-versions.json"));
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [selection]), /Bump the version/);
  assert.equal((await receipt(f.bridge, first.id)).status, "pending");
});

test("an interrupted submission retains its reservation and a malformed ledger fails closed", async t => {
  const f = await fixture(t), selection = await f.selection();
  await fs.writeFile(path.join(f.bridge, "intents"), "blocks intent publication");
  await assert.rejects(client.finish(f.bridge, "demo", [selection]));
  await fs.unlink(path.join(f.bridge, "intents"));
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [selection]), /Bump the version/);
  for (const contents of ["[]", "{"]) {
    await fs.writeFile(path.join(f.bridge, "prepared-versions.json"), contents);
    await assert.rejects(client.finish(f.bridge, "demo", [selection]), /Invalid prepared version history/);
  }
  assert.equal(f.deployments(), 0);
});

test("malformed requests retain diagnostics without blocking finish, stage or existing reservations", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.finish(f.bridge, "demo", [selection], undefined, true);
  const malformed = new Map([[first.id, "{"], [require("node:crypto").randomUUID(), "null"],
    [require("node:crypto").randomUUID(), JSON.stringify({ projectId: "demo", operation: "finish", payload: {} })]]);
  for (const [id, contents] of malformed) await fs.writeFile(path.join(f.bridge, "requests", id + ".json"), contents);
  const next = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.2")], undefined, true);
  const stage = await client.stage(f.bridge, "demo", "two", (await f.selection("two")).artifact, "1.0.1", "p1");
  for (const [id, contents] of malformed) {
    assert.equal(await fs.readFile(path.join(f.bridge, "requests", id + ".json"), "utf8"), contents);
    assert.match((await readJson(path.join(f.bridge, "invalid", id + ".json"))).error, /Malformed version evidence: requests\//);
  }
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, next.id)).status, "completed");
  assert.equal((await receipt(f.bridge, stage.id)).status, "completed");
  const retry = await client.finish(f.bridge, "demo", [selection], undefined, true);
  assert.equal(retry.buildId, first.buildId);
  await fs.writeFile(path.join(selection.artifact, "one.bin"), "changed");
  await assert.rejects(client.finish(f.bridge, "demo", [selection], undefined, true), /Bump the version/);
});

test("damaged retained builds and queue I/O errors still block preparation", async t => {
  const f = await fixture(t), selection = await f.selection();
  const first = await client.finish(f.bridge, "demo", [selection], undefined, true);
  await f.engine.tick();
  const buildPath = path.join(f.bridge, "builds", first.buildId + ".json");
  const original = await fs.readFile(buildPath);
  for (const contents of ["{", "null", "{}", JSON.stringify({ projectId: "demo", files: [] })]) {
    await fs.writeFile(buildPath, contents);
    await assert.rejects(client.finish(f.bridge, "demo", [selection], undefined, true), /Malformed version evidence: builds\//);
    await assert.rejects(client.stage(f.bridge, "demo", "one", selection.artifact, "1.0.2", "p1"), /Malformed version evidence: builds\//);
  }
  await fs.writeFile(buildPath, original);
  await fs.mkdir(path.join(f.bridge, "requests", "unreadable.json"));
  await assert.rejects(client.finish(f.bridge, "demo", [selection], undefined, true), error => error.code === "EISDIR");
});

test("invalid manifest entries cannot reserve a version and retained build corruption still blocks", async t => {
  const f = await fixture(t), selection = await f.selection();
  const files = await inventory(selection.artifact), good = files[0];
  const badLists = [[null], [{ ...good, size: "broken" }], [{ ...good, size: -1 }],
    [{ ...good, size: 0.5 }], [{ ...good, sha256: "invalid" }], [{ ...good, path: "../escape" }],
    [{ ...good, path: "" }], [good, { ...good, path: good.path.toUpperCase() }]];
  const { atomicJson } = require("../src/protocol/files");
  const ids = [];
  for (const files of badLists) {
    const id = require("node:crypto").randomUUID(); ids.push(id);
    await atomicJson(path.join(f.bridge, "requests", id + ".json"), { projectId: "demo", packageId: "one",
      operation: "stage", payload: { version: selection.version, files } });
  }
  const job = await client.finish(f.bridge, "demo", [selection], undefined, true);
  for (const id of ids) assert.match((await readJson(path.join(f.bridge, "invalid", id + ".json"))).error, /Malformed version evidence/);
  const history = await readJson(path.join(f.bridge, "prepared-versions.json"));
  assert.equal(history[JSON.stringify(["demo", "one", selection.version])].length, 1);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, job.id)).status, "completed");
  const buildPath = path.join(f.bridge, "builds", job.buildId + ".json"), build = await readJson(buildPath);
  for (const files of badLists) {
    await atomicJson(buildPath, { ...build, files });
    await assert.rejects(client.finish(f.bridge, "demo", [selection], undefined, true), /Malformed version evidence: builds\//);
  }
});

test("TG-10: deleting an explicit target profile fails while removal from all-profile work is recorded", async t => {
  const f = await fixture(t);
  const explicit = await client.finish(f.bridge, "demo", [await f.selection()], "missing");
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, explicit.id)).status, "failed");
  const other = { id: "p2", gameId: "game", modState: { "old-one": { enabled: true } } };
  f.state.persistent.profiles.p2 = other;
  const all = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.2")]);
  await f.engine.tick();
  delete f.state.persistent.profiles.p2;
  await f.engine.tick();
  const result = await receipt(f.bridge, all.id);
  assert.equal(result.status, "completed", result.error);
  assert.match(result.result.profiles.find(p => p.profileId === "p2").reason, /no longer exists/);
  assert.equal(f.deployments(), 1);
});

test("TG-13: explicit retained-build rollback restores fixture bytes and preserves other selections", async t => {
  const f = await fixture(t);
  const first = await client.finish(f.bridge, "demo", [await f.selection()], "p1");
  await f.engine.tick();
  const baseline = await inventory(f.live), unrelated = structuredClone(f.profile.modState["old-two"]);
  const second = await client.finish(f.bridge, "demo", [await f.selection("one", "1.0.2")], "p1");
  await f.engine.tick();
  const rollback = await client.submit(f.bridge, "demo", "one", "deploy", { buildId: first.buildId, profileId: "p1", rollback: true });
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, rollback.id)).status, "completed");
  assert.deepEqual(await inventory(f.live), baseline);
  assert.deepEqual(f.profile.modState["old-two"], unrelated);
  assert.equal((await readJson(path.join(f.bridge, "builds", second.buildId + ".json"))).id, second.buildId);
  await f.engine.tick(); assert.equal(f.deployments(), 3);
});

test("TG-07: profiles created after initial consumption are not silently added to an existing intent", async t => {
  const f = await fixture(t);
  f.active("other", { id: "other", gameId: "other" });
  const job = await client.finish(f.bridge, "demo", [await f.selection()]);
  await f.engine.tick();
  assert.equal((await receipt(f.bridge, job.id)).status, "pending");
  const added = { id: "p2", gameId: "game", modState: { "old-one": { enabled: false } } };
  f.state.persistent.profiles.p2 = structuredClone(added);
  f.active("game"); await f.engine.tick();
  assert.equal((await receipt(f.bridge, job.id)).status, "completed");
  assert.deepEqual(f.state.persistent.profiles.p2, added);
});

test("TG-08: user enabling a disabled selection during replacement blocks the update without overwriting the edit", async t => {
  const f = await fixture(t);
  f.profile.modState["old-one"].enabled = false;
  const replace = f.adapter.replaceDisabled;
  f.adapter.replaceDisabled = async (...args) => {
    f.profile.modState["old-one"].enabled = true;
    return replace(...args);
  };
  const job = await client.finish(f.bridge, "demo", [await f.selection()]);
  await f.engine.tick();
  const result = await receipt(f.bridge, job.id);
  assert.equal(result.status, "failed");
  assert.match(result.error, /Profile changed/);
  assert.equal(f.profile.modState["old-one"].enabled, true);
  assert.equal(f.profile.modState[result.result.builds[0].stagedId], undefined);
  await f.engine.tick(); assert.equal(f.deployments(), 0);
});

test("TG-09: differing live bytes fail finalization and cannot be hidden by a completed deployment callback", async t => {
  const f = await fixture(t), deploy = f.adapter.deploy;
  f.adapter.deploy = async (...args) => {
    await deploy(...args);
    await fs.writeFile(path.join(f.live, "one.bin"), "another mod won");
  };
  const job = await client.finish(f.bridge, "demo", [await f.selection()], "p1");
  await f.engine.tick();
  const result = await receipt(f.bridge, job.id);
  assert.equal(result.status, "failed");
  assert.match(result.error, /Deployed files differ/);
  assert.equal(result.result.verification[0].deployed, "differences");
  await f.engine.tick(); assert.equal(f.deployments(), 1);
});
