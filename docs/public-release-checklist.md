Public Release Checklist
========================

The 1.1 series adds utility-extension lifecycle controls qualified on Windows with
Vortex 2.9.0. Candidate 1.1.4 passed the eleven isolated native scenarios recorded
in [extension acceptance](extension-acceptance.md). Qualify the exact final package
and retain its receipt before publication. Game-support migration, bridge
self-management, and unqualified Vortex versions remain outside this scope.
Version 1.2.2 admits the inspected Vortex 2.9.1 lifecycle APIs alongside 2.9.0;
each final candidate must pass the same isolated native sequence before publication.

Version 1.0.0 was the first public release candidate, retaining the tested 0.1.8 runtime with
licensing and documentation changes. The author chose a short native smoke test
scope on 2026-09-13 and deferred extensive compatibility testing. This is not
general game support certification. The 1.0.0 milestone retains that limited scope. See the [acceptance matrix](test-matrix.md)
for the exact passes, partial results and deferred cases.


Preview Acceptance
------------------

Native Tainted Grail checks covered registration and stage-only use, activation
with destination-byte verification, enabled and disabled updates, retained
rollback, absent-profile preservation, offline supersession, cancellation across
restart, game-running and inactive-profile waiting, changed-version rejection,
conflict winner verification and inheritance of an ordering rule. Normal ZIP
installation of 0.1.8 retained registrations and receipts. Cleanup restored the
original enabled mods and removed both disposable live test files.

Deferred for this preview: expiry and native interrupted-operation recovery,
automatic abandoned-lock recovery in Vortex, malformed native queue isolation,
long waits and complex overlapping batches, advanced conflict rules/per-file
overrides, simultaneous mixed all-profile cases, alternate game launch routes,
Nexus promotion fallback, and Sovereign/Elden Ring layouts. Automated coverage is
separate evidence and does not turn these into native passes. Guided setup and
other planned interfaces are outside the implemented preview scope.


Before Publication
------------------

Artifact cleanup releases also require the isolated artifact-cleanup native runner
against the exact packaged extension and client. Verify intake reclamation,
deferred Finish across normal restart, actual deployment and retained-stage rollback,
and preserved profiles. Record native interrupted deletion and recovery separately
from mocked fault tests. Keep manual unused-intake retirement evidence distinct
from the automatic retained-stage case.

For the inactive ZIP installation candidate, also run the isolated mod-install
acceptance sequence against the exact release ZIP. Retain the prior mod-disable
and utility-extension suites as regression gates. Record stock installer results
separately from synthetic Nexus metadata and actual working-game metadata checks.

For 1.2.5, also qualify the exact ZIP with the isolated game-mod disable runner.
It must demonstrate disable-only, disable-and-deploy, already-disabled handling,
stale-plan rejection, and preservation of another profile and unrelated mod.
Record the native receipt separately from mocked tests.


1. Keep LICENSE, matching package/lockfile declarations and bundled dependency
   notices. Redistribution of the original project requires written permission;
   third-party components keep their own terms.
2. Run `tools/Build-Extension.ps1`, `node tools/nexus.js check` and
   `node tools/release-acceptance.js --check-only`. Prepare the exact ZIP with
   `tools/Publish-NexusMod.ps1 -Offline`. Check LICENSE, notices, root extension
   metadata, client, examples and documentation against the build receipt.
3. Qualify the final candidate with the isolated extension acceptance runner and
   retain the exact build/version receipt. This bootstraps a disposable instance;
   it is separate from the historical normal ZIP installation observation for
   0.1.8. Broader deferred game-mod cases remain deferred.
4. Refresh the configured Nexus identity and review the exact file/description
   changes. Configured site page: `2303`; global mod ID: `9856949946623`; main file
   group: `7955385`. The API observation on 2026-10-21 showed main version
   `1.0.0` and a published page. Refresh these values before publishing and update
   the existing group.
5. Once the final-candidate check and publication review are complete, explicitly
   set `releaseReady` to true and prepare a fresh online plan. The flag permits
   release tooling; it does not publish or claim catalog visibility. If packaged
   inputs change, rebuild and review the replacement artifact.

Keep the flag false during preparation. No extensive native test gate
is silently marked passed, and no publishing action follows from a build.


Publication And Discovery
-------------------------

Follow the [Nexus workflow](nexus-workflow.md). Publishing, saving descriptions and
submitting a review request require authorization for the exact reviewed result.
Keep the upload journal and reconcile uncertain writes before retrying.

Nexus describes community game extension submissions in its
[packaging guide](https://github.com/Nexus-Mods/Vortex/wiki/How-to-package-a-game-extension).
Confirm the applicable route for this general development tool; a game-extension
submission does not establish catalog inclusion.

After publication, verify the actual downloaded archive, version and page metadata,
then separately check Vortex catalog visibility (VDB-11). Installation of a local
candidate is not evidence of a working public download or catalog listing.
