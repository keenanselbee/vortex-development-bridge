Extension lifecycle acceptance
==============================

Implementation, automated checks, and native acceptance recorded 2026-10-21.
Candidate 1.1.4 passed the complete isolated utility-extension sequence on Windows
with Vortex 2.9.0. Each final release candidate must also pass before publication;
its retained receipt identifies the exact tested build.

On 2026-11-07, the 1.2.5 implementation passed the same isolated lifecycle
sequence on Vortex 2.10.1, including intentional load-failure detection and
recovery. Its separate game-mod disable sequence passed preview-only behavior,
disable-only, already-disabled handling, stale-preview rejection, and optional
hardlink deployment. Both test instances closed normally. The final ZIP must
repeat these gates after this documentation update; exact archive hashes and
native receipts are retained in the repository's release record.

The game-mod tests retain installed payloads, verify deployment ownership, and
compare another profile and an unrelated mod. They use a disposable test game;
they do not qualify arbitrary game integrations or gameplay. The staging-marker
dialog encountered during initial test setup was a fixture issue, corrected
before the passing runs. Native testing also established that cleared profile
progress may contain a non-finite percentage, and modal dialogs must be checked
through Vortex's notification state.

The original qualified Vortex executable and application sources identified version 2.9.0.
Source-map inspection established the registration, activation, loaded-extension,
and graceful-close contracts. Source inspection and the native results below are
separate evidence.

For 1.2.2, source-map inspection also covers Vortex 2.9.1: loaded-extension
inventory, activation and registration actions, normal window close, and early
isolated data-path selection retain the required contracts. That candidate used
exact-version admission for 2.9.0 and 2.9.1.
Final-candidate native receipts, not source inspection, establish acceptance.
The runner now seeds and verifies disabled Nexus link association and disabled
updates through the isolated instance's supported CLI before opening its GUI.
Version 1.2.3 adds a synchronous registration check immediately before a mod-type
action. Its exact native receipt is required independently of the 1.2.2 test run.

Current source uses operation-specific API capabilities instead of an exact-version
allowlist. It attempts newer and unknown Vortex versions without a major-version
ceiling, while retaining instance, state, path, dependency, and recovery checks.
Missing APIs withhold only the capabilities that require them. This admission
policy does not qualify those hosts: exact-build native receipts remain the evidence
for tested behavior, and Vortex 2.10.0 has not passed the isolated native sequence.

Automated checks
----------------

The complete suite passed 184 tests. Extension-specific coverage includes archive
path aliases, duplicate destinations, symbolic links and junctions, size limits,
CRC and hash checks, stale plans, instance binding, protected identities, independent
backups, interrupted file replacement, rollback after edits, disabled registration
restoration, dependency invalidation, isolated launch environment, and concurrent restart suppression. API and
UI tests use mocks; file operations use disposable repository-local directories.

The existing game-mod finalization tests pass alongside these additions. A CLI exit
code regression discovered during integration was corrected so ordinary queued
Finish requests keep their existing behavior.

Capability-admission regressions cover 2.10.0, a future major version, and missing
version information alongside the previously inspected hosts. They exercise
activation, disabled registration, graceful close, and existing state guards, and
independently remove inventory, dispatch, action, and native window APIs. These
mock checks do not add native qualification.

The 1.1.6 audit fixes add eight regression tests covering replacement dependencies,
new recovery dependants, dependency changes after recovery planning, later activation
changes, stale recovery sessions/inventory, missing restored dependencies, and
same-version edits during activation verification. Reopening for disabled recovery
also rejects unrelated inventory drift while allowing absent registration pruning.
The focused lifecycle/poll run covers disabled registration and interrupted-swap recovery.
Final build and native receipts remain separate release gates.

The 1.1.7 audit fixes add ten regression tests for inventory revisions after offline
mutations, recovery targets that should remain absent, and shutdown request expiry
before and after asynchronous work. Immediate interrupted-operation recovery stays
covered. Final build totals and native qualification are recorded in the release
receipt after testing the final package.

The 1.1.8 audit fix adds three adapter-level regression tests for invalid or expired
deadlines and for expiry or new activity while native window lookup is pending.
The poll test also checks that it passes the original deadline to the adapter.
These tests reproduce the delayed-response failure before the fix; native final
candidate qualification remains a separate release gate.

The 1.1.9 audit fix adds four regressions for stalled native window calls, late
responses, release of both lifecycle and game-mod consumer locks, and recovery of
an uncertain shutdown after confirmed process closure. These exercise the real
shutdown adapter within the poll using disposable state and mocked native IPC.

Native gate
------------

Run after closing all Vortex processes:

```powershell
node tools/extension-native-acceptance.js --run --vortex "G:/Modding/Vortex/Vortex.exe"
```

The runner validates the current build receipt, creates a fresh directory beneath
`.codex-temp`, and bootstraps only that isolated instance. It uses early Electron
path overrides without a redundant `--user-data`; production paths are never selected as
test targets. A small fixture extension requests normal window close. No forced
process termination or game deployment is used.

Scenarios: bootstrap/capabilities, installation, update, disable, disabled removal,
disabled-state restoration, enable, identity replacement, replacement rollback,
load failure detection, and recovery. Each operation retains its plan and journal.
The runner saves `native-acceptance.json` under its unique test directory and
`.codex-temp/extension-native-current.json` points to that directory.

The 1.1.4 native receipt is retained under
`.codex-temp/extension-native-ff31455c-cb6c-4b25-a131-64ab8c7c2b70/native-acceptance.json`.
All eleven scenarios passed, including detecting an intentional load failure
without reporting completion, then restoring the previous working extension.
The runner closed the isolated instance normally. No production profile or game
deployment was changed.

Earlier candidates exposed inherited Electron Node-only mode, a missing isolated
application-data directory, and a duplicate persistence-database open caused by
redundant path selection. Those launch problems were corrected before 1.1.4.
The stuck disposable 1.1.3 startup required narrowly targeted manual process
cleanup; the bridge and runner do not force termination. Earlier failed receipts
remain available alongside the passing run.

Game-support handover, bridge self-update, and gameplay compatibility are outside
this utility-extension release's qualification scope. Hosts without recorded native
acceptance remain unqualified even when their APIs allow operations to be attempted.
