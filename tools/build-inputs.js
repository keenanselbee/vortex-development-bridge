"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const publicDocs = ["workflow.md", "protocol.md", "vortex-operations.md", "finalization.md", "nexus-workflow.md", "test-matrix.md", "migration-retirement.md", "public-release-checklist.md", "extension-workflow.md", "extension-management-plan.md", "extension-acceptance.md"];

async function buildInputs(repo) {
  const files = ["package.json", "package-lock.json", "README.md", "CHANGELOG.txt", "NOTICE.txt", "tools/build.js", "tools/build-inputs.js",
    ...publicDocs.map(file => `docs/${file}`)];
  async function visit(relative) {
    const location = path.join(repo, relative), stat = await fs.lstat(location);
    if (stat.isSymbolicLink()) throw new Error(`Links are not supported: ${relative}`);
    if (stat.isDirectory()) {
      for (const name of await fs.readdir(location)) await visit(`${relative}/${name}`);
    } else if (stat.isFile()) files.push(relative);
    else throw new Error(`Unsupported build input: ${relative}`);
  }
  for (const directory of ["src", "examples", "schemas"]) await visit(directory);
  try { await fs.lstat(path.join(repo, "LICENSE")); await visit("LICENSE"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return files.sort();
}

module.exports = { publicDocs, buildInputs };
