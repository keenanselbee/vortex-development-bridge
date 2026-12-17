"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { readJson, atomicJson, inventory, differences, fingerprint, inside, hash, lock } = require("../protocol/files");
const { prepareArchive, assertRealPath } = require("./archive");
const processControl = require("./process");

const CAPABILITY = "extension-lifecycle-v1";
const SELF = "vortex-development-bridge";
const INSTANCE_PATHS = ["userData", "executable", "pluginsRoot", "bridgeRoot"];
const now = () => new Date().toISOString();

function identifier(value) {
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(value || "") || /[. ]$/.test(value)
      || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value)) throw new Error("Invalid extension or operation ID");
  return value;
}

function samePath(a, b) { return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); }

function validateInstance(value, root) {
  if (value?.schemaVersion !== 1) throw new Error("Register a Vortex instance first");
  for (const key of INSTANCE_PATHS) {
    if (typeof value[key] !== "string" || !path.isAbsolute(value[key])) throw new Error(`Invalid instance ${key}`);
  }
  if (!samePath(value.bridgeRoot, root) || !samePath(value.pluginsRoot, path.join(value.userData, "plugins"))
      || !samePath(root, path.join(value.userData, SELF)) || path.basename(value.executable).toLowerCase() !== "vortex.exe") {
    throw new Error("Instance roots or executable do not match the registered Vortex layout");
  }
  return value;
}

async function register(root, userData, executable, options = {}) {
  const instance = validateInstance({ schemaVersion: 1, userData: path.resolve(userData), executable: path.resolve(executable),
    pluginsRoot: path.join(path.resolve(userData), "plugins"), bridgeRoot: path.resolve(root), isolated: options.isolated === true }, root);
  for (const target of Object.values(instance).filter(v => typeof v === "string")) await assertRealPath(target);
  if (!(await fs.stat(instance.userData)).isDirectory() || !(await fs.stat(instance.executable)).isFile()) throw new Error("Instance paths do not exist");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "extension-instance.json");
  try {
    const existing = await readJson(file);
    if (fingerprint(existing) !== fingerprint(instance)) throw new Error("This bridge root is already bound to another instance");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await fs.writeFile(file, JSON.stringify(instance, null, 2) + "\n", { flag: "wx" });
  }
  return instance;
}

class Lifecycle {
  constructor(root, controls = {}) {
    this.root = path.resolve(root);
    this.store = path.join(this.root, "extension-lifecycle");
    this.controls = { ...processControl, ...controls };
  }

  async instance() {
    await assertRealPath(this.root);
    await assertRealPath(this.store);
    const result = validateInstance(await readJson(path.join(this.root, "extension-instance.json")), this.root);
    for (const key of ["userData", "executable", "pluginsRoot", "bridgeRoot"]) await assertRealPath(result[key]);
    return result;
  }

  async revision() {
    let value;
    try { value = await readJson(path.join(this.store, "revision.json")); }
    catch (error) { if (error.code === "ENOENT") return 0; throw error; }
    if (!Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error("Extension mutation revision is invalid; inspect retained recovery data");
    return value.revision;
  }

  async bumpRevision(expected) {
    if (await this.revision() !== expected) throw new Error("Another extension operation changed this instance; prepare a fresh plan");
    await atomicJson(path.join(this.store, "revision.json"), { revision: expected + 1 });
    return expected + 1;
  }

  async snapshot(fresh = true, requireCapability = true) {
    const instance = await this.instance();
    const snapshot = await readJson(path.join(this.root, "extensions-status.json"));
    if (snapshot.schemaVersion !== 1 || (requireCapability && !snapshot.capabilities?.includes(CAPABILITY))
        || INSTANCE_PATHS.some(k => !samePath(instance[k], snapshot.instance?.[k] || "."))) {
      throw new Error("Extension status belongs to a different instance or unsupported bridge");
    }
    if (!snapshot.sessionId || !Array.isArray(snapshot.extensions)) throw new Error("Incomplete extension inventory");
    if (fresh && snapshot.revision !== await this.revision()) throw new Error("Extension inventory predates a file change; reopen the registered Vortex instance before preparing new work");
    const age = Date.now() - Date.parse(snapshot.observedAt);
    if (fresh && (!Number.isFinite(age) || age < -5000 || age > 20000)) throw new Error("Extension inventory is stale; open the registered Vortex instance");
    return snapshot;
  }

  async list() {
    const result = await this.snapshot(false, false);
    return { ...result, stale: result.revision !== await this.revision() || Date.now() - Date.parse(result.observedAt) > 20000 };
  }

  location(id) { return inside(this.store, identifier(id)); }

  async status(id) {
    await this.instance();
    const directory = this.location(id);
    await assertRealPath(directory);
    const plan = await readJson(path.join(directory, "plan.json"));
    const journal = await readJson(path.join(directory, "journal.json"));
    if (journal.planHash !== fingerprint(plan) || plan.id !== id) throw new Error("Retained plan changed; inspect the operation before recovery");
    return { plan, ...journal };
  }

  entry(snapshot, id) {
    identifier(id);
    const found = snapshot.extensions.filter(e => e.id === id);
    if (found.length !== 1) throw new Error(`Extension identity is absent or ambiguous: ${id}`);
    const item = found[0];
    if (item.bundled || item.protected || id === SELF || item.manifest?.name === "Vortex Development Bridge") throw new Error("Bundled extensions and the bridge itself are protected");
    if (!samePath(item.path, path.join(snapshot.instance.pluginsRoot, id))) throw new Error("Extension path does not match its registered folder");
    return item;
  }

  guardChanges(snapshot, affected, incoming) {
    if (snapshot.busy) throw new Error("Vortex has active work; finish it before changing extensions");
    for (const entry of affected) {
      if (entry.pendingRemoval || entry.failures?.length || entry.installed === false) throw new Error("Extension is missing, failing, or pending Vortex removal; resolve its state before preparing a change");
      if (entry.gameIds?.length || entry.classificationKnown !== true) throw new Error("Game-support or unclassified extension changes require a validated migration adapter; this release cannot perform that handover");
      const unknown = snapshot.extensions.filter(other => other.enabled && !other.bundled && other.id !== SELF
        && other.id !== entry.id && other.classificationKnown !== true);
      if (unknown.length) throw new Error(`Cannot establish extension dependencies while unclassified user extensions are enabled: ${unknown.map(e => e.id).join(", ")}`);
      const dependants = snapshot.extensions.filter(other => other.enabled && other.id !== entry.id
        && (other.dependencies || []).some(d => (typeof d === "string" ? d : d.id) === entry.id));
      if (dependants.length) throw new Error(`Enabled dependants require ${entry.id}: ${dependants.map(e => e.id).join(", ")}`);
    }
    if (incoming) {
      const metadata = incoming.vdbExtension;
      if (metadata?.kind !== "utility" || !Array.isArray(metadata.dependencies) || metadata.dependencies.length > 256
          || new Set(metadata.dependencies).size !== metadata.dependencies.length
          || metadata.dependencies.some(id => typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(id))) {
        throw new Error("Local ZIPs need info.json vdbExtension: {kind: 'utility', dependencies: []}; game-support migration is not yet supported");
      }
      for (const dependency of metadata.dependencies) {
        if (typeof dependency !== "string" || !snapshot.extensions.some(e => e.id === dependency && e.enabled && e.loaded && !e.failures?.length)) {
          throw new Error(`Dependency is not enabled and loaded: ${String(dependency)}`);
        }
      }
    }
  }

  async plan(operation, options = {}) {
    const instance = await this.instance();
    return lock(this.store, async () => {
      const snapshot = await this.snapshot();
      const id = crypto.randomUUID();
      const directory = this.location(id);
      await fs.mkdir(directory);
      const affected = [];
      let source;
      let targetId = options.id && identifier(options.id);
      if (!["install", "enable", "disable", "remove", "replace", "rollback"].includes(operation)) throw new Error("Unknown extension operation");
      if (operation === "rollback") return this.planRollback(id, directory, instance, snapshot, options.operation);
      if (!targetId) throw new Error("An exact extension folder ID is required");
      if (targetId === SELF) throw new Error("Bridge self-update and self-removal are protected");
      const existing = snapshot.extensions.filter(e => e.id === targetId);
      if (operation !== "install" || existing.length) affected.push(this.entry(snapshot, targetId));
      if (["install", "replace"].includes(operation)) {
        if (!options.archive) throw new Error("An extension ZIP is required");
        source = await prepareArchive(path.resolve(options.archive), path.join(directory, "payload"));
        const newId = operation === "replace" ? identifier(options.newId) : targetId;
        if (source.manifest.id && source.manifest.id !== newId) throw new Error("Archive manifest ID does not match the target folder ID");
        if (newId === SELF || source.manifest.name === "Vortex Development Bridge") throw new Error("Bridge self-update is protected");
        if (operation === "replace" && (newId === targetId || snapshot.extensions.some(e => e.id === newId))) throw new Error("Replacement needs a new, unoccupied extension identity");
        const duplicate = snapshot.extensions.find(e => !affected.includes(e)
          && (e.manifest?.name === source.manifest.name || (source.manifest.id && e.manifest?.id === source.manifest.id)));
        if (duplicate) throw new Error(`Another installation has that identity: ${duplicate.id}`);
        if (affected.length && operation === "install" && source.manifest.name !== affected[0].manifest?.name) throw new Error("Use replace for a different extension identity");
        if (affected.length && operation === "install" && source.manifest.id !== affected[0].manifest?.id) throw new Error("Use replace when the manifest runtime ID differs");
        targetId = newId;
      }
      this.guardChanges(snapshot, affected, source?.manifest);
      if (operation === "replace" && source.manifest.vdbExtension.dependencies.includes(affected[0].id)) {
        throw new Error("Replacement depends on the extension it removes; correct its dependencies before replacing");
      }
      const before = [];
      for (const entry of affected) {
        await assertRealPath(entry.path);
        before.push({ id: entry.id, files: await inventory(entry.path), key: entry.key, enabled: entry.enabled, registration: entry.registration,
          manifest: entry.manifest, path: entry.path });
      }
      if (operation === "enable") this.guardChanges(snapshot, [], affected[0].manifest);
      if (operation === "install" && source && before.length && before[0].manifest.version === source.manifest.version
          && differences(before[0].files, source.files).length) throw new Error("Changed extension files require a new version; bump the archive version");
      if (source && !before.some(e => e.id === targetId)) {
        const exists = await fs.lstat(path.join(instance.pluginsRoot, targetId)).catch(e => { if (e.code !== "ENOENT") throw e; });
        if (exists) throw new Error("Target folder exists without verified ownership");
      }
      const plan = { schemaVersion: 1, id, operation, createdAt: now(), instance, sessionId: snapshot.sessionId,
        revision: await this.revision(),
        inventoryState: this.stateHash(snapshot), before, targetId,
        source: source || null, enabled: operation === "enable" ? true : operation === "disable" ? false : undefined,
        restartRequired: true };
      if (operation === "replace" && before[0].enabled === false) {
        plan.registrations = [{ ...before[0], id: targetId, path: path.join(instance.pluginsRoot, targetId), manifest: source.manifest, registration: null }];
      }
      await this.savePlan(directory, plan);
      return { status: "planned", plan, recovery: directory };
    });
  }

  stateHash(snapshot) {
    return fingerprint(snapshot.extensions.map(({ id, key, enabled, manifest, path: location, gameIds, dependencies, classificationKnown,
      pendingRemoval, configuredVersion, loaded, loadedVersion, failures, bundled, installed, protected: protectedEntry, registration }) =>
      ({ id, key, enabled, manifest, path: location, gameIds, dependencies, classificationKnown,
        pendingRemoval, configuredVersion, loaded, loadedVersion, failures, bundled, installed, protected: protectedEntry, registration })).sort((a, b) => a.id.localeCompare(b.id)));
  }

  guardRecovery(snapshot, plan) {
    if (snapshot.busy) throw new Error("Vortex has active work; finish it before recovery");
    const affectedIds = new Set([...plan.before.map(e => e.id), ...plan.restores.map(e => e.id), ...(plan.absent || [])]);
    for (const current of snapshot.extensions.filter(e => affectedIds.has(e.id))) {
      this.entry(snapshot, current.id);
      if (current.pendingRemoval || current.gameIds?.length || (current.installed !== false && !current.classificationKnown)) {
        throw new Error("Recovery target is pending removal, game-support, or unclassified; inspect its state before recovery");
      }
      const restored = plan.restores.find(e => e.id === current.id);
      if (restored && current.installed !== false && current.enabled !== restored.enabled) {
        throw new Error("Recovery target activation changed; reconcile its enabled state explicitly before recovery");
      }
    }
    const remaining = snapshot.extensions.filter(e => !affectedIds.has(e.id));
    if (remaining.some(e => e.enabled && !e.bundled && e.id !== SELF && !e.classificationKnown)) {
      throw new Error("Cannot establish recovery dependencies while unclassified user extensions are enabled");
    }
    const projected = [...remaining, ...plan.restores.map(e => ({ ...e, loaded: e.enabled,
      failures: [], dependencies: e.manifest?.vdbExtension?.dependencies || [] }))];
    for (const entry of projected.filter(e => e.enabled)) {
      for (const dependency of entry.dependencies || []) {
        const dependencyId = typeof dependency === "string" ? dependency : dependency.id;
        if (!affectedIds.has(dependencyId) && !plan.restores.some(e => e.id === entry.id)) continue;
        if (!projected.some(e => e.id === dependencyId && e.enabled && e.loaded && !e.failures?.length)) {
          throw new Error(`Recovery would leave ${entry.id} without enabled dependency ${dependencyId}`);
        }
      }
    }
  }

  registrationState(snapshot, plan) {
    const absentIds = new Set(plan.registrations.map(e => e.id));
    return this.stateHash({ ...snapshot, extensions: snapshot.extensions.filter(e => !(absentIds.has(e.id) && e.installed === false)) });
  }

  async savePlan(directory, plan) {
    await fs.writeFile(path.join(directory, "plan.json"), JSON.stringify(plan, null, 2) + "\n", { flag: "wx" });
    await atomicJson(path.join(directory, "journal.json"), { id: plan.id, status: "planned", planHash: fingerprint(plan), events: [] });
  }

  async journal(operation, status, detail = {}) {
    const { plan, ...prior } = operation;
    const next = { ...prior, ...detail, status, updatedAt: now(), events: [...prior.events, { status, at: now(), phase: detail.phase }] };
    await atomicJson(path.join(this.location(plan.id), "journal.json"), next);
    Object.assign(operation, next);
    return operation;
  }

  async verifyFiles(root, files) {
    await assertRealPath(root);
    if (differences(files, await inventory(root)).length) throw new Error(`Files changed: ${root}`);
  }

  async apply(id) {
    await this.instance();
    return lock(this.store, async () => {
      const operation = await this.status(id), plan = operation.plan;
      if (!["planned", "registration-prepared"].includes(operation.status)) throw new Error("This plan has already been attempted; inspect its journal instead of replaying it");
      if (fingerprint(plan.instance) !== fingerprint(await this.instance())) throw new Error("Registered instance changed");
      const expectedRevision = operation.status === "registration-prepared" ? operation.registrationRevision : plan.revision;
      if (await this.revision() !== expectedRevision) throw new Error("Another extension operation changed this instance; prepare a fresh plan");
      if (operation.status === "planned" && plan.registrations?.length) {
        const snapshot = await this.snapshot();
        if (plan.rollbackOf) {
          this.guardRecovery(snapshot, plan);
          if (plan.registrationInventoryState !== this.registrationState(snapshot, plan)) throw new Error("Vortex inventory changed before recovery registration; prepare a fresh recovery plan");
        }
        if (!plan.rollbackOf && (snapshot.sessionId !== plan.sessionId || this.stateHash(snapshot) !== plan.inventoryState)) throw new Error("Extension state changed before disabled registration");
        if (!snapshot.capabilities.includes("registration")) throw new Error("Disabled-state restoration needs the supported registration API; no files were changed");
        await this.journal(operation, "registration-queued", { phase: "disabled-registration", registrationSession: snapshot.sessionId,
          registrationBefore: this.stateHash(snapshot) });
        return operation;
      }
      if (["enable", "disable"].includes(plan.operation)) {
        const snapshot = await this.snapshot();
        if (plan.inventoryState !== this.stateHash(snapshot)) throw new Error("Extension state changed; create a new plan");
        await this.journal(operation, "queued", { phase: "activation" });
        return operation;
      }
      await this.controls.assertClosed();
      const snapshot = await this.snapshot(false);
      const expectedSnapshotRevision = operation.status === "registration-prepared" ? expectedRevision : plan.rollbackOf ? plan.snapshotRevision : plan.revision;
      if (snapshot.revision !== expectedSnapshotRevision) throw new Error("Extension inventory revision changed; prepare a fresh plan");
      if (plan.rollbackOf) this.guardRecovery(snapshot, plan);
      if (operation.status === "registration-prepared") {
        if (snapshot.sessionId !== operation.registrationSession || this.stateHash(snapshot) !== operation.registrationState) throw new Error("Vortex changed after disabled registration; prepare recovery again before restoring files");
      } else if (snapshot.sessionId !== plan.sessionId || plan.inventoryState !== this.stateHash(snapshot)) throw new Error("Vortex state changed after preparation; reopen Vortex and prepare a new plan");
      for (const before of plan.before) await this.verifyFiles(before.path, before.files);
      if (plan.source) await this.verifyFiles(path.join(this.location(id), "payload"), plan.source.files);
      for (const restore of plan.restores || []) await this.verifyFiles(path.join(this.location(id), "restore", restore.id), restore.files);
      const destination = path.join(plan.instance.pluginsRoot, plan.targetId);
      if (plan.source && !plan.before.some(e => e.id === plan.targetId) && await this.exists(destination)) throw new Error("Target appeared after planning");
      for (const absent of plan.absent || []) if (await this.exists(path.join(plan.instance.pluginsRoot, absent))) throw new Error("A previously absent recovery target appeared");
      const needed = [...plan.before.flatMap(e => e.files), ...(plan.source?.files || [])].reduce((sum, f) => sum + f.size, 0) + 16 * 1024 ** 2;
      const space = await fs.statfs(this.store);
      if (space.bavail * space.bsize < needed) throw new Error("Insufficient space for independent extension backups");
      try {
        await this.journal(operation, "prepared", { phase: "backups" });
        for (const before of plan.before) {
          const backup = path.join(this.location(id), "backup", before.id);
          await fs.cp(before.path, backup, { recursive: true, errorOnExist: true, force: false });
          await this.verifyFiles(backup, before.files);
        }
        await this.controls.assertClosed();
        for (const before of plan.before) await this.verifyFiles(before.path, before.files);
        const mutationRevision = await this.bumpRevision(expectedRevision);
        await this.journal(operation, "applying", { phase: "file-swap", mutationRevision });
        for (const before of plan.before) {
          const retained = path.join(this.location(id), "displaced", before.id);
          await fs.mkdir(path.dirname(retained), { recursive: true });
          await fs.rename(before.path, retained);
          await this.journal(operation, "applying", { phase: `retained:${before.id}` });
        }
        if (plan.source) {
          // Build a complete replacement outside plugins; never expose a half-copy to Vortex.
          const ready = path.join(this.location(id), "ready");
          await fs.cp(path.join(this.location(id), "payload"), ready, { recursive: true, errorOnExist: true, force: false });
          await this.verifyFiles(ready, plan.source.files);
          await this.controls.assertClosed();
          if (await this.exists(destination)) throw new Error("Destination appeared during installation");
          await fs.rename(ready, destination);
          await this.verifyFiles(destination, plan.source.files);
        }
        for (const restore of plan.restores || []) {
          const ready = path.join(this.location(id), "ready-" + restore.id);
          const target = path.join(plan.instance.pluginsRoot, restore.id);
          await fs.cp(path.join(this.location(id), "restore", restore.id), ready, { recursive: true, errorOnExist: true, force: false });
          await this.verifyFiles(ready, restore.files);
          await this.controls.assertClosed();
          if (await this.exists(target)) throw new Error("Recovery destination appeared during restoration");
          await fs.rename(ready, target);
        }
        return this.journal(operation, "restart-required", { phase: "files-installed", appliedAt: now() });
      } catch (error) {
        await this.journal(operation, "needs-recovery", { error: error.message });
        throw new Error(`${error.message}. Original files and the journal are retained at ${this.location(id)}; use extensions recover to inspect and restore`);
      }
    });
  }

  async exists(file) {
    return !!(await fs.lstat(file).catch(error => { if (error.code !== "ENOENT") throw error; }));
  }

  async rollback(id) {
    const instance = await this.instance();
    return lock(this.store, async () => {
      const prior = await this.status(id);
      if (["planned", "queued"].includes(prior.status)) throw new Error("Operation has no confirmed mutation to roll back");
      if (["enable", "disable"].includes(prior.plan.operation)) throw new Error("Prepare enable or disable with the original state shown in this journal");
      if (prior.plan.rollbackOf) throw new Error("Recovery chains need manual review; retained files have not been deleted");
      await this.controls.assertClosed();
      const snapshot = await this.snapshot(false);
      return this.planRollback(crypto.randomUUID(), null, instance, snapshot, id);
    });
  }

  async planRollback(id, directory, instance, snapshot, priorId) {
    const prior = await this.status(identifier(priorId)), original = prior.plan;
    if (fingerprint(instance) !== fingerprint(original.instance)) throw new Error("Recovery instance differs");
    if (["planned", "queued"].includes(prior.status) || original.rollbackOf
        || ["enable", "disable"].includes(original.operation)) throw new Error("No recoverable file operation at this ID");
    await this.controls.assertClosed();
    const revision = await this.revision();
    // Offline recovery may use the observation immediately before this exact
    // operation's swap. Any other unobserved mutation requires a fresh inventory.
    if (snapshot.revision !== revision && (prior.mutationRevision !== revision
        || snapshot.revision !== (prior.registrationRevision ?? original.revision))) {
      throw new Error("Recovery inventory predates another file change; reopen the registered Vortex instance before recovery");
    }
    directory ||= this.location(id);
    await fs.mkdir(directory, { recursive: true });
    const before = [], restores = [], absent = [];
    const ids = [...new Set([...original.before.map(e => e.id), ...(original.source ? [original.targetId] : [])])];
    for (const targetId of ids) {
      const target = path.join(instance.pluginsRoot, targetId);
      const old = original.before.find(e => e.id === targetId);
      const installed = original.source && original.targetId === targetId ? original.source.files : null;
      if (await this.exists(target)) {
        await assertRealPath(target);
        const files = await inventory(target);
        if ((!old || differences(old.files, files).length) && (!installed || differences(installed, files).length)) {
          throw new Error(`Recovery would overwrite later edits at ${target}; files were preserved`);
        }
        before.push({ id: targetId, path: target, files });
      } else absent.push(targetId);
      if (old) {
        const backup = path.join(this.location(priorId), "backup", targetId);
        await this.verifyFiles(backup, old.files);
        const output = path.join(directory, "restore", targetId);
        await fs.cp(backup, output, { recursive: true, errorOnExist: true, force: false });
        await this.verifyFiles(output, old.files);
        restores.push(old);
      }
    }
    const plan = { schemaVersion: 1, id, operation: "rollback", rollbackOf: priorId, createdAt: now(), instance,
      revision, snapshotRevision: snapshot.revision,
      sessionId: snapshot.sessionId, inventoryState: this.stateHash(snapshot), before, restores, absent,
      targetId: original.targetId, source: null, restartRequired: true };
    plan.registrations = restores.filter(e => e.enabled === false && !snapshot.extensions.some(current =>
      current.id === e.id && current.enabled === false && current.key && current.installed !== false));
    if (plan.registrations.length) plan.registrationInventoryState = this.registrationState(snapshot, plan);
    this.guardRecovery(snapshot, plan);
    await this.savePlan(directory, plan);
    return { status: "planned", plan, recovery: directory };
  }

  async verify(id) {
    await this.instance();
    return lock(this.store, () => this.verifyUnlocked(id));
  }

  async verifyUnlocked(id) {
    const operation = await this.status(id), plan = operation.plan;
    if (operation.status === "completed") return operation;
    if (!["restart-required", "verifying"].includes(operation.status)) throw new Error("Operation is not ready for restart verification");
    const snapshot = await this.snapshot();
    if (snapshot.sessionId === plan.sessionId) return { ...operation, waiting: "Restart the registered Vortex instance to verify loading" };
    const removed = ["remove", "replace"].includes(plan.operation) ? plan.before : [];
    if (plan.rollbackOf) removed.push(...plan.before.filter(e => !plan.restores.some(r => r.id === e.id)));
    if (plan.rollbackOf) removed.push(...(plan.absent || []).filter(id => !plan.restores.some(r => r.id === id))
      .map(id => ({ id, path: path.join(plan.instance.pluginsRoot, id) })));
    for (const old of removed) {
      if (snapshot.extensions.some(e => e.id === old.id && e.loaded) || await this.exists(old.path)) throw new Error(`Old extension is still installed or loaded: ${old.id}`);
    }
    if (plan.source) {
      await this.verifyFiles(path.join(plan.instance.pluginsRoot, plan.targetId), plan.source.files);
      const target = this.entry(snapshot, plan.targetId);
      this.verifyIdentity(target, plan.source.manifest, plan.before.find(e => e.id === plan.targetId));
      const expectedEnabled = (plan.operation === "replace" ? plan.before[0] : plan.before.find(e => e.id === plan.targetId))?.enabled !== false;
      if (!target || target.enabled !== expectedEnabled || target.failures?.length
          || (expectedEnabled ? target.loadedVersion !== plan.source.manifest.version || !target.loaded : target.loaded)) {
        return this.journal(operation, "verifying", { verificationError: "Installed files match, but enabled/loaded version has not been verified", observed: target || null });
      }
    }
    if (["enable", "disable"].includes(plan.operation)) {
      await this.verifyFiles(plan.before[0].path, plan.before[0].files);
      const target = this.entry(snapshot, plan.targetId);
      this.verifyIdentity(target, plan.before[0].manifest, plan.before[0]);
      if (!target || target.enabled !== plan.enabled || target.loaded !== plan.enabled || target.failures?.length
          || (plan.enabled && target.loadedVersion !== plan.before[0].manifest.version)) {
        return this.journal(operation, "verifying", { verificationError: "Activation state or load result differs", observed: target || null });
      }
    }
    for (const restored of plan.restores || []) {
      await this.verifyFiles(restored.path, restored.files);
      const target = this.entry(snapshot, restored.id);
      this.verifyIdentity(target, restored.manifest);
      if (!target || target.enabled !== restored.enabled || target.loaded !== restored.enabled || target.failures?.length
          || (restored.enabled && target.loadedVersion !== restored.manifest.version)) {
        return this.journal(operation, "verifying", { verificationError: "Restored files match; restored activation/loading is not verified", observed: target || null });
      }
    }
    return this.journal(operation, "completed", { verifiedAt: now(), verifiedSession: snapshot.sessionId });
  }

  verifyIdentity(target, manifest, before) {
    if (target.manifest?.name !== manifest.name || target.manifest?.version !== manifest.version
        || (manifest.id && target.manifest?.id !== manifest.id)
        || (before?.key && target.key !== before.key) || target.pendingRemoval || target.gameIds?.length) {
      throw new Error("Observed extension identity differs from the applied plan");
    }
  }

  async restart(id) {
    await this.instance();
    return lock(path.join(this.store, "supervisor"), () => this.restartUnlocked(id));
  }

  async restartUnlocked(id) {
    let operation = await this.status(id);
    if (!["restart-required", "verifying"].includes(operation.status)) throw new Error("Apply this operation before restarting");
    if (operation.launchedAt) {
      try { return await this.verify(id); }
      catch { return { ...operation, waiting: "A launch was already attempted. Inspect Vortex startup and open the registered instance manually; no second process was launched." }; }
    }
    const update = async (status, detail) => lock(this.store, async () => {
      operation = await this.status(id);
      return this.journal(operation, status, detail);
    });
    const instance = await this.instance();
    try { await this.controls.assertClosed(); }
    catch {
      if (operation.closeOutcome === "uncertain") return { ...operation,
        waiting: "The previous native close outcome is uncertain. Inspect Vortex and close it normally before rerunning restart; no further close request was sent." };
      const snapshot = await this.snapshot();
      if (!snapshot.capabilities.includes("graceful-quit")) throw new Error("Automatic graceful close is unavailable; close Vortex normally, then run this command again");
      if (snapshot.busy) throw new Error("Vortex has active work; restart was not requested");
      const deadline = Date.now() + 20000;
      await update(operation.status, { closeSession: snapshot.sessionId, closeRequestedAt: now(), closeExpiresAt: new Date(deadline).toISOString() });
      let closed = false;
      do {
        await new Promise(resolve => setTimeout(resolve, 500));
        try { await this.controls.assertClosed(); closed = true; } catch { /* User can cancel close. */ }
      } while (!closed && Date.now() < deadline);
      if (!closed) {
        await update(operation.status, { closeRequestedAt: null, closeExpiresAt: null, closeSession: null,
          closeWaitTimedOutAt: now() });
        return { ...operation, waiting: "Vortex did not close. No process was killed; close it normally and rerun restart." };
      }
    }
    await update("verifying", { phase: "launch-requested", closeRequestedAt: null, closeExpiresAt: null, closeSession: null, launchedAt: now() });
    const launch = await this.controls.launch(instance);
    await update("verifying", { launchedPid: launch.pid });
    return { ...operation, waiting: "Waiting for the registered instance and loaded-version verification" };
  }
}

module.exports = { Lifecycle, register, validateInstance, identifier, CAPABILITY, samePath };
