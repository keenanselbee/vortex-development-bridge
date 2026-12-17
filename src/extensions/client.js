"use strict";

const path = require("node:path");
const { Lifecycle, register } = require("./lifecycle");

const HELP = `Extension lifecycle (Windows, required Vortex APIs)
  vdb extensions register --user-data <directory> --exe <Vortex.exe> [--isolated]
  vdb extensions list --bridge <registered-bridge-directory>
  vdb extensions install <folder-id> --archive <zip> --bridge <directory>
  vdb extensions enable | disable | remove <folder-id> --bridge <directory>
  vdb extensions replace <old-folder-id> --new-id <new-folder-id> --archive <zip> --bridge <directory>
  vdb extensions apply --plan <id> --bridge <directory>
  vdb extensions status | verify | restart --operation <id> --bridge <directory>
  vdb extensions rollback | recover --operation <id> --bridge <directory>
Install, enable, disable, remove, replace, and rollback prepare plans. Apply executes the exact plan.
File changes require all Vortex windows/processes closed. Enable/disable require the bound instance running.
Restart gracefully closes the bound instance when supported and launches that same instance.
Game-support migration, bundled extensions, and bridge self-update/removal are protected.
ZIPs must declare vdbExtension: {kind: "utility", dependencies: []} in info.json.
Backups and journals are retained beneath the registered bridge root.`;

function parse(argv) {
  const result = { command: argv[0] || "help" };
  const keys = new Set(["bridge", "user-data", "exe", "archive", "new-id", "operation", "plan", "json", "isolated"]);
  for (let i = 1; i < argv.length; i++) {
    if (!argv[i].startsWith("--") && !result.id) { result.id = argv[i]; continue; }
    const key = argv[i].slice(2);
    if (!argv[i].startsWith("--") || !keys.has(key) || Object.hasOwn(result, key)) throw new Error(`Unknown or repeated extension argument: ${argv[i]}`);
    if (["json", "isolated"].includes(key)) result[key] = true;
    else {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error(`Missing --${key} value`);
      result[key] = argv[++i];
    }
  }
  return result;
}

async function main(argv) {
  const args = parse(argv);
  if (["help", "--help", "-h"].includes(args.command)) return HELP;
  if (args.command === "register") {
    if (!args["user-data"] || !args.exe) throw new Error("Specify --user-data and --exe explicitly");
    const root = path.join(path.resolve(args["user-data"]), "vortex-development-bridge");
    if (args.bridge && path.resolve(args.bridge).toLowerCase() !== root.toLowerCase()) throw new Error("Bridge root must belong to this user-data instance");
    return register(root, args["user-data"], args.exe, { isolated: args.isolated });
  }
  if (!args.bridge) throw new Error("Extension commands require an explicitly registered --bridge directory");
  const lifecycle = new Lifecycle(args.bridge);
  if (args.command === "list") return lifecycle.list();
  if (args.command === "apply") return lifecycle.apply(args.plan);
  if (["status", "verify", "restart"].includes(args.command)) return lifecycle[args.command](args.operation);
  if (["recover", "rollback"].includes(args.command)) return lifecycle.rollback(args.operation);
  return lifecycle.plan(args.command, { id: args.id, newId: args["new-id"], archive: args.archive });
}

module.exports = { main, parse, HELP };
