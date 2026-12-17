"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { prepareArchive, assertRealPath } = require("../src/extensions/archive");

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

// Write raw stored ZIPs so hostile names and attributes reach the actual parser.
function zipBytes(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const value of entries) {
    const name = Buffer.from(value.name), bytes = Buffer.from(value.bytes ?? "data");
    const checksum = crc32(bytes), size = value.size ?? bytes.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(value.flags ?? 0x800, 6);
    local.writeUInt16LE(value.method ?? 0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x314, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(value.flags ?? 0x800, 8);
    header.writeUInt16LE(value.method ?? 0, 10);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(bytes.length, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(value.attributes ?? (name.at(-1) === 47 ? 0x41ed0010 : 0x81a40000), 38);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, bytes);
    central.push(header, name);
    offset += local.length + name.length + bytes.length;
  }
  const index = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, index, end]);
}

function payload(prefix = "", manifest = { name: "Example extension", version: "1.2.3", id: "example" }) {
  return [{ name: prefix + "info.json", bytes: JSON.stringify(manifest) },
    { name: prefix + "index.js", bytes: "throw new Error('extension code must not run');" }];
}

async function fixture(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "extension-archive-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, archive: path.join(root, "extension.zip"), output: path.join(root, "prepared") };
}

test("extension archive preserves payload bytes and records hashes without executing code", async t => {
  const { archive, output } = await fixture(t);
  const binary = Buffer.from([0, 255, 16, 42]);
  const source = zipBytes([...payload(), { name: "assets/icon.bin", bytes: binary }]);
  await fs.writeFile(archive, source);
  const prepared = await prepareArchive(archive, output);
  assert.deepEqual(prepared.manifest, { name: "Example extension", version: "1.2.3", id: "example" });
  assert.equal(prepared.archiveSha256, crypto.createHash("sha256").update(source).digest("hex"));
  assert.deepEqual(await fs.readFile(path.join(output, "assets/icon.bin")), binary);
  assert.deepEqual(prepared.files.map(value => value.path), ["assets/icon.bin", "index.js", "info.json"]);
  assert.equal(prepared.files[0].sha256, crypto.createHash("sha256").update(binary).digest("hex"));
});

test("extension archive strips exactly one wrapper directory including explicit directories", async t => {
  const { archive, output } = await fixture(t);
  await fs.writeFile(archive, zipBytes([{ name: "package/", bytes: "" }, ...payload("package/"),
    { name: "package/assets/", bytes: "" }, { name: "package/assets/demo.txt", bytes: "content" }]));
  const prepared = await prepareArchive(archive, output);
  assert.equal(prepared.files.some(value => value.path.startsWith("package/")), false);
  assert.equal(await fs.readFile(path.join(output, "assets/demo.txt"), "utf8"), "content");
});

test("extension archive rejects Windows aliases, traversal, and absolute paths before extraction", async t => {
  const { root, archive } = await fixture(t);
  const names = ["../escape", "/absolute", "C:/absolute", "a\\evil", "a//evil", "a/./evil", "a/../evil", "a:stream",
    "a/file.", "a/file ", "NUL", "con.txt", "NUL .txt", "COM1.bin", "Lpt9", "COM\u00b9", "CONIN$", "bad\x01file", "bad?file"];
  for (let index = 0; index < names.length; index++) {
    const output = path.join(root, `unsafe-${index}`);
    await fs.writeFile(archive, zipBytes([...payload(), { name: names[index] }]));
    await assert.rejects(prepareArchive(archive, output), undefined, names[index]);
    await assert.rejects(fs.lstat(output), { code: "ENOENT" });
  }
});

test("extension archive rejects duplicate, case, and file/directory collisions", async t => {
  const { root, archive } = await fixture(t);
  const cases = [[{ name: "info.json" }], [{ name: "INDEX.js" }], [{ name: "Assets/a" }, { name: "assets/b" }],
    [{ name: "I.txt" }, { name: "\u0131.txt" }], [{ name: "\u03c3.txt" }, { name: "\u03c2.txt" }],
    [{ name: "a" }, { name: "a/b" }], [{ name: "a/", bytes: "" }, { name: "a" }],
    [{ name: "a/", bytes: "" }, { name: "a/", bytes: "" }]];
  for (let index = 0; index < cases.length; index++) {
    await fs.writeFile(archive, zipBytes([...payload(), ...cases[index]]));
    await assert.rejects(prepareArchive(archive, path.join(root, `collision-${index}`)), /[Cc]ollision|Duplicate/);
  }
});

test("extension archive rejects symlinks, directory symlinks, reparse attributes, encryption, and special files", async t => {
  const { root, archive } = await fixture(t);
  const entries = [{ name: "link", attributes: 0xa1ff0000 }, { name: "link/", bytes: "", attributes: 0xa1ff0010 },
    { name: "junction/", bytes: "", attributes: 0x410 }, { name: "reparse", attributes: 0x400 },
    { name: "fifo", attributes: 0x11a40000 }, { name: "secret", flags: 0x801, method: 8 }];
  for (let index = 0; index < entries.length; index++) {
    await fs.writeFile(archive, zipBytes([...payload(), entries[index]]));
    await assert.rejects(prepareArchive(archive, path.join(root, `link-${index}`)), /links|encrypted|Encrypted/);
  }
});

test("extension archive requires root entry points and validates manifest fields and semantic versions", async t => {
  const { root, archive } = await fixture(t);
  const invalid = [{ name: "Example", version: "1.2" }, { name: "Example", version: "01.2.3" },
    { name: "Example", version: "1.2.3-01" }, { name: " ", version: "1.2.3" },
    { name: "Example", version: "1.2.3", id: "../bad" }];
  let index = 0;
  for (const manifest of invalid) {
    await fs.writeFile(archive, zipBytes(payload("", manifest)));
    await assert.rejects(prepareArchive(archive, path.join(root, `manifest-${index++}`)), /info.json|manifest id/);
  }
  for (const entries of [payload("a/b/"), payload().slice(0, 1), [...payload("wrapper/"), { name: "outside" }]]) {
    await fs.writeFile(archive, zipBytes(entries));
    await assert.rejects(prepareArchive(archive, path.join(root, `roots-${index++}`)), /root info.json and index.js/);
  }
  await fs.writeFile(archive, zipBytes(payload("", { name: "Example", version: "1.2.3-beta.1+build.4" })));
  assert.equal((await prepareArchive(archive, path.join(root, "prerelease"))).manifest.version, "1.2.3-beta.1+build.4");
});

test("extension archive bounds metadata before streaming and rejects oversized compressed inputs", async t => {
  const { root, archive } = await fixture(t);
  const cases = [[...payload(), { name: "large", method: 8, size: 64 * 1024 ** 2 + 1 }],
    [...payload(), ...Array.from({ length: 5 }, (_, index) => ({ name: `large-${index}`, method: 8, size: 64 * 1024 ** 2 }))],
    [...payload(), ...Array.from({ length: 9999 }, (_, index) => ({ name: `file-${index}`, bytes: "" }))]];
  for (let index = 0; index < cases.length; index++) {
    const output = path.join(root, `limit-${index}`);
    await fs.writeFile(archive, zipBytes(cases[index]));
    await assert.rejects(prepareArchive(archive, output), /limit/);
    await assert.rejects(fs.lstat(output), { code: "ENOENT" });
  }
  const handle = await fs.open(archive, "w");
  await handle.truncate(128 * 1024 ** 2 + 1);
  await handle.close();
  await assert.rejects(prepareArchive(archive, path.join(root, "compressed-limit")), /compressed size limit/);
});

test("extension archive rejects reused destinations and junction ancestry", async t => {
  const { root, archive, output } = await fixture(t);
  await fs.writeFile(archive, zipBytes(payload()));
  await fs.mkdir(output);
  await fs.writeFile(path.join(output, "keep.txt"), "keep");
  await assert.rejects(prepareArchive(archive, output), /already exists/);
  assert.equal(await fs.readFile(path.join(output, "keep.txt"), "utf8"), "keep");
  const alias = path.join(root, "alias");
  await fs.symlink(output, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(assertRealPath(path.join(alias, "child")), /Links|alias/);
  await assert.rejects(prepareArchive(archive, path.join(alias, "child")), /Links|alias/);
});

test("extension archive detects corrupted payload CRC and changed source input", async t => {
  const { root, archive, output } = await fixture(t);
  const entries = [...payload(), { name: "binary.dat", bytes: "unique binary marker" }];
  const bytes = zipBytes(entries);
  bytes[bytes.indexOf("unique binary marker")] ^= 1;
  await fs.writeFile(archive, bytes);
  await assert.rejects(prepareArchive(archive, output), /CRC mismatch/);
  await fs.writeFile(archive, zipBytes(payload()));
  const changedOutput = path.join(root, "changed"), mkdir = fs.mkdir;
  t.mock.method(fs, "mkdir", async (target, options) => {
    const result = await mkdir(target, options);
    if (target === changedOutput) await fs.writeFile(archive, zipBytes(payload("", { name: "Changed", version: "1.2.3" })));
    return result;
  });
  await assert.rejects(prepareArchive(archive, changedOutput), /archive changed/);
});
