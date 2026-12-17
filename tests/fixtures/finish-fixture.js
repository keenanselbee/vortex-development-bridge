"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Engine } = require("../../src/extension/engine");
const { createAdapter } = require("../../src/extension/adapter");
const client = require("../../src/client/client");
const { atomicJson } = require("../../src/protocol/files");

async function fixture(t) {
  const parent = path.resolve(".codex-temp/tests");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "finish-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bridge = path.join(root, "bridge"), staging = path.join(root, "staging"), live = path.join(root, "live");
  await fs.mkdir(staging); await fs.mkdir(live);
  const config = { schemaVersion: 1, id: "demo", gameId: "game", packages: ["one", "two"].map(id => ({
    id, displayName: id, installation: "prepared-directory", activation: "replace-enabled-version",
    nexus: { gameDomain: "game", gameScopedModId: id === "one" ? "1" : "2", groupId: "10" },
  })) };
  const configPath = path.join(root, "vdb.json");
  await atomicJson(configPath, config); await client.register(bridge, configPath);
  const profile = { id: "p1", gameId: "game", modState: {} };
  const state = { persistent: { mods: { game: {} }, profiles: { p1: profile } },
    settings: { gameMode: { discovered: { game: { path: live } } } }, session: { base: { toolsRunning: {} } } };
  for (const pkg of config.packages) {
    const id = "old-" + pkg.id;
    state.persistent.mods.game[id] = { id, installationPath: id, attributes: { name: pkg.id, version: "1.0.0", source: "nexus", modId: pkg.nexus.gameScopedModId, logicalFileName: pkg.id } };
    profile.modState[id] = { enabled: true };
    await fs.mkdir(path.join(staging, id));
  }
  const events = new EventEmitter();
  let deployments = 0, failed = false, activeGame = "game", activeProfile = profile, running = [], checks = 0, beforeCheck;
  events.on("create-mod", (game, mod, cb) => { state.persistent.mods[game][mod.id] = mod; cb(null); });
  events.on("deploy-mods", async cb => {
    deployments++;
    if (failed) return cb(new Error("Uncertain deployment"));
    try {
      for (const [id, enabled] of Object.entries(activeProfile.modState)) if (enabled.enabled) await fs.cp(path.join(staging, id), live, { recursive: true });
      cb(null);
    } catch (error) { cb(error); }
  });
  const api = { getState: () => state, events, store: { dispatch(action) {
    if (action.type === "enable") state.persistent.profiles[action.profileId].modState[action.id] = { enabled: action.enabled };
    if (action.type === "profile") Object.assign(state.persistent.profiles[action.value.id], action.value);
    if (action.type === "attr") state.persistent.mods.game[action.id].attributes[action.key] = action.value;
    if (action.type === "rule") {
      const mod = state.persistent.mods.game[action.id]; mod.rules = [...(mod.rules || []), action.rule];
    }
    if (action.type === "override") state.persistent.mods.game[action.id].fileOverrides = action.files;
  } } };
  const vortex = { selectors: { activeGameId: () => activeGame, activeProfile: () => activeProfile, installPathForGame: () => staging },
    actions: { setModEnabled: (profileId, id, enabled) => ({ type: "enable", profileId, id, enabled }),
      setProfile: value => ({ type: "profile", value }),
      setModAttribute: (g, id, key, value) => ({ type: "attr", id, key, value }),
      addModRule: (g, id, rule) => ({ type: "rule", id, rule }), setFileOverride: (g, id, files) => ({ type: "override", id, files }) },
    util: { getGame: () => ({ executable: () => "game.exe", getModPaths: () => ({ "": live }) }), testModReference: (mod, ref) => mod.id === ref.id } };
  const adapter = createAdapter(api, vortex, { runningProcesses: async () => { checks++; if (beforeCheck) await beforeCheck(checks); return running; } });
  const engine = new Engine(bridge, adapter);
  async function selection(packageId = "one", version = "1.0.1") {
    const artifact = path.join(root, packageId + version); await fs.mkdir(artifact, { recursive: true });
    await fs.writeFile(path.join(artifact, packageId + ".bin"), version);
    return { packageId, version, artifact };
  }
  return { root, bridge, staging, live, state, profile, config, engine, adapter, selection,
    active: (game, p = profile) => { activeGame = game; activeProfile = p; },
    running: value => { running = value; }, beforeCheck: value => { beforeCheck = value; },
    fail: () => { failed = true; }, deployments: () => deployments };
}

module.exports = { fixture };
