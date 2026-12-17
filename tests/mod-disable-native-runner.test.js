"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { options, fixtureSource, protectedState, ownership, removeOutput } = require("../tools/mod-disable-native-acceptance");

async function fixture(t) {
  const parent = path.resolve(__dirname, "../.codex-temp");
  const root = path.join(parent, "mod-disable-runner-test-" + crypto.randomUUID());
  await fs.mkdir(root, { recursive: true });
  t.after(() => removeOutput(parent, root));
  return root;
}

test("native mod-disable runner requires explicit scope and accepts no user-data, game, or queue redirection", () => {
  const executable = path.resolve("Vortex.exe");
  assert.deepEqual(options(["--run", "--vortex", executable]), { executable });
  for (const args of [[], ["--run"], ["--run", "--vortex", "relative/Vortex.exe"],
    ["--run", "--vortex", executable, "--bridge", "working"], ["--run", "--vortex", path.resolve("other.exe")]]) {
    assert.throws(() => options(args), /Explicit native scope/);
  }
});

test("fixture refuses another Vortex instance before registering a game or scheduling mutation", () => {
  const source = fixtureSource({ data: path.resolve("isolated"), ids: {}, game: path.resolve("game"), staging: path.resolve("staging") });
  const exports = {};
  vm.runInNewContext(source, { exports, require: name => name === "vortex-api"
    ? { util: { getVortexPath: () => path.resolve("working") } } : require(name) });
  const context = { api: { getVortexPath: () => path.resolve("working") },
    registerGame: () => assert.fail("Isolation must be checked first"), once: () => assert.fail("Must not schedule actions") };
  assert.throws(() => exports.default(context), /Fixture isolation mismatch/);
});

test("preservation snapshot includes the entire other profile and unrelated installed record and selection", () => {
  const expected = { profile: { name: "untouched", modState: { target: { enabled: true } } },
    unrelatedMod: { id: "unrelated", attributes: { version: "2.0.0" } }, unrelatedSelection: { enabled: true, enabledTime: 123 } };
  const snapshot = { profiles: { "vdb-acceptance-protected": expected.profile,
    "vdb-acceptance-active": { modState: { "vdb-acceptance-unrelated": expected.unrelatedSelection } } },
    mods: { "vdb-acceptance-unrelated": expected.unrelatedMod } };
  assert.deepEqual(protectedState(snapshot), expected);
});

test("ownership evidence requires a real manifest and preserves its bytes and complete claims", async t => {
  const root = await fixture(t), game = path.join(root, "game"), mods = path.join(game, "mods");
  await fs.mkdir(mods, { recursive: true });
  await assert.rejects(ownership(game), /Actual Vortex deployment manifest/);
  const document = { version: 1, instance: "native", files: [{ source: "target", relPath: "target.txt" }] };
  await fs.writeFile(path.join(mods, "vortex.deployment.json"), JSON.stringify(document));
  const result = await ownership(game);
  assert.deepEqual(result[0].document, document);
  assert.match(result[0].sha256, /^[a-f0-9]{64}$/);
});

test("successful output cleanup refuses an escaped target and nested junction without following it", async t => {
  const root = await fixture(t), owned = path.join(root, "owned"), preserved = path.join(root, "preserved");
  await fs.mkdir(owned);
  await fs.mkdir(preserved);
  await fs.writeFile(path.join(preserved, "keep.txt"), "keep");
  await assert.rejects(removeOutput(owned, preserved), /inside its declared root/);
  const junction = path.join(owned, "redirect");
  await fs.symlink(preserved, junction, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(removeOutput(root, owned), /redirected cleanup entry/);
    assert.equal(await fs.readFile(path.join(preserved, "keep.txt"), "utf8"), "keep");
  } finally { await fs.unlink(junction); }
  await removeOutput(root, owned);
  await assert.rejects(fs.stat(owned), { code: "ENOENT" });
});
