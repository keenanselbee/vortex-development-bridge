Nexus Release Record: 1.2.3
===========================

Published with user authorization on 2026-11-01. This repository-only record is
outside the packaged build inputs and does not change the released artifact.

Changes and qualification
-------------------------

The release includes retained-version type validation from 1.2.0, explicit
preview/apply type correction from 1.2.1, Vortex 2.9.1 utility-extension support
and immutable journal checkpoints from 1.2.2, and a final synchronous registration
check from 1.2.3. Type correction uses Vortex's supported action and host checks.
Candidates must be disabled in every profile, have no deployment claims, retain
verified build receipts and payloads, and use the same merged destination.

All 276 automated tests passed. The exact final package passed all eleven isolated
native lifecycle scenarios on Vortex 2.9.1, plus setup verification that disables
Nexus link association and automatic updates in the test instance. The runner
closed the isolated instance normally. Source inspection and historical 2.9.0
acceptance are separate from this final-candidate 2.9.1 observation.

The 1.2.2 test artifact remains reserved and retained. A registration race found
during review required 1.2.3, a new build, and the complete native sequence again.

Local-only final native receipt:
`.codex-temp/extension-native-7c6672b8-2b2e-4bbb-8ebf-ac88cc878fa5/native-acceptance.json`.

Publication verification
------------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Existing main group `7955385` updated from 1.1.9 to 1.2.3.
- Immutable version ID: `9856949956543`; game-scoped file ID: `12223`.
- Page API confirms version 1.2.3, published and available.
- All four changelog entries, the stable short description and file pitch match.
- All 27 downloaded repacked members match the tested payload by path, size and
  SHA-256. Nexus's repacked ZIP uses different compression from the upload.
- Catalog observation still advertises 1.1.9. Direct Nexus availability does not
  establish catalog propagation or installation in the user's working instance.

Uploaded ZIP SHA-256:
`38d192bed0d08b99987d123ae5ab6e121bb8d4003eed69307781d4a17f8eb17d`.

The full-description review helper failed at reading the current editor before
any save. An independent API read confirmed the live page still describes only
Vortex 2.9.0 and does not mention the type-change commands. Updated authored full
copy remains local; the remote full-page description was not changed. The release
changelog and packaged documentation describe the new capabilities.

Local-only plans, qualification, downloaded archive, metadata, catalog observation
and description failure evidence are retained under
`.codex-temp/nexus-123-20261101/`. The completed upload journal is
`.codex-temp/nexus-releases/a9e8cfa9b6f40dbaff00d58b33a79fc28ee56f6785e859fc855776dbc6bb7932.json`.
The two native fixtures total about 27 MB and retain recovery plans and host/build
provenance. No retained builds were removed, and no commit or push was performed.

Sovereign deployment observation
--------------------------------

Installed VDB 1.2.1 previewed and corrected the two disabled retained Sovereign
3.1.8 and 3.1.7 records from default type to `eldenring-me3-game`. All 92 prior
managed records remained. The immutable 3.2.0 retry first completed as disabled;
its receipt did not claim deployment. The user then explicitly authorized enable
and deployment in profile `SkC-QjDMc`.

Request `f1dbdabd-acf8-4977-8cc0-faaffff6559c` completed activation and deployment
of build `e544566dbb96e041de1e4578`. All 109 live files match the prepared receipt,
and the Vortex deployment manifest assigns those exact paths to that build.
The DLL reports 3.2.0; the INI matches the immutable payload. Unrelated enabled
mods remain unchanged, including Sovereign Textures 1.7.5. No game was launched;
runtime behavior and gameplay remain unverified. The user's working VDB install
remains 1.2.1; publication of 1.2.3 did not self-update that extension.

Local-only deployment evidence is in the Sovereign repository at
`.vdb/operations/cc94caaa7ba44277891bc1f9e6271649/receipt.json` and
`.vdb/operations/cc94caaa7ba44277891bc1f9e6271649/deployed-verification.json`.
