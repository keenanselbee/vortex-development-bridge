"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { atomicJson, lock } = require("../protocol/files");
const { Lifecycle } = require("./lifecycle");

function createExtensionPoll(root, adapter, log = () => {}) {
  const lifecycle = new Lifecycle(root);
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await lock(path.join(root, "consumer"), async () => {
        await lock(lifecycle.store, async () => {
          const snapshot = await adapter.snapshot();
          snapshot.revision = await lifecycle.revision();
          await atomicJson(path.join(root, "extensions-status.json"), snapshot);
          const directories = await fs.readdir(lifecycle.store, { withFileTypes: true });
          for (const directory of directories) {
            if (!directory.isDirectory() || !/^[a-f0-9-]{36}$/.test(directory.name)) continue;
            let operation;
            try { operation = await lifecycle.status(directory.name); }
            catch (error) { log("warn", "Extension operation requires inspection", { id: directory.name, error: error.message }); continue; }
            const plan = operation.plan;
            if (operation.status === "registration-queued") {
              try {
                const current = await adapter.snapshot();
                if (current.busy || current.sessionId !== operation.registrationSession || lifecycle.stateHash(current) !== operation.registrationBefore) throw new Error("Vortex changed before disabled registration");
                if (plan.rollbackOf) lifecycle.guardRecovery(current, plan);
                const revision = await lifecycle.bumpRevision(plan.revision);
                for (const registration of plan.registrations || []) await adapter.ensureDisabledRegistration(registration);
                const registered = await adapter.snapshot();
                registered.revision = revision;
                await atomicJson(path.join(root, "extensions-status.json"), registered);
                await lifecycle.journal(operation, "registration-prepared", { registrationState: lifecycle.stateHash(registered),
                  registrationSession: registered.sessionId, registrationRevision: revision, phase: "close-vortex-before-file-restoration" });
              } catch (error) { await lifecycle.journal(operation, "needs-recovery", { error: error.message }); }
            }
            if (operation.status === "queued") {
              try {
                if (!["enable", "disable"].includes(plan.operation)) throw new Error("Unsupported queued extension operation");
                const current = await adapter.snapshot();
                if (current.sessionId !== plan.sessionId || lifecycle.stateHash(current) !== plan.inventoryState) throw new Error("Extension state changed after planning");
                const entry = lifecycle.entry(current, plan.targetId);
                lifecycle.guardChanges(current, [entry]);
                await lifecycle.verifyFiles(entry.path, plan.before[0].files);
                await lifecycle.bumpRevision(plan.revision);
                await lifecycle.journal(operation, "applying", { phase: "activation" });
                await adapter.setEnabled(entry, plan.enabled);
                await lifecycle.journal(operation, "restart-required", { appliedAt: new Date().toISOString() });
                const updated = await adapter.snapshot();
                updated.revision = await lifecycle.revision();
                await atomicJson(path.join(root, "extensions-status.json"), updated);
              } catch (error) {
                await lifecycle.journal(operation, "needs-recovery", { error: error.message });
              }
            }
            if (operation.closeRequestedAt && operation.closeSession === snapshot.sessionId
                && operation.closeDispatchedAt !== operation.closeRequestedAt) {
              const expiresAt = Date.parse(operation.closeExpiresAt);
              const expireClose = async () => {
                if (Number.isFinite(expiresAt) && Date.now() < expiresAt) return false;
                await lifecycle.journal(operation, operation.status, { closeRequestedAt: null, closeExpiresAt: null, closeSession: null,
                  closeError: "The restart shutdown request expired; run restart again to request another close" });
                return true;
              };
              if (await expireClose()) continue;
              const current = await adapter.snapshot();
              if (await expireClose()) continue;
              if (current.busy) continue;
              await lifecycle.journal(operation, operation.status, { closeDispatchedAt: operation.closeRequestedAt });
              if (await expireClose()) continue;
              try { await adapter.quit(expiresAt); }
              catch (error) {
                await lifecycle.journal(operation, operation.status, { closeError: error.message,
                  closeOutcome: error.closeOutcome || "not-dispatched",
                  closeRequestedAt: null, closeExpiresAt: null, closeSession: null });
              }
              return;
            }
          }
        });
      });
    } catch (error) {
      if (error.code !== "VDB_LOCK_BUSY") log("warn", "Extension lifecycle processing stopped", { error: error.message });
    } finally { running = false; }
  };
}

module.exports = { createExtensionPoll };
