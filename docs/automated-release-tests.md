Automated Release Acceptance
============================

The repository runner qualifies the built artifact and executes isolated tests for
the [Tainted Grail test series](tainted-grail-release-tests.md). It produces evidence
for implemented bridge behavior and lists the native/manual work still outstanding.
The runner and this guide are repository-only; neither ships in the extension ZIP.


Run it
------

After the canonical build has passed:

```powershell
node tools/release-acceptance.js --check-only
node tools/release-acceptance.js
```

The first command only inspects the existing candidate. The second runs the fixed
test suite list and saves a new report directory. To additionally capture Vortex's
existing bridge status snapshot before and after the tests:

```powershell
node tools/release-acceptance.js --inspect-vortex
```

An absolute path to the script works from another working directory. Child tests
always run in this repository. There is no output-root, bridge-root, install,
deployment, arbitrary-command or profile-mutation option. Unknown options fail
before performing work. No command starts or stops Vortex or the game.


What runs and where
-------------------

- Verify `dist/latest.json`, its archive hash, complete current build-input list,
  recorded source hashes, actual ZIP
  contents, bundled files, version, required entries and packaged Markdown links.
  Reject stale/missing candidates; do not silently skip packaging checks or rebuild.
  Build and acceptance share the input list, including newly added examples and
  an optional LICENSE; added, removed or changed inputs require a fresh build.
- Run archive/client, protocol, engine, finalization, conflict, lock, polling and
  publishing tests plus acceptance scenarios and runner safety tests. Vortex and
  publishing APIs are simulated. Lock tests use real disposable child processes.
- Bind the report to the candidate SHA-256, Node/platform and test-source hashes;
  recheck candidate and test sources after execution.
- Create a unique `.codex-temp/release-acceptance/run-*/` directory containing
  `report.json`, `report.md`, per-suite TAP/stderr and optional status observations.
  Retain reports automatically. Tests create and clean their own random directories
  under `.codex-temp/tests`; they do not use real staging or deployment directories.
- Reject path escapes and existing symbolic-link/junction redirection. Child
  APPDATA, LOCALAPPDATA, TEMP and TMP point inside the run; Node injection/coverage
  variables and Nexus credentials are removed from the child environment.
- Run suites sequentially with a two-minute limit and bounded captured output.
  Stop after a failed suite. Nonzero exit, absent summaries, zero tests, skipped,
  cancelled or TODO tests cannot count as a pass. Later cases remain incomplete.

The optional native inspection only reads `status.json`; it does not register
projects, submit requests, create a missing bridge root or open the live database.
Missing, stale, malformed or oversized snapshots are reported. The before/after
comparison covers active selections and profile ID only. It cannot establish full
profile membership, conflict settings, queue emptiness or game-file integrity.
Other running tools may change Vortex independently while observations are taken.

These are path and target safeguards around trusted repository tests, not a new
OS sandbox. The fixed test list contains no native mutation harness. Any future
native runner must separately bind exact profile/package/path targets, capture
recoverable baselines, inspect the full pending queue and stop on unexpected changes.
It must not make live database edits or force-delete deployed files as cleanup.


Interpret the result
--------------------

Exit code 0 means the selected automated operation passed; code 1 means failure.
`report.json` always keeps `releaseReady: false` and native cases `not-run`.
The TG coverage table names supporting fixture suites and remaining native work;
`fixture-passed` does not mean that every native step in that case has passed.
The copying fixture does not reproduce Vortex's full deployer, file removal, rule
matching, UI rendering or gameplay. TG-12 requires separate real-game evidence.

Finish now rejects changed contents under a retained or reserved package version,
including stage-only and batches. Tests cover simultaneous client processes,
cancellation, old queued/staged evidence, config edits and interrupted submission.
Identical bytes reuse the build when configuration matches; historical variants
remain available for explicit rollback. Durable caller retry keys remain planned.

For a failure, inspect the named suite's TAP/stderr, preserve its run report and
reproduce with the corresponding `node --test tests/<suite>.test.js` command.
Fix the smallest cause, re-run affected cases, then re-run the full acceptance
runner. Native failures or unavailable fault triggers stay failed/blocked in the
[manual matrix](test-matrix.md); fixture results do not replace them.
