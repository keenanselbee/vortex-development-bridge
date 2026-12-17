Release Audit: 1.0.0
====================

Reviewed 2026-09-13 (America/Los_Angeles). This is a bounded release review of
the current working tree, not a claim of exhaustive security or game compatibility
testing. No installation, publication, description save or commit was performed.


Decision
--------

The local candidate passed the final installation check and its online publication
plan is prepared. No additional release-blocking defect was found in the reviewed
code. Release readiness is now true; publication still requires approval of the
exact online plan. No remote write follows from setting the readiness flag.
The version milestone retains the limited acceptance scope in the
[release checklist](public-release-checklist.md); it does not convert deferred
native tests into passes.


Findings And Corrections
------------------------

- The Nexus page used internal terms such as durable finalization and build
  identities. Replaced these with concrete benefits and simpler setup steps.
- The manual activation action is immediate, while Finish waits for the game
  and profile. Made this distinction explicit in the listing and README.
- The publishing guide named an outdated changelog target. Replaced the stale
  value with a reference to the owning package version.
- The README lacked a concise documentation index and bug-report instructions.
  Added both, plus the separate extracted-client update step.
- The 1.0.0 version is synchronized in the package, lockfile, generated extension
  metadata and authored Nexus changelog. Historical release entries remain intact.

The short pitch is 197 characters; it states the benefit and preserves the enabled
state promise. The file pitch is 158 characters; it identifies the included pieces
and tells users where to install the ZIP. Both satisfy the repository's limits.
The full page retains the established BBCode styling, with balanced tags. The
actual Nexus-rendered page has not been visually reviewed or changed in this run.


Verification
------------

- Canonical Build-Extension.ps1: 123 tests passed, zero failed or skipped.
- npm audit: zero reported vulnerabilities across the locked dependency tree;
  this is registry advisory evidence, not a security certification.
- Source/JSON checks, archive inventory and source provenance checks passed.
- Offline Nexus plan validated the exact archive. A fresh read of the configured
  Nexus group still showed one active main version, 0.0.1; the changelog baseline
  matches. A fresh online plan is still required before publishing.
- Checked 67 relative documentation links across the repository and shipped
  guides, including anchors. No missing targets. External links were not checked.
- Extension and client bundles match the tested 0.1.8 artifact after accounting
  only for embedded version and license metadata. No runtime source change was
  introduced for this release review.
- git diff --check passed. LICENSE and four third-party license texts remain in
  the archive; local QA evidence and publishing plans remain outside it.

Candidate: Vortex Development Bridge 1.0.0.zip

SHA-256: 81cd596aaed7738d0b9b163e64c2cf76fdb16a971c1f8b89822f1b4027a1c37e

Machine-readable checks, build output, dependency audit and offline publication
plan are retained in the ignored .codex-temp directory. The build receipt is
beside the archive identified by dist/latest.json. This audit is repository-only
and is not part of the extension payload.


Remaining Limits
----------------

The final 1.0.0 installation follow-up below supplements the earlier native tests.
Broader layouts, advanced conflict/batch combinations and recovery scenarios remain deferred
as documented in the [acceptance matrix](test-matrix.md). Public download integrity
and Vortex catalog discovery can only be confirmed after publication. The working
tree changes have not been committed by this review.


Final Installation Follow-up
----------------------------

At 2026-09-14T00:30:06Z, fresh Vortex status reported extension version 1.0.0.
All 23 non-metadata installed files matched the exact candidate's SHA-256 inventory.
Original info.json fields also matched; Vortex's added installation fields are
expected. Evidence: .codex-temp/installed-1.0.0-verification.json.

A fresh Nexus plan targets version 1.0.0 in existing group 7955385 on site page
2303, replacing main version 0.0.1. It does not create a duplicate file group.
The ZIP and its build receipt are unchanged. Packaged acceptance notes describe
the build-time state; this repository-only follow-up records the subsequent pass.
Saving the page descriptions is a separate action from uploading the main file.
