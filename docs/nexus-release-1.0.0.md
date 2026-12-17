Nexus Upload Record: 1.0.0
==========================

Uploaded with user authorization on 2026-09-14 UTC (2026-09-13 local time).
This record confirms the main-file upload, not public page publication or catalog
discovery. It is repository-only and does not alter the uploaded payload.


Verified Outcome
----------------

- Existing site page: 2303; global mod ID: 9856949946623.
- Existing file group: 7955385. No duplicate group was created.
- New main version: 1.0.0; immutable version ID: 9856949954044; scoped file ID: 9724.
- Previous main version 0.0.1 was replaced through the reviewed update plan.
- The authored file description was supplied with the upload. The authored
  changelog was posted once and its response matched the intended text.
- Upload journal completed at 2026-09-14T00:34:22.704Z.
- A fresh authenticated download of Nexus's repacked archive contained all 24
  expected files with identical paths, sizes and SHA-256 hashes.

Uploaded ZIP SHA-256:

81cd596aaed7738d0b9b163e64c2cf76fdb16a971c1f8b89822f1b4027a1c37e

The repacked download uses ZIP compression method 93 (Zstandard), so its archive
hash differs. Node's Zstandard decoder verified each member without extracting
files into Vortex or a game. This does not establish native installation from the
repacked download. The original uploaded ZIP has the completed installation pass.


Upload Repair
-------------

The first storage PUT returned HTTP 403. The current Nexus upload specification
requires Content-Disposition with the exact requested filename as part of the
signature. The publishing helper omitted this header. Added it and strengthened
the upload regression test; the canonical build passed all 123 tests.

The rebuilt ZIP was byte-for-byte identical to the reviewed and installed payload.
Only repository publishing source changed. The failed upload remained in state
created, and no 1.0.0 version existed. After checking both facts, preserved its
journal as failed-storage-403 evidence and prepared a fresh upload session. The
successful run did not repeat an uncertain file-version or changelog write.

Specification: https://api.nexusmods.com/openapi.yaml


Page Descriptions and Automation Follow-up
------------------------------------------

On 2026-09-14 UTC the authorized short and full descriptions were saved and verified
by reopening the editor. The short description changed from 2 to 197 characters;
the full description changed from 6053 to 5463 characters, replacing the older
development-preview copy with the approved 1.0.0 guidance. The prior text is retained
in the isolated browser backup dated 2026-09-14T00-46-05-338Z-save.json. Verification
is retained in .codex-temp/nexus-description-save-1.0.0.json.

The apparent logged-out failure was a hydration race: waiting for the editor made
the same authenticated profile work. Repository automation now discovers x86 and
per-user Chrome, validates editor access after login, records uncertain save/upload
outcomes without replaying writes, and validates the repacked-download response.
The publishing failure regression tests cover these cases and safe diagnostics;
the final npm test run passed all 132 tests, with none skipped.
These source changes do not replace or alter the released 1.0.0 archive.


Still Outstanding
------------------

The fresh v1 page API reports status not_published and available false, with
version 1.0.0. Page publication is outstanding; the separate description save is
complete and does not itself publish the page.
The public Vortex extension catalog does not list this page as of the check.
An authenticated author's download does not establish public download access.

Evidence remains under .codex-temp: nexus-publish-1.0.0-result.json,
nexus-1.0.0-download-verification.json, nexus-1.0.0-page-file-check.json and the
retained nexus-releases journals. Do not rerun the upload or append the changelog
again; use the returned version identity for further verification.
