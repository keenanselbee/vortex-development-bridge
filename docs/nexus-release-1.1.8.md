Nexus Release Record: 1.1.8
===========================

Published with user authorization on 2026-10-21. This repository-only record is
outside the packaged build inputs and does not change the released artifact.


Audit fix and qualification
---------------------------

The native shutdown adapter receives the original request deadline and rechecks
expiry and current Vortex activity after awaiting the window ID. No asynchronous
work separates those final checks from dispatching the window-close request.
Missing, invalid, or already expired deadlines are rejected before window lookup.

Three adapter-level regression tests and the poll deadline assertion failed
against the previous implementation, then passed with the fix. All 205 automated
tests passed in the complete build. The final package passed all eleven isolated
native scenarios on Vortex 2.9.0, including disabled restoration, replacement
rollback, and failed-load recovery. The isolated instance closed normally; the
working profile was unchanged.

Final native receipt:
`.codex-temp/extension-native-38b4f07f-151d-4e3d-84ab-b690d495067c/native-acceptance.json`.


Publication verification
------------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Existing group `7955385` updated from 1.1.7 to 1.1.8.
- Immutable version ID: `9856949956005`.
- Page API confirms version 1.1.8, `published`, and `available: true`.
- Changelog readback matches both reviewed entries; file pitch matches.
- All 27 members of the downloaded Nexus repacked archive match the tested
  package by path, size, and SHA-256.
- The finished full description remains applicable and was not changed.

Uploaded ZIP SHA-256:
`786737ad44f30682ced6bc0c3f3498e306e88950fa7d31c5ee4991ff6c4f565f`.

Plans, the completed upload journal, download verification, page metadata,
changelog readback, and catalog observation are retained under `.codex-temp`.
The catalog still advertises 1.0.0 at this check. Version 1.1.8 is available
directly from the Nexus page for installation through Vortex's Extensions screen.
