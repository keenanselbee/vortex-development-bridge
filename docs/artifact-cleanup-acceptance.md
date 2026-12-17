Artifact Cleanup Acceptance
===========================

Status: version 1.3.0 qualified, installed, and published, 2026-11-14 UTC.
The initial guarded pass and subsequent user-authorized discard are complete.
The working artifact directory is empty. All required native
gates passed for the exact candidate below; `releaseReady` is true.

Scope
-----

Automatic cleanup reclaims verified staged duplicates created by current work.
Historical cleanup requires exact preview/apply. Explicit unused-intake retirement
also checks terminal direct and indirect references, all profiles, registered mods,
staging paths, and complete deployment ownership. Payloads with unresolved recovery
remain held. Version history, installed rollback stages, downloads, release archives,
source folders, and repository-side prepared outputs are outside deletion scope.


User-authorized remaining-intake discard
---------------------------------------

After the initial pass below, the user confirmed that all mods were working or
easily rebuildable and explicitly requested clearing all remaining intake. This
changed the retention decision for the 115 held copies; it did not change VDB's
automatic cleanup policy or rewrite the historical operation results.

On 2026-11-14 UTC, a one-time maintenance selection verified the same 115 original
directories, 9,913 files, and 55,419,874,948 bytes (51.614 GiB), with no links or
hardlinked files. No operations were queued or running. Deletion held VDB's
consumer, prepare, and submit locks, rechecked every selected member identity,
and removed only exact intake members. Installed stages, profile entries,
sources, downloads, and release/version history were outside the selection.

All 115 removals completed, leaving zero artifact entries. All 2,289 current
metadata files retained their hashes. Fresh post-cleanup status preserved the
active game/profile, profiles, games, active mods, managed builds, and projects.
C: had 271,474,434,048 available bytes (252.830 GiB). Across both passes, all 466
original artifacts / 221,805,477,743 bytes (206.572 GiB) were removed.

Old operations retain their original history, but their discarded intake is no
longer available for retry; rebuild and resubmit if that payload is needed again.
No shipped source, installed extension payload, or Nexus release changed.
Local-only exact selection, removal journal, and post-cleanup verification are in
`.codex-temp/discard-intake-20261114-0956`. They are retained as compact evidence
of the user-directed disposal, not payload backups. Do not replay the deletion
script; its apply journal deliberately stops a second invocation.

The following initial-pass figures and holds are historical evidence of the
earlier conservative selection, not the current cache contents.

Qualification
-------------

The canonical `tools/Build-Extension.ps1` source/build/test gate passed all 457
tests for `dist/1.3.0-1794646285337/Vortex Development Bridge 1.3.0.zip`.
The 27-member, 201,677-byte archive has SHA-256
`24c8d6136468bf8b18efaa5cac25dbd514ae5465e7eaf00487153ab4bf433acb`.
Artifact inspection and the offline publication plan also passed. Focused tests
cover artifact identity, interrupted removal, recreated directories, preparation
publication, deferred Finish, legacy protocol handling, rollback, and historical
identity reconstruction. Local-only canonical log:
`.codex-temp/artifact-cleanup-20261114-2a8c3881faf441dfb29751d9232e9c94/build-final.log`.

The exact candidate passed the isolated artifact cleanup sequence. It demonstrated
automatic reclamation, real hardlink deployment, deferred Finish across normal
restart, retained-stage rollback, native Windows lock contention and explicit
recovery, and cancelled never-staged intake retirement. The native file lock blocked
the directory rename; partial file removal is covered by automated fault tests,
not claimed as a native partial-unlink observation. Local-only native receipt:
`.codex-temp/extension-native-d3fcd9c3-85b0-42e9-b519-329d4975d997/artifact-cleanup-native-acceptance.json`.
The isolated host closed normally and its game, staging, and prepared inputs were
removed. The exact candidate also passed the isolated utility-extension lifecycle,
mod-disable, and mod-install regression suites; all three hosts closed normally.
Local-only receipts are respectively:

- `.codex-temp/extension-native-ad926ad0-c9bb-4af3-af10-da322d6a96bf/native-acceptance.json`
- `.codex-temp/extension-native-3e2d6b05-2dc8-4644-be2b-5e145f11fdfc/mod-disable-native-acceptance.json`
- `.codex-temp/extension-native-5738745a-b55c-4f9d-985d-61e2b0151068/mod-install-native-acceptance.json`

The first native attempt stopped after restart because Vortex omitted an empty
profile feature map on persistence. The runner now normalizes only that empty-map
representation while retaining comparisons of actual feature choices, memberships,
and mod records; all eight runner unit checks passed. The package was unchanged.
The classified failed run remains local-only under
`.codex-temp/extension-native-86be3e35-ca1a-4a63-9ed9-962da81170f3`.

Run native suites sequentially with all Vortex processes closed:

```powershell
node tools/artifact-cleanup-native-acceptance.js --run --vortex "G:/Modding/Vortex/Vortex.exe"
node tools/extension-native-acceptance.js --run --vortex "G:/Modding/Vortex/Vortex.exe"
node tools/mod-disable-native-acceptance.js --run --vortex "G:/Modding/Vortex/Vortex.exe"
node tools/mod-install-native-acceptance.js --run --vortex "G:/Modding/Vortex/Vortex.exe"
```

Require exact packaged extension/client evidence for automatic reclamation,
restart and deferred resume, actual hardlink deployment and rollback, interrupted
cleanup and explicit recovery, and manual unused-intake retirement. Retain compact
receipts and source/runner identities. Successful disposable fixtures are removed
only after normal isolated-instance shutdown; failed inputs remain for diagnosis.

Historical Inventory
--------------------

The initial live inventory contained 466 artifact directories, totaling
221,805,477,743 logical bytes. A status snapshot from 2026-11-14T08:22:35.550Z
identified 143 registered stages, 279 build records without registered stages,
and 44 artifacts without build records. All 466 have direct request manifests.

Metadata inspection found 258 no-stage builds with terminal references and
42 superseded/cancelled artifacts reconstructable from request manifests. Their
combined 153,426,473,818 manifest bytes are candidates for further inspection,
not a deletion approval or a reclaimed-space result. Historical configuration
identities can be corroborated by retained durable builds for the same project
and configuration hash. Eighteen artifacts have direct failed/interrupted work;
five additional no-stage builds are named as previous selections in unresolved
deployment receipts. Native ownership, filesystem identities, current references,
and exact payload hashes must still be rechecked before any removal.

Live Rollout
------------

The qualified extension and matching bundled client are installed in the existing
working extension directory. The prior extension copy is retained for rollback.
Fresh working status reports 1.3.0 and the cleanup capability. A one-artifact smoke
removed 17,246 intake bytes while retaining its registered stage; all 2,091 original
metadata files retained their hashes. The immutable task inventory and request
receipts are local-only under
`.codex-temp/artifact-cleanup-20261114-2a8c3881faf441dfb29751d9232e9c94`.

The existing Nexus main file is now 1.3.0. Independent download comparison matched
all 27 members, and live version, main/primary identity, changelog, and authored
descriptions were verified. See [publication evidence](nexus-release-1.3.0.md).

Five task-created native runs retained 69.128 MiB after their fixture workflows.
After confirming their hosts were closed, 59.840 MiB of exact renderer/catalog
cache paths was removed. The remaining 9.287 MiB preserves receipts, state, logs,
rollback, and classified failure/recovery inputs. Local-only selections and results
are `native-cache-selection.json` and `native-cache-cleanup.json` in the task
directory above. Reproduction uses the four native commands documented here;
retain their compact state/evidence while this release and its recovery cases
remain relevant. Published/reserved release payloads and extension rollback copies
remain protected.

All 466 original artifacts were reviewed in 50 exact previews. The 49 previews
with eligible members were applied through the installed packaged client, in
small sequential batches. The pass removed 351 artifacts containing
166,385,602,795 logical bytes (154.959 GiB), or 75.014% of the original payload.
The remaining 115 artifacts contain 55,419,874,948 manifest bytes (51.614 GiB).
An independent final filesystem size scan matched that byte total across 9,913
files and found no links; its local-only receipt is `remaining-filesystem.json`.
The 99-100% aspiration was not reached: these remaining references do not establish
that their payloads are disposable.

At the final observation, C: had 216,316,104,704 available bytes (201.460 GiB),
up 165,280,538,624 bytes (153.929 GiB) from the pre-cleanup snapshot. Volume free
space includes unrelated system activity and is reported separately from the
exact logical bytes removed by cleanup receipts.

All 2,091 original metadata files retained their hashes. Recorded active game,
active profile, profiles, games, active mods, managed builds, and projects matched
the baseline; mod arrays were compared by identity because restart changed their
enumeration order. There are no removals without receipts, recreated selections,
extra artifact directories, unresolved task submissions, or incomplete cleanup
journals. Every remaining artifact has a specific hold. No project source,
installed stage, or working-game deployment was changed by this cleanup.

| Hold | Artifacts | GiB | Condition for a later removal |
| --- | ---: | ---: | --- |
| Profile still retains the build | 55 | 39.209 | Reconcile the exact retained profile identity through supported Vortex actions, or establish a verified retained stage, then preview again |
| Failed or interrupted direct operation | 29 | 7.414 | Resolve the recorded partial/recovery state and establish that intake is no longer needed |
| Vortex mod/staging identity still claimed | 3 | 2.404 | Reconcile the registration and staging counterpart; a missing or unverified counterpart cannot justify deleting intake |
| Indirect recovery reference | 8 | 2.140 | Resolve the operation that retains this build as an earlier selection |
| Expired operation with recovery history | 20 | 0.448 | Review its started work and recovery history; expiry alone is insufficient |

Two inspected profile holds are old disabled Sovereign entries without current
registered stages. They illustrate stale history, not proof that all 55 are safe
to remove. Their intake may be the only retained version payload. No profile
entries were cleared and no failed operations were relabelled to force eligibility.
Exact build IDs, original directory identities, hold reasons, and request IDs are
in local-only `backlog-report.json`; each preview/apply receipt is retained beside
it. Reproduce the read-only final reconciliation with `node <task>/report.js`.

Two supervised submissions were rejected before enqueue while a long batch held
the submission lock or its status aged. Their absence from the queue was verified
before submitting again. The task driver now waits for fresh status and retries
only those explicit pre-enqueue rejections; no accepted or uncertain request was
replayed. This did not change the qualified package.

The task evidence is approximately 18 MiB; live cleanup journals are approximately
14.5 MiB. They preserve the exact deletion identities and results without retaining
payload copies. Future successful staging uses automatic cleanup. Unresolved
historical references remain subject to explicit review.
No commit or push is part of this work.
