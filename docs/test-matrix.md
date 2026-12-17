Manual Acceptance
=================

Record observed outcomes only. Fake API tests do not satisfy these checks.

For utility-extension lifecycle work, see [extension acceptance](extension-acceptance.md).
Its 184 automated checks and eleven isolated native scenarios passed on Vortex
2.9.0 with candidate 1.1.4. Final-candidate qualification remains a publication gate.

VDB-12 through VDB-14 are historical migration evidence. Their tooling is now
retired; preserve the observations and follow the [retirement record](migration-retirement.md).
VDB-11 is verified after publication. For the development preview, broader native
checks are explicitly deferred under the [release checklist](public-release-checklist.md).
Partial passes qualify only the observations stated, not every variant in a row.

| ID | Check | Status |
| --- | --- | --- |
| VDB-33 | Preview and apply a retained package type change; preserve disabled/absent profile history, payloads, unrelated mods, and old receipts; reject deployed claims, stale plans, and host-gate failures without replay | Partial native pass 2026-11-01: installed 1.2.1 on Vortex 2.9.1 previewed and changed two disabled retained Sovereign records from default to eldenring-me3-game through Vortex actions. Profiles, all 92 existing managed records, retained payloads and unrelated active mods were preserved. A separate explicit deploy of immutable Sovereign 3.2.0 verified all 109 live files and manifest ownership. Native rejection variants remain deferred; automated regressions cover them. |
| VDB-32 | With disposable malformed queue entries, submit valid finish/stage work and inspect retained diagnostics; verify existing version conflicts and damaged ledger/build failures still hold | Deferred native malformed-queue acceptance for the preview; isolated regression coverage passes. |
| VDB-31 | With many retained builds, scroll to Recent operations; verify disabled builds show staged verification and enabled builds still report live differences; see the latest result above the list | Passed 2026-09-13 across 0.1.6/0.1.8: user reached Recent operations by scrolling and confirmed staged-only success text; enabled conflict loser verification reported live differences. See the native evidence below. |
| VDB-30 | Upgrade with a cached empty or incomplete Nexus metadata result and an unexpired pending promotion; verify fresh lookup, direct Nexus MD5 fallback, thirty-second retry spacing, exact archive linkage, no duplicate import and no profile/deployment changes | Deferred current native promotion fallback acceptance; historical 0.1.4 cache-bypass/cooldown observation and automated identity/cache tests remain separate evidence. |
| VDB-29 | With disposable requests, exit a lock owner, restart Vortex and observe automatic recovery with retained evidence; preserve live/unverifiable owners and interrupted recovery guards, clear warnings only after successful processing, and never replay an uncertain mutation | Deferred native automatic recovery; subprocess/Windows creation-time and notification tests pass. Manual lock recovery on 0.1.6 is not an automatic recovery pass for 0.1.8. |
| VDB-23 | Connect a fresh project through the guided UI, review output paths, save/register, reopen and finish without hand-editing JSON or typing internal IDs | Planned; implement the developer/agent workflow first |
| VDB-24 | Run the generated hook and non-interactive CLI from a separate working directory; compare its scope, immutable build and effects with the equivalent manual action | Planned; implement the developer/agent workflow first |
| VDB-25 | Finish with Vortex closed, lose the submitting process's response, retry with the same key and verify one original request resumes when Vortex opens | Planned; implement the developer/agent workflow first |
| VDB-26 | Submit identical and changed contents under one version from page/CLI; verify reuse or clear rejection, retained historical variants and no duplicate profile effects | Partial pass 2026-09-13: page identical reuse, CLI changed-content rejection before submission and retained rollback observed. Changed-content rejection from the page and exhaustive historical variants deferred. |
| VDB-27 | Exercise mixed enabled/disabled/absent/inactive profiles, stage-only, specific scope, cancellation and interrupted mutation; verify UI/JSON outcomes and offered recovery actions agree | Planned; implement the developer/agent workflow first |
| VDB-28 | Upgrade the installed extension/client with a pending request and remembered project settings; verify the stable entry point, compatibility diagnostics and retained receipts | Planned; implement the developer/agent workflow first |
| VDB-21 | Finish across enabled, disabled, absent and inactive profiles; verify disabled version display updates with no activation/deployment, absent profiles stay unchanged, and each enabled profile deploys once when active | Partial pass 2026-09-13: all-profile update kept Test disabled with the new version displayed and skipped an absent package in Grailwright; a separate enabled target waited on an inactive profile and resumed after user activation. Simultaneous mixed all-profile deployment deferred. |
| VDB-22 | Upgrade a disabled Sovereign development build to 1.0.1, retain disabled state and prior installed bytes, then explicitly enable the new build and verify native version grouping and conflict choices | Deferred Sovereign native acceptance; automated fixtures are not layout qualification. |
| VDB-17 | Finish while Vortex is closed beyond 30 minutes; reopen on another profile, observe waiting, then select the target profile and verify exactly one update | Partial pass 2026-09-13: short offline restart and separate inactive-profile waiting/resume passed. Combined other-profile restart after more than 30 minutes deferred. |
| VDB-18 | Finish while the game runs from Vortex and separately from Steam; verify no profile changes until the game closes and verify installed bytes afterward | Partial pass 2026-09-13: with the actual game process running, staging completed but activation/deployment waited; closing the game resumed the same request and live bytes matched. Launch-route comparison and preflight race deferred. |
| VDB-19 | Use page and CLI stage-only with a legacy automatic activation policy, no active target profile, and multiple packages; verify no enabled or deployed changes | Partial pass 2026-09-13: ordinary page and CLI stage-only retained files without changing selections/deployment, including an enabled older build. Legacy automatic-policy, inactive-game and batch variants deferred. |
| VDB-20 | Queue several versions while Vortex is closed, including out-of-order version submissions and overlapping all-profile/specific-profile scopes; verify submission-order supersession separately from downgrade protection, cancel pending work, retain non-overlapping batch members, disabled selections and old stages, and inspect interrupted activation without replay | Partial pass 2026-09-13: two ascending offline updates superseded the first without staging it; latest completed after restart. Offline cancellation survived restart with no deployment. Out-of-order, overlapping batch scopes and interrupted activation deferred. |
| VDB-01 | Install ZIP using Vortex Extensions; restart and open Development Bridge | Passed 2026-09-13 local time (2026-09-14 UTC): normal Extensions ZIP installation of 0.1.8, Enabled version screenshot and fresh runtime status; original payload fields and files matched. Final 1.0.0 installation not yet observed. |
| VDB-02 | Upgrade an installed bridge while preserving project registrations and receipts | Passed 2026-09-10: the backed-up development update retained Grailwright registration plus failed and completed stage receipts. |
| VDB-03 | Register a disposable project and stage without changing enabled mods | Passed 2026-09-13: disposable registration and stage-only retained verified files without changing the enabled set or deploying. |
| VDB-04 | Activate/deploy a build in a disposable profile; verify destination bytes | Passed 2026-09-10: Battlecry Voice Tuner 1.4.6 deployed in the Test profile and all 82 staged/live files verified exactly. |
| VDB-05 | Stage another build, including a same-version variant, and restore the retained prior build | Passed 2026-09-10: an 83-file same-version workflow variant deployed and verified, rollback restored the retained 82-file build, removed the marker, and changed no unrelated enabled mod. |
| VDB-06 | Observe conflicts and distinguish deployment completion from matching live bytes | Passed 2026-09-13: two enabled overlapping test mods, user-selected ordering, live winner bytes checked; loser verification correctly reported deployed differences despite completed processing. |
| VDB-16 | In disposable profiles, stage an untouched upgrade and inherit ordering stored on either mod plus per-file overrides; verify actual winners, preserve another profile using the old version, retain explicit empty choices on rollback, switch main/textures together, and reject pinned/ambiguous/cyclic rules or interrupted inheritance before activation | Partial pass 2026-09-13: conflict winner upgrade inherited its outgoing after rule and updated the actual live winner while preserving unrelated enabled mods. Incoming/per-file rules, cycles, pinned ambiguity, main/textures and interruption cases deferred. |
| VDB-07 | Expire a queued request while Vortex is closed; confirm no later deployment | Deferred native expiry acceptance for the development preview. |
| VDB-08 | Interrupt an operation; inspect receipt and recover without duplicate effects | Deferred native interruption/recovery acceptance for the development preview; cancellation is not a substitute. |
| VDB-09 | Qualify Grailwright's actual BepInEx mod type and prepared layout | Passed 2026-09-10: Battlecry Voice Tuner 1.4.6 staged 82 files with exact recorded hashes and default BepInEx layout. |
| VDB-10 | Qualify Sovereign's main and separate texture package layouts | Deferred Sovereign main/textures layout qualification; examples do not establish native support. |
| VDB-11 | Publish approved extension ZIP, verify Nexus metadata and catalog listing | Pending publication: verify the actual download, Nexus metadata and catalog visibility separately. |
| VDB-12 | Disable old Grailwright consumer and migrate without duplicate processing | Passed 2026-09-10: the legacy extension was moved to a recoverable backup, its queue was preserved, and no legacy activity appeared after restart. |
| VDB-13 | Reconcile Battlecry's retained VDB builds to the canonical logical filename in the disposable Test profile, confirm 1.4.5 and both 1.4.6 variants share one Vortex group, then switch away from and back to the baseline without enabling two versions or changing unrelated mods | Passed 2026-09-10: both VDB 1.4.6 variants were reconciled to `Battlecry Voice Tuner`, matching the retained legacy family; the marker variant deployed and verified, rollback restored baseline build `95169e9317f316b48cf0d2b3`, exactly one variant remained enabled, and the three unrelated enabled mods were unchanged. |
| VDB-14 | Migrate only exact receipt-backed legacy Nexus stages, retain every version, prove idempotence, and reject an inactive-profile deployment without side effects | Passed 2026-09-11: 21 candidates passed full archive/staging preflight; 20 were migrated and the previously migrated Soul and Service 3.7.3 was skipped. A second 21-candidate dry run reported every record `already-migrated` with zero layout differences. Request `8a54e77f-acb6-4732-bda7-93a1084d96d6` rejected inactive profile `k8cKjFZe0` before execution; Test profile `1-P9L0nXQ`, its enabled set, Battlecry baseline/marker state, five completed deployments, all retained stages, and 44 excluded ambiguous records were unchanged. |
| VDB-15 | Upgrade to the cleaned extension ZIP, retain registrations and historical receipts, distinguish same-version builds by their visible IDs, and stage/deploy/verify/rollback in the disposable Test profile without changing unrelated mods | Partial pass 2026-09-13: normal 0.1.8 ZIP installation retained registrations and receipts; stage/deploy/verify/rollback smoke tests preserved unrelated mods. Historical same-version grouping evidence remains VDB-05/13; final 1.0.0 install is pending. |


Native Smoke Evidence, 2026-09-13
--------------------------------

Tests used harmless text files with Vortex 2.6.3 and Tainted Grail game support
1.4.0 on Windows. The active Test profile retained its four original enabled mods.
The author operated Vortex; status/receipts and actual destination bytes supplied
the remaining evidence. Versions below are disposable mod versions, not bridge
release numbers. Historical passes above remain valid only for their stated runs.

Local evidence is retained under `.codex-temp/manual-test-cMrmJk/` and excluded
from the release archive. Representative receipt IDs make observations traceable:

| Observation | Receipt or local evidence |
| --- | --- |
| Initial stage-only | `a0413bb3-a810-4869-906d-e7567b26be5b` |
| Enabled 1.0.1 update; retained 1.0.0 rollback | `13bd631e-e5e6-4a2b-9b99-b4266b34c597`; `25a3ee72-c3a7-44c1-8cbf-c9c37f14031d` |
| Disabled 1.0.1 selection; all-profile disabled/absent | `74ac6e58-d6ae-43e2-99d3-63c5852ed5ac`; `f61dd54e-0896-432a-960f-6613726c662b` |
| Offline 1.0.2 superseded; 1.0.3 completed | `801dd194-69bf-44bb-b164-6f55bf1bdf7a`; `7399edd4-e2a4-4cb4-b3b5-f42c6b8fa730` |
| Game-running wait and automatic resume, 1.0.4 | `ce161ab6-23cc-4dda-bd6d-5946edba905d` |
| Cancellation survived restart, 1.0.5 | `9d4074f2-f483-450c-a547-a1e1582e4bda` |
| Inactive target waited, then resumed, 1.0.6 | `61c73c78-d672-4a64-90d0-9b52d2b4cd16` |
| Changed-content rejection, then stage-only 1.0.7 | `version-conflict-evidence.json`; `8d97f52a-7571-4637-9551-ee6e5473209b` |
| Conflict loser differences; winner upgrade/rule inheritance | `1f4bbcc6-9511-4260-ace7-4f17d6dd9a77`; `4313ff09-96f3-408f-82b7-4e636fca9385` |
| Cleanup and normal ZIP installation | `cleanup-evidence.json`; `zip-install-followup-evidence.json` |

The tested default Tainted Grail type deploys relative to `BepInEx/plugins`.
The initial test contained an extra BepInEx prefix; the corrected 1.0.1 layout
deployed at the intended path and removed the old nested test file. Both test
paths were absent after cleanup. This supplements VDB-09 rather than claiming
every BepInEx mod type has the same destination.

Installed 0.1.8 archive SHA-256:

`a1014f277135d9cc6fb4f876ac1602789812c0222857d24c106da5043f3cef2e`

All 22 non-metadata files matched the bundle. Original info.json fields matched;
Vortex added its path/bundled fields. Registrations and receipts survived; the
user screenshot showed the extension Enabled at 0.1.8. Version 1.0.0 is a new
licensing/documentation candidate and has no native installation observation yet.


Explicit game-mod disable acceptance
------------------------------------

Version 1.2.5 adds reviewed, profile-specific disablement. Automated evidence and
native acceptance are separate; the exact final-candidate receipt and observed
results belong in the repository's release record.

| Case | Required evidence |
| --- | --- |
| Preview and apply | Exact target/name/version/profile/deployment choice; no preview mutation |
| Disable-only | Selected mod disabled; deployed bytes retained; other profile and mod unchanged |
| Disable and deploy | Selected installation's ownership removed; unrelated deployed content retained |
| Already disabled | Explicit deployment can clear old ownership without enabling or rewriting selection |
| Stale target | Changed identity/profile/configuration/payload/ownership rejected |
| Failure and interruption | Before-state and attempted effects retained; terminal request not replayed |
| Dependency boundaries | Third-party targets accepted; registered context required; Finish behavior unchanged |
| UI and CLI | Reviewed plan required; changed input clears preview; verification-pending is distinct |


Inactive archive installation acceptance
---------------------------------------

The 1.2.6 candidate adds separate local ZIP installation through Vortex's stock
copy installer. Native results are recorded against the exact archive in the
versioned release record; the following requirements are not themselves passes.
Use `tools/mod-install-native-acceptance.js --run --vortex <absolute Vortex.exe>`
only with all Vortex processes closed. The runner creates its own isolated game,
profiles, downloads, and staging directories and retains its evidence.

| Case | Required evidence |
| --- | --- |
| Flat and nested ZIPs | Exact payload paths and bytes; originals retained |
| Existing versions | Native current-profile choice; old files and both profiles retained |
| Automatic settings | Install, enable, and deploy settings on; no activation, deployment, or dependencies |
| Identity | Verified download linkage and metadata; repeat verifies without reinstallation |
| Unsafe or stale input | Refusal before native effects |
| Cancellation and late completion | Retained IDs, terminal receipt unchanged, no replay |
| Session boundary | External installation blocks later bridge installation until restart |
| UI and CLI | Actual renderer panel and bundled client paths |

Fixture Nexus metadata is synthetic and cannot establish official Nexus identity.
Working-game receipts must establish that separately. Forced process crashes,
third-party installer extensions, and gameplay compatibility are not qualified by
these cases. Unsupported installers remain outside the copy-only admission scope.
