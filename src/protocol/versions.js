"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { readJson, atomicJson, fingerprint, inside } = require("./files");

function versionKey(projectId, build) {
  return JSON.stringify([projectId, build.packageId, build.version]);
}

// Called under the preparation lock. Retained requests include cancelled and
// superseded work: neither cancellation nor a config edit releases a version.
async function versionHistory(root, projectId) {
  let history;
  try { history = await readJson(path.join(root, "prepared-versions.json")); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid prepared version history; inspect prepared-versions.json before retrying", { cause: error });
    if (error.code !== "ENOENT") throw error;
    history = {};
  }
  if (!history || Array.isArray(history) || typeof history !== "object"
      || Object.values(history).some(values => !Array.isArray(values) || !values.length
        || values.some(value => !/^[a-f0-9]{64}$/.test(value)))) throw new Error("Invalid prepared version history; inspect it before retrying");
  for (const directory of ["requests", "builds"]) {
    let names;
    try { names = await fs.readdir(path.join(root, directory)); }
    catch (error) { if (error.code !== "ENOENT") throw error; continue; }
    for (const name of names.filter(name => name.endsWith(".json"))) {
      const invalid = new Error(`Malformed version evidence: ${directory}/${name}; inspect the retained file before retrying it`);
      try {
        const record = await readJson(path.join(root, directory, name));
        if (!record || Array.isArray(record) || typeof record !== "object"
            || typeof record.projectId !== "string" || !record.projectId) throw invalid;
        if (record.projectId !== projectId) continue;
        const builds = directory === "builds" ? [record] : record.operation === "finish"
          ? record.payload?.builds : record.operation === "stage" ? [{ ...record.payload, packageId: record.packageId }] : [];
        if (!Array.isArray(builds) || builds.some(build => !build || !Array.isArray(build.files)
            || !build.files.length || !build.version || !build.packageId)) throw invalid;
        for (const build of builds) {
          const paths = new Set();
          for (const file of build.files) {
            if (!file || typeof file.path !== "string" || file.path.includes("\0")
                || !Number.isSafeInteger(file.size) || file.size < 0
                || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256)) throw invalid;
            try { inside(root, file.path); } catch { throw invalid; }
            const key = file.path.toLowerCase();
            if (paths.has(key)) throw invalid;
            paths.add(key);
          }
        }
        for (const build of builds) {
          const key = versionKey(projectId, build), hash = fingerprint(build.files);
          history[key] = [...new Set([...(history[key] || []), hash])];
        }
      } catch (error) {
        if (error !== invalid && !(error instanceof SyntaxError)) throw error;
        if (directory !== "requests") throw invalid;
        // A rejected queue entry must not block unrelated work. Keep its bytes
        // and use the engine's existing diagnostic directory; never reset history.
        await atomicJson(path.join(root, "invalid", name), { error: invalid.message });
      }
    }
  }
  return history;
}

function assertVersions(history, projectId, builds) {
  for (const build of builds) {
    const hashes = history[versionKey(projectId, build)];
    if (hashes && !hashes.includes(build.contentHash)) {
      const error = new Error(`Package ${projectId}/${build.packageId} version ${build.version} already has different contents. Bump the version before finishing this build.`);
      error.code = "VDB_VERSION_CONTENT_CONFLICT";
      throw error;
    }
  }
}

module.exports = { versionKey, versionHistory, assertVersions };
