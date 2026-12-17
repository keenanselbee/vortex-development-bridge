"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { Transform, Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { crc32: nativeCrc32 } = require("node:zlib");
const yauzl = require("yauzl");
const { hash, inside, inventory, differences } = require("../protocol/files");

const MAX_ENTRIES = 10000;
const MAX_ARCHIVE = 128 * 1024 ** 2;
const MAX_EXPANDED = 256 * 1024 ** 2;
const MAX_FILE = 64 * 1024 ** 2;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(?: *\.| *$)/i;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

// Early Node 22 releases predate zlib.crc32, while the CLI supports all of 22.
const CRC_TABLE = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes, previous) {
  if (nativeCrc32) return nativeCrc32(bytes, previous);
  let value = previous ^ 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function validateSegment(segment) {
  if (!segment || segment === "." || segment === ".." || /[<>:"|?*\\\x00-\x1f\x7f-\x9f]/.test(segment)
      || /[ .]$/.test(segment) || RESERVED.test(segment)) throw new Error(`Unsafe Windows path: ${segment}`);
}

// lstat also identifies Windows junctions. Comparing realpath rejects other aliases
// instead of letting a retained plan silently bind a different filesystem path.
async function assertRealPath(target) {
  const resolved = path.resolve(target);
  const root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    validateSegment(segment);
    current = path.join(current, segment);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (stat.isSymbolicLink()) throw new Error(`Links and reparse points are not supported: ${current}`);
    const real = await fs.realpath(current);
    const canonical = value => process.platform === "win32" ? value.toUpperCase() : value;
    if (canonical(real) !== canonical(current)) throw new Error(`Filesystem path resolves through an alias: ${current}`);
  }
  return resolved;
}

function validateEntry(entry, names, explicit) {
  const directory = entry.fileName.endsWith("/");
  const relative = directory ? entry.fileName.slice(0, -1) : entry.fileName;
  const segments = relative.split("/");
  segments.forEach(validateSegment);
  inside("archive", relative);
  if (explicit.has(relative.toUpperCase())) throw new Error(`Duplicate ZIP entry: ${relative}`);
  explicit.add(relative.toUpperCase());
  for (let index = 0; index < segments.length; index++) {
    const name = segments.slice(0, index + 1).join("/");
    const kind = index < segments.length - 1 || directory ? "directory" : "file";
    const previous = names.get(name.toUpperCase());
    if (previous && (previous.name !== name || previous.kind !== kind || kind === "file")) {
      throw new Error(`Case or file/directory collision in ZIP: ${relative}`);
    }
    names.set(name.toUpperCase(), { name, kind });
  }
  const type = (entry.externalFileAttributes >>> 16) & 0xf000;
  if ((entry.generalPurposeBitFlag & 1) || (entry.externalFileAttributes & 0x400)
      || (type !== 0 && type !== (directory ? 0x4000 : 0x8000))
      || (!directory && (entry.externalFileAttributes & 0x10))) {
    throw new Error(`Encrypted entries, links, and special file types are not supported: ${relative}`);
  }
  if (![entry.compressedSize, entry.uncompressedSize].every(value => Number.isSafeInteger(value) && value >= 0)
      || entry.uncompressedSize > MAX_FILE || (directory && entry.uncompressedSize !== 0)) {
    throw new Error(`ZIP entry exceeds size limits: ${relative}`);
  }
  return { entry, relative, directory };
}

async function inspect(zip) {
  return new Promise((resolve, reject) => {
    const entries = [], names = new Map(), explicit = new Set();
    let expanded = 0, compressed = 0;
    zip.on("error", reject);
    zip.on("end", () => resolve(entries));
    zip.on("entry", entry => {
      try {
        if (entries.length >= MAX_ENTRIES) throw new Error("ZIP exceeds entry count limit");
        const validated = validateEntry(entry, names, explicit);
        expanded += entry.uncompressedSize;
        compressed += entry.compressedSize;
        if (expanded > MAX_EXPANDED || compressed > MAX_ARCHIVE) throw new Error("ZIP exceeds expanded or compressed size limits");
        entries.push(validated);
        zip.readEntry();
      } catch (error) { reject(error); }
    });
    zip.readEntry();
  });
}

function normalizeRoot(entries) {
  let files = entries.filter(value => !value.directory);
  if (!files.some(value => value.relative === "info.json") || !files.some(value => value.relative === "index.js")) {
    const wrapper = files[0]?.relative.split("/")[0];
    if (!wrapper || entries.some(value => value.relative !== wrapper && !value.relative.startsWith(wrapper + "/"))) {
      throw new Error("Extension ZIP requires root info.json and index.js, optionally in one wrapper directory");
    }
    entries = entries.filter(value => value.relative !== wrapper).map(value => ({ ...value, relative: value.relative.slice(wrapper.length + 1) }));
    files = entries.filter(value => !value.directory);
  }
  if (!files.some(value => value.relative === "info.json") || !files.some(value => value.relative === "index.js")) {
    throw new Error("Extension ZIP requires root info.json and index.js");
  }
  return entries;
}

async function readEntry(zip, entry, destination) {
  const stream = await new Promise((resolve, reject) => zip.openReadStream(entry, (error, value) => error ? reject(error) : resolve(value)));
  let size = 0, checksum = 0;
  const digest = crypto.createHash("sha256");
  const chunks = [];
  const checked = new Transform({ transform(chunk, encoding, callback) {
    size += chunk.length;
    if (size > MAX_FILE || size > entry.uncompressedSize) return callback(new Error("ZIP stream exceeds declared size limits"));
    checksum = crc32(chunk, checksum);
    digest.update(chunk);
    if (!destination) chunks.push(chunk);
    callback(null, chunk);
  } });
  if (destination) await pipeline(stream, checked, createWriteStream(destination, { flags: "wx" }));
  else await pipeline(stream, checked, new Writable({ write(chunk, encoding, callback) { callback(); } }));
  if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new Error("ZIP entry size or CRC mismatch");
  return destination ? { size, sha256: digest.digest("hex") } : Buffer.concat(chunks);
}

function parseManifest(bytes) {
  const manifest = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)
      || typeof manifest.name !== "string" || !manifest.name.trim() || manifest.name !== manifest.name.trim()
      || manifest.name.length > 256 || /[\x00-\x1f\x7f-\x9f]/.test(manifest.name)
      || typeof manifest.version !== "string" || manifest.version.length > 256 || !SEMVER.test(manifest.version)) {
    throw new Error("Extension info.json requires a name and a valid semantic version");
  }
  if (manifest.id !== undefined) {
    if (typeof manifest.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(manifest.id)) throw new Error("Invalid extension manifest id");
    validateSegment(manifest.id);
  }
  return manifest;
}

async function prepareArchive(archivePath, destinationNewDirectory) {
  const source = await assertRealPath(archivePath);
  const destination = await assertRealPath(destinationNewDirectory);
  try {
    await fs.lstat(destination);
    throw new Error("Archive preparation destination already exists");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  const sourceStat = await fs.lstat(source);
  if (!sourceStat.isFile() || sourceStat.size > MAX_ARCHIVE) throw new Error("Extension ZIP exceeds compressed size limit or is not a regular file");
  // Read a bounded snapshot: later path replacement cannot change extracted bytes.
  const archiveSha256 = await hash(source);
  const handle = await fs.open(source, "r");
  let bytes;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_ARCHIVE) throw new Error("Extension ZIP exceeds compressed size limit");
    bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error("Extension archive changed while preparing");
      offset += bytesRead;
    }
    if ((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead) throw new Error("Extension archive changed while preparing");
  } finally { await handle.close(); }
  if (bytes.length > MAX_ARCHIVE || crypto.createHash("sha256").update(bytes).digest("hex") !== archiveSha256) {
    throw new Error("Extension archive changed while preparing");
  }
  const zip = await new Promise((resolve, reject) => yauzl.fromBuffer(bytes, { lazyEntries: true, autoClose: false, strictFileNames: true },
    (error, value) => error ? reject(error) : resolve(value)));
  try {
    const entries = normalizeRoot(await inspect(zip));
    const manifestEntry = entries.find(value => !value.directory && value.relative === "info.json");
    const manifest = parseManifest(await readEntry(zip, manifestEntry.entry));
    await assertRealPath(path.dirname(destination));
    await fs.mkdir(destination); // Existing files/directories must never be reused.
    const expected = [];
    for (const value of entries) {
      const target = inside(destination, value.relative);
      await assertRealPath(target);
      await fs.mkdir(value.directory ? target : path.dirname(target), { recursive: true });
      await assertRealPath(target);
      if (!value.directory) expected.push({ path: value.relative, ...await readEntry(zip, value.entry, target) });
    }
    await assertRealPath(destination);
    const files = await inventory(destination);
    if (differences(expected, files).length) throw new Error("Prepared extension files changed during extraction");
    await assertRealPath(source);
    if (await hash(source) !== archiveSha256) throw new Error("Extension archive changed while preparing");
    return { manifest, files, archiveSha256 };
  } finally { zip.close(); }
}

module.exports = { prepareArchive, assertRealPath };
