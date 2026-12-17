Nexus Release Record: 1.1.7
===========================

Published with user authorization on 2026-10-21. This repository-only record is
outside the packaged build inputs and does not change the released artifact.

Audit fixes and qualification
-----------------------------

New plans require inventory from the current mutation revision. Recovery permits
the observation immediately before its own interrupted file swap, but rejects
inventory made stale by another operation. Restart shutdown requests expire and
are cancelled on timeout, including expiry during asynchronous consumer work.
Recovery verification checks targets that must remain absent on disk and in the
loaded inventory.

Ten regression tests were added. All 202 tests passed in the complete build.
The exact final package passed all eleven isolated native scenarios on Vortex
2.9.0, including disabled restoration, replacement rollback, and failed-load
recovery. The isolated instance closed normally; the working profile was unchanged.

Final native receipt:
`.codex-temp/extension-native-77457839-ef5c-4185-aab7-4b3f81e74432/native-acceptance.json`.

Publication verification
------------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Existing group `7955385` updated from 1.1.6 to 1.1.7.
- Immutable version ID: `9856949956004`; game-scoped file ID: `11684`.
- Page API confirms version 1.1.7, `published`, and `available: true`.
- Changelog readback matches the three reviewed entries; file pitch matches.
- All 27 members of the downloaded Nexus repacked archive match the tested
  package by path, size, and SHA-256.
- The existing finished full description remains applicable and was not changed.

Uploaded ZIP SHA-256:
`e01009c2586402d7f71f3d79abc78256362e62436c9bdbea4b15a21fd88740a7`.

Plans, the completed upload journal, download verification, page metadata,
changelog readback, and catalog observation are retained under `.codex-temp`.
The catalog still advertises 1.0.0 at this check. Version 1.1.7 is available
directly from the Nexus page for installation through Vortex's Extensions screen.
