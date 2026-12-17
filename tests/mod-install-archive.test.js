"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const nativeFs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { deflateRawSync } = require("node:zlib");
const { inspectArchive } = require("../src/extension/mod-install-archive");

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

// Independent, small stored/deflated fixtures allow hostile ZIP headers to reach admission.
function zipBytes(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const value of entries) {
    const name = Buffer.from(value.name), bytes = Buffer.from(value.bytes ?? "data");
    const compressed = value.method === 8 ? deflateRawSync(bytes) : bytes;
    const size = value.size ?? bytes.length, compressedSize = value.compressedSize ?? compressed.length;
    const local = Buffer.alloc(30), header = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(value.localFlags ?? value.flags ?? 0x800, 6);
    local.writeUInt16LE(value.method ?? 0, 8);
    local.writeUInt32LE(value.crc ?? crc32(bytes), 14);
    local.writeUInt32LE(compressedSize, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x314, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(value.flags ?? 0x800, 8);
    header.writeUInt16LE(value.method ?? 0, 10);
    header.writeUInt32LE(value.crc ?? crc32(bytes), 16);
    header.writeUInt32LE(compressedSize, 20);
    header.writeUInt32LE(size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(value.attributes ?? (value.name.endsWith("/") ? 0x41ed0010 : 0x81a40000), 38);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    central.push(header, name);
    offset += local.length + name.length + compressed.length;
  }
  const index = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, index, end]);
}

async function fixture(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "mod-install-archive-"));
  t.after(async () => {
    const resolved = await fs.realpath(root);
    assert.equal(resolved.toUpperCase(), root.toUpperCase());
    assert.ok(root.startsWith(parent + path.sep));
    assert.equal((await fs.lstat(root)).isSymbolicLink(), false);
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, archive: path.join(root, "upstream.zip") };
}

test("mod archive preserves ordinary DLL/assets/text paths, archive identity, and immutable bytes", async t => {
  const { archive, root } = await fixture(t);
  const bytes = zipBytes([{ name: "Module/", bytes: "" }, { name: "Module/Mod.dll", bytes: Buffer.from([0, 255, 10, 20]) },
    { name: "Module/assets/icon.bin", bytes: "asset", method: 8 }, { name: "readme.txt", bytes: "fixture" }]);
  await fs.writeFile(archive, bytes);
  const before = await fs.stat(archive);
  const result = await inspectArchive(archive);
  assert.deepEqual(result.archive, { path: archive, originalName: "upstream.zip", size: bytes.length,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"), md5: crypto.createHash("md5").update(bytes).digest("hex") });
  assert.equal(result.stripPrefix, "");
  assert.deepEqual(result.outputFiles, result.files);
  assert.deepEqual(result.files.map(file => file.path), ["Module/assets/icon.bin", "Module/Mod.dll", "readme.txt"]);
  assert.equal(result.files[0].sha256, crypto.createHash("sha256").update("asset").digest("hex"));
  assert.deepEqual(await fs.readFile(archive), bytes);
  assert.equal((await fs.stat(archive)).mtimeMs, before.mtimeMs);
  assert.deepEqual(await fs.readdir(root), ["upstream.zip"]);
  await inspectArchive(archive, { expectedSha256: result.archive.sha256.toUpperCase() });
  await assert.rejects(inspectArchive(archive, { expectedSha256: "0".repeat(64) }), /expected SHA-256/);
});

test("mod archive strips only an explicit exact prefix covering every file", async t => {
  const { archive } = await fixture(t);
  await fs.writeFile(archive, zipBytes([{ name: "Wrapper/", bytes: "" }, { name: "Wrapper/Mod.dll" }, { name: "Wrapper/assets/image.bin" }]));
  const result = await inspectArchive(archive, { stripPrefix: "Wrapper" });
  assert.deepEqual(result.files.map(file => file.path), ["Wrapper/assets/image.bin", "Wrapper/Mod.dll"]);
  assert.deepEqual(result.outputFiles.map(file => file.path), ["assets/image.bin", "Mod.dll"]);
  for (const stripPrefix of ["wrapper", "Wrap", "Wrapper/", "../Wrapper", "Wrapper/.", "/Wrapper", "Wrapper:stream", "Wrapper ", "NUL", "Wrapper/Mod.dll"]) {
    await assert.rejects(inspectArchive(archive, { stripPrefix }), undefined, stripPrefix);
  }
  await fs.writeFile(archive, zipBytes([{ name: "Wrapper/a" }, { name: "outside.txt" }]));
  await assert.rejects(inspectArchive(archive, { stripPrefix: "Wrapper" }), /covering every file/);
});

test("mod archive requires an absolute local regular ZIP and a valid expected digest", async t => {
  const { root, archive } = await fixture(t);
  await fs.writeFile(archive, zipBytes([{ name: "file.txt" }]));
  for (const value of ["relative.zip", "https://example.test/a.zip", "\\\\server\\share\\file.zip", "//server/share/file.zip", archive + ".7z", null]) {
    await assert.rejects(inspectArchive(value), /absolute local ZIP/);
  }
  await assert.rejects(inspectArchive(archive, { expectedSha256: "bad" }), /Invalid expected/);
  await assert.rejects(inspectArchive(archive, { stripPrefix: 1 }), /exact directory/);
  const directory = path.join(root, "folder.zip");
  await fs.mkdir(directory);
  await assert.rejects(inspectArchive(directory), /regular file/);
});

test("mod archive rejects unsafe Windows names in files and directory entries", async t => {
  const { archive } = await fixture(t);
  for (const name of ["../escape", "/absolute", "C:/absolute", "a\\b", "a//b", "a/./b", "a/../b", "a:stream", "file.", "file ", "NUL", "con.txt", "NUL .txt", "COM1.bin", "Lpt9", "COM\u00b9", "CONIN$", "bad\x01file", "bad?file", "unsafe./", "safe/NUL/", "a".repeat(256)]) {
    await fs.writeFile(archive, zipBytes([{ name, bytes: name.endsWith("/") ? "" : "data" }]));
    await assert.rejects(inspectArchive(archive), undefined, name);
  }
});

test("mod archive rejects duplicate, case, Unicode alias, and file/directory collisions", async t => {
  const { archive } = await fixture(t);
  for (const names of [["a", "a"], ["a", "A"], ["Assets/a", "assets/b"], ["I.txt", "\u0131.txt"], ["\u03c3.txt", "\u03c2.txt"],
    ["a", "a/b"], ["a/b", "a"], ["a/", "a"], ["a/", "a/"], ["a/b", "A/"]]) {
    await fs.writeFile(archive, zipBytes(names.map(name => ({ name, bytes: name.endsWith("/") ? "" : "data" }))));
    await assert.rejects(inspectArchive(archive), /[Cc]ollision|Duplicate/, names.join(","));
  }
});

test("mod archive rejects encrypted files and directories, links, reparse attributes, and special files", async t => {
  const { archive } = await fixture(t);
  const entries = [{ name: "link", attributes: 0xa1ff0000 }, { name: "link/", bytes: "", attributes: 0xa1ff0010 },
    { name: "junction/", bytes: "", attributes: 0x410 }, { name: "reparse", attributes: 0x400 }, { name: "fifo", attributes: 0x11a40000 },
    { name: "secret", flags: 0x801, method: 8 }, { name: "secret/", bytes: "", flags: 0x801, method: 8 }, { name: "secret", flags: 0x840 },
    { name: "directory", attributes: 0x41ed0010 }];
  for (const entry of entries) {
    await fs.writeFile(archive, zipBytes([entry]));
    await assert.rejects(inspectArchive(archive), /Encrypted entries|encryption|links/, entry.name);
  }
});

test("mod archive holds known installer metadata without blocking ordinary runtime DLLs and text", async t => {
  const { archive } = await fixture(t);
  for (const name of ["fomod/ModuleConfig.xml", "Wrapper/FOMOD/script.cs", "package.omod", "wizard.txt", "Wrapper/setup.exe", "install.ps1", "installscript.cs", "autorun.inf",
    "vortex_override_instructions.json", "Wrapper/VORTEX_OVERRIDE_INSTRUCTIONS.JSON"]) {
    await fs.writeFile(archive, zipBytes([{ name }]));
    await assert.rejects(inspectArchive(archive), /copy-only scope/, name);
  }
  await fs.writeFile(archive, zipBytes([{ name: "mod.dll" }, { name: "assets/script.js" }, { name: "install-notes.txt" }]));
  assert.equal((await inspectArchive(archive)).files.length, 3);
});

test("mod archive rejects malformed streams, payload CRC corruption, and local/central discrepancies", async t => {
  const { archive } = await fixture(t);
  const bytes = zipBytes([{ name: "mod.dll", bytes: "unique fixture payload" }]);
  bytes[bytes.indexOf("unique fixture payload")] ^= 1;
  await fs.writeFile(archive, bytes);
  await assert.rejects(inspectArchive(archive), /CRC mismatch/);
  await fs.writeFile(archive, zipBytes([{ name: "mod.dll", flags: 0x800, localFlags: 0x801 }]));
  await assert.rejects(inspectArchive(archive), /headers disagree/);
  const renamed = zipBytes([{ name: "safe.dll" }]);
  renamed[30] = "x".charCodeAt(0);
  await fs.writeFile(archive, renamed);
  await assert.rejects(inspectArchive(archive), /headers disagree/);
  await fs.writeFile(archive, zipBytes([{ name: "mod.dll", method: 8, size: 100 }]));
  await assert.rejects(inspectArchive(archive), /size|bytes/);
  await fs.writeFile(archive, "not a ZIP");
  await assert.rejects(inspectArchive(archive));
  await fs.writeFile(archive, zipBytes([]));
  await assert.rejects(inspectArchive(archive), /at least one/);
});

test("mod archive bounds compressed input, declared expansion, ratios, and directory counts before streaming", async t => {
  const { archive } = await fixture(t);
  const cases = [[{ name: "huge", method: 8, size: 2 * 1024 ** 3 + 1 }],
    [{ name: "bomb", method: 8, size: 2 * 1024 ** 2 }],
    Array.from({ length: 3 }, (_, index) => ({ name: `large-${index}`, method: 8, size: 2 * 1024 ** 3, compressedSize: 3 * 1024 ** 2 })),
    Array.from({ length: 10001 }, (_, index) => ({ name: `dir-${index}/`, bytes: "" }))];
  for (const entries of cases) {
    await fs.writeFile(archive, zipBytes(entries));
    await assert.rejects(inspectArchive(archive), /limit/);
  }
  const handle = await fs.open(archive, "w");
  await handle.truncate(2 * 1024 ** 3 + 1);
  await handle.close();
  await assert.rejects(inspectArchive(archive), /compressed size limit/);
});

test("mod archive admits the large resource size envelope and streams ordinary multi-chunk payloads", async t => {
  const { archive } = await fixture(t);
  await fs.writeFile(archive, zipBytes([{ name: "Footsteps.dll", method: 8, size: 851 * 1024 ** 2, compressedSize: 641 * 1024 ** 2 }]));
  await assert.rejects(inspectArchive(archive), /file data overflows file bounds/);
  const bytes = crypto.randomBytes(2 * 1024 ** 2);
  await fs.writeFile(archive, zipBytes([{ name: "resource.dll", bytes }]));
  t.mock.method(fs, "readFile", () => { throw new Error("Admission must stream instead of reading the entire archive"); });
  const result = await inspectArchive(archive);
  assert.equal(result.files[0].size, bytes.length);
  assert.equal(result.files[0].sha256, crypto.createHash("sha256").update(bytes).digest("hex"));
});

test("mod archive rejects junction ancestry and detects identity changes even with unchanged bytes", async t => {
  const { root, archive } = await fixture(t);
  await fs.writeFile(archive, zipBytes([{ name: "mod.dll" }]));
  const alias = path.join(root, "alias");
  await fs.symlink(root, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(inspectArchive(path.join(alias, "upstream.zip")), /Links|alias/);
  await fs.unlink(alias);
  const original = fs.lstat;
  let calls = 0;
  t.mock.method(fs, "lstat", async (target, ...options) => {
    const result = await original(target, ...options);
    if (target === archive && ++calls === 4) result.ino += 1n;
    return result;
  });
  await assert.rejects(inspectArchive(archive), /changed during inspection/);
});

test("mod archive detects an in-place change between archive hash passes", async t => {
  const { archive } = await fixture(t);
  const bytes = zipBytes([{ name: "mod.dll", bytes: "original" }]);
  await fs.writeFile(archive, bytes);
  const createReadStream = nativeFs.createReadStream;
  let calls = 0;
  t.mock.method(nativeFs, "createReadStream", (...args) => {
    if (++calls === 2) {
      const changed = Buffer.from(bytes);
      changed[changed.indexOf("original")] ^= 1;
      nativeFs.writeFileSync(archive, changed);
    }
    return createReadStream(...args);
  });
  await assert.rejects(inspectArchive(archive), /changed during inspection/);
});
