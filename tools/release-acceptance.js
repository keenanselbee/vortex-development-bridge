"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { inventory, differences, hash } = require("../src/protocol/files");
const { inspectZip } = require("../src/protocol/archive");
const { buildInputs } = require("./build-inputs");
const execute = promisify(execFile);
const REPO = path.resolve(__dirname, "..");
const SUITES = ["archive", "protocol", "engine", "finish", "conflicts", "locks", "poll", "publishing", "page", "acceptance-scenarios", "acceptance-runner"];
const COVERAGE = [
  ["TG-01", ["archive"], "Native Extensions install/restart and page observation"],
  ["TG-02", ["archive", "finish"], "Native registration, page controls and actual mod type"],
  ["TG-03", ["engine", "acceptance-scenarios"], "Native deployment, rollback and page/CLI parity"],
  ["TG-04", ["finish", "acceptance-scenarios"], "Native disabled-version display and page/CLI same-version rejection"],
  ["TG-05", ["finish"], "Actual Vortex shutdown/reopen beyond 30 minutes; fixture time checks do not replace elapsed-time acceptance"],
  ["TG-06", ["finish", "acceptance-scenarios"], "Native cancellation and supersession"],
  ["TG-07", ["finish", "acceptance-scenarios"], "Actual profile state, switching and deployment events"],
  ["TG-08", ["finish"], "Real Vortex/Steam launches and controlled game/profile races"],
  ["TG-09", ["conflicts", "engine"], "Vortex rule matching and actual conflict winners"],
  ["TG-10", ["protocol", "engine", "finish", "acceptance-scenarios"], "Native failure/expiry evidence"],
  ["TG-11", ["locks", "poll", "finish"], "Native notifications and controlled interrupted mutation; helper process recovery is isolated evidence"],
  ["TG-12", [], "Real Battlecry layout, loader logs and gameplay smoke"],
  ["TG-13", ["acceptance-scenarios"], "Native restoration and protected-profile comparison"],
];

// Guard against accidental redirection, not hostile concurrent processes under the
// same OS account. No caller can select a writable output root or a live queue.
async function noLinks(location) {
  const absolute = path.resolve(location), parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep)) {
    current = path.join(current, part);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    if (stat.isSymbolicLink()) throw new Error(`Refusing redirected path: ${current}`);
  }
}

async function contained(root, location) {
  const target = path.resolve(location), relative = path.relative(path.resolve(root), target);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Path must be inside its declared root");
  await noLinks(root); await noLinks(target);
  return target;
}

async function directory(repo, relative) {
  const target = await contained(repo, path.join(repo, relative));
  await fs.mkdir(target, { recursive: true });
  await contained(repo, target);
  return target;
}

async function boundedJson(file, limit = 8 * 1024 * 1024) {
  await noLinks(file);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > limit) throw new Error("JSON file exceeds the inspection limit or is not regular");
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function candidate(repo = REPO) {
  const dist = path.join(repo, "dist");
  const receipt = await boundedJson(await contained(repo, path.join(dist, "latest.json")));
  const run = await contained(dist, receipt.run);
  const archive = await contained(run, receipt.archive);
  const output = await contained(run, path.join(run, "extension"));
  if ((await fs.stat(archive)).size > 64 * 1024 * 1024) throw new Error("Extension archive exceeds acceptance size limit");
  if (await hash(archive) !== receipt.sha256) throw new Error("Candidate archive hash differs");
  if (!Array.isArray(receipt.files) || !receipt.files.length || !receipt.sourceHashes?.["package.json"]) throw new Error("Incomplete build receipt");
  for (const directory of ["src", "examples", "schemas"]) await contained(repo, path.join(repo, directory));
  const inputs = await buildInputs(repo);
  if (JSON.stringify(inputs) !== JSON.stringify(Object.keys(receipt.sourceHashes).sort())) {
    throw new Error("Candidate source input list changed; run the canonical build");
  }
  for (const [file, expected] of Object.entries(receipt.sourceHashes)) {
    const source = await contained(repo, path.resolve(repo, file));
    try { await fs.access(source); }
    catch (error) { if (error.code !== "ENOENT") throw error; throw new Error(`Candidate source removed: ${file}; run the canonical build`); }
    if (await hash(source) !== expected) throw new Error(`Candidate source changed: ${file}; run the canonical build`);
  }
  const actual = await inventory(output), archived = await inspectZip(archive);
  if (differences(receipt.files, actual).length || differences(actual, archived).length) throw new Error("Candidate ZIP and bundled files differ");
  const info = await boundedJson(path.join(output, "info.json"));
  if (info.version !== receipt.version || info.version !== (await boundedJson(path.join(repo, "package.json"))).version) throw new Error("Candidate version differs");
  for (const required of ["index.js", "info.json", "client/vdb.cjs"]) if (!actual.some(f => f.path === required)) throw new Error(`Missing bundle entry: ${required}`);
  for (const file of actual) {
    if (file.path.includes("usability-and-agent-plan") || file.path.includes("tainted-grail-release-tests")) throw new Error("Development plans must not ship in the ZIP");
    if (!file.path.endsWith(".md")) continue;
    const text = await fs.readFile(path.join(output, file.path), "utf8");
    for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1].split("#")[0];
      if (!target || /^[a-z]+:\/\//i.test(target)) continue;
      await fs.access(await contained(output, path.resolve(output, path.dirname(file.path), target)));
    }
  }
  return { version: info.version, archive, sha256: receipt.sha256, files: actual.length, evidence: "artifact inspection; not native installation" };
}

function totals(tap, exitCode) {
  const count = name => {
    const matches = [...tap.matchAll(new RegExp(`^# ${name} (\\d+)\\r?$`, "gm"))];
    return matches.length ? Number(matches.at(-1)[1]) : null;
  };
  const result = Object.fromEntries(["tests", "pass", "fail", "cancelled", "skipped", "todo"].map(name => [name, count(name)]));
  const passed = exitCode === 0 && result.tests > 0 && result.pass === result.tests
    && ["fail", "cancelled", "skipped", "todo"].every(key => result[key] === 0);
  return { status: passed ? "passed" : "failed", exitCode, ...result };
}

function isolatedEnvironment(run, environment = process.env) {
  const env = { ...environment };
  for (const key of Object.keys(env)) if (/^(NODE_OPTIONS|NODE_PATH|NODE_V8_COVERAGE|NEXUS_API_KEY)$/i.test(key)) delete env[key];
  for (const key of ["APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) {
    for (const existing of Object.keys(env)) if (existing.toUpperCase() === key) delete env[existing];
    env[key] = path.join(run, "environment", key.toLowerCase());
  }
  return env;
}

async function observeVortex(root) {
  try {
    const s = await boundedJson(path.join(root, "status.json"));
    const age = Date.now() - Date.parse(s.observedAt);
    return { evidence: "read-only bridge snapshot; not native acceptance", observedAt: s.observedAt,
      stale: !Number.isFinite(age) || age < 0 || age > 20000, extensionVersion: s.extensionVersion,
      activeGameId: s.activeGameId, activeProfileId: s.activeProfileId, profiles: s.profiles,
      activeMods: s.activeMods, recentPending: (s.receipts || []).filter(r => ["pending", "running"].includes(r.status)).map(r => ({ id: r.id, status: r.status })),
      limitation: "Recent receipts only; disabled versus absent membership, rules and live bytes are not established" };
  } catch (error) { return { evidence: "read-only inspection unavailable", error: error.message }; }
}

function coverage(suites) {
  return COVERAGE.map(([id, required, remaining]) => ({ id,
    automated: !required.length ? "not-covered" : required.every(name => suites.some(s => s.name === name && s.status === "passed")) ? "fixture-passed" : "incomplete",
    suites: required, native: "not-run", remaining }));
}

async function run({ inspectVortex = false } = {}) {
  const repo = REPO;
  await directory(repo, ".codex-temp/tests");
  const parent = await directory(repo, ".codex-temp/release-acceptance");
  const output = await fs.mkdtemp(path.join(parent, "run-"));
  await contained(repo, output);
  const report = { schemaVersion: 1, startedAt: new Date().toISOString(), output, status: "running",
    nodeVersion: process.version, platform: process.platform,
    nativeMutations: "not supported by this runner", releaseReady: false, suites: [] };
  const save = (name, value) => fs.writeFile(path.join(output, name), typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  let nativeRoot;
  try {
    report.candidate = await candidate(repo);
    report.testSourceHashes = { "tools/release-acceptance.js": await hash(__filename) };
    for (const file of await inventory(path.join(repo, "tests"))) report.testSourceHashes["tests/" + file.path] = file.sha256;
    if (inspectVortex) {
      nativeRoot = require("../src/protocol/config").bridgeRoot();
      report.nativeBefore = await observeVortex(nativeRoot);
      await save("native-before.json", report.nativeBefore);
    }
    const env = isolatedEnvironment(output);
    for (const key of ["APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) await directory(repo, path.relative(repo, env[key]));
    for (const name of SUITES) {
      const file = await contained(repo, path.join(repo, "tests", name + ".test.js"));
      let stdout = "", stderr = "", exitCode = 0;
      try {
        ({ stdout, stderr } = await execute(process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=tap", file],
          { cwd: repo, env, windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 }));
      } catch (error) { stdout = error.stdout || ""; stderr = error.stderr || error.message; exitCode = Number.isInteger(error.code) ? error.code : 1; }
      await save(name + ".tap", stdout); await save(name + ".stderr.txt", stderr);
      report.suites.push({ name, ...totals(stdout, exitCode), evidence: "isolated fixtures/subprocesses; mocked Vortex and publishing APIs" });
      process.stderr.write(`${name}: ${report.suites.at(-1).status}\n`);
      if (report.suites.at(-1).status !== "passed") break;
    }
    // Tests must not silently switch the artifact being qualified.
    const after = await candidate(repo);
    if (after.sha256 !== report.candidate.sha256 || after.archive !== report.candidate.archive) throw new Error("Candidate changed during acceptance");
    for (const [file, expected] of Object.entries(report.testSourceHashes)) if (await hash(path.join(repo, file)) !== expected) throw new Error(`Test source changed during acceptance: ${file}`);
    report.status = report.suites.length === SUITES.length && report.suites.every(s => s.status === "passed") ? "passed" : "failed";
  } catch (error) { report.status = "failed"; report.error = error.message; }
  if (nativeRoot) {
    report.nativeAfter = await observeVortex(nativeRoot);
    await save("native-after.json", report.nativeAfter);
    report.observedSelectionChanged = JSON.stringify(report.nativeBefore.activeMods) !== JSON.stringify(report.nativeAfter.activeMods)
      || report.nativeBefore.activeProfileId !== report.nativeAfter.activeProfileId;
    report.nativeComparisonNote = "Observation only: Vortex and other producers can change independently; no full state or live-file comparison was performed";
  }
  report.coverage = coverage(report.suites);
  report.totalTests = report.suites.reduce((sum, suite) => sum + (suite.tests || 0), 0);
  report.completedAt = new Date().toISOString();
  await save("report.json", report);
  await save("report.md", `# Release acceptance\n\nAutomated result: **${report.status}**. Native tests: **not run**. Release ready: **false**.\n\n`
    + `Candidate: ${report.candidate?.version || "unverified"}, SHA-256 ${report.candidate?.sha256 || "unverified"}.\n\n`
    + (report.error ? `Failure: ${report.error}\n\n` : "")
    + "| Case | Automated evidence | Native work remaining |\n| --- | --- | --- |\n"
    + report.coverage.map(c => `| ${c.id} | ${c.automated} | ${c.remaining} |`).join("\n") + "\n\nSee report.json and individual TAP/stderr files for results. Retain this run for diagnosis.\n");
  return report;
}

function options(args) {
  if (args.some(arg => !["--inspect-vortex", "--check-only", "--help"].includes(arg)) || new Set(args).size !== args.length) throw new Error("Use --inspect-vortex, --check-only or --help; writable roots and native actions are not accepted");
  if (args.includes("--check-only") && args.includes("--inspect-vortex")) throw new Error("--check-only only inspects the local candidate");
  return { inspectVortex: args.includes("--inspect-vortex"), checkOnly: args.includes("--check-only"), help: args.includes("--help") };
}

async function main(args) {
  const selected = options(args);
  if (selected.help) return { usage: "node tools/release-acceptance.js [--inspect-vortex] | --check-only", writes: "New repository-local run reports and isolated test fixtures only", native: "Optional status.json reads only; no install, profile changes, deployment, game launch or process termination" };
  if (selected.checkOnly) return candidate();
  return run(selected);
}

if (require.main === module) main(process.argv.slice(2)).then(report => {
  console.log(JSON.stringify(report, null, 2)); process.exitCode = report.status === "failed" ? 1 : 0;
}).catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { candidate, contained, directory, boundedJson, totals, isolatedEnvironment, observeVortex, coverage, options, main };
