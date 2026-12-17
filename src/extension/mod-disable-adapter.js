"use strict";

const { isDeepStrictEqual } = require("node:util");

function createModDisableAdapter(api, vortex, context, assertDeploymentReady) {
  function assertIdle(gameId, profileId) {
    const { state, profile } = context(gameId, profileId);
    const base = state.session?.base;
    if (!profile || profile.pendingRemove || Object.values(base?.activity || {}).some(value => Array.isArray(value) && value.length)
        || Object.keys(base?.uiBlockers || {}).length || Object.keys(base?.toolsRunning || {}).length
        || state.session?.notifications?.dialogs?.length
        || Number.isFinite(base?.progress?.profile?.deploying?.percent)) {
      throw new Error("Wait for Vortex installation, deployment, profile changes, games, tools, and dialogs to finish before disabling a mod");
    }
    if (typeof vortex.actions?.setModEnabled !== "function" || typeof api.store?.dispatch !== "function"
        || typeof api.events?.emit !== "function") throw new Error("Vortex's supported mod-disable APIs are unavailable");
  }

  function disableState(gameId, profileId) {
    const { state, profile, mods, stagingRoot } = context(gameId, profileId);
    const discovery = state.settings?.gameMode?.discovered?.[gameId];
    const roots = vortex.util.getGame(gameId)?.getModPaths(discovery?.path);
    if (!roots || typeof roots !== "object" || Array.isArray(roots) || !Object.keys(roots).length
        || Object.keys(roots).length > 100 || Object.values(roots).some(root => typeof root !== "string" || !root)
        || typeof state.app?.instanceId !== "string" || !state.app.instanceId) {
      throw new Error("Vortex cannot identify this instance's complete deployment destinations");
    }
    return JSON.parse(JSON.stringify({ instanceId: state.app.instanceId, stagingRoot, roots, mods,
      profiles: state.persistent?.profiles || {}, activeProfileId: profile?.id, discovery,
      activator: state.settings?.mods?.activator?.[gameId], automaticDeployment: state.settings?.automation?.deploy }));
  }

  function assertImmediate(gameId, profileId, expected, assertRegistrationCurrent) {
    if (typeof assertRegistrationCurrent !== "function" || assertRegistrationCurrent() !== true) {
      throw new Error("The registered configuration must be verified immediately before the mod-disable action");
    }
    assertIdle(gameId, profileId);
    if (!expected || !isDeepStrictEqual(expected, disableState(gameId, profileId))) {
      throw new Error("Vortex mods, profiles, identity, or deployment paths changed immediately before the mod-disable action; inspect the receipt");
    }
  }

  return {
    disableState,
    async assertDisableReady(gameId, profileId) {
      assertIdle(gameId, profileId);
      await assertDeploymentReady(gameId, profileId);
      assertIdle(gameId, profileId);
      disableState(gameId, profileId);
    },
    async disableMod(gameId, profileId, id, expected, assertRegistrationCurrent) {
      if (expected?.profiles?.[profileId]?.modState?.[id]?.enabled !== true) {
        throw new Error("The reviewed mod is no longer enabled; create a new preview");
      }
      const action = vortex.actions.setModEnabled(profileId, id, false);
      // No await between the exact registration/state checks and the public action.
      assertImmediate(gameId, profileId, expected, assertRegistrationCurrent);
      api.store.dispatch(action);
      const actual = disableState(gameId, profileId);
      const allowed = structuredClone(expected);
      allowed.profiles[profileId].modState[id].enabled = false;
      // Vortex preserves enabledTime and records this transition as disabledTime.
      const selection = actual.profiles[profileId]?.modState?.[id];
      if (selection && Object.hasOwn(selection, "disabledTime") && Number.isFinite(selection.disabledTime)) {
        allowed.profiles[profileId].modState[id].disabledTime = selection.disabledTime;
      }
      if (!isDeepStrictEqual(actual, allowed)) throw new Error("Vortex rejected the disable action or changed other mod/profile settings; inspect the receipt before recovery");
      assertImmediate(gameId, profileId, actual, assertRegistrationCurrent);
      api.events.emit("mods-enabled", [id], false, gameId, { allowAutoDeploy: false, reason: "user_manual" });
      if (!isDeepStrictEqual(actual, disableState(gameId, profileId))) throw new Error("Vortex state changed while notifying mod disable; inspect the receipt before recovery");
      return actual;
    },
    async deployDisabledMod(gameId, profileId, id, expected, assertRegistrationCurrent) {
      if (expected?.profiles?.[profileId]?.modState?.[id]?.enabled) throw new Error("The mod must remain disabled before deployment");
      assertImmediate(gameId, profileId, expected, assertRegistrationCurrent);
      await new Promise((resolve, reject) => {
        let done = false;
        const finish = error => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (error) reject(new Error(`deploy-mods: ${error.message || error}`)); else resolve();
        };
        const timer = setTimeout(() => finish(new Error("Timed out; deployment outcome may be unknown. Inspect Vortex before retrying.")), 600000);
        try {
          if (api.events.emit("deploy-mods", finish, profileId, undefined, { manual: true }) === false) finish(new Error("No Vortex deployment handler is available"));
        } catch (error) { finish(error); }
      });
      context(gameId, profileId);
    },
  };
}

module.exports = { createModDisableAdapter };
