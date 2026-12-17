Tainted Grail Release Test Plan
==============================

Status: designed 2026-09-12; bounded native smoke tests completed 2026-09-13.
See the [follow-up](#preview-smoke-follow-up) for current preview scope. The
[automated runner](automated-release-tests.md) now exercises the supporting isolated
tests and reports remaining native coverage. This is repository-only acceptance
planning, excluded from the extension ZIP. Design and read-only inspection do not
record a native pass or authorize installation, profile changes or deployment.

Use the existing Test profile as the main test surface. Progress from ordinary
operations to controlled failures, then restore the baseline. Record defects with
their receipts and exact reproduction steps before deciding whether to release.
The owning release gates remain in the [acceptance matrix](test-matrix.md) and
[release checklist](public-release-checklist.md).


Historical execution attempt
----------------------------

On 2026-09-12 (local), the updated 0.1.3 candidate passed the canonical build and
all 106 isolated acceptance tests. Candidate:
`dist/0.1.3-1789263585721/Vortex Development Bridge 0.1.3.zip`, SHA-256
`eb245f1e98988d00910bd95877f7433978a60b75ea4fe5f5b5312f671cf71d6a`.
The retained automated report is
`.codex-temp/release-acceptance/run-MFRfXS/report.json`.

Native execution is blocked before TG-01: the Computer Use helper returned
`native pipe is unavailable` with Windows error 2. No extension install, profile
change, game deployment or native cleanup was attempted. Restore UI access before
capturing full baselines and beginning the native series; the old snapshot alone
cannot establish profile membership, conflict rules or deployment paths.

The read-only preflight at
`.codex-temp/release-acceptance/native-preflight-XEIVWC/report.json` found a fresh
0.1.2 consumer on Test and inspected all 274 request files. One unrelated request,
`7f11a051-f9c2-47e9-a8be-7f09bdf66c2e`, remains pending: Soul and Service 3.8.4 is
staged and waiting for Default/Grailwright to become active. It is absent from Test.
Leave this request intact and account for its possible deployment before any
profile transition. Refresh the full queue again before testing. Existing
Grailwright version evidence was readable by the new guard without modifying it.


Observed starting point
-----------------------

Read-only bridge snapshot observed at `2026-09-13T00:54:50.710Z` (September 12 local):

| Item | Observed value |
| --- | --- |
| Game | `taintedgrailthefallofavalon` |
| Active profile | Test, `1-P9L0nXQ` |
| Other game profiles to protect | Default, `HJliAp9UEzx`; Grailwright, `k8cKjFZe0` |
| Running bridge | 0.1.2 |
| Enabled managed baseline | Battlecry Voice Tuner 1.4.6, build `95169e9317f316b48cf0d2b3` |
| Retained Battlecry variant | 1.4.6, build `75be5d75d536eb40e3a52081`, not enabled |
| No Player Light | 1.3.5, build `38bdfb91730b2818b8fed603`, not enabled |
| Other enabled mods | AvalonExceptions, AvalonOptimized, FoA Mod Manager |
| Recent operation snapshot | No pending/running entries reported; this is not a complete queue audit |

The managed-build snapshot does not distinguish a disabled profile entry from an
absent entry. Inspect actual profile membership before asserting either condition.
Refresh all IDs, selections and paths before execution; these observations are a
starting reference, not permanent defaults.

Initial candidate: `dist/0.1.3-1789260186821/Vortex Development Bridge 0.1.3.zip`,
SHA-256 `f6ba4139a7467c066ac95115f57f3e84c835b1b354eab585c636a20a56e4e8e1`.
Its canonical build and 82 automated tests passed. Record the actual Vortex version
and loaded extension/client versions during acceptance. A later candidate needs its
own hash and affected-case reruns; never change an installed version's payload.


Test environment and evidence
-----------------------------

Before native execution, review the exact candidate installation and the following
targets together. Keep all harness files, prepared fixtures and evidence under
`.codex-temp/release-acceptance/<run-id>/` in this repository.

- Capture the existing extension/registration/queue state, every Tainted Grail
  profile's selections, mod rules and overrides, and hashes of affected staging
  and live paths. Preserve existing receipts and a recoverable extension backup.
- Inspect the complete queue, including requests absent from the recent snapshot.
  Coordinate build producers so unrelated finalization cannot run during a test.
  Do not cancel other projects' requests or rewrite their configuration as cleanup.
- Register a new project such as `vdb-qa-tg-<run-id>` with packages `main`, `extra`
  and `conflict`. Give them unique logical names, no Nexus identities and reviewed
  game-supported mod types. Do not impersonate Grailwright packages.
- Use non-executable text payloads under a unique deployment directory such as
  `BepInEx/plugins/VDB-Acceptance-<run-id>/`. Confirm the resolved destination first;
  fixtures must not overwrite existing DLLs, game assets or user configuration.
  A payload manifest records exact paths, sizes and hashes for each version.
- Use increasing fixture versions for ordinary updates. Reuse a version only for
  identical bytes; use a separate negative case to observe current same-version
  behavior. Do not invent new official Battlecry or No Player Light releases.
- Start with explicit Test-profile scope. For all-profile cases, create two
  temporary profiles, VDB QA Enabled and VDB QA Disabled, and record their IDs.
  Put only QA packages in these profiles; leave QA packages absent from Default
  and Grailwright. Profile switching changes the game's shared live deployment,
  so close the game, capture each transition and return to Test afterward.
- Each case records request/build IDs, page observations, CLI output/exit code,
  complete receipts, selection/rule differences, staging/live hashes and actual
  deployment events. Count deployments from events/logs, not the number of receipts.
  For a no-deployment result, verify both no event and unchanged live bytes.


Execution sequence
------------------

Run TG-01 through TG-04 first. Stop on unexpected profile, rule or file changes;
inspect and recover before continuing. Run the failure cases after the ordinary
update path is proven. Use the bundled client from the candidate, not a source-only
client that could conceal a packaging mismatch.

| Case | Exercise | Required observations | Matrix coverage |
| --- | --- | --- | --- |
| TG-01: candidate and baseline | Install the exact ZIP through Extensions, restart, open its page and inspect bundled-client doctor/status. | Loaded 0.1.3 and matching capabilities; existing registrations/receipts and baseline selections survive. No unrequested game deployment. Record packaged upgrade separately from a fresh install. | VDB-01, 02, 15 |
| TG-02: registration and stage-only | Register the QA project. Stage `main` through the page and CLI, including from a directory with spaces, with no profile argument and with a legacy automatic activation policy. Repeat with QA Enabled active; an inactive-game variant requires a separately reviewed game target. | Exact staged bytes and visible build ID; no profile selection, rule or live-file changes. Active context is unchanged. | VDB-03, 19 |
| TG-03: enabled update and rollback | Explicitly enable/deploy QA main 1.0.0 in Test, then finish 1.0.1 with explicit Test scope. Verify; explicitly restore retained 1.0.0. | One enabled family member, one deployment per update, exact live bytes, later builds retained. All unrelated selections and rules remain unchanged. Both manual and CLI paths reach equivalent results. | VDB-04, 05, 15 |
| TG-04: disabled, absent and version limits | Disable QA main and finish 1.0.2. Submit extra while it is absent. With main 1.0.2 selected, submit 1.0.1; then submit changed bytes under 1.0.2 as a separately recorded negative case. | Disabled selection moves without enabling/deploying; absent stays absent; automatic selection does not downgrade or replace equal-version contents. The updated client must reject changed same-version contents before preparing or submitting a request, including stage-only. Preserve historical variants for rollback. | VDB-19, 21; VDB-26 guard implemented, native acceptance pending |
| TG-05: offline newest intent | Select QA Enabled and close Vortex normally; queue main 1.0.3, 1.0.4 and 1.0.5 for Test, then edit the source folder. Leave queued beyond 30 minutes and reopen with QA Enabled still active. | Snapshot bytes remain frozen; request acceptance is distinct from Vortex staging. Only the latest applicable intent remains eligible, with no expiry. It waits for Test, then deploys once on explicit profile selection. | VDB-17, 20 |
| TG-06: submission order and cancellation | Queue 1.0.7 followed by 1.0.6 before consumption, with a lower selected baseline. Cancel a newer pending intent; test a batch where only main is superseded and extra remains eligible. Submit stage-only alongside an authorized deployment request. | Submission order selects 1.0.6; numeric version sorting is not promised. Cancellation never revives a superseded request. Extra remains eligible. Stage-only does not silently cancel the independent deployment. Already completed effects remain recorded. | VDB-20 |
| TG-07: all-profile behavior | With game closed, set QA main enabled in Test and QA Enabled, disabled in QA Disabled, absent in Default/Grailwright. Submit finish with no profile argument. Switch only the reviewed QA profiles explicitly. Repeat with overlapping all-profile and specific-profile requests. | Active enabled profile deploys once; disabled selection updates without deployment; inactive enabled profile waits then deploys once. No automatic switch or absent-profile enablement. Specific scope supersedes only that profile; completed profiles are not replayed. | VDB-21, 20 |
| TG-08: game and user activity guards | Queue an enabled QA update while the game runs from Vortex, then separately from Steam. Close the game and observe resume. Also disable QA main while its update waits. Exercise game start/profile change during final preflight only with an observable controlled trigger. | No enabled replacement or deployment while running; safe resume afterward; a user's disable is preserved. A race without a controlled trigger remains untested. Unavailable process inspection waits rather than proceeding. | VDB-18, 21 |
| TG-09: conflicts and coordinated packages | Use main/conflict text files at one QA path. Set outgoing and incoming ordering plus a per-file override; upgrade main. Repeat with main/extra replacing together. Include explicit empty target choices and pinned, ambiguous or cyclic rules. | Applicable choices survive without rewriting older owners; recorded file winner matches Vortex. Untransferable rules fail before activation. A valid batch deploys once. Retained rollback choices survive. Intentional differing live bytes are reported as differences, never verified success. | VDB-06, 16 |
| TG-10: validation and legacy expiry | Submit missing/empty/drifting artifacts, an invalid later batch member, changed project config while pending, and a protocol-1 request allowed to expire while Vortex is closed. | No partial batch enqueue or activation after failed preflight. Staged drift and stale config fail clearly. Expired protocol-1 work never deploys; durable finish is tested separately. Use only QA configuration/artifacts. | VDB-07, 08 |
| TG-11: locks and interrupted effects | First use a disposable queue/helper to exercise live, dead and unverifiable owners and interrupted recovery guards. Then qualify recovery notifications and an interrupted QA operation in native Vortex with the game closed and unrelated producers stopped. | Live/unknown owners retained, dead-owner recovery serialized with evidence, busy ticks quiet, successful processing clears stale warnings. A running/uncertain mutation becomes interrupted and is not replayed. Helper-only passes do not establish native acceptance. | VDB-29, 08 |
| TG-12: real layout and game smoke | Verify retained Battlecry baseline staging/live bytes and its actual deployment layout. After QA rollback, start the game with the restored Test selection and inspect loader logs and the known Battlecry behavior. | Baseline identity and bytes match; no new loader errors or unexpected gameplay changes. No Player Light remains in its original state. Text fixtures establish bridge behavior, not DLL/gameplay correctness. | VDB-09; candidate regression evidence for VDB-04/05 |
| TG-13: closeout | Cancel only remaining pending QA work, settle or inspect mutating work, remove QA deployments through Vortex, restore Test and baseline choices, then compare captures. | No QA files deployed, no eligible QA request left to run later, and protected profiles/mods/rules restored. Retain QA builds, receipts and evidence until review; remove temporary profiles only after their work is settled. | Required for a valid test run |

Use separate fixture versions/cases so an earlier downgrade-protection check does
not invalidate a later expected upgrade. Each case must declare its selected
baseline and pending queue before submission. Do not derive success from a global
completed receipt when per-profile or file verification reports a different result.

An interruption test needs an exact stop point and an observed native receipt phase.
Do not manufacture a successful native test by editing receipts or killing a random
Vortex process. If the needed fault trigger is unavailable, record Blocked and add a
bounded test harness task. Inspect partial effects before any explicit recovery;
do not delete locks, roll back the whole live database or replay mutations blindly.


Results and release decision
----------------------------

Use a result record for every case:

```text
Case / candidate version and SHA-256 / timestamp / operator:
Status: Not run | Passed | Failed | Blocked
Game / profile IDs / package IDs / initial selected versions:
Actions and exact commands:
Request IDs / build IDs / receipts / screenshots / logs:
Expected versus actual selection, rules, live hashes and deployment count:
Protected-profile comparison and cleanup result:
Defect, severity, reproduction and required rerun:
```

Treat unintended enablement/deployment, lost retained data, ignored game guards,
uncertain-effect replay or false verification as release blockers. Setup failures,
stalled work and misleading recovery/status messages also need resolution or a
clearly scoped unsupported case before claiming the affected workflow. Cosmetic
issues can be tracked separately if they do not obscure the result.

After each wave, summarize passes, failures, blockers and the smallest corrective
work. Re-run the failed case and affected regressions after a fix; qualify the final
candidate artifact. Never overwrite a historical pass with a new untested claim.

This series can establish Tainted Grail bridge acceptance. It does not establish
Sovereign/Elden Ring layout or disabled-version migration acceptance (VDB-10/22),
fresh-install behavior from an upgrade alone, or the unimplemented guided setup,
retry-key and fixed-version workflows (VDB-23 through VDB-28). Track those separately.
The license decision and final Nexus archive/publication verification also remain
separate release gates. No public release is implied by completing this plan.


Manual retest on 0.1.6 (2026-09-13)
-----------------------------------

The user confirmed that Recent operations is now reachable by scrolling. The
disabled test build `vdb-manual-cmrmjk/main` version 1.0.0 submitted staging-only
verification from the page, but three requests initially stalled behind an old
consumer lock. The displayed deployment differences belonged to older receipts.

The lock recorded PID 32220 at 08:21:57 UTC. Windows had reused that PID for a
different application started at 17:48:09 UTC. After rechecking ownership and
process creation time, the abandoned lock was moved to
`consumer/operation.lock.recovered-pid-reuse-314534e160514b3581c069c5ba859e79`
under the bridge data directory. No process was stopped or receipt removed.
Only the three test verification requests were pending before recovery.

Requests `6e110ab3-ab85-42ed-b034-b5d4bcefc133`,
`d179f229-44f8-4bf4-9349-fb0b7d418cde` and
`8578aba8-f438-45a3-a59e-c8faa37abe9b` then completed with staged files verified,
deployment not checked and one file verified. Fresh status still showed Test
profile `1-P9L0nXQ` and the test build disabled. User confirmation of the new
visible success text remains pending.

The user's follow-up screenshot confirms the new staging-only success text.
Version 0.1.8 adds process creation identity checks, conservative legacy PID-reuse
recovery, prolonged-contention notifications and a stale-results message. Isolated
tests include the real Windows creation-time query with disposable legacy locks.
Native verification of this recovery fix remains pending; the manual recovery
above was performed on 0.1.6 and is not an automated recovery pass for 0.1.8.


Preview Smoke Follow-up
-----------------------

The completed 2026-09-13 native smoke run and normal 0.1.8 ZIP installation are
recorded in [the acceptance matrix](test-matrix.md#native-smoke-evidence-2026-09-13).
The author deferred the broader cases for a development preview; see the current
[release checklist](public-release-checklist.md). Earlier pending statements above
are historical, not a replacement for that scoped record. Native automatic lock
recovery and interrupted-mutation recovery remain unqualified.
