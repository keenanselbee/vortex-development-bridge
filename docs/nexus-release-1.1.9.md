Nexus Release Record: 1.1.9
===========================

Published with user authorization on 2026-10-21. This repository-only record is
outside the packaged build inputs and does not change the released artifact.


Audit fix and qualification
---------------------------

Native window lookup and close-response waits use the original shutdown deadline.
When either stalls, the adapter rejects, the poll retains the outcome and clears
the pending request, and both lifecycle and shared consumer locks are released.
A late lookup response cannot dispatch a close. An unanswered close request keeps
an uncertain result; that restart operation requires confirmed process closure
before continuing instead of sending another close request.

Four new regressions cover adapter timeouts, late responses, actual poll lock
release, and uncertain restart recovery. All 209 automated tests passed. The exact
final package passed all eleven isolated native scenarios on Vortex 2.9.0. The
isolated instance closed normally; the working profile was unchanged.

Final native receipt:
`.codex-temp/extension-native-d1d2a8dd-4740-4b3c-a853-baacab81aadb/native-acceptance.json`.


Publication verification
------------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Existing group `7955385` updated from 1.1.8 to 1.1.9.
- Immutable version ID: `9856949956006`.
- Page API confirms version 1.1.9, `published`, and `available: true`.
- Changelog readback matches all three reviewed entries; file pitch matches.
- All 27 members of the downloaded Nexus repacked archive match the tested
  package by path, size, and SHA-256.
- The finished full description remains applicable and was not changed.

Uploaded ZIP SHA-256:
`a8e1f3744845f2cd0a5c4557cc2991312e5773992b4868d5b32732f4b124a58d`.

Plans, the completed upload journal, download verification, page metadata,
changelog readback, and catalog observation are retained under `.codex-temp`.
The catalog still advertises 1.0.0 at this check. Version 1.1.9 is available
directly from the Nexus page for installation through Vortex's Extensions screen.
