Nexus Release Record: 1.1.5
===========================

Published with user authorization on 2026-10-21. This repository-only record is
outside the packaged build inputs and does not change the released artifact.

Qualification
-------------

- Build, source checks, and all 184 automated tests passed.
- Final candidate 1.1.5 passed eleven isolated native scenarios on Windows with
  Vortex 2.9.0: bootstrap, install, update, disable, disabled removal, disabled
  restoration, enable, replacement, replacement rollback, intentional load-failure
  detection, and recovery. The isolated instance closed normally.
- Final receipt:
  `.codex-temp/extension-native-9d0ff535-adb4-48b4-b43b-c6c84007e1f8/native-acceptance.json`.
- No production Vortex profile, game deployment, or save was modified by these tests.
- Scope is utility extensions with the required author declaration. Game-support
  migration, bridge self-management, and other Vortex versions remain protected.

Verified publication
--------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Global mod ID: `9856949946623`; existing main group: `7955385`.
- Version: `1.1.5`; immutable version ID: `9856949956002`; scoped file ID: `11682`.
- The existing group was updated from 1.0.0; no duplicate group was created.
- Page API reports version 1.1.5, status `published`, and `available: true`.
- File description matched the authored pitch. Changelog readback matched all
  four reviewed entries. Full description was saved and verified by reopening
  the editor; the short description remained unchanged.
- The authenticated Nexus repacked download contained all 27 expected members
  with matching paths, sizes, and SHA-256 hashes. Repacking used Zstandard, so
  the container hash differs from the uploaded ZIP. This is content verification,
  not an additional installation test of the repacked download.

Uploaded ZIP SHA-256:

`12ac9f9493797b6c63618456a016294dee73b5813f264ed45b56230b8f8350a7`

Retained evidence includes the online plan, completed upload journal, description
backup/readback, downloaded archive verification, page metadata, and changelog
readback under `.codex-temp` with the 1.1.5 version label.

Catalog observation
-------------------

The public extension catalog lists the bridge, but its 2026-10-21T21:04:36Z response
still advertised version 1.0.0 and file 9724. Automatic update discovery for 1.1.5
is therefore unverified. The new release is available from the Nexus page and
can be installed through Vortex's Extensions screen.
