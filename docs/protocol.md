Bridge Protocol
===============

Protocol versions 1, 2 and 3 use a per-user filesystem queue under
`%APPDATA%/Vortex/vortex-development-bridge`, or an explicit client override.
Only the extension consumes requests. Projects are registered explicitly by the
local client; possession of access to the same OS account is the trust boundary.
This is not a sandbox against other processes running as that user.

Project configurations are identified by a content fingerprint. Changes invalidate
older requests. Operations name project/package identities and carry a UUID,
creation time and, for protocol 1, expiry. Protocol-1 maximum lifetime is 24 hours;
default is 30 minutes.
Supported operations are stage, deploy, deploy-batch, rollback, verify, promote,
and reconcile. Requests never contain shell commands. A receipt distinguishes
pending, running, completed, failed,
expired and interrupted work. An interrupted mutating operation requires review;
it must not be replayed automatically.

Protocol 3 `finish` carries 1-100 immutable builds, `stageOnly`, a `profileScope`
of `all`, `profile`, or `stage-only`, and a profile ID only for explicit scope.
The `profile-finish-v3` capability gates new submissions. All-profile membership
is captured at first consumption; receipts retain per-profile outcomes and completed
profiles are not replayed while another waits. Disabled selections transfer through
supported profile actions without activation or deployment. Overlapping all/specific
scope generations supersede only the affected package/profile work.

Retained protocol 2 adds only `finish`, carrying 1-100 immutable prepared build manifests,
an explicit `stageOnly` Boolean and a required target profile for deployment.
These intents have no time-based expiry. The client snapshots every artifact before
publishing the request. An atomic generation index under `intents/latest.json`
identifies the newest request per project/package/profile, or per package for
stage-only requests. Overlapping older pending selections are superseded while
non-overlapping selections in their batches remain eligible. Cancellation is
serialized with the consumer and never revives a superseded request.

The client and extension advertise `durable-finish-v2`. A fresh status from an older
consumer prevents submission; protocol-1 consumers reject protocol-2 requests
rather than interpreting them as permission to deploy. Upgrade both components
before using finish, including when Vortex is currently offline.

Finish can return to pending after completed staging while the target game/profile
is inactive, the game or a Vortex tool is running, or process inspection is
unavailable. The staged checkpoint and waiting reason remain visible. The
`deploymentStarted` journal boundary precedes any conflict inheritance or profile
effects. Any later error, timeout or interruption is terminal and needs inspection.
History retains the most recent 200 transitions; the current checkpoint persists.
See [finalization](finalization.md) for cancellation and recovery.

Completed builds remain addressable after a project metadata change when their
project, package, game, Vortex-owned stage, deployment type, and complete file
inventory still match. The current registered configuration remains authoritative
for grouping, activation, and publication. This permits metadata-only migrations
without discarding immutable rollback builds; it does not revive stale queued
requests or relax staged-byte verification.

The `artifact-cleanup-v1` capability adds `plan-artifact-cleanup` and
`apply-artifact-cleanup`. A preview selects exact `buildIds` and optionally
`discardUnused`; apply binds its completed `planId` and `planHash`. Both use the
registered project context. Preparation holds `prepare` through request publication
under `submit`. Cleanup owns `consumer -> prepare -> submit`; producers never take
`consumer`. Older uncoordinated producers must be stopped for manual retirement.

Successful staging records a cleanup ticket only after publishing the durable
build. Automatic cleanup processes one ticket or unfinished retirement per tick;
historical artifacts without tickets require explicit review. Stage resumption
validates the complete selection, durable record, Vortex identity, and staged bytes
before relying on that retained copy. Cleanup failures cannot change deployment
receipts. Version reservations and immutable operation histories are retained.

Cleanup previews bind source member identities/hashes and a retained-stage or
unused-intake proof. A journal precedes renaming the exact intake into a unique
retiring folder. Only verified members of that folder can be unlinked; symlinks,
artifact hardlinks, unexpected members, or changed identities stop removal.
Restart recovery accepts only unchanged remaining members and rechecks dependencies.
Held runs require a fresh preview; a recreated canonical build folder is separate
from the old retirement. Legitimate hardlinks in retained Vortex staging are not
cleanup targets. Unused intake additionally requires terminal references and verified
absence from every profile, registered mod, staging path, and deployment manifest.

Stage and activation reject a configured type that differs from any matching
installed VDB or canonical Nexus/legacy package. This includes disabled versions
and versions absent from the current profile: either may retain deployment claims.
Equal destination folders do not merge Vortex's per-type ownership. Normal staging
and activation never retype or purge those records. Use the explicit
`plan-mod-type` / `apply-mod-type` operations below, or reconcile them in Vortex;
retained versions must use the agreed type as well.

The `mod-type-change-v1` capability adds two protocol-1 operations, separate from
Finish. `plan-mod-type` inspects all matching installed versions and returns a
preview receipt. `apply-mod-type` names its exact `planId` and `planHash` (the
fingerprint of the completed preview result). Both require a fresh capable
consumer. The target is the registered package's `modType`; there is no arbitrary
action or database-write payload. Apply rechecks configuration, instance, mods,
profiles, paths, deployment manifests, and retained build bytes before mutation.
It uses the same supported action and action checks as Vortex's Mod Type field.
Only VDB-owned, receipt-backed, disabled-everywhere builds with no deployment
claims and the same merged destination are admitted. Other cases require Vortex
reconciliation. Partial failure is terminal and records the last attempted and
confirmed IDs; a retry needs inspection and a new preview. No profiles are
enabled, no payloads are moved, and no purge or deployment is requested.

New stage records carry `vdbConflictInheritance: pending`. First activation records
the inheritance plan, marks all affected targets `applying`, applies supported
Vortex actions, verifies retained values, and marks targets `initialized`. Existing
stages without this marker keep their settings. An explicit rules/overrides list
(even empty), or a target entry in any game profile, also preserves existing choices.
An `applying` marker blocks further activation until the interrupted operation is
reviewed; failed requests never replay partial rule writes. The receipt's
`conflictInheritance` entries identify source, target, disposition, inherited rules,
file overrides and omitted paths. See [conflict inheritance](vortex-operations.md#conflict-inheritance).

Protocol-1 promotion pre-effect conditions may return to `pending`: a missing exact build,
an inactive target game, or an exact Nexus metadata lookup that has not appeared yet.
They are retried within the original expiry window. Errors after a potentially
mutating Vortex operation starts remain terminal.

Nexus metadata attempts explicitly bypass Vortex's in-memory lookup cache, which
can retain empty results after a release becomes available. If its persistent
database still returns incomplete records, the optional Vortex Nexus connection
queries the release's MD5 and requires matching domain, mod, file, hash and byte
size. No credential is copied into bridge state. Failed lookups record a bounded
`metadataLookup.nexusLookup` result without upstream exception text. A lookup without
the exact identity records `metadataLookup` (cache bypass, check time, expected
identity and observed candidates) and `retryDelayMs: 30000`. The consumer honors
`retryAfter` for these promotion attempts, including after restart; request expiry
still takes precedence. Existing queued promotion requests need no format change.

Prepared directories contain the final staging layout, not an arbitrary installer
archive. Explicit modType selects the installed game's deployment type. The bridge
does not infer installers from filenames. File manifests preserve paths, sizes and
SHA-256 hashes. The bridge rejects links, traversal and case collisions.

The one-time Grailwright publication migration is retired. Completed receipts remain
readable; unprocessed retired requests fail without Vortex changes. See the
[migration retirement record](migration-retirement.md).


Explicit mod disablement (1.2.5)
--------------------------------

Capability mod-disable-v1 uses registered project/package context and protocol-1
requests. The plan-mod-disable payload accepts only modId, profileId, and deploy:
exact nonempty IDs and a Boolean deployment choice. The apply-mod-disable payload
accepts only planId and planHash for a completed preview in the same project/package.
Plans bind configuration, Vortex instance, active profile, installed record and
payload, other profiles, deployment paths, and ownership manifests.

The operation never changes normal Finish behavior or adopts the selected
third-party mod into the registered package. Application journals prior state,
disable attempts, observed disabled state, and deployment attempts. Terminal
failures and verification-pending results are not automatically replayed.
Disabled state is independent of deployment status. Ownership verification can
return pending-verification with CLI exit 3 after a successful Vortex deployment
callback; it does not claim file removal. Existing request IDs retain their
terminal receipt, including after interrupted processing.


Third-party archive installation (1.2.6)
--------------------------------------

Capability `mod-install-v1` adds the protocol-1 operations `list-mods`,
`plan-mod-install`, and `apply-mod-install`. Each names a registered project and
package for game/deployment context. Imported mods keep their upstream identity
and remain separate from authored build ownership and Finish version reservations.
Native qualification is recorded separately against the exact release artifact.

`list-mods` takes an exact active `profileId` and returns installed and retained
records, including disabled selections, archive IDs, Nexus attributes, rules,
and overrides. `plan-mod-install` accepts an absolute local ZIP `archivePath`,
the exact active `profileId`, optional lowercase `expectedSha256`, and optional
`nexus`. A non-null `nexus` contains only string `gameDomain`, `gameScopedModId`,
and `gameScopedFileId` values. Omitted/null Nexus identity selects local provenance.
Unknown fields, arbitrary installer choices, commands, and deployment options are
rejected. `apply-mod-install` accepts only the exact completed `planId` and
`planHash` in the same project/package context.

The preview binds configuration, instance, active profile, process-local installer
session, original archive identity and bytes, exact verified Nexus metadata when
requested, copy mapping, destination, predecessor records and payloads, profile
selections, and deployment ownership evidence. At least two existing game profiles
are required. Potential predecessors must be disabled in the active profile.
Other profiles retain their complete selections. Original archive paths are
preserved in the stock copy mapping.

Apply imports a content-addressed copy using `vdb-import-<sha256>.zip`, verifies
the returned download identity and bytes, and invokes Vortex's stock fallback
installer with automatic activation disabled. Identical canonical downloads may
be reused after game, hash, size, and filesystem checks. Exact metadata keeps the
original upstream archive name separately from the local import basename.
Existing archive filenames and older installations are preserved.

The early session guard detects other installer/dependency work and invalidates
subsequent admission until Vortex restarts. Its async hook is observational;
Vortex's event implementation reports rejected listeners without vetoing a host
installation. A uniquely owned Vortex UI blocker covers the bridge's installation
effect. Only a uniquely identified, unchanged native version-choice dialog can
receive the reviewed side-by-side action with `remember: false`. Other prompts
require inspection. Global automation preferences remain unchanged.

Receipts journal import/install attempts and returned IDs before verification.
Completion requires the exact installed record, archive link, expected destination,
copy-mapped bytes, inactive target, preserved prior records/profiles/payloads, and
unchanged deployment evidence. Nexus-associated output must retain the verified
page/file/version attributes. Callback success precedes downstream native events,
so the adapter also observes installation completion and waits for stable idle
state. Existing matching installations report their actual selection state.

Timeout, cancellation, interruption, unexpected prompts, or partial failure retain
the last known IDs and effect checkpoints. Terminal receipts remain immutable
under late callbacks. Recovery requires inspection and a new explicit operation;
automatic replay, uninstall, and rollback are excluded. Installation verification
and gameplay acceptance are separate outcomes.
