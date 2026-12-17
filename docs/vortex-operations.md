Vortex Operations
=================

For the normal final-package workflow use [durable finalization](finalization.md).
The stage/deploy operations below are retained protocol-1 primitives; their saved
activation policies do not override the explicit finish `--stage-only` option.

The client snapshots a prepared directory into the local bridge before queuing
staging. The extension obtains the active game's staging directory and the selected
mod type's deployment directory through Vortex. It verifies copies before registering
them with create-mod. Packages may declare a canonical `logicalFileName`; otherwise
their display name is used. Stable VDB project/package/build attributes remain the
ownership identity. Stage-only is the default; automatic activation only replaces
an already enabled compatible version and requires an explicit profile ID.

Deploy and rollback verify the complete stage first. Siblings with the same VDB
project and package IDs are compatible. A retained external sibling is compatible
only when its canonical logical filename and configured Nexus page ID match and its
source is either `nexus` or the retired Grailwright bridge's `grailwright-local`.
Any other same-logical-name record is ambiguous and stops staging, reconciliation,
and activation without mutation. The requested profile must already be active.
Vortex receives one deploy-mods request with the explicit profile ID.
The adapter uses callback-first argument order verified against the upstream
mod_management implementation; the generated events overview currently differs.

For coordinated packages, use deploy-batch with a JSON array of packageId/buildId
selections and one explicit profile. All selected stages are verified before any
activation; Vortex deploys once. Receipts preserve prior enabled versions for every
selection. This is not an atomic transaction: an activation/deployment failure can
leave partial state, which the receipt records for explicit recovery.

Client exit codes are 0 for success/queued submission, 1 for failure, 2 for a still
pending receipt and 3 for verification differences or a disabled verification target.
Read a request receipt or wait after submission; queue acceptance is not completion.

`reconcile` previews the exact VDB-owned records for one project/package in its
receipt, then changes only their `logicalFileName` attribute to the configured
canonical value. Compatible retained versions are inspected for collision safety
but are not adopted, deleted, reinstalled, or otherwise rewritten.

Bridge-owned release copies use a content-addressed `vdb-<sha256>.zip` basename
when passed to Vortex, preventing unrelated releases from colliding as `release.zip`.
Promotion waits for the imported download record to retain the exact MD5 and size
before changing mod attributes or linking the archive.

The bridge checks live file hashes against the game's deployment root. Additional
unrelated live files are permitted. A difference is reported rather than claiming
which competing mod won. Custom filename transformations are not supported by the
prepared-directory mode and need an adapter before declaring live verification.

Conflict inheritance
--------------------

Before explicit activation, a new untouched build inherits active `before`/`after`
rules from the single previous enabled compatible version. File override entries
retain their exact Vortex values only for paths present in the new prepared payload;
removed paths are listed in the receipt. Staging alone changes no conflict settings.
The same preflight runs for automatic replacement and coordinated batch deployment.

Incoming ordering tied to the previous instance is represented by an equivalent
inverse rule on the new build. The original owner is never rewritten, preserving
older versions and other profiles. References already matching the new version are
left alone. Batch references between replacing packages resolve to the new pair.
Vortex's supported reference matcher must still accept every transferred reference
after replacing its local ID; archive, source and version constraints are not relaxed.
Custom incoming rules that cannot be safely inverted stop activation for review.
Dependencies, recommendations, incompatibility and collection rules are not inherited
or rewritten by this feature. Ignored ordering rules are not re-enabled.

Existing target choices, including empty lists and any game-profile history, are
preserved. Retained stages created before this feature are not assumed to be fresh.
Rollback keeps the retained build's settings rather than copying the outgoing build's
choices onto it. This feature therefore does not retroactively repair earlier losses.

All batch inheritance plans are checked before any rule changes. Multiple possible
source versions, ambiguous local rule matches and cycles among the proposed enabled
mods stop the operation. This preflight covers locally stored ordering; Vortex remains
responsible for its full deployment checks, including metadata-supplied rules.
Plans are journaled, concurrent mod/profile changes are rejected, and an interrupted
application is marked for inspection. This is not a transaction across Vortex actions.
See [the protocol](protocol.md) for inheritance markers and receipt fields.

Automated coverage uses a fake Vortex API. Real conflict winner behavior, profile
isolation and upgrade/rollback acceptance remain VDB-16 in the manual matrix.
Live-byte verification remains strict; intentional overrides still appear as
differences, including to Sovereign's propagation consumer.


Recovery
--------

For an explicit package type correction, `plan-mod-type` and `apply-mod-type`
use Vortex's supported `setModType` action and verify the resulting record. The
planner inspects all retained matching versions, including inactive profiles.
Only disabled, undeployed VDB builds with matching retained receipts and the same
merged destination are eligible. All deployment manifests in the game's mapped
roots are read, including stale type names. Corruption, foreign-instance records,
redirected directories, payload drift, and stale plans stop the operation.
The game-support extension's action checks are not bypassed. A rejected action
may return without an exception; Bridge verifies the resulting type and records
the last attempted change. Profiles, other mod fields, retained files, and
unrelated mods must remain unchanged. No automatic rollback or deployment occurs.
See [the type-change workflow](workflow.md#changing-a-retained-mod-type).

Each receipt records its phase, previous enabled siblings and target. Failed or
interrupted requests are not replayed. Read the receipt, compare Vortex state, and
submit a new explicit operation. A directory copied before registration is retained
for investigation and is not silently adopted. Never delete an unrelated stage.

Promotion has three pre-effect retry conditions: its exact stage has not completed,
the target game is not active, or Vortex has not indexed the exact Nexus archive
metadata yet. Those receipts remain `pending` and are retried until completion or
request expiry. Import/deployment timeouts and all other failures remain terminal
because their side effects may be uncertain.

The consumer and client use directory locks with an owner PID and a unique
ownership token. Contenders wait up to one second for an active operation; the
consumer quietly retries on its next poll. Lock age never establishes abandonment.
An existing PID, including a reused PID, remains protected. Only a confirmed
missing process permits automatic recovery; process-inspection failures, malformed
or missing owner records, and interrupted recovery guards require inspection.

Recovery is serialized by a separate `.recovery` directory so competing callers
cannot recover a replacement owner's lock. The abandoned lock is retained beside
the original path as `.recovered-<unique-id>` for diagnosis. Normal process exit
also attempts synchronous cleanup of only its own token; forced termination is
handled by the next caller's owner check. A crash before owner metadata is written
or during recovery can still require manual inspection. Never delete a lock just
because it is old or a warning is visible.

A successful consumer poll dismisses its previous error notification, including
one retained across restart. Lock recovery does not replay operations: on the next
run, a running receipt becomes interrupted under the existing receipt rules.
Late Vortex callbacks can still finish after a timeout; inspect the application
before retrying.

References
----------

- https://github.com/Nexus-Mods/Vortex/blob/master/src/renderer/src/extensions/mod_management/index.ts
- https://github.com/Nexus-Mods/Vortex/blob/master/packages/vortex-api/README.md

Automated acceptance exercises a fake Vortex API. Actual application installation,
deployment and upgrades remain manual release gates.


Explicit disabling
------------------

Use the [reviewed disable workflow](workflow.md#disabling-an-installed-game-mod)
for one installed mod in an active profile. Vortex's supported setModEnabled
action and mods-enabled notification perform the change. Its disabledTime
transition is retained; other selection fields and profiles must remain unchanged.
The optional deployment uses the callback-first deploy-mods event.

Readback verifies state and retained payloads; deployment removal is verified by
the selected mod type's ownership manifest and every mapped root. A remaining
conflict-winner filename is allowed. Missing or unsupported ownership evidence
is reported separately from callback completion. Recovery is deliberate, using
the retained before-state and current Vortex state; no terminal operation is
automatically repeated.


Third-party ZIP installation
---------------------------

The 1.2.6 candidate adds a separate [reviewed installation workflow](workflow.md#installing-a-third-party-game-mod)
through `list-mods`, `plan-mod-install`, and `apply-mod-install`. Final-candidate
native qualification is pending. Registered project/package settings identify the
game and intended destination. Original archive bytes, older installations, and
existing profile selections are retained. New installations remain inactive.

The initial scope uses Vortex's stock fallback copy installer. Paths remain as
stored in the ZIP, including wrapper and asset folders. Preview validates entries,
hashes, layout, retained records, and destination before import. Scripted installers,
RAR/7z, generated output, and path transformations require separate qualification.
Exact Nexus game/page/file metadata must match the original archive's MD5 and size.
The imported download and installed record are verified against that identity.

Use a fresh Vortex session with the bridge enabled and at least two existing game
profiles. Potential predecessors must be disabled in the active profile. Native
one-profile updates and replacement/variant choices can modify old installations
or selections, so admission guards those paths. The adapter responds only to an
exact, uniquely identified side-by-side version choice for a reviewed disabled
predecessor. It leaves unexpected prompts for inspection. Installer/dependency
activity invalidates the process-local session until a restart.

Vortex imports a uniquely named, content-addressed copy through `import-downloads`.
It is linked through the ordinary `start-install-download` pipeline with
`allowAutoEnable: false` and `forceInstaller: "fallback"`. A uniquely owned UI
blocker covers installation. The operation retains global automation preferences.
Callbacks, the native installation event, stable idle state, copied output, archive
linkage, profile preservation, and deployment ownership are checked separately.
Installation verification establishes file results; gameplay requires its own test.

Each effect checkpoint retains available download/install IDs. An uncertain
timeout or late callback requires reconciliation against Vortex before a new
operation. Recovery retains partial installations and evidence. Terminal requests
are never automatically repeated or rolled back. An identical existing installation
reports its actual enabled state without changing the selection.
