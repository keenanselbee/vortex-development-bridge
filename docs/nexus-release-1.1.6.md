Nexus Release Record: 1.1.6
===========================

Published with user authorization on 2026-10-21. This repository-only record is
outside the packaged build inputs and does not change the released artifact.

Audit fixes and qualification
-----------------------------

Recovery now checks the projected dependency graph and activation state, rejects
stale ordinary plans, and permits reopening for disabled registration only when
the unrelated inventory still matches. Replacement cannot depend on the identity
it removes. Activation verification compares the installed files with reviewed
hashes before reporting completion.

Eight regression tests were added. The complete build passed 192 tests. The final
candidate passed all eleven isolated native scenarios on Vortex 2.9.0, including
disabled restoration, replacement rollback, and failed-load recovery. Its isolated
instance closed normally; the working Vortex profile was not changed.

Final native receipt:
`.codex-temp/extension-native-24fd9236-cb73-462f-8feb-4291b81b0b1e/native-acceptance.json`.

Publication verification
------------------------

- Page: https://www.nexusmods.com/site/mods/2303
- Existing group `7955385` updated from 1.1.5 to 1.1.6.
- Immutable version ID: `9856949956003`.
- Page API confirms version 1.1.6, `published`, and `available: true`.
- Changelog readback matches the four reviewed entries; file pitch matches.
- All 27 members of the downloaded Nexus repacked archive match the tested
  package by path, size, and SHA-256. Repacking changes the container hash.
- The existing finished full description remains applicable and was not changed.

Uploaded ZIP SHA-256:

`36e750ede133191400990798bc6a9c2b25b41769eb6cbbeeb2093b6f5896c60f`

Plans, the completed upload journal, download verification, page metadata,
changelog readback, and catalog observation are retained under `.codex-temp`.
The catalog still advertises 1.0.0 at this check; 1.1.6 is available directly
from the Nexus page for installation through Vortex's Extensions screen.
