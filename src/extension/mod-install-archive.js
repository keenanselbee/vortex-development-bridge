"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { crc32: nativeCrc32 } = require("node:zlib");
const yauzl = require("yauzl");
const { inside } = require("../protocol/files");
const { assertRealPath } = require("../extensions/archive");

const open = promisify(fs.open), close = promisify(fs.close), fstat = promisify(fs.fstat);
const MAX_ARCHIVE = 2 * 1024 ** 3;
const MAX_EXPANDED = 4 * 1024 ** 3;
const MAX_FILE = 2 * 1024 ** 3;
const MAX_ENTRIES = 10000;
const MAX_METADATA = 16 * 1024 ** 2;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(?: *\.| *$)/i;
const CRC_TABLE = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function checksum(bytes, previous) {
  if (nativeCrc32) return nativeCrc32(bytes, previous);
  let value = previous ^ 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function validatePath(relative) {
  if (typeof relative !== "string" || relative.length > 1024) throw new Error("ZIP path exceeds length limit");
  inside("archive", relative);
  for (const segment of relative.split("/")) {
    if (segment.length > 255 || /[<>:"|?*\\\x00-\x1f\x7f-\x9f]/.test(segment)
        || /[ .]$/.test(segment) || RESERVED.test(segment)) throw new Error(`Unsafe Windows ZIP path: ${relative}`);
  }
}

function assertCopyLayout(relative) {
  const segments = relative.toLowerCase().split("/");
  const name = segments.at(-1);
  if (segments.includes("fomod") || /\.(?:fomod|omod)$/.test(name) || name === "wizard.txt" || name === "autorun.inf"
      || name === "vortex_override_instructions.json"
      || /^(?:install|installer|installscript|setup|uninstall)\.(?:exe|msi|msix|bat|cmd|ps1|vbs|wsf|js|cs|lua|sh)$/.test(name)) {
    throw new Error(`Scripted or executable installers are outside the qualified copy-only scope: ${relative}`);
  }
}

function validateEntry(entry, names, explicit) {
  const directory = entry.fileName.endsWith("/");
  const relative = directory ? entry.fileName.slice(0, -1) : entry.fileName;
  validatePath(relative);
  assertCopyLayout(relative);
  const key = relative.toUpperCase();
  if (explicit.has(key)) throw new Error(`Duplicate/colliding ZIP entry: ${relative}`);
  explicit.add(key);
  const segments = relative.split("/");
  for (let index = 0; index < segments.length; index++) {
    const name = segments.slice(0, index + 1).join("/");
    const kind = directory || index < segments.length - 1 ? "directory" : "file";
    const previous = names.get(name.toUpperCase());
    if (previous && (previous.name !== name || previous.kind !== kind || kind === "file")) {
      throw new Error(`Case or file/directory collision in ZIP: ${relative}`);
    }
    names.set(name.toUpperCase(), { name, kind });
    if (names.size > 50000) throw new Error("ZIP exceeds file/directory namespace limit");
  }
  const type = (entry.externalFileAttributes >>> 16) & 0xf000;
  if ((entry.generalPurposeBitFlag & (1 | 0x40 | 0x2000)) || (entry.externalFileAttributes & 0x400)
      || (type !== 0 && type !== (directory ? 0x4000 : 0x8000))
      || (!directory && (entry.externalFileAttributes & 0x10))
      || entry.extraFields.some(field => [0x000d, 0x756e, 0x7075].includes(field.id))) {
    throw new Error(`Encrypted entries, links, and ambiguous ZIP path metadata are unsupported: ${relative}`);
  }
  if (![0, 8].includes(entry.compressionMethod)) throw new Error(`Unsupported ZIP compression method: ${relative}`);
  if (![entry.compressedSize, entry.uncompressedSize, entry.relativeOffsetOfLocalHeader].every(value => Number.isSafeInteger(value) && value >= 0)
      || entry.uncompressedSize > MAX_FILE || (directory && entry.uncompressedSize !== 0)
      || entry.uncompressedSize > Math.max(1024 ** 2, entry.compressedSize * 1000)) {
    throw new Error(`ZIP entry exceeds size or expansion limits: ${relative}`);
  }
  return { entry, relative, directory };
}

async function inspectEntries(zip) {
  return new Promise((resolve, reject) => {
    const entries = [], names = new Map(), explicit = new Set();
    let expanded = 0, compressed = 0, metadata = 0;
    zip.on("error", reject);
    zip.on("end", () => resolve(entries));
    zip.on("entry", entry => {
      try {
        if (entries.length >= MAX_ENTRIES) throw new Error("ZIP exceeds entry count limit");
        const validated = validateEntry(entry, names, explicit);
        expanded += entry.uncompressedSize;
        compressed += entry.compressedSize;
        metadata += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength + 46;
        if (expanded > MAX_EXPANDED || compressed > MAX_ARCHIVE || metadata > MAX_METADATA) {
          throw new Error("ZIP exceeds aggregate size or metadata limits");
        }
        entries.push(validated);
        zip.readEntry();
      } catch (error) { reject(error); }
    });
    if (zip.entryCount > MAX_ENTRIES) return reject(new Error("ZIP exceeds entry count limit"));
    zip.readEntry();
  });
}

async function hashDescriptor(fd) {
  const sha256 = crypto.createHash("sha256"), md5 = crypto.createHash("md5");
  let size = 0;
  for await (const chunk of fs.createReadStream(null, { fd, autoClose: false, start: 0 })) {
    size += chunk.length;
    if (size > MAX_ARCHIVE) throw new Error("ZIP exceeds compressed size limit");
    sha256.update(chunk);
    md5.update(chunk);
  }
  return { size, sha256: sha256.digest("hex"), md5: md5.digest("hex") };
}

function sameIdentity(before, after) {
  return ["dev", "ino", "size", "mtimeNs", "ctimeNs", "birthtimeNs"].every(key => before[key] === after[key]);
}

async function hashEntry(zip, value, centralOffset, ranges) {
  const { entry, relative } = value;
  const local = await new Promise((resolve, reject) => zip.readLocalFileHeader(entry, {}, (error, header) => error ? reject(error) : resolve(header)));
  if (!local.fileName.equals(entry.fileNameRaw) || local.generalPurposeBitFlag !== entry.generalPurposeBitFlag
      || local.compressionMethod !== entry.compressionMethod
      || (!(entry.generalPurposeBitFlag & 8) && (local.crc32 !== entry.crc32
        || (local.compressedSize !== 0xffffffff && local.compressedSize !== entry.compressedSize)
        || (local.uncompressedSize !== 0xffffffff && local.uncompressedSize !== entry.uncompressedSize)))) {
    throw new Error(`ZIP local and central headers disagree: ${relative}`);
  }
  if (yauzl.parseExtraFields(local.extraField).some(field => [0x000d, 0x756e, 0x7075].includes(field.id))) {
    throw new Error(`Links and ambiguous local ZIP path metadata are unsupported: ${relative}`);
  }
  const start = entry.relativeOffsetOfLocalHeader, end = local.fileDataStart + entry.compressedSize;
  if (end > centralOffset || ranges.some(range => start < range.end && end > range.start)) {
    throw new Error(`ZIP entry overlaps another entry or the central directory: ${relative}`);
  }
  ranges.push({ start, end });
  const stream = await new Promise((resolve, reject) => zip.openReadStream(entry, (error, result) => error ? reject(error) : resolve(result)));
  const digest = crypto.createHash("sha256");
  let size = 0, crc = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > entry.uncompressedSize || size > MAX_FILE) throw new Error("ZIP stream exceeds declared size limit");
    digest.update(chunk);
    crc = checksum(chunk, crc);
  }
  if (size !== entry.uncompressedSize || crc !== entry.crc32) throw new Error(`ZIP entry size or CRC mismatch: ${relative}`);
  return { path: relative, size, sha256: digest.digest("hex") };
}

async function inspectArchive(archivePath, { stripPrefix = "", expectedSha256 } = {}) {
  if (typeof archivePath !== "string" || !path.isAbsolute(archivePath) || /^(?:\\\\|\/\/)/.test(archivePath)
      || (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(archivePath)) || path.extname(archivePath).toLowerCase() !== ".zip") {
    throw new Error("Archive must be an absolute local ZIP file path");
  }
  if (typeof stripPrefix !== "string") throw new Error("stripPrefix must be an exact directory path");
  if (stripPrefix) validatePath(stripPrefix);
  if (expectedSha256 !== undefined && (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(expectedSha256))) {
    throw new Error("Invalid expected archive SHA-256");
  }
  const source = await assertRealPath(archivePath);
  const before = await fsp.lstat(source, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_ARCHIVE) throw new Error("Archive is not a regular file or exceeds compressed size limit");
  const fd = await open(source, "r");
  let zip;
  try {
    if (!sameIdentity(before, await fstat(fd, { bigint: true }))) throw new Error("Archive changed before inspection");
    const archive = await hashDescriptor(fd);
    if (archive.size !== Number(before.size) || (expectedSha256 !== undefined && archive.sha256 !== expectedSha256.toLowerCase())) {
      throw new Error("Archive changed or does not match the expected SHA-256");
    }
    zip = await new Promise((resolve, reject) => yauzl.fromFd(fd, { lazyEntries: true, autoClose: false, strictFileNames: true },
      (error, value) => error ? reject(error) : resolve(value)));
    const centralOffset = zip.readEntryCursor;
    const entries = await inspectEntries(zip);
    const selected = entries.filter(value => !value.directory);
    if (!selected.length) throw new Error("Archive must contain at least one ordinary file");
    if (stripPrefix && selected.some(value => !value.relative.startsWith(stripPrefix + "/"))) {
      throw new Error("stripPrefix must be an exact directory prefix covering every file");
    }
    const files = [], ranges = [];
    for (const value of entries) {
      const file = await hashEntry(zip, value, centralOffset, ranges);
      if (!value.directory) files.push(file);
    }
    files.sort((a, b) => a.path.localeCompare(b.path, "en"));
    const afterHash = await hashDescriptor(fd);
    await assertRealPath(source);
    if (!sameIdentity(before, await fstat(fd, { bigint: true })) || !sameIdentity(before, await fsp.lstat(source, { bigint: true }))
        || archive.sha256 !== afterHash.sha256 || archive.md5 !== afterHash.md5 || archive.size !== afterHash.size) {
      throw new Error("Archive changed during inspection");
    }
    return { archive: { path: source, originalName: path.basename(source), ...archive }, files,
      outputFiles: files.map(file => ({ ...file, path: stripPrefix ? file.path.slice(stripPrefix.length + 1) : file.path })), stripPrefix };
  } finally {
    if (zip) {
      const closed = new Promise((resolve, reject) => { zip.once("close", resolve); zip.once("error", reject); });
      zip.close();
      await closed;
    } else await close(fd);
  }
}

module.exports = { inspectArchive };
