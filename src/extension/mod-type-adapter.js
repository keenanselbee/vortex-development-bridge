"use strict";

const { isDeepStrictEqual } = require("node:util");

function createModTypeAdapter(api, vortex, context, assertDeploymentReady) {
  function assertIdle(gameId) {
    const { state, profile } = context(gameId);
    const base = state.session?.base;
    if (!profile || Object.values(base?.activity || {}).some(value => Array.isArray(value) && value.length)
        || Object.keys(base?.uiBlockers || {}).length || Object.keys(base?.toolsRunning || {}).length
        || base?.progress?.profile?.deploying) {
      throw new Error("Wait for Vortex installation, deployment, profile changes, games, tools, and dialogs to finish before changing mod types");
    }
    return profile;
  }
  function typeChangeState(gameId) {
    const { state, mods, stagingRoot, profile } = context(gameId);
    const game = vortex.util.getGame(gameId);
    const discovery = state.settings?.gameMode?.discovered?.[gameId];
    const roots = game?.getModPaths(discovery?.path);
    if (!roots || typeof roots !== "object" || Array.isArray(roots) || Object.keys(roots).length > 100
        || Object.values(roots).some(root => typeof root !== "string" || !root)
        || typeof state.app?.instanceId !== "string" || !state.app.instanceId) {
      throw new Error("Vortex cannot identify this instance's complete deployment destinations");
    }
    if (typeof vortex.util.getModType !== "function" || typeof vortex.actions.setModType !== "function") {
      throw new Error("Vortex's supported mod-type APIs are unavailable");
    }
    const merge = {};
    for (const type of Object.keys(roots)) {
      const registered = vortex.util.getModType(type);
      const policy = registered?.options?.mergeMods !== undefined ? registered.options.mergeMods : game.mergeMods ?? true;
      merge[type] = type && !registered ? null : typeof policy === "boolean" ? policy : null;
    }
    return JSON.parse(JSON.stringify({ instanceId: state.app.instanceId, stagingRoot, roots, merge, mods,
      profiles: state.persistent?.profiles || {}, activeProfileId: profile?.id,
      discovery, activator: state.settings?.mods?.activator?.[gameId], automaticDeployment: state.settings?.automation?.deploy }));
  }
  return {
    typeChangeState,
    async assertTypeChangeReady(gameId) {
      const profile = assertIdle(gameId);
      await assertDeploymentReady(gameId, profile.id);
      assertIdle(gameId);
      typeChangeState(gameId);
    },
    async changeModType(gameId, id, from, to, expected, assertRegistrationCurrent) {
      assertIdle(gameId);
      if (!expected || !isDeepStrictEqual(expected, typeChangeState(gameId))) throw new Error("Vortex state changed immediately before the Mod Type action; inspect the receipt");
      const { mods } = context(gameId);
      if (!mods[id] || (mods[id].type || "") !== from) throw new Error(`Mod type changed before application: ${id}`);
      const action = vortex.actions.setModType(gameId, id, to);
      // The last asynchronous readiness check may outlive a new registration.
      // Keep its exact configuration check and this dispatch in one synchronous turn.
      if (typeof assertRegistrationCurrent !== "function" || assertRegistrationCurrent() !== true) {
        throw new Error("The registered configuration must be verified immediately before the Mod Type action");
      }
      // Use the same public action as Vortex's Mod Type field. Host action
      // checks may reject this dispatch without throwing, so reread the record.
      api.store.dispatch(action);
      if (context(gameId).mods[id]?.type !== to) throw new Error(`Vortex rejected the Mod Type change for '${id}'. Inspect its notification and the migration receipt; no automatic retry was attempted.`);
    },
  };
}

module.exports = { createModTypeAdapter };
