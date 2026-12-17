Implementation Plan
===================

Third-party game-mod installation is implemented and published in
[version 1.2.9](nexus-release-1.2.9.md). Its acceptance plan is retained
[below](#third-party-game-mod-installation).
The sections before that plan retain the original foundation and release context;
current publication evidence is in the versioned release records.

Automatic artifact cleanup and backlog retirement
-------------------------------------------------

Status: 1.3.0 implemented, qualified, installed, and published on 2026-11-14 UTC;
historical cleanup is complete. The initial guarded pass removed 351 artifacts /
154.959 GiB. After the user explicitly accepted rebuilding any needed old payload,
the remaining 115 artifacts / 51.614 GiB were discarded in a separately recorded
maintenance pass. The working artifact directory is empty.
See [release evidence](nexus-release-1.3.0.md)
and [cleanup acceptance](artifact-cleanup-acceptance.md). Keep bridge storage
on C:, remove unnecessary intake payloads aggressively, and publish the qualified
update to the existing Nexus main file group. The following sections retain the
accepted implementation plan; current execution results are in those records.

The inspected working instance and source are version 1.2.9. Its `artifacts/`
contains 466 directories totaling 221,805,477,743 logical bytes (206.572 GiB).
Of those, 333 have Sovereign main/texture build records. Another 44 directories,
totaling 20,469,156,480 bytes, have no matching build record. These are inventory
facts, not an approved deletion list or proof that all recorded stages still exist.
Refresh the inventory and operation state before execution.

The target is **zero redundant completed intake artifacts**. There is no default
two-version artifact reserve and no age-based promise to delete 99% or 100%.
Keep only payloads still needed by unfinished work or specifically unresolved
recovery. Preserve the small build/request/receipt/version histories. Vortex's
installed staging copies continue to support deployment and rollback; this task
does not prune those copies, downloads, release ZIPs, import recovery, extension
backups, project sources, or repository-side prepared builds. Do not move the
bridge to another drive or archive all disposable intake copies before deletion.

### 1. Make successful staging end the intake dependency

- `src/client/client.js` currently copies each version into `artifacts/<buildId>`;
  version is part of the build identity, even when payload contents are unchanged.
  `Engine.stage` verifies and copies that intake into Vortex staging.
- Change staging/resumption to reuse an existing, independently verified registered
  stage. Bind project, package, game, configuration, build ID, version, mod type,
  complete file manifest, and Vortex registration; directory existence is not
  sufficient. Reject missing, changed, or unrelated stages rather than weakening
  validation or silently reconstructing them from the wrong source.
- Cover legacy stage, both Finish protocols, stage-only, deferred all-profile
  updates, and explicit retries. In particular, both Finish implementations now
  call `stage` again on resume. A waiting profile must work after intake cleanup.
  Deploy, rollback, verify, and release promotion must retain their required inputs.
- A later identical submission may recreate an intake from the caller's verified
  source. Preserve version reservations and content identities so cleanup never
  permits changed bytes to reuse an old version. An old client/extension pairing
  must fail clearly or retain the artifact where the new behavior is required.

### 2. Implement one bounded cleanup path

- Share one eligibility planner and guarded executor between automatic cleanup and
  a manual preview/apply command. Expose freed/held bytes and concise hold reasons
  through the existing bridge page/status; do not add a separate service.
- For normal successful staging, reuse its fresh full verification evidence and
  delete the redundant intake only after durable build publication. Pending
  profile work is eligible only once its resume path demonstrably needs the stage
  alone. Otherwise retain the intake until every dependent operation finishes.
- Retire unstaged cancelled, expired, or superseded output only when all references
  and recovery needs establish that it is abandoned. Failed, interrupted, malformed,
  missing-record, and unknown cases remain held until explicitly classified. A
  missing build record alone never makes a folder disposable.
- Coordinate with preparation, request publication, consumption, retries, and
  supersession using the existing lock infrastructure and an explicit lock order.
  Close the prepare-to-enqueue gap: a just-prepared payload is not an orphan.
  Account for older clients without the new lifecycle marker; keep ambiguous
  legacy payloads until a quiescent, reviewed retirement rather than guessing.
- Validate the resolved artifact root and exact member identities; reject path
  escapes, links/reparse points, hardlinks within the deletion selection,
  unexpected files, and changed plans. Vortex's legitimate deployment hardlinks
  outside that selection are not cleanup targets.
  Recheck references and the retained stage before removal. Record cleanup progress
  so a crash or partial deletion resumes safely without replaying deployment.
- Queue bounded cleanup after successful work, with bounded recovery at startup
  and an explicit catch-up command. Do not hash the entire cache every poll or run
  an unbounded launch-time sweep. Serialize large I/O and yield between batches.
  Cleanup failure must report retained bytes without changing deployment success.

### 3. Verify the destructive behavior before using working artifacts

Run the canonical `tools/Build-Extension.ps1` checks and automated suite. Add
focused tests for staged duplicates, absent/drifting stages, missing records,
queued/in-flight preparation, publication gaps, concurrent retries, all-profile
waiting, old protocols/clients, version reuse, links, locked files, and interruption
during cleanup. Prove that excluded trees and immutable histories remain unchanged.

Qualify the exact release ZIP in an isolated native Vortex instance: stage a
disposable package, reclaim its intake, restart, resume a deferred update, deploy,
and roll back using the retained stage. Include interrupted deletion and recovery,
profile-preservation checks, and the applicable existing installer/disable/extension
regression gates from the release checklist. Mock tests do not establish native
acceptance. Fixtures must remain separate from working user data.

### 4. Retire the existing working-instance backlog

Use the same tested planner to produce an exact artifact-only manifest with file
identities, logical bytes, eligibility reasons, and exclusions. Reconcile every
request, receipt, intent, preparation, build, and relevant recovery reference;
verify actual registered staging counterparts where those justify deletion.
Classify the 44 missing-record folders individually, including unfinished or
superseded preparation. Do not cancel work merely to make storage eligible.

Install the qualified extension and matching client through their normal update
paths, retaining the previous small extension package for rollback. Coordinate a
normal Vortex restart and a window without artifact producers or manual staging
changes. Recheck the reviewed manifest against current state, demonstrate cleanup
on one eligible working artifact, then delete the remaining eligible files in
small sequential batches. Do not force-close Vortex or the game. A changed
selection stops the affected removal and is reported for fresh review.

Target all proven-unnecessary artifacts, not an arbitrary percentage. Retain only
demonstrably required or unresolved entries, each with a concrete reason and a
condition for removal. Record actual reclaimed space separately from logical
payload sizes, and verify current stage/profile identities, deferred work, and a
new build's automatic cleanup. This cleanup removes intake artifacts permanently;
the retained metadata records their identities and disposition, not a backup copy.

### 5. Publish and independently verify the update

Refresh live Nexus metadata and local reserved versions before choosing the next
unused version (normally 1.3.0 after 1.2.9 under the shared rollover rule). Update
matching metadata, changelogs, workflow guidance, and the full description to explain
automatic intake cleanup and preserved staged rollback. Reconcile the README's
stale 1.2.6 candidate status with the qualified release. Keep the short/file pitches
stable unless the resulting behavior requires a correction.

Follow the [release checklist](public-release-checklist.md) and
[Nexus workflow](nexus-workflow.md): build and qualify the final exact ZIP, prepare
and review its publication plan, then update existing main file group `7955385`
on page `site/2303`. Do not create a duplicate group or overwrite a reserved
version. Retain the upload journal and reconcile an uncertain write before retrying.
Download the published file and compare every packaged member with the qualified
artifact; verify version, primary file, changelog, and any saved description changes.
Report catalog visibility separately. No commit or push is implied.

Completion means the exact qualified release is installed locally and verified on
Nexus, future successful builds release their redundant intake automatically, and
the existing eligible backlog is gone with an exact remaining-holds report.


Earlier implementation context
------------------------------

The extension lifecycle follow-up is the [extension management plan](extension-management-plan.md):
instance inventory, dedicated install/enable/disable/remove commands, supervised
restart, recoverable replacement, and rollback. It starts with read-only inventory;
game-support handover requires a separate migration preparation gate. These features
are not implemented and do not expand the current candidate's qualified scope.

The [developer and agent workflow plan](usability-and-agent-plan.md) covers:
shared automation contracts, guided setup, manual UI, build hooks and separate
automated/native acceptance. Its standalone launcher and optional MCP interface
remain follow-up work. The entries below record the existing foundation.

Qualify the current candidate using the repository-only
[Tainted Grail release test plan](tainted-grail-release-tests.md), centered on the
existing Test profile with separate QA packages and explicit restoration checks.
Use the [automated acceptance runner](automated-release-tests.md) for candidate
inspection, isolated regression coverage and separate native follow-up reporting.

1. Implemented: project configuration, request protocol, filesystem validation and CLI.
2. Implemented: multi-game Vortex adapter, immutable staging, explicit profile
   activation, coordinated package deployment, verification, receipts and recovery.
3. Implemented: extension page, bundled client, verified ZIP, examples and tests.
4. Implemented: Nexus descriptions, guarded publishing, verified metadata promotion,
   browser review/save and catalog lookup. No actual public release was attempted.
5. Grailwright staging, grouping and explicit deployment/rollback have recorded live
   passes. The one-time legacy publication migration is complete and its code is
   retired; see [the retirement record](migration-retirement.md).
6. Remaining manual acceptance and release setup are tracked in the
   [public release checklist](public-release-checklist.md).

Review each milestone using DIFF, then commit its reviewed files and continue.
Do not modify Grailwright, Sovereign, active Vortex extensions or live games as a
side effect of implementing this repository. Integration work is documented on the
Desktop at the user's request.

Release gates
-------------

Keep releaseReady false until installation, upgrade and deployment have been
observed in Vortex. Automated tests use a fake Vortex API and temporary directories.
Do not describe those tests as game or GUI acceptance. Nexus page/file identities
and the public license require real values before publication. The old Grailwright
queue consumer was disabled during qualification; preserve its recovery records.

Version 0.1 boundaries
----------------------

Prepared-directory mode is explicit; arbitrary archive installers and transformed
paths are not inferred. Status reports observed live differences without claiming
which conflicting mod won. No automatic retention cleanup or adoption of historical
Grailwright stages is enabled. Those operations need separately reviewed migration
plans. MCP and a standalone native client are optional future interfaces, not
requirements for the extension or Node client to operate.


Third-party game-mod installation
---------------------------------

Status: completed within the qualified scope, 2026-11-07 UTC. Version 1.2.9
passed all 405 automated tests and all three exact-artifact native suites on
Vortex 2.10.1. The same artifact is installed and loaded in the working instance,
published as the primary Nexus download, and verified by all 27 downloaded
members. The full description was saved and reread; short/file pitches remain
unchanged. The catalog still advertises 1.2.5 at the final observation.

Nine selected third-party updates are installed and verified disabled. A subsequent
authorized readiness repair quarantined Better UI's dangling README link and
installed 1.1.0. The three optional candidates and twelve unavailable upstream
pages remain held. All 703 prior mod records, existing profile choices,
7,203 config files, prepared diagnostics, and deployment ownership were preserved.
No working-game activation, deployment, or gameplay test occurred. BetterLOD remains disabled. The stale live Versatile Weapons 0.7.6 link was
quarantined outside the load path; retained staged DLLs and configs are unchanged.
See the [release record](nexus-release-1.2.9.md) for exact receipts, candidate
history, retained evidence, and publication identities. The original plan below
remains the acceptance specification, not a list of unperformed work.

The live Nexus status read for this plan
confirmed Main version 1.2.5, immutable version ID `9856949957091`, in existing
group `7955385` on site page `2303`. See the [1.2.5 release record](nexus-release-1.2.5.md).
Version 1.2.6 was provisional at planning time. Versions 1.2.6 through 1.2.8
remain reserved local candidates; the final published version is 1.2.9. The
published 1.2.5 payload was retained and archived.

The user outcome is to import a verified third-party game-mod archive through
Vortex's ordinary installer, retain its upstream identity and older versions,
and leave it inactive for a deliberate later test. This must work for the
prepared Tainted Grail update library, not merely an invented new-mod fixture.

### 1. Define the operation and its limits

Implement `list-mods`, `plan-mod-install`, and `apply-mod-install` commands and
an **Install a game mod** page section. These are implemented in the candidate;
working-host and native qualification remain separate. Reuse the registered project/package context to
identify the game; it supplies authorization context, not ownership of the
third-party package. Do not add imported mods to authored build families or
apply authored version-number rules to upstream releases.

The first qualified scope is local ZIP archives with ordinary copy layouts,
including nested asset folders, multiple DLLs, and large embedded resources.
The importer must retain original archive bytes. Downloads remain with Nexus
Automation or Vortex's normal download integration. Remote downloads, automatic
dependency acquisition, automatic activation/deployment, uninstall, arbitrary
installer scripting, and a new general mod manager are outside this release.
RAR/7z, complex installer transformations, and additional games require their
own qualification before being advertised.

Default behavior is a new, inactive installation alongside retained versions.
Keep all existing mod selections and rules unchanged; do not replace an enabled
older version or move disabled selection history automatically. A new target may
be absent from the active profile or explicitly disabled, according to the
qualified native API behavior. Other profiles must remain unchanged. Reusing an
identical installation reports its actual state; it must not silently disable an
already-enabled target or call that target newly installed and disabled.

Optional components require a separate recorded decision. In particular, do not
re-enable Avalon BetterLOD merely because the new archive contains its DLL. If
Vortex cannot preserve an exclusion without altering vendor bytes or expanding
the operation, retain the complete package disabled and mark component selection
as a requirement before activation.

### 2. Prove the Vortex contracts before choosing the adapter

Inspect the installed host's actual handlers and record their source/version
with the test evidence. Initial research used Vortex 2.10.1 renderer source maps;
capability availability and native qualification remain separate statements.

The existing `adapter.js` already imports and links exact Nexus release archives
for authored promotion. Reuse its identity checks where appropriate, but do not
reuse promotion's assumption that archive paths equal prepared staging paths.
The new operation must run an installer and verify that installer's result.

Resolve these contracts as an implementation gate:

- `import-downloads` takes paths, a callback receiving IDs, and a silent flag.
  It uses the active game. Silent mode does not prevent filename collision prompts
  or replacement. Reuse an exact verified download, or pass a unique, owned import
  copy whose basename cannot replace another archive; preserve the original name
  and hashes in metadata/receipts. Never relabel altered bytes as an upstream file.
- `start-install-download` accepts a download ID, options, and an error/mod-ID
  callback. In the inspected host, `allowAutoEnable: false` suppresses the normal
  activation/deployment path. It is not proof that every collision branch or
  dependency path is equally constrained.
- The handler passes `processDependencies=true`, but that argument is unused in
  the inspected install body. The observed dependency trigger is mod enablement.
  Prove no dependency/recommendation installation occurs with this operation;
  do not infer behavior from the argument name or mutate global user preferences
  as a workaround.
- Existing-version/reinstall branches can change enablement, disable an existing
  record, or remove an older installation. Establish a supported side-by-side
  route or a bounded, reviewed native installer choice before invoking those
  branches. A new-mod-only success does not qualify the required update workflow.
  Native **variant/Keep Both** is not automatically safe: the inspected host
  disables every matched mod in the active profile and can return activation
  intent when a predecessor was enabled. Even disabled/absent history can change.
  The handler exposes no forwarded force-side-by-side or naming option. Treat
  the preservation contract as unresolved until a supported route is proved;
  supervising that dialog alone does not satisfy it.
- Confirm callback timing, cancellation, installer choices, output instructions,
  archive linkage, game/type resolution, and post-install metadata settlement.
  The inspected callback fires before `did-install-mod`; verify after downstream
  processing settles. `simulate-installer` invokes an installer and is not an
  established read-only preview API. Do not call it during preview without
  separately proving its execution, prompting, and cleanup behavior.
  Capability failures must stop clearly; private InstallManager calls, LevelDB
  edits, and direct writes to Vortex staging are not fallbacks.

Prefer unattended installation only for paths proven to require no choices.
Where native choices are necessary, expose an explicit supervised mode and an
awaiting-input state. Do not auto-confirm replace/delete/enable prompts. If the
host offers no safe supported route for preserving older versions and profiles,
hold update execution and resolve that contract before claiming this feature
complete. Do not silently narrow the release to new installs alone.

### 3. Add inventory, immutable previews, and durable receipts

Inventory must include disabled and retained installations, not only enabled or
VDB-owned records: exact installed/download IDs, game, type, installation state,
Nexus page/file identity, package version, active-profile selection, and applicable
rules. Hash the affected payloads during planning rather than every installed mod
on every status refresh.

An installation preview binds the Vortex instance, registered context and its
fingerprint, active game/profile, original archive path/name, SHA-256, MD5, size,
Nexus game/page/file/version identities, expected runtime/layout, selected
installer mode/options, and exact retained sibling records. Distinguish official
Nexus verification from caller-supplied labels and local-only provenance. No
filename-only or version-label-only metadata assignment is acceptable. Ambiguous
MD5 matches, wrong-game matches, and conflicting supplied identities block Nexus
association rather than guessing.

Capture original profile selections, rules, affected installed/download records,
and the mapped deployment roots. Preview may create bridge-owned evidence but
must not import, install, enable, deploy, or change Vortex settings. Apply accepts
only the exact completed plan and revalidates relevant state, archive bytes,
capabilities, game/process status, and outstanding Vortex work. A changed plan
input invalidates review. Do not switch the user's profile automatically.

Use a dedicated advertised capability such as `mod-install-v1` and an additive
request/result schema. Older clients/bridges must reject it clearly. Preserve
existing Finish, promotion, mod-disable, type-change, and extension-lifecycle
contracts. Offline work may wait before effects; an interrupted installer must
not restart automatically when Vortex returns.

Journal durable checkpoints before each effect: reviewed, import-started,
download-verified, install-started, awaiting-input, installed-unverified, and
verified. Record returned IDs immediately. A timeout or crash after an effect
starts is an uncertain outcome requiring reconciliation, not a retryable queue
acceptance. A late callback cannot overwrite a terminal result. Reuse exact
completed work where proved; never create duplicate installs after a lost reply.

### 4. Implement verification and recovery

Use Vortex's supported events/actions for import, installation, and metadata.
Capability-check the installed host and serialize against current Vortex work.
Do not toggle global automation settings or invoke arbitrary commands from queue
payloads. Bind every callback to the exact request and current instance.

Verify the returned record is installed for the correct game, linked to the
verified archive, and using the expected deployment type/root. Verify the actual
staged inventory against the installer's copy mapping, including removed archive
wrapper directories. For the first scope, every deployed payload byte must be
traceable to a selected archive entry. Unsupported generated/transformed output
is not reported as an exact match. Reject nested `BepInEx/plugins` mistakes,
unexpected game-root/loader replacements, traversal, redirected paths, duplicate
case-insensitive paths, and unreasonable expansion before committing to install.
If supported preflight cannot establish the qualified installer and permitted
mapping without running unreviewed behavior, hold execution. Post-install checks
detect failed outcomes; they do not prevent prohibited effects. Stream hashing;
the Footsteps fixture has
an 851 MB DLL and must not require loading the whole archive into memory.
Preflight space for retained archives, Vortex's download copy, extraction, and
staging. Report transfer/hash/install progress from actual processed bytes and
events; Windows file-length readback while a file is open is not a reliable
progress or stall indicator. Keep timeouts appropriate for the qualified large
payload, and retain uncertain work for reconciliation.

Prove no existing selection, rule, installed payload, config, or save changed;
the new target is inactive; other profiles are unchanged; and no deployment or
dependency-install event was triggered. Report installation verification separately
from gameplay compatibility. Retain the original archive and older installations.

On failure, retain the import/install IDs, before-state, choices, actual records,
and attempted effects. Offer specific reconciliation instructions. Do not delete
a partial installation or roll back user state automatically. A safe explicit
retry must first establish which effects already completed. Recovery must never
erase a concurrent user edit or reuse an uncertain version/identity match.

Likely implementation ownership:

| Surface | Planned changes |
| --- | --- |
| `src/extension/mod-install.js` and `mod-install-adapter.js` | New planner/apply/verification and supported host adapter; names proposed |
| `src/extension/mod-identity.js`, `adapter.js` | Reuse/refine exact identity helpers without loosening authored promotion |
| `src/protocol/queue.js`, `src/client/client.js`, `cli.js` | Validate operations, expose inventory/preview/apply, structured results and exit codes |
| `src/extension/engine.js`, `index.js`, `poll.js` | Capability advertisement, dispatch, guarded lifecycle and restart behavior |
| `src/extension/mod-install-page.js`, `page.js` | Proposed page controls, exact preview, cleared stale review, progress and recovery |
| `tests/`, `tools/mod-install-native-acceptance.js` | Proposed contract/adapter/UI tests and isolated native acceptance runner |
| Owning workflow/protocol/release docs | Current behavior, limitations, commands, and distinct installation/deployment results |

### 5. Test the behavior before touching the working library

Build small, independently authored fixtures, including at least two retained
versions and a protected second profile. Do not commit or redistribute the
third-party archives as test fixtures. Add focused tests during development,
then run the canonical build and its existing regression suite once the change
is ready. Preserve existing unrelated working-tree changes.

| Test family | Required observations |
| --- | --- |
| Identity and input | Exact archive reuse; wrong game/page/file/hash; ambiguous Nexus match; changed plan/archive; traversal/link/case collision; malformed/oversized metadata |
| Installation layouts | Flat DLL, one wrapper folder, nested assets, multi-component package, large streamed resource; correct type/root and complete copy mapping; insufficient space and bounded progress/timeouts |
| Existing versions | Safe side-by-side update of disabled and enabled predecessors; old bytes/rules retained; no unsolicited enable/disable/remove; identical installed result accurately reported |
| Profiles and dependencies | Active, inactive, disabled, and absent states; protected profile unchanged; global auto-enable/deploy settings on and off; no dependency/recommendation installs |
| Installer interaction | Choice-free success, supervised supported choice, unsupported script/output, replace prompt, cancellation, and timeout with possible late completion |
| Crash and recovery | Before/after import, after record creation, during install, after successful callback before receipt; restart and explicit reconciliation without duplicate effects |
| Page/client parity | Exact plan required, changed input clears review, target/game/profile visible, stale/busy/missing capabilities, accurate pending/partial/cancelled/verified states |
| Regression | Authored Finish, promotion, disable-only/deploy, type correction, queue/locks, and utility-extension lifecycle retain existing behavior |

Extend the existing isolated native-runner pattern, using a separate user-data
instance, disposable game/staging/download directories, stock game-mod installer,
and actual Vortex actions. All working Vortex processes must be closed before
the runner starts; do not force-close the working application. Reuse the existing
early Electron path isolation and assert that working user-data is never opened.
Use real install events rather than creating installed records directly and
calling that an installer test.

The final ZIP must pass this new native sequence, the existing game-mod disable
sequence, and the existing utility-extension sequence. Cover collisions, profile
preservation, cancellation/partial effects, and suppressed dependency/deployment
behavior in the native installer. Add at least one page/CLI smoke through the
same qualified artifact. Record the actual Vortex/game-support versions and exact
artifact hash; mock passes and old native passes do not qualify the new release.
If a required case cannot be qualified, stop the release gate and report it.

### 6. Exercise the prepared Tainted Grail library

After isolated acceptance, install the candidate through Vortex's normal
Extensions workflow, preserve the previous extension ZIP and registrations,
restart deliberately, and verify the newly loaded capability/version. The
extension must not install or replace itself through the game-mod command.

Local-only input inventory:
`C:\Repositories\Grailwright\.codex-temp\non-grailwright-update-execution-20261107-01\prepared-imports.json`.
It is a preparation inventory, not a VDB request. Revalidate its archive identities
and current Vortex state, then create actual reviewed VDB plans. It contains nine
previously used package updates/replacements and three optional candidates.

Use profile `Grailwright` (`k8cKjFZe0`) only. Capture a complete before-state and
keep the existing Test profile unchanged; use isolated fixtures for tests that
need a disposable profile. Start with one small flat-DLL archive, verify it,
then test FoA Mod Manager's wrapper folder and VSG's complete assets. Process the
remaining intended packages serially, including the large Footsteps archive.
Do not activate or launch the game as part of installation acceptance.

The spell-block replacement must retain the old combat mod disabled and preserve
its config rather than mechanically migrating obsolete keys. Avalon Optimized
stays inactive with BetterLOD excluded from the intended test selection; its x86
API dependency listing conflicts with the author's x64 requirement and must not
cause a loader install. The three optional candidates remain review-only unless
selected explicitly. Keep all thirteen already-prepared diagnostic configs intact.

The old live Versatile Weapons DLL is a separately recorded baseline problem;
its removal is not an installer side effect or acceptance shortcut. The twelve
unavailable Nexus identities remain held. Installer success does not certify any
mod's Halloween 1.31 compatibility. Report each package's installed, selected,
enabled, deployed, and gameplay status separately, including all holds.

### 7. Finalize and publish the exact qualified release

During implementation, set `releaseReady` false. Finalize the next unreserved
version in `package.json`, its lockfile, CHANGELOG, generated extension metadata,
and release copy. Once a candidate is installed for testing its packaged bytes
are reserved: any subsequent packaged change needs the next version and relevant
qualification, not an overwritten test release.

Update README, workflow, protocol, Vortex operations, acceptance matrix, and
release checklist with the qualified installer scope. Update `nexus-full-desc.txt`
in its existing BBCode style: add installing local third-party archives, inactive
defaults, retained versions, supported layouts, supervised choices, and recovery.
Replace the categorical claim that VDB cannot run a game-mod archive installer
only when the new path is qualified. Keep clear that Finish still takes prepared
authored builds. Keep the title and short/file pitches stable unless reviewing
the final feature shows the central promise has materially changed.

Prepare `nexus-changelog.txt` from the freshly verified live baseline to the
qualified target. Include any intervening unpublished changes exactly once.
All final copy and packaged docs must be ready before the qualifying final build;
an archive changed after qualification must be requalified.

Run the documented release sequence from this repository:

1. `tools/Build-Extension.ps1`, `node tools/nexus.js check`, and
   `node tools/release-acceptance.js --check-only`; qualify that exact ZIP using
   the required native suites above. Retain build inputs and acceptance receipts.
2. Prepare an offline release plan with `tools/Publish-NexusMod.ps1 -Offline`,
   supplying explicit archive and unique task-local `-PlanPath` arguments.
3. Refresh `tools/Get-NexusLiveState.ps1` and the description comparison through
   `tools/Update-NexusDescription.ps1`. Review the concrete file, changelog, and
   full-description diff. Keep page `2303`, global mod ID `9856949946623`, and
   existing group `7955385` distinct from newly returned version/file IDs.
4. After the gates and review pass, set `releaseReady` true and prepare the exact
   online plan at the task-local path. Publish that reviewed plan with
   `tools/Publish-NexusMod.ps1 -Publish -PlanPath <reviewed-plan>`; never use
   `-CreateFile` for this existing group. Planning alone does not perform this
   write. An implementation/release go-ahead covering the reviewed scope should
   not be repeatedly requested for each already-authorized internal step.
5. Save the reviewed full description with
   `tools/Update-NexusDescription.ps1 -Save` and reread both description surfaces.
   Preserve a backup, skip matching text, and keep file and description outcomes
   separate. Do not repeat an uncertain POST/save; reconcile its journal first.
6. Verify the primary version, predecessor status, file description, changelog,
   and downloadable archive members against the qualified release. Nexus may
   repack the ZIP: compare paths, sizes, and file hashes, not ZIP-container hashes.
   Check `node tools/nexus.js catalog` separately and report any catalog lag.

If the target is already published with the verified exact payload, reuse it and
finish only missing surfaces; do not upload a duplicate or rename old releases.
Keep third-party archives, account details, and local acceptance evidence out of
the extension release. Add a versioned release record with actual results and
retained evidence. No commit, push, catalog-review message, or unrelated package
activation follows implicitly from this plan.

### Completion criteria

The feature is complete when supported third-party ZIP installations and updates
use the real Vortex installer, preserve old versions and profile choices, have
honest failure/recovery results, and pass the final candidate's required automated
and native cases. The selected prepared-library imports must have individual
verified receipts or a concrete hold. The release is complete only after the
qualified Nexus download and authored description are independently verified;
catalog propagation and gameplay acceptance remain separate reported outcomes.
