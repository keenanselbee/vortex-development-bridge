"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const runner = require("../tools/release-acceptance");
const { createZip } = require("../src/protocol/archive");
const { atomicJson, hash } = require("../src/protocol/files");
const { buildInputs } = require("../tools/build-inputs");

async function scratch(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "acceptance-safety-"));
  t.after(async () => { await runner.contained(parent, root); await fs.rm(root, { recursive: true, force: true }); });
  return root;
}

async function candidateFixture(t) {
  const root = await scratch(t), run = path.join(root, "dist/candidate"), output = path.join(run, "extension");
  await fs.mkdir(path.join(output, "client"), { recursive: true });
  await atomicJson(path.join(root, "package.json"), { version: "0.1.3" });
  await atomicJson(path.join(output, "info.json"), { version: "0.1.3" });
  await fs.writeFile(path.join(output, "index.js"), "// fixture, never executed\n");
  await fs.writeFile(path.join(output, "client/vdb.cjs"), "// fixture, never executed\n");
  for (const directory of ["src", "examples", "schemas"]) await fs.mkdir(path.join(root, directory));
  await fs.writeFile(path.join(root, "examples/demo.json"), "{}");
  const sourceHashes = {};
  for (const file of await buildInputs(root)) {
    const source = path.join(root, file);
    await fs.mkdir(path.dirname(source), { recursive: true });
    if (file !== "package.json") await fs.writeFile(source, "fixture source\n");
    sourceHashes[file] = await hash(source);
  }
  const archive = path.join(run, "candidate.zip"), files = await createZip(output, archive);
  const receipt = { run, archive, files, version: "0.1.3", sha256: await hash(archive),
    sourceHashes };
  await atomicJson(path.join(root, "dist/latest.json"), receipt);
  return { root, run, output, archive, receipt };
}

test("runner rejects native actions and custom writable roots before performing work", async () => {
  for (const args of [["--install"], ["--bridge", "C:/live"], ["--output", "C:/game"], ["--deploy"], ["--inspect-vortex", "--inspect-vortex"]]) {
    await assert.rejects(runner.main(args), /not accepted/);
  }
  assert.throws(() => runner.options(["--check-only", "--inspect-vortex"]), /only inspects/);
});

test("runner path guard rejects traversal, sibling prefixes and a redirected scratch directory", async t => {
  const root = await scratch(t), repo = path.join(root, "repo"), protectedRoot = path.join(root, "protected");
  await fs.mkdir(repo); await fs.mkdir(protectedRoot);
  await fs.writeFile(path.join(protectedRoot, "sentinel.txt"), "unchanged");
  for (const target of [repo, path.join(repo, "../protected"), repo + "-other/file"]) {
    await assert.rejects(runner.contained(repo, target), /inside its declared root/);
  }
  await fs.symlink(protectedRoot, path.join(repo, ".codex-temp"), "junction");
  await assert.rejects(runner.directory(repo, ".codex-temp/release-acceptance"), /redirected/);
  assert.deepEqual(await fs.readdir(protectedRoot), ["sentinel.txt"]);
  assert.equal(await fs.readFile(path.join(protectedRoot, "sentinel.txt"), "utf8"), "unchanged");
  await fs.unlink(path.join(repo, ".codex-temp"));
});

test("runner child environment isolates OS data paths and removes credentials and Node injection", () => {
  const root = path.resolve(".codex-temp/example-run");
  const original = { AppData: "live", LOCALAPPDATA: "live", Temp: "live", TMP: "live", NODE_OPTIONS: "--require bad", NODE_PATH: "bad", NODE_V8_COVERAGE: "live", NEXUS_API_KEY: "secret", PATH: "preserved" };
  const env = runner.isolatedEnvironment(root, original);
  for (const key of ["APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) assert.ok(env[key].startsWith(root + path.sep));
  for (const key of ["AppData", "Temp", "NODE_OPTIONS", "NODE_PATH", "NODE_V8_COVERAGE", "NEXUS_API_KEY"]) assert.equal(env[key], undefined);
  assert.equal(env.PATH, "preserved"); assert.equal(original.AppData, "live");
});

test("runner never treats skipped, incomplete, empty or failed test output as a pass", () => {
  const good = "# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
  assert.equal(runner.totals(good, 0).status, "passed");
  for (const text of ["", "# pass 2\n", good.replace("tests 2", "tests 0"), good.replace("skipped 0", "skipped 1"), good.replace("cancelled 0", "cancelled 1")]) assert.equal(runner.totals(text, 0).status, "failed");
  assert.equal(runner.totals(good, 1).status, "failed");
  assert.equal(runner.coverage([{ name: "archive", status: "passed" }])[0].native, "not-run");
  assert.equal(runner.coverage([]).find(c => c.id === "TG-12").automated, "not-covered");
});

test("candidate inspection requires complete matching ZIP, output, version and source hashes", async t => {
  const f = await candidateFixture(t);
  assert.equal((await runner.candidate(f.root)).version, "0.1.3");
  await fs.writeFile(path.join(f.output, "index.js"), "drift");
  await assert.rejects(runner.candidate(f.root), /bundled files differ/);
  await fs.writeFile(path.join(f.output, "index.js"), "// fixture, never executed\n");
  await atomicJson(path.join(f.root, "package.json"), { version: "0.1.4" });
  await assert.rejects(runner.candidate(f.root), /source changed/);
});

test("candidate inspection rejects missing builds, tampered archives and external receipt paths", async t => {
  const f = await candidateFixture(t);
  await assert.rejects(runner.candidate(path.join(f.root, "missing")), /ENOENT/);
  const bytes = await fs.readFile(f.archive);
  await fs.appendFile(f.archive, "tamper");
  await assert.rejects(runner.candidate(f.root), /archive hash differs/);
  await fs.writeFile(f.archive, bytes);
  f.receipt.run = path.join(f.root, "outside-dist");
  await atomicJson(path.join(f.root, "dist/latest.json"), f.receipt);
  await assert.rejects(runner.candidate(f.root), /inside its declared root/);
});

test("candidate inspection detects added examples and an optional license", async t => {
  const f = await candidateFixture(t);
  for (const relative of ["examples/new.json", "LICENSE"]) {
    const file = path.join(f.root, relative);
    await fs.writeFile(file, "new packaged input");
    await assert.rejects(runner.candidate(f.root), /input list changed; run the canonical build/);
    await fs.unlink(file);
    assert.equal((await runner.candidate(f.root)).version, "0.1.3");
  }
});

test("candidate inspection detects removed, renamed and unrecorded inputs", async t => {
  const f = await candidateFixture(t), file = path.join(f.root, "examples/demo.json");
  await fs.rename(file, path.join(f.root, "examples/renamed.json"));
  await assert.rejects(runner.candidate(f.root), /input list changed/);
  await fs.rename(path.join(f.root, "examples/renamed.json"), file);
  await fs.unlink(file);
  await assert.rejects(runner.candidate(f.root), /input list changed/);
  await fs.writeFile(file, "fixture source\n");
  await fs.unlink(path.join(f.root, "NOTICE.txt"));
  await assert.rejects(runner.candidate(f.root), /source removed: NOTICE.txt; run the canonical build/);
  await fs.writeFile(path.join(f.root, "NOTICE.txt"), "fixture source\n");
  delete f.receipt.sourceHashes["examples/demo.json"];
  await atomicJson(path.join(f.root, "dist/latest.json"), f.receipt);
  await assert.rejects(runner.candidate(f.root), /input list changed/);
});

test("native observation only reads the snapshot and does not create a missing bridge root", async t => {
  const root = await scratch(t), missing = path.join(root, "missing");
  assert.match((await runner.observeVortex(missing)).evidence, /unavailable/);
  await assert.rejects(fs.access(missing), /ENOENT/);
  const file = path.join(root, "status.json");
  await atomicJson(file, { observedAt: "2000-01-01", extensionVersion: "old", activeProfileId: "test", activeMods: [], receipts: [] });
  const before = await fs.readFile(file);
  assert.equal((await runner.observeVortex(root)).stale, true);
  assert.deepEqual(await fs.readFile(file), before);
  assert.deepEqual(await fs.readdir(root), ["status.json"]);
  await fs.writeFile(file, "bad JSON");
  assert.match((await runner.observeVortex(root)).evidence, /unavailable/);
});

test("bounded snapshot inspection rejects oversize input", async t => {
  const root = await scratch(t), file = path.join(root, "oversize.json");
  await fs.writeFile(file, JSON.stringify({ text: "x".repeat(100) }));
  await assert.rejects(runner.boundedJson(file, 20), /inspection limit/);
});
