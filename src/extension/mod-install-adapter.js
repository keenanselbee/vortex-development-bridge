"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { hash, inside } = require("../protocol/files");
const { assertRealPath } = require("../extensions/archive");

const VERSION_TEXT = "An older version of this mod is already installed. You can replace the existing one - which will update all profiles - or install this one alongside it. In the latter case both versions will be available and only the active profile will be updated. ";
const VERSION_ACTIONS = ["Cancel", "Update all profiles", "Update current profile"];

// Register during extension initialization. Remembered installer choices live in
// the host process, so external installation work invalidates this session.
function createInstallSession(api) {
  const id = randomUUID();
  let clean = true, reason = null, active = null;
  const supported = typeof api.onAsync === "function" && typeof api.events?.on === "function";
  function taint(message) {
    clean = false;
    reason ||= message;
  }
  function assertClean() {
    if (!supported || !clean) throw new Error(reason || "The installer session is unavailable; restart Vortex with the bridge enabled");
  }
  if (!supported) taint("The host cannot guard the installer session; restart with a supported Vortex host");
  else {
    api.events.on("start-install-download", downloadId => {
      if (active?.downloadId === downloadId && !active.started) active.started = true;
      else taint("Another installer entered this Vortex session; restart Vortex before installing through the bridge");
    });
    api.events.on("start-install", () => taint("A direct archive installer entered this session; restart Vortex"));
    for (const event of ["install-dependencies", "install-recommendations", "install-from-dependencies", "install-collections", "mod-enabled"]) {
      api.events.on(event, () => taint("Dependency or activation work entered this session; restart Vortex before installing through the bridge"));
    }
    api.events.on("mods-enabled", (_ids, enabled) => {
      if (enabled) taint("Mod activation entered this session; restart Vortex before installing through the bridge");
    });
    api.events.on("deploy-mods", () => {
      if (active) taint("Deployment started during archive installation; inspect Vortex before recovery");
    });
    api.events.on("did-install-mod", (gameId, downloadId, modId) => {
      if (active?.gameId === gameId && active.downloadId === downloadId && active.expectedModId === modId) active.completed = true;
      else taint("An unowned installation completed in this session; restart Vortex");
    });
    api.onAsync("will-install-mod", async (gameId, downloadId, modId) => {
      if (!active || active.gameId !== gameId || active.downloadId !== downloadId
          || active.expectedModId !== modId || active.entered) {
        taint("An external or mismatched installer entered this session; restart Vortex");
        // The qualified host reports rejected async listeners but does not veto
        // the installation. Taint is a bridge admission and response guard.
        if (active) throw new Error(reason);
        return;
      }
      assertClean();
      active.entered = true;
    });
  }
  return {
    get id() { return id; },
    get clean() { return supported && clean; },
    get reason() { return reason; },
    get active() { return active; },
    assertClean,
    taint,
    begin(identity) {
      assertClean();
      if (active) throw new Error("Another bridge installer is already running");
      active = { ...identity, started: false, entered: false, completed: false };
    },
    end(uncertain = false) {
      if (uncertain) taint("The previous installer outcome requires inspection; restart Vortex before a new operation");
      active = null;
    },
  };
}

function createModInstallAdapter(api, vortex, base, options = {}) {
  const session = options.session;
  const timeoutMs = options.timeoutMs ?? 600000;
  const settleMs = options.settleMs ?? 1000;
  const pollMs = options.pollMs ?? 50;
  function installState(gameId, profileId) {
    if (!session) throw new Error("The early installer session guard is unavailable; restart Vortex");
    const state = base.disableState(gameId, profileId);
    const downloadRoot = vortex.selectors?.downloadPathForGame?.(api.getState(), gameId);
    if (typeof downloadRoot !== "string" || !path.isAbsolute(downloadRoot)) throw new Error("Vortex cannot identify the game's download directory");
    return { ...state, downloadRoot, session: { id: session.id, clean: session.clean, reason: session.reason } };
  }
  function assertAPIs() {
    session?.assertClean();
    if (!session || typeof api.events?.emit !== "function" || typeof api.closeDialog !== "function"
        || typeof api.store?.dispatch !== "function" || typeof vortex.actions?.setDownloadModInfo !== "function"
        || typeof vortex.actions?.setUIBlocker !== "function" || typeof vortex.actions?.clearUIBlocker !== "function") {
      throw new Error("Vortex's supported archive installation APIs are unavailable");
    }
  }
  async function assertInstallReady(gameId, profileId) {
    assertAPIs();
    await base.assertDisableReady(gameId, profileId);
    session.assertClean();
    const state = installState(gameId, profileId);
    const profiles = Object.values(state.profiles).filter(profile => profile.gameId === gameId && !profile.pendingRemove);
    if (profiles.length < 2) throw new Error("Safe side-by-side installation requires at least two existing game profiles");
  }
  async function resolveInstallMetadata(gameId, archive, nexus) {
    if (!nexus) return null;
    if (typeof options.nexusMetadata !== "function") throw new Error("Exact Nexus archive verification is unavailable");
    const metadata = await options.nexusMetadata(gameId, { ...nexus, md5: archive.md5, size: archive.size, strictGame: true }, archive.path, archive.originalName);
    let source;
    try { source = new URL(metadata?.sourceURI); } catch { /* Reject incomplete source attribution below. */ }
    if (metadata?.source !== "nexus" || ![gameId, nexus.gameDomain].includes(metadata.gameId)
        || String(metadata.details?.modId) !== String(nexus.gameScopedModId)
        || String(metadata.details?.fileId) !== String(nexus.gameScopedFileId)
        || String(metadata.fileMD5 || "").toLowerCase() !== archive.md5 || Number(metadata.fileSizeBytes) !== archive.size
        || source?.protocol !== "nxm:" || source.hostname !== nexus.gameDomain
        || source.pathname !== `/mods/${nexus.gameScopedModId}/files/${nexus.gameScopedFileId}`) {
      throw new Error("Verified Nexus metadata does not match the exact reviewed archive, game, page, and file");
    }
    return metadata;
  }
  function downloadFile(state, download) {
    const name = download?.localPath;
    if (typeof name !== "string" || path.basename(name) !== name || /[\\/]/.test(name)) throw new Error("The download has an unsafe local filename");
    return inside(state.downloadRoot, name);
  }
  function matchesDownload(download, gameId, archive) {
    const games = Array.isArray(download?.game) ? download.game : [download?.game];
    return games.includes(gameId) && download.state === "finished"
      && String(download.fileMD5 || "").toLowerCase() === archive.md5 && Number(download.size) === archive.size;
  }
  async function verifyFile(file, archive) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== archive.size
        || path.resolve(await fs.realpath(file)).toLowerCase() !== path.resolve(file).toLowerCase()
        || await hash(file) !== archive.sha256) throw new Error("Archive bytes or filesystem identity differ from the reviewed input");
  }
  async function current(assertCurrent) {
    session.assertClean();
    if (typeof assertCurrent !== "function" || await assertCurrent() === false) throw new Error("The reviewed installation state must be checked before a Vortex effect");
    session.assertClean();
  }
  async function verifyExistingInstall(gameId, profileId, archive, downloadId) {
    const download = api.getState().persistent?.downloads?.files?.[downloadId];
    if (!matchesDownload(download, gameId, archive)
        || download.localPath !== `vdb-import-${archive.sha256}.zip`) {
      throw new Error("The existing installation has no matching canonical archive; inspect it before recovery");
    }
    await verifyFile(downloadFile(installState(gameId, profileId), download), archive);
  }
  async function importModArchive(gameId, profileId, archive, copyPath, metadata, assertCurrent) {
    await assertInstallReady(gameId, profileId);
    const state = installState(gameId, profileId);
    await assertRealPath(state.downloadRoot);
    const downloads = api.getState().persistent?.downloads?.files || {};
    let downloadId;
    for (const [id, download] of Object.entries(downloads)) {
      if (!matchesDownload(download, gameId, archive)) continue;
      if (String(download.localPath).toLowerCase() !== path.basename(copyPath).toLowerCase()) continue;
      try { await verifyFile(downloadFile(state, download), archive); downloadId = id; break; }
      catch { /* A stale download record is not proof of a reusable archive. */ }
    }
    if (!downloadId) {
      await verifyFile(copyPath, archive);
      const destination = inside(state.downloadRoot, path.basename(copyPath));
      if (Object.values(downloads).some(download => String(download.localPath || "").toLowerCase() === path.basename(copyPath).toLowerCase())) {
        throw new Error("The unique import filename is already recorded by Vortex; inspect downloads before retrying");
      }
      try { await fs.lstat(destination); throw new Error("The unique import filename already exists; no archive was overwritten"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      await current(assertCurrent);
      downloadId = await new Promise((resolve, reject) => {
        let done = false;
        const finish = (error, id) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (error) reject(error); else resolve(id);
        };
        const timer = setTimeout(() => finish(new Error("Archive import timed out; inspect downloads before retrying")), timeoutMs);
        try {
          if (api.events.emit("import-downloads", [copyPath], ids => {
            if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== "string") finish(new Error("Vortex did not return exactly one imported download ID"));
            else finish(null, ids[0]);
          }, true) === false) finish(new Error("No Vortex archive import handler is available"));
        } catch (error) { finish(error); }
      });
    }
    try {
      const deadline = Date.now() + Math.min(timeoutMs, 30000);
      while (!matchesDownload(api.getState().persistent?.downloads?.files?.[downloadId], gameId, archive) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, pollMs));
      }
      const download = api.getState().persistent?.downloads?.files?.[downloadId];
      if (!matchesDownload(download, gameId, archive)) throw new Error("Imported download identity or game differs from the reviewed archive");
      await verifyFile(downloadFile(state, download), archive);
      await current(assertCurrent);
      if (metadata) {
        api.store.dispatch(vortex.actions.setDownloadModInfo(downloadId, "meta", metadata));
        if (!isDeepStrictEqual(api.getState().persistent.downloads.files[downloadId]?.modInfo?.meta, metadata)) {
          throw new Error("Vortex did not retain the verified archive metadata");
        }
      }
      return downloadId;
    } catch (error) {
      error.installation = { ...(error.installation || {}), downloadId };
      throw error;
    }
  }

  async function installModArchive(plan, downloadId, progress, assertCurrent) {
    const { gameId, profileId, archive, expectedModId, expectedState, predecessors = [] } = plan;
    await assertInstallReady(gameId, profileId);
    const records = predecessors.map(entry => ({ id: entry.id, record: entry.record || entry }));
    const profile = expectedState.profiles[profileId];
    if (records.some(entry => profile.modState?.[entry.id]?.enabled)) throw new Error("An enabled predecessor cannot be updated without changing profile selection");
    if (expectedState.mods[expectedModId]) throw new Error("The planned installation ID is already installed; inspect it before retrying");
    const download = api.getState().persistent?.downloads?.files?.[downloadId];
    if (!matchesDownload(download, gameId, archive)) throw new Error("The selected download does not match the reviewed game and archive");
    if (path.basename(download.localPath, path.extname(download.localPath)) !== expectedModId) {
      throw new Error("The archive basename does not produce the reviewed installation ID");
    }
    await verifyFile(downloadFile(installState(gameId, profileId), download), archive);
    await current(assertCurrent);
    session.begin({ gameId, profileId, downloadId, expectedModId });
    let callbackCompleted = false, resultId, callbackError, stopped = false, inspecting = false;
    const blockerId = "vdb-mod-install-" + randomUUID();
    const blocker = { icon: "download", description: "Installing a reviewed game-mod archive. Other Vortex actions are paused.", mayCancel: false };
    let blockerSet = false;
    function clearBlocker() {
      if (!blockerSet) return;
      const actual = api.getState().session?.base?.uiBlockers?.[blockerId];
      if (actual && !isDeepStrictEqual(actual, blocker)) throw new Error("The installation's UI blocker changed; inspect Vortex before recovery");
      api.store.dispatch(vortex.actions.clearUIBlocker(blockerId));
      blockerSet = false;
    }
    let finish;
    const completed = new Promise((resolve, reject) => { finish = error => error ? reject(error) : resolve(); });
    // Attach a rejection handler before invoking a host handler that can complete synchronously.
    completed.catch(() => {});
    const knownDialogs = new Set();
    const check = async () => {
      if (stopped || inspecting) return;
      inspecting = true;
      try {
        await current(assertCurrent);
        const dialogs = api.getState().session?.notifications?.dialogs || [];
        if (dialogs.length > 1) throw new Error("Multiple native dialogs appeared; inspect the installer before recovery");
        const dialog = dialogs[0];
        if (dialog && !knownDialogs.has(dialog.id)) {
          const namedMods = Object.entries(api.getState().persistent?.mods?.[gameId] || {}).filter(([, record]) => {
            const attributes = record.attributes || {};
            const title = attributes.customFileName || attributes.logicalFileName || attributes.fileName || attributes.name || record.installationPath;
            return dialog.title === title;
          });
          const candidates = records.filter(({ id }) => namedMods.length === 1 && namedMods[0][0] === id);
          if (dialog.type !== "question" || dialog.content?.text !== VERSION_TEXT
              || !isDeepStrictEqual(dialog.actions, VERSION_ACTIONS) || candidates.length !== 1) {
            await progress({ phase: "awaiting-input", dialogId: dialog.id, reason: "Unexpected installer dialog; inspect Vortex without selecting replacement or activation" });
            throw new Error("Unexpected native installer dialog; the installation outcome requires inspection");
          }
          const candidate = candidates[0];
          const state = installState(gameId, profileId);
          if (!isDeepStrictEqual(state.mods[candidate.id], candidate.record) || state.profiles[profileId].modState?.[candidate.id]?.enabled) {
            throw new Error("The predecessor changed before the native side-by-side choice");
          }
          knownDialogs.add(dialog.id);
          await progress({ phase: "awaiting-input", dialogId: dialog.id, choice: "Update current profile", predecessorId: candidate.id });
          await current(assertCurrent);
          // showDialog registers its callback after publishing state. A later
          // turn ensures closeDialog reaches the original native callback.
          await new Promise(resolve => setTimeout(resolve, 0));
          await current(assertCurrent);
          if (!isDeepStrictEqual(api.getState().session?.notifications?.dialogs?.[0], dialog)) throw new Error("The native installer dialog changed before the reviewed choice");
          api.closeDialog(dialog.id, "Update current profile", { remember: false });
        }
        if (callbackCompleted) finish(callbackError);
      } catch (error) { finish(error); }
      finally { inspecting = false; }
    };
    const timer = setTimeout(() => finish(new Error("Installation timed out; the outcome may still change in Vortex. Inspect the receipt before recovery.")), timeoutMs);
    const poll = setInterval(() => { void check(); }, pollMs);
    try {
      blockerSet = true;
      api.store.dispatch(vortex.actions.setUIBlocker(blockerId, blocker.icon, blocker.description, blocker.mayCancel));
      if (!isDeepStrictEqual(api.getState().session?.base?.uiBlockers?.[blockerId], blocker)) {
        throw new Error("Vortex did not retain the installation UI blocker");
      }
      await progress({ phase: "install-started", downloadId, expectedModId });
      await assertRealPath(expectedState.stagingRoot);
      for (const destination of [expectedModId, expectedModId + ".installing"]) {
        try {
          await fs.lstat(inside(expectedState.stagingRoot, destination));
          throw new Error("The installation destination already exists; inspect it before recovery");
        } catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      await current(assertCurrent);
      const emitted = api.events.emit("start-install-download", downloadId,
        { allowAutoEnable: false, forceInstaller: "fallback", unattended: true, profileId }, (error, modId) => {
          if (stopped || callbackCompleted) return;
          callbackCompleted = true;
          callbackError = error ? new Error("Vortex's installer returned an error; inspect the retained installation state") : null;
          resultId = modId;
          void check();
        });
      if (emitted === false) throw new Error("No Vortex game-mod installer handler is available");
      await completed;
      if (resultId !== expectedModId || !session.active.entered) throw new Error("Vortex returned an unreviewed installation identity");
      const settleDeadline = Date.now() + Math.min(timeoutMs, 30000);
      let stableSince = null, previous;
      while (Date.now() < settleDeadline) {
        await current(assertCurrent);
        const installed = api.getState().persistent?.mods?.[gameId]?.[resultId];
        if (!installed || installed.state !== "installed" || installed.archiveId !== downloadId
            || installed.installationPath !== expectedModId) throw new Error("Vortex's installed record or archive linkage is incomplete");
        if (Object.values(api.getState().persistent?.profiles || {}).some(p => p.modState?.[resultId]?.enabled)) throw new Error("The imported installation was enabled unexpectedly");
        const snapshot = installState(gameId, profileId);
        if (isDeepStrictEqual(previous, snapshot) && session.active.completed) stableSince ??= Date.now();
        else { previous = snapshot; stableSince = null; }
        if (stableSince !== null && Date.now() - stableSince >= settleMs) {
          clearBlocker();
          try {
            await base.assertDisableReady(gameId, profileId);
            await current(assertCurrent);
            return { modId: resultId, downloadId, installer: "fallback", callbackCompleted: true, didInstallObserved: true, settlement: "stable" };
          } catch { stableSince = null; }
        }
        await new Promise(resolve => setTimeout(resolve, pollMs));
      }
      throw new Error("The installer callback completed, but Vortex did not settle; inspect the retained receipt");
    } catch (error) {
      session.taint("The installer outcome requires inspection; restart Vortex before another installation");
      error.installation = { downloadId, modId: resultId || null, callbackCompleted, expectedModId };
      throw error;
    } finally {
      stopped = true;
      clearInterval(poll);
      clearTimeout(timer);
      try { clearBlocker(); }
      finally { session.end(); }
    }
  }
  return { installState, assertInstallReady, resolveInstallMetadata, verifyExistingInstall, importModArchive, installModArchive };
}

module.exports = { createInstallSession, createModInstallAdapter };
