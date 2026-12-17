#!/usr/bin/env node
"use strict";

const { bridgeRoot } = require("../protocol/config");
const client = require("./client");
const queue = require("../protocol/queue");

const HELP = `Vortex Development Bridge
  vdb extensions help  (extension install, activation, recovery, and restart)
  vdb register --config <vdb.json>
  vdb doctor | status
  vdb stage --project <id> --package <id> --artifact <directory> --version <version> [--profile <id>]
  vdb finish --project <id> --package <id> --artifact <directory> --version <version> [--profile <id>]
  vdb finish-batch --project <id> --builds <prepared-builds.json> [--profile <id>]
  vdb finish | finish-batch ... --stage-only   (profile optional; never activates)
  vdb cancel --request <pending-finish-id>
  vdb deploy | rollback --project <id> --package <id> --build <id> --profile <id>
  vdb deploy-batch --project <id> --builds <selection.json> --profile <id>
  vdb verify --project <id> --package <id> --build <id> [--profile <id>]
  vdb promote --project <id> --package <id> --build <id> --receipt <release-journal.json>
  vdb reconcile --project <id> --package <id>
  vdb plan-mod-type --project <id> --package <id>
  vdb apply-mod-type --project <id> --package <id> --plan <completed-preview-request-id>
  vdb plan-mod-disable --project <id> --package <id> --profile <id> --mod <installed-id> [--deploy]
  vdb apply-mod-disable --project <id> --package <id> --plan <completed-preview-request-id>
  vdb list-mods --project <id> --package <id> --profile <active-profile-id>
  vdb plan-mod-install --project <id> --package <id> --input <install.json>
  vdb apply-mod-install --project <id> --package <id> --plan <completed-preview-request-id>
  vdb plan-artifact-cleanup --project <id> --package <id> --builds <build-ids.json> [--discard-unused]
  vdb apply-artifact-cleanup --project <id> --package <id> --plan <completed-preview-request-id>
  vdb receipt --request <id>
  vdb wait --request <id> [--seconds 30]
All commands accept --bridge <queue-directory> and --json.
Staging requires a directory already arranged in its final Vortex staging layout.
Finish defaults to all profiles for the game; --profile limits its scope.
Enabled versions deploy when safe; disabled versions update without enabling or deploying.
Finish requests survive Vortex downtime. --stage-only always leaves profile and live files alone.
Rollback explicitly activates a retained build; it never deletes versions.`;

function parse(argv) {
  const args = { command: argv[0] || "help" };
  const known = new Set(["config", "project", "package", "artifact", "version", "profile", "build", "builds", "request", "receipt", "seconds", "bridge", "json", "stage-only", "plan", "mod", "deploy", "input", "discard-unused"]);
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--") || !known.has(key)) throw new Error(`Unknown argument: ${argv[i]}`);
    if (["json", "stage-only", "deploy", "discard-unused"].includes(key)) args[key] = true;
    else {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error(`Missing value: --${key}`);
      args[key] = argv[++i];
    }
  }
  return args;
}

async function main(argv) {
  if (argv[0] === "extensions") return require("../extensions/client").main(argv.slice(1));
  const args = parse(argv);
  if (["help", "--help", "-h"].includes(args.command)) return HELP;
  if (args["discard-unused"] && args.command !== "plan-artifact-cleanup") throw new Error("--discard-unused requires plan-artifact-cleanup");
  if (args["stage-only"] && !["finish", "finish-batch"].includes(args.command)) throw new Error("--stage-only is an option for finish or finish-batch");
  if (args.plan && !["apply-mod-type", "apply-mod-disable", "apply-mod-install", "apply-artifact-cleanup"].includes(args.command)) throw new Error("--plan is an option for apply-mod-type, apply-mod-disable, apply-mod-install, or apply-artifact-cleanup");
  if (args.input && args.command !== "plan-mod-install") throw new Error("--input is an option for plan-mod-install");
  if (["plan-mod-install", "apply-mod-install"].includes(args.command) && args.profile) throw new Error("Installation profile comes from the input or exact reviewed preview");
  if ((args.mod || args.deploy) && args.command !== "plan-mod-disable") throw new Error("--mod and --deploy are options for plan-mod-disable");
  if (args.command === "apply-mod-disable" && args.profile) throw new Error("Apply uses the exact profile and deployment choice from its reviewed preview");
  if (["plan-mod-type", "apply-mod-type"].includes(args.command) && args.profile) throw new Error("Mod type changes inspect every profile; --profile cannot limit their scope");
  const root = bridgeRoot(args.bridge);
  if (!args.project && ["stage", "finish", "finish-batch", "deploy", "deploy-batch", "rollback", "verify", "promote", "reconcile", "plan-mod-type", "apply-mod-type", "plan-mod-disable", "apply-mod-disable", "list-mods", "plan-mod-install", "apply-mod-install"].includes(args.command)) {
    try { args.project = (await require("../protocol/config").project(args.config || "vdb.json")).config.id; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  if (args.project && !args.package && ["stage", "finish", "deploy", "rollback", "verify", "promote", "reconcile", "plan-mod-type", "apply-mod-type", "plan-mod-disable", "apply-mod-disable", "list-mods", "plan-mod-install", "apply-mod-install"].includes(args.command)) {
    const registration = await client.registered(root, args.project);
    if (registration.config.packages.length === 1) args.package = registration.config.packages[0].id;
  }
  const required = (...names) => { for (const name of names) if (!args[name]) throw new Error(`Missing --${name}`); };
  switch (args.command) {
    case "register": return client.register(root, args.config || "vdb.json");
    case "status": {
      const snapshot = await client.status(root);
      if (!args.project) return snapshot;
      return { ...snapshot, projects: snapshot.projects?.filter(p => p.id === args.project),
        managed: snapshot.managed?.filter(p => p.vdbProjectId === args.project),
        receipts: snapshot.receipts?.filter(p => p.projectId === args.project) };
    }
    case "doctor": return { clientVersion: require("../../package.json").version, protocolVersion: 3,
      capabilities: [require("../protocol/intents").CAPABILITY, "mod-type-change-v1", "mod-disable-v1", "mod-install-v1", "artifact-cleanup-v1"], bridgeRoot: root, vortex: await client.status(root) };
    case "finish":
      required("project", "package", "artifact", "version");
      return client.finish(root, args.project, [{ packageId: args.package, artifact: args.artifact, version: args.version }], args.profile, !!args["stage-only"]);
    case "finish-batch":
      required("project", "builds");
      return client.finish(root, args.project, await require("../protocol/files").readJson(args.builds), args.profile, !!args["stage-only"]);
    case "cancel":
      required("request");
      return require("../protocol/intents").cancel(root, args.request);
    case "stage":
      required("project", "package", "artifact", "version");
      return client.stage(root, args.project, args.package, args.artifact, args.version, args.profile);
    case "promote":
      required("project", "package", "build", "receipt");
      return client.promote(root, args.project, args.package, args.build, args.receipt);
    case "reconcile":
      required("project", "package");
      return client.reconcile(root, args.project, args.package);
    case "plan-artifact-cleanup": case "apply-artifact-cleanup":
      required("project", "package");
      if (args.command === "plan-artifact-cleanup") required("builds"); else required("plan");
      return client.artifactCleanup(root, args.project, args.package, { planId: args.plan, discardUnused: !!args["discard-unused"],
        buildIds: args.builds ? await require("../protocol/files").readJson(args.builds) : undefined });
    case "plan-mod-type": case "apply-mod-type":
      required("project", "package");
      if (args.command === "apply-mod-type") required("plan");
      return client.modType(root, args.project, args.package, args.plan);
    case "plan-mod-disable": case "apply-mod-disable":
      required("project", "package");
      if (args.command === "plan-mod-disable") required("profile", "mod");
      else required("plan");
      return client.modDisable(root, args.project, args.package,
        { modId: args.mod, profileId: args.profile, deploy: !!args.deploy, planId: args.plan });
    case "deploy-batch": {
      required("project", "builds", "profile");
      const builds = await require("../protocol/files").readJson(args.builds);
      if (!Array.isArray(builds) || !builds.length) throw new Error("Build selection must be a nonempty JSON array");
      return client.submit(root, args.project, builds[0].packageId, "deploy-batch", { builds, profileId: args.profile });
    }
    case "list-mods":
      required("project", "package", "profile");
      return client.listMods(root, args.project, args.package, args.profile);
    case "plan-mod-install":
      required("project", "package", "input");
      return client.modInstall(root, args.project, args.package, await require("../protocol/files").readJson(args.input));
    case "apply-mod-install":
      required("project", "package", "plan");
      return client.modInstall(root, args.project, args.package, { planId: args.plan });
    case "deploy": case "rollback": case "verify":
      required("project", "package", "build");
      if (args.command !== "verify") required("profile");
      return client.submit(root, args.project, args.package, args.command === "rollback" ? "deploy" : args.command,
        { buildId: args.build, profileId: args.profile || null, rollback: args.command === "rollback" });
    case "receipt": required("request"); return queue.receipt(root, args.request);
    case "wait": {
      required("request");
      const seconds = Number(args.seconds || 30);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) throw new Error("--seconds must be between 0 and 60");
      return queue.wait(root, args.request, seconds);
    }
    default: throw new Error(`Unknown command: ${args.command}`);
  }
}

function outcomeCode(result) {
  if (["failed", "expired", "interrupted", "needs-recovery"].includes(result?.status)) return 1;
  if (result?.result?.deployment === "pending-verification") return 3;
  if (result?.operation === "apply-mod-install" && result?.status === "completed" && result?.result?.verification === "verified") return 0;
  if (result?.waiting || result?.status === "pending" || (result?.plan && ["queued", "applying", "registration-queued", "registration-prepared", "restart-required", "verifying"].includes(result.status))) return 2;
  const verification = result?.result?.verification || result?.result;
  const items = Array.isArray(verification) ? verification : [verification];
  if (items.some(x => x?.deployed === "differences" || x?.enabled === false)) return 3;
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(result => {
    console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
    process.exitCode = outcomeCode(result);
  }).catch(error => { console.error(JSON.stringify({ status: "failed", error: error.message })); process.exitCode = 1; });
}
module.exports = { main, parse, outcomeCode };
