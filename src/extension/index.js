"use strict";
const path = require("node:path");
const vortex = require("vortex-api");
const { Engine } = require("./engine");
const { createAdapter } = require("./adapter");
const { BridgePage } = require("./page");
const { createPoll, deploymentFailureReporter } = require("./poll");
const { createExtensionAdapter } = require("../extensions/adapter");
const { createExtensionPoll } = require("../extensions/poll");

function main(context) {
  const installSession = require("./mod-install-adapter").createInstallSession(context.api);
  let root;
  let engine;
  let nexus;
  context.optional.registerNexusIntegration(connection => { nexus = connection; });
  context.registerMainPage("workshop", "Development Bridge", BridgePage, {
    id: "vortex-development-bridge", group: "global", props: () => ({ root, engine }),
  });
  context.once(() => {
    const resolver = context.api.getVortexPath || vortex.util.getVortexPath;
    if (typeof resolver !== "function") throw new Error("Vortex does not expose its user-data directory");
    root = path.join(resolver.call(context.api, "userData"), "vortex-development-bridge");
    engine = new Engine(root, createAdapter(context.api, vortex, { getNexus: () => nexus, installSession }), {
      onDeploymentInterrupted: deploymentFailureReporter(context.api, vortex.log),
    });
    const tick = createPoll(engine, context.api, vortex.log);
    void tick();
    const timer = setInterval(tick, 5000);
    timer.unref?.();
    try {
      const extensionTick = createExtensionPoll(root, createExtensionAdapter(context.api, vortex, {
        userData: path.dirname(root), pluginsRoot: path.join(path.dirname(root), "plugins"),
        bridgeRoot: root, executable: process.execPath,
      }), vortex.log);
      void extensionTick();
      const extensionTimer = setInterval(extensionTick, 5000);
      extensionTimer.unref?.();
    } catch (error) {
      vortex.log("warn", "Extension lifecycle is unavailable; game-mod processing remains active", { error: error.message });
    }
  });
  return true;
}
module.exports = { default: main };
