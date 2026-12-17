"use strict";

const { logicalFileName } = require("../protocol/config");

function matchingMods(context, config, pkg) {
  const canonical = logicalFileName(pkg);
  const matches = [];
  for (const [id, mod] of Object.entries(context.mods)) {
    const attributes = mod.attributes || {};
    const owned = attributes.vdbProjectId === config.id && attributes.vdbPackageId === pkg.id;
    if (!owned && attributes.logicalFileName !== canonical) continue;
    const compatibleLegacy = attributes.logicalFileName === canonical && pkg.nexus
      && ["nexus", "grailwright-local"].includes(attributes.source)
      && String(attributes.modId) === String(pkg.nexus.gameScopedModId);
    if (!owned && !compatibleLegacy) {
      throw new Error(`Ambiguous logicalFileName '${canonical}' in game '${config.gameId}': ${id}`);
    }
    matches.push({ id, mod, owned });
  }
  return matches;
}

module.exports = { matchingMods };
