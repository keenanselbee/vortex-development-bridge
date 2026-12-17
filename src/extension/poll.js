"use strict";

function deploymentFailureReporter(api, log) {
  return receipt => {
    const target = receipt.deploymentInterruption;
    log("error", "Development Bridge deployment interrupted", { requestId: receipt.id,
      operation: receipt.operation, phase: receipt.phase, target, error: receipt.errorDetails });
    api.sendNotification({ id: `vdb-deployment-interrupted-${receipt.id}`, type: "error",
      title: "Development Bridge deployment interrupted", allowSuppress: false,
      message: `${target.displayName || target.packageId} ${target.version} changed or became unavailable during deployment. Deployment did not complete. Review the installation before retrying.` });
  };
}

function createPoll(engine, api, log, now = Date.now) {
  let lastError;
  let running = false;
  let recovered = false;
  let busySince;
  return async () => {
    if (running) return;
    running = true;
    try {
      if (await engine.tick() === false) return;
      // Also clear notifications retained by Vortex across an extension restart.
      if (!recovered || lastError) api.dismissNotification("vdb-error");
      recovered = true;
      lastError = undefined;
      busySince = undefined;
    } catch (error) {
      if (error.code === "VDB_LOCK_BUSY") {
        if (busySince === undefined) busySince = now();
        if (now() - busySince < 30000) return;
        error = new Error(`The bridge has been waiting for another operation for over 30 seconds. ${error.message}`);
      } else busySince = undefined;
      if (error.message !== lastError) {
        log("error", "Vortex Development Bridge stopped processing", { error: error.message });
        api.sendNotification({ id: "vdb-error", type: "error", title: "Development Bridge needs attention", message: error.message });
      }
      lastError = error.message;
    } finally { running = false; }
  };
}

module.exports = { createPoll, deploymentFailureReporter };
