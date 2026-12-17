"use strict";

// Explicit native scope only. All mutations belong to a fresh repository-local
// instance; the tested bridge and CLI are the exact candidate's packaged files.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { candidate, contained, boundedJson, isolatedEnvironment } = require("./release-acceptance");
const { createNativeInstanceSettings } = require("./native-instance-settings");
const { fixtureSource: baseFixtureSource, protectedState, ownership, removeOutput } = require("./mod-disable-native-acceptance");
const { invokeCli } = require("./mod-install-native-acceptance");
const { register } = require("../src/extensions/lifecycle");
const { assertClosed } = require("../src/extensions/process");
const { atomicJson, inventory, differences, hash, lock } = require("../src/protocol/files");
const queue = require("../src/protocol/queue");
const execute = promisify(execFile);

const IDS = { game: "vdb-acceptance-game", profile: "vdb-acceptance-active", protectedProfile: "vdb-acceptance-protected",
  target: "vdb-acceptance-target", unrelated: "vdb-acceptance-unrelated", holdingProfile: "vdb-cleanup-holding" };
const CASES = ["stage-and-reclaim", "deploy-original", "deferred-reclaim", "restart-preserves-pending", "resume-and-deploy", "rollback-retained-stage",
  "interrupted-retirement-recovery", "cancelled-unused-intake"];

function options(argv) {
  if (argv.length !== 3 || argv[0] !== "--run" || argv[1] !== "--vortex" || !path.isAbsolute(argv[2])
      || path.basename(argv[2]).toLowerCase() !== "vortex.exe") {
    throw new Error("Explicit native scope required: node tools/artifact-cleanup-native-acceptance.js --run --vortex <absolute Vortex.exe>");
  }
  return { executable: argv[2] };
}

async function waitFor(action, timeout = 120000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const value = await action(); if (value) return value; }
    catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  throw new Error(`Native artifact cleanup timed out: ${last?.message || "condition not observed"}`);
}

// Read sharing permits the bridge to hash and stage the intake. Omitting Delete
// sharing creates real Windows contention without altering the candidate's code.
const FILE_LOCK_SOURCE = `
$ErrorActionPreference = 'Stop'
$config = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'config.json')) | ConvertFrom-Json
$stream = $null
try {
  $stream = [IO.FileStream]::new($config.target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  [IO.File]::WriteAllText($config.ready, (@{ pid = $PID; target = $config.target; state = 'locked' } | ConvertTo-Json -Compress))
  $deadline = [DateTime]::UtcNow.AddMinutes(5)
  while (-not [IO.File]::Exists($config.release)) {
    if ([DateTime]::UtcNow -ge $deadline) { throw 'Native file-lock release timed out; inspect the retained fixture.' }
    Start-Sleep -Milliseconds 100
  }
} finally { if ($null -ne $stream) { $stream.Dispose() } }
`;

async function createFileLock(root, buildId, spawnProcess = spawn) {
  if (!path.isAbsolute(root) || !/^extension-native-[a-f0-9-]{36}$/.test(path.basename(root)) || path.basename(path.dirname(root)) !== ".codex-temp"
      || !/^[a-f0-9]{24}$/.test(buildId || "")) throw new Error("File locking requires an owned native run and exact fixture build");
  const target = await contained(root, path.join(root, "userdata/vortex-development-bridge/artifacts", buildId, "a-lock.txt"));
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Native file-lock input must be an ordinary intake file");
  const directory = await contained(root, path.join(root, "file-lock-" + crypto.randomUUID()));
  await fs.mkdir(directory);
  const config = { target, ready: path.join(directory, "ready.json"), release: path.join(directory, "release") };
  await atomicJson(path.join(directory, "config.json"), config);
  const script = path.join(directory, "hold.ps1"); await fs.writeFile(script, FILE_LOCK_SOURCE, { flag: "wx" });
  const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const child = spawnProcess(executable, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
    { cwd: directory, env: isolatedEnvironment(root), windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  let outcome, stdout = "", stderr = "", releasing;
  child.stdout.on("data", bytes => { stdout = (stdout + bytes).slice(-8192); });
  child.stderr.on("data", bytes => { stderr = (stderr + bytes).slice(-8192); });
  child.once("error", error => { outcome = { code: null, error: error.message }; });
  child.once("close", code => { outcome = { code }; });
  const release = () => {
    releasing ||= (async () => {
      await fs.writeFile(config.release, "Release this disposable file handle.\n", { flag: "wx" });
      const result = await waitFor(() => outcome, 15000);
      if (result.code !== 0 || result.error) throw new Error(`File-lock helper did not close cleanly; inspect ${directory}: ${stderr || result.error || result.code}`);
      return { directory, target, pid: child.pid, ...result, stdout, stderr };
    })();
    return releasing;
  };
  try {
    const ready = await waitFor(async () => {
      if (outcome) throw new Error(`File-lock helper exited before readiness: ${stderr || outcome.error || outcome.code}`);
      const value = await boundedJson(config.ready);
      return value.state === "locked" && value.pid === child.pid && value.target === target && value;
    }, 15000);
    return { directory, target, ready, release };
  } catch (error) {
    try { await release(); } catch (closeError) { throw new Error(`${error.message}; ${closeError.message}`); }
    throw error;
  }
}

// Extend the existing isolated game fixture with three fixed commands. Neither
// command files nor callers can supply a profile, arbitrary action, or path.
function profileControl(context, config) {
  const fs = require("node:fs");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const vortex = require("vortex-api");
  if (path.resolve(vortex.util.getVortexPath("userData")).toLowerCase() !== config.data.toLowerCase()) throw new Error("Fixture isolation mismatch");
  context.once(() => {
    const session = crypto.randomUUID();
    let previous, processing = false;
    const write = (name, value) => {
      const target = path.join(config.data, name), temporary = target + ".writing";
      fs.writeFileSync(temporary, JSON.stringify(value)); fs.renameSync(temporary, target);
    };
    const timer = setInterval(async () => {
      write("artifact-cleanup-heartbeat.json", { session, at: new Date().toISOString() });
      if (processing) return;
      let request;
      try { request = JSON.parse(fs.readFileSync(path.join(config.data, "artifact-cleanup-command.json"), "utf8")); } catch { return; }
      if (request.session !== session || request.id === previous) return;
      previous = request.id; processing = true;
      try {
        if (request.action === "create-holding") {
          if (context.api.getState().persistent.profiles[config.ids.holdingProfile]) throw new Error("Holding profile already exists");
          context.api.store.dispatch(vortex.actions.setProfile({ id: config.ids.holdingProfile, gameId: config.ids.game,
            name: "Cleanup holding", modState: {}, features: {} }));
        } else {
          const id = request.action === "switch-holding" ? config.ids.holdingProfile
            : request.action === "switch-active" ? config.ids.profile : null;
          if (!id || context.api.getState().persistent.profiles[id]?.gameId !== config.ids.game) throw new Error("Unknown fixture action or missing profile");
          context.api.store.dispatch(vortex.actions.setNextProfile(id));
          const deadline = Date.now() + 45000;
          while (vortex.selectors.activeProfile(context.api.getState())?.id !== id) {
            if (Date.now() >= deadline) throw new Error("Fixture profile activation did not settle");
            await new Promise(resolve => setTimeout(resolve, 100));
          }
        }
        write("artifact-cleanup-command-result.json", { id: request.id, status: "completed" });
      } catch (error) { write("artifact-cleanup-command-result.json", { id: request.id, status: "failed", error: error.message }); }
      finally { processing = false; }
    }, 250);
    timer.unref?.();
  });
}

function fixtureSource(config) {
  return baseFixtureSource(config) + `\nconst baseFixture = exports.default;\nexports.default = function(context) {\n`
    + `const result = baseFixture(context); (${profileControl.toString()})(context, ${JSON.stringify(config)}); return result;\n};\n`;
}

function assertPreserved(before, after) {
  const protectedBefore = structuredClone(protectedState(before)), protectedAfter = structuredClone(protectedState(after));
  // Vortex persistence omits an empty feature map on normal restart. Preserve
  // comparisons for every actual feature choice, membership, and mod attribute.
  for (const state of [protectedBefore, protectedAfter]) {
    if (state.profile.features && typeof state.profile.features === "object"
        && !Array.isArray(state.profile.features) && !Object.keys(state.profile.features).length) delete state.profile.features;
  }
  assert.deepEqual(protectedAfter, protectedBefore, "Protected profile and unrelated selections/record changed");
  assert.deepEqual(after.mods[IDS.target], before.mods[IDS.target], "Original fixture mod changed");
  for (const profile of [IDS.profile, IDS.protectedProfile]) {
    assert.deepEqual(after.profiles[profile].modState[IDS.target], before.profiles[profile].modState[IDS.target]);
  }
  assert.deepEqual(after.profiles[IDS.holdingProfile].modState, {}, "Absent package must stay absent in holding profile");
  assert.equal(after.activeGameId, IDS.game);
  assert.equal(after.automaticDeployment, false);
  assert.equal(after.dialogs, 0, "Unexpected native dialogs require inspection");
}

function qualification(results) {
  const missing = CASES.filter(name => !results.some(item => item.name === name && item.result.status === "passed"));
  return { status: missing.length ? "held" : "passed", missing,
    note: "Native cleanup contention/recovery, unused-intake retirement, deferred Finish, and staged rollback; legacy protocols and gameplay require separate evidence." };
}

async function main(argv) {
  const selected = options(argv);
  await assertClosed();
  const repo = path.resolve(__dirname, "..");
  const qualified = await candidate(repo), build = await boundedJson(path.join(repo, "dist/latest.json"));
  const root = path.join(repo, ".codex-temp", "extension-native-" + crypto.randomUUID());
  await contained(repo, root);
  const data = path.join(root, "userdata"), plugins = path.join(data, "plugins");
  const game = path.join(root, "game"), staging = path.join(root, "staging"), inputs = path.join(root, "inputs");
  for (const directory of [plugins, path.join(game, "mods"), staging, inputs]) await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(game, "acceptance.exe"), "Disposable marker; never execute.\n", { flag: "wx" });
  await fs.writeFile(path.join(game, "save-and-config.fixture"), "Preserved user-state fixture.\n", { flag: "wx" });
  const extension = path.join(plugins, "vortex-development-bridge");
  await fs.cp(path.join(build.run, "extension"), extension, { recursive: true, force: false, errorOnExist: true });
  assert.deepEqual(differences(build.files, await inventory(extension)), [], "Installed candidate members differ");
  const helper = path.join(plugins, "artifact-cleanup-acceptance-control");
  await fs.mkdir(helper);
  await atomicJson(path.join(helper, "info.json"), { id: "artifact-cleanup-acceptance-control", name: "Isolated artifact cleanup acceptance control",
    author: "VDB tests", version: "1.0.0", vdbExtension: { kind: "game-support", dependencies: [] } });
  await fs.writeFile(path.join(helper, "index.js"), fixtureSource({ data, game, staging, ids: IDS }));
  const bridge = path.join(data, "vortex-development-bridge");
  const instance = await register(bridge, data, selected.executable, { isolated: true });
  const settings = createNativeInstanceSettings({ repo, root, instance, assertClosed });
  const receipt = path.join(root, "artifact-cleanup-native-acceptance.json");
  const runnerFiles = [__filename, path.join(__dirname, "mod-disable-native-acceptance.js"),
    path.join(__dirname, "mod-install-native-acceptance.js"), path.join(__dirname, "native-instance-settings.js"), path.join(__dirname, "release-acceptance.js")];
  const runnerHashes = Object.fromEntries(await Promise.all(runnerFiles.map(async file => [file, await hash(file)])));
  const evidence = { schemaVersion: 1, status: "running", startedAt: new Date().toISOString(), root, candidate: qualified,
    sourceHashes: build.sourceHashes, runnerHashes, host: { executable: instance.executable,
      executableSha256: await hash(instance.executable), asarSha256: await hash(path.join(path.dirname(instance.executable), "resources/app.asar")) }, results: [],
    retainedPurpose: "Exact-candidate isolated artifact cleanup and staged rollback evidence. Failed runs retain all recovery inputs.",
    reproduction: `node tools/artifact-cleanup-native-acceptance.js --run --vortex ${JSON.stringify(selected.executable)}` };
  await atomicJson(path.join(repo, ".codex-temp/artifact-cleanup-native-current.json"), { root, data, bridge, receipt, version: build.version });
  const save = () => atomicJson(receipt, evidence);
  async function record(name, result) {
    evidence.results.push({ name, at: new Date().toISOString(), result }); await save();
    console.log(`${name}: ${result.status || "passed"}`);
  }
  async function heartbeat(prefix = "mod-disable", prior) {
    return waitFor(async () => {
      const value = await boundedJson(path.join(data, prefix + "-heartbeat.json"));
      return Date.now() - Date.parse(value.at) < 3000 && value.session !== prior && value;
    });
  }
  async function command(action, prefix = "mod-disable") {
    const current = await heartbeat(prefix), id = crypto.randomUUID();
    await atomicJson(path.join(data, prefix + "-command.json"), { id, action, session: current.session });
    const result = await waitFor(async () => {
      const value = await boundedJson(path.join(data, prefix + "-command-result.json")); return value.id === id && value;
    });
    assert.equal(result.status, "completed", result.error); return result.snapshot;
  }
  async function cli(args) {
    return invokeCli(path.join(extension, "client/vdb.cjs"), [...args, "--bridge", bridge, "--json"], root);
  }
  async function immediateCli(args) {
    const result = await execute(process.execPath, [path.join(extension, "client/vdb.cjs"), ...args, "--bridge", bridge, "--json"],
      { cwd: root, env: isolatedEnvironment(root), windowsHide: true, shell: false, timeout: 30000, maxBuffer: 1024 * 1024 });
    return JSON.parse(result.stdout);
  }
  async function finish(request) {
    return waitFor(async () => {
      const result = await queue.receipt(bridge, request.id);
      if (["failed", "expired", "interrupted"].includes(result.status)) throw new Error(JSON.stringify(result));
      return result.status === "completed" && result;
    });
  }
  async function reclaimed(buildId) {
    return waitFor(async () => {
      try { await fs.lstat(path.join(bridge, "artifacts", buildId)); return; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      const names = await fs.readdir(path.join(bridge, "artifact-cleanup/runs"));
      for (const name of names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name))) {
        const value = await boundedJson(path.join(bridge, "artifact-cleanup/runs", name));
        if (value.selection?.buildId === buildId && value.state === "completed") return value;
      }
    });
  }
  async function open(prior) {
    await settings.launch(instance); launched = true;
    await heartbeat("mod-disable", prior);
    return waitFor(async () => {
      const value = await boundedJson(path.join(bridge, "status.json"));
      return Date.now() - Date.parse(value.observedAt) < 20000 && value.extensionVersion === qualified.version
        && value.capabilities?.includes("artifact-cleanup-v1") && value;
    });
  }
  async function close() {
    await command("close"); await waitFor(async () => { await assertClosed(); return true; }); launched = false;
  }
  async function verifyDeployment(buildId, expectedFiles) {
    const result = await finish(await cli(["verify", "--project", "native-cleanup", "--package", "main", "--build", buildId, "--profile", IDS.profile]));
    assert.equal(result.result.staged, "verified"); assert.equal(result.result.deployed, "verified"); assert.equal(result.result.enabled, true);
    const buildRecord = await boundedJson(path.join(bridge, "builds", buildId + ".json"));
    assert.deepEqual(differences(expectedFiles, await inventory(path.join(staging, buildRecord.stagedId))), []);
    const claims = await ownership(game);
    assert.ok(claims.some(m => m.document.files.some(file => file.source === buildRecord.stagedId)));
    for (const file of expectedFiles) {
      const stagedFile = path.join(staging, buildRecord.stagedId, file.path), deployedFile = path.join(game, "mods", file.path);
      assert.equal(await hash(deployedFile), file.sha256);
      const source = await fs.stat(stagedFile, { bigint: true }), deployed = await fs.stat(deployedFile, { bigint: true });
      assert.equal(source.dev, deployed.dev); assert.equal(source.ino, deployed.ino, "Actual stock hardlink deployment required");
    }
    return { verification: result, claims };
  }
  async function reviewedCleanup(buildId, discardUnused = false) {
    const ids = path.join(inputs, "cleanup-" + buildId + ".json"); await atomicJson(ids, [buildId]);
    const preview = await finish(await cli(["plan-artifact-cleanup", "--project", "native-cleanup", "--package", "main", "--builds", ids,
      ...(discardUnused ? ["--discard-unused"] : [])]));
    assert.equal(preview.result.eligible.length, 1, JSON.stringify(preview.result));
    assert.equal(preview.result.held.length, 0, JSON.stringify(preview.result));
    const applied = await finish(await cli(["apply-artifact-cleanup", "--project", "native-cleanup", "--package", "main", "--plan", preview.id]));
    assert.equal(applied.result.completed.length, 1); assert.equal(applied.result.completed[0].buildId, buildId);
    return { preview, applied };
  }
  let launched = false, heldFile;
  try {
    await save(); await record("isolated-settings", await settings.seed());
    await open(); await command("setup"); await command("create-holding", "artifact-cleanup");
    const before = await command("snapshot");
    const protectedPayloads = { target: await inventory(path.join(staging, IDS.target)), unrelated: await inventory(path.join(staging, IDS.unrelated)) };
    const marker = await hash(path.join(game, "save-and-config.fixture"));
    const config = path.join(root, "vdb.json");
    await atomicJson(config, { schemaVersion: 1, id: "native-cleanup", gameId: IDS.game,
      packages: [{ id: "main", displayName: "Native cleanup acceptance", installation: "prepared-directory", modType: "" }] });
    // Registration is also performed by the packaged client; its result is not a
    // queue entry, unlike invokeCli's deliberately narrow submission contract.
    assert.equal((await immediateCli(["register", "--config", config])).project, "native-cleanup");
    const versions = {};
    for (const version of ["1.0.0", "1.0.1"]) {
      const source = path.join(inputs, version); await fs.mkdir(source);
      await fs.writeFile(path.join(source, "cleanup-payload.txt"), `Native cleanup ${version}\n`, { flag: "wx" });
      versions[version] = { source, files: await inventory(source) };
    }
    const original = await cli(["finish", "--project", "native-cleanup", "--package", "main", "--artifact", versions["1.0.0"].source, "--version", "1.0.0", "--stage-only"]);
    const staged = await finish(original), firstCleanup = await reclaimed(original.buildId);
    const firstRecord = await boundedJson(path.join(bridge, "builds", original.buildId + ".json"));
    assert.deepEqual(differences(versions["1.0.0"].files, await inventory(path.join(staging, firstRecord.stagedId))), []);
    assertPreserved(before, await command("snapshot"));
    await record("stage-and-reclaim", { status: "passed", request: staged, cleanup: firstCleanup });
    await finish(await cli(["deploy", "--project", "native-cleanup", "--package", "main", "--build", original.buildId, "--profile", IDS.profile]));
    await record("deploy-original", { status: "passed", ...await verifyDeployment(original.buildId, versions["1.0.0"].files) });
    await command("switch-holding", "artifact-cleanup");
    const deferred = await cli(["finish", "--project", "native-cleanup", "--package", "main", "--artifact", versions["1.0.1"].source, "--version", "1.0.1"]);
    const pending = await waitFor(async () => {
      const value = await queue.receipt(bridge, deferred.id);
      return value.status === "pending" && value.result?.profiles?.some(p => p.profileId === IDS.profile && p.status === "pending") && value;
    });
    const secondCleanup = await reclaimed(deferred.buildId);
    const historyFiles = ["prepared-versions.json", `builds/${original.buildId}.json`, `builds/${deferred.buildId}.json`,
      `requests/${original.id}.json`, `receipts/${original.id}.json`, `requests/${deferred.id}.json`];
    const history = Object.fromEntries(await Promise.all(historyFiles.map(async file => [file, await hash(path.join(bridge, file))])));
    const waiting = await command("snapshot"); assertPreserved(before, waiting); assert.equal(waiting.activeProfileId, IDS.holdingProfile);
    await record("deferred-reclaim", { status: "passed", request: pending, cleanup: secondCleanup, history });
    await close(); await open(waiting.session);
    const resumed = await waitFor(async () => {
      const value = await queue.receipt(bridge, deferred.id); return value.status === "pending" && value.result?.pending && value;
    });
    for (const [file, expected] of Object.entries(history)) assert.equal(await hash(path.join(bridge, file)), expected);
    await assert.rejects(fs.lstat(path.join(bridge, "artifacts", deferred.buildId)), { code: "ENOENT" });
    const reopened = await command("snapshot"); assertPreserved(before, reopened);
    assert.equal(reopened.activeProfileId, IDS.holdingProfile); assert.equal(reopened.deployments, 0, "Restart must not replay deployment while profile is inactive");
    await record("restart-preserves-pending", { status: "passed", receipt: resumed, state: reopened });
    await command("switch-active", "artifact-cleanup");
    await finish(deferred);
    await record("resume-and-deploy", { status: "passed", ...await verifyDeployment(deferred.buildId, versions["1.0.1"].files) });
    await finish(await cli(["rollback", "--project", "native-cleanup", "--package", "main", "--build", original.buildId, "--profile", IDS.profile]));
    const rollback = await verifyDeployment(original.buildId, versions["1.0.0"].files);
    const after = await command("snapshot"); assertPreserved(before, after); assert.equal(after.activeProfileId, IDS.profile);
    assert.deepEqual(await inventory(path.join(staging, IDS.target)), protectedPayloads.target);
    assert.deepEqual(await inventory(path.join(staging, IDS.unrelated)), protectedPayloads.unrelated);
    assert.equal(await hash(path.join(game, "save-and-config.fixture")), marker);
    for (const [file, expected] of Object.entries(history)) assert.equal(await hash(path.join(bridge, file)), expected);
    const secondRecord = await boundedJson(path.join(bridge, "builds", deferred.buildId + ".json"));
    assert.deepEqual(differences(versions["1.0.1"].files, await inventory(path.join(staging, secondRecord.stagedId))), []);
    await record("rollback-retained-stage", { status: "passed", ...rollback, state: after });

    const interruptedSource = path.join(inputs, "1.0.2"); await fs.mkdir(interruptedSource);
    await fs.writeFile(path.join(interruptedSource, "z-remove-before-lock-long.txt"), "Disposable file that sorts before the locked member.\n", { flag: "wx" });
    await fs.writeFile(path.join(interruptedSource, "a-lock.txt"), "Disposable read-shared native file lock.\n", { flag: "wx" });
    const interruptedFiles = await inventory(interruptedSource), beforeInterruption = await command("snapshot");
    let interrupted;
    // The consumer lock closes the race between publication and real Windows
    // contention. The producer still follows its normal prepare -> submit path.
    await lock(path.join(bridge, "consumer"), async () => {
      interrupted = await cli(["finish", "--project", "native-cleanup", "--package", "main", "--artifact", interruptedSource,
        "--version", "1.0.2", "--stage-only"]);
      heldFile = await createFileLock(root, interrupted.buildId);
    }, { waitMs: 30000 });
    const interruptedStage = await finish(interrupted);
    const heldJournal = await waitFor(async () => {
      const directory = path.join(bridge, "artifact-cleanup/runs");
      for (const name of (await fs.readdir(directory)).filter(name => /^[a-f0-9-]{36}\.json$/.test(name))) {
        const value = await boundedJson(path.join(directory, name));
        if (value.selection?.buildId === interrupted.buildId && value.held && ["prepared", "deleting"].includes(value.state)) return value;
      }
    });
    const heldTicket = await boundedJson(path.join(bridge, "artifact-cleanup/pending", interrupted.buildId + ".json"));
    assert.equal(heldTicket.held, true);
    const interruptedRecord = await boundedJson(path.join(bridge, "builds", interrupted.buildId + ".json"));
    assert.deepEqual(differences(interruptedFiles, await inventory(path.join(staging, interruptedRecord.stagedId))), []);
    const heldState = await command("snapshot"); assertPreserved(before, heldState);
    assert.deepEqual(heldState.profiles, beforeInterruption.profiles); assert.equal(heldState.deployments, beforeInterruption.deployments);
    const completedStageHash = await hash(path.join(bridge, "receipts", interrupted.id + ".json"));
    const interruptedLocation = path.join(bridge, "artifacts", heldJournal.state === "prepared" ? interrupted.buildId : heldJournal.retiringName);
    const remainingFiles = await inventory(interruptedLocation);
    const helperResult = await heldFile.release(); heldFile = undefined;
    const recovery = await reviewedCleanup(interrupted.buildId), recoveredJournal = await reclaimed(interrupted.buildId);
    assert.equal(recoveredJournal.id, heldJournal.id, "Recovery must finish the original retirement journal");
    assert.equal(await hash(path.join(bridge, "receipts", interrupted.id + ".json")), completedStageHash, "Cleanup cannot rewrite completed staging outcome");
    assert.deepEqual(differences(interruptedFiles, await inventory(path.join(staging, interruptedRecord.stagedId))), []);
    const recoveredState = await command("snapshot"); assert.deepEqual(recoveredState.profiles, heldState.profiles);
    assert.deepEqual(recoveredState.mods, heldState.mods); assert.equal(recoveredState.deployments, heldState.deployments);
    await record("interrupted-retirement-recovery", { status: "passed", request: interruptedStage, heldJournal, heldTicket,
      interruption: remainingFiles.length < interruptedFiles.length ? "partial-file-removal" : heldJournal.state === "prepared" ? "directory-rename-blocked" : "file-removal-blocked",
      remainingFiles, helper: helperResult, ...recovery, recoveredJournal });

    // Cancel while the host is normally closed: cancellation has its own consumer
    // lock, so nesting a separate CLI cancel under our lock would deadlock.
    const beforeUnused = await command("snapshot"); await close();
    const unusedSource = path.join(inputs, "1.0.3"); await fs.mkdir(unusedSource);
    await fs.writeFile(path.join(unusedSource, "unused-intake.txt"), "Cancelled before staging; explicit native discard fixture.\n", { flag: "wx" });
    const unused = await cli(["finish", "--project", "native-cleanup", "--package", "main", "--artifact", unusedSource, "--version", "1.0.3", "--stage-only"]);
    const cancelled = await immediateCli(["cancel", "--request", unused.id]); assert.equal(cancelled.status, "cancelled");
    await open(beforeUnused.session);
    const unusedBaseline = await command("snapshot"); assertPreserved(before, unusedBaseline);
    assert.deepEqual(unusedBaseline.mods, beforeUnused.mods);
    for (const [id, profile] of Object.entries(beforeUnused.profiles)) assert.deepEqual(unusedBaseline.profiles[id].modState, profile.modState);
    assert.equal(unusedBaseline.deployments, 0, "Restart must not replay cancelled or completed deployment");
    const cancelledHash = await hash(path.join(bridge, "receipts", unused.id + ".json"));
    const unusedCleanup = await reviewedCleanup(unused.buildId, true);
    assert.equal(unusedCleanup.preview.result.eligible[0].disposition, "unused-intake");
    await reclaimed(unused.buildId);
    await assert.rejects(fs.access(path.join(bridge, "builds", unused.buildId + ".json")), { code: "ENOENT" });
    await assert.rejects(fs.access(path.join(staging, `vdb-native-cleanup-main-${unused.buildId}`)), { code: "ENOENT" });
    assert.equal(await hash(path.join(bridge, "receipts", unused.id + ".json")), cancelledHash);
    const afterUnused = await command("snapshot"); assert.deepEqual(afterUnused.profiles, unusedBaseline.profiles);
    assert.deepEqual(afterUnused.mods, unusedBaseline.mods); assert.equal(afterUnused.deployments, 0);
    assert.deepEqual(differences(versions["1.0.0"].files, await inventory(path.join(staging, firstRecord.stagedId))), []);
    assert.deepEqual(differences(versions["1.0.1"].files, await inventory(path.join(staging, secondRecord.stagedId))), []);
    assert.deepEqual(differences(interruptedFiles, await inventory(path.join(staging, interruptedRecord.stagedId))), []);
    assert.deepEqual(await inventory(path.join(staging, IDS.target)), protectedPayloads.target);
    assert.deepEqual(await inventory(path.join(staging, IDS.unrelated)), protectedPayloads.unrelated);
    assert.equal(await hash(path.join(game, "save-and-config.fixture")), marker);
    await record("cancelled-unused-intake", { status: "passed", request: unused, cancelled, ...unusedCleanup,
      state: afterUnused, ...await verifyDeployment(original.buildId, versions["1.0.0"].files) });
    assert.equal((await candidate(repo)).sha256, qualified.sha256, "Candidate changed during acceptance");
    assert.deepEqual(differences(build.files, await inventory(extension)), []);
    for (const [file, expected] of Object.entries(runnerHashes)) assert.equal(await hash(file), expected, "Runner inputs changed");
    evidence.qualification = qualification(evidence.results); assert.equal(evidence.qualification.status, "passed");
    evidence.status = "passed";
  } catch (error) { evidence.status = "failed"; evidence.error = error.stack || error.message; }
  finally {
    if (heldFile) {
      try { evidence.fileLockRelease = await heldFile.release(); }
      catch (error) { evidence.fileLockReleaseError = error.message; evidence.status = "failed"; }
    }
    try { if (launched) await close(); else await assertClosed(); evidence.closed = true; }
    catch (error) { evidence.closeError = error.message; evidence.status = "failed"; }
    if (evidence.status === "passed" && evidence.closed) {
      try {
        for (const directory of [game, staging, inputs]) await removeOutput(root, directory);
        evidence.cleanup = { status: "completed", removed: [game, staging, inputs] };
      } catch (error) { evidence.cleanup = { status: "failed", error: error.message }; evidence.status = "failed"; }
    } else evidence.cleanup = { status: "retained", reason: "Failed or uncertain native run; inspect before disposal" };
    evidence.finishedAt = new Date().toISOString(); await save();
    console.log(JSON.stringify({ receipt, status: evidence.status, closed: evidence.closed, cleanup: evidence.cleanup.status }));
  }
  return evidence;
}

if (require.main === module) main(process.argv.slice(2)).then(result => { process.exitCode = result.status === "passed" ? 0 : 1; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { main, options, fixtureSource, assertPreserved, qualification, createFileLock, FILE_LOCK_SOURCE };
