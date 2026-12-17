Nexus Release Record: 1.3.1
==========================

Published with user authorization on 2026-11-15. This repository-only record is
outside the packaged inputs.

Deployment interruptions now identify the affected package and version in a
persistent per-request notification. Receipts retain the precise target and
original diagnostic. An explicit stage-only request can restore an entirely
missing installation from its identical verified payload; automatic retries,
partial installations, and changed files remain guarded.

The canonical build passed all 473 automated tests. Artifact inspection and the
offline publishing plan passed. The exact 27-member, 203,149-byte ZIP has SHA-256
`5c62b46cd6922f19209425896abaacc3c60361c89252077574b32a39fe884c15`:
`dist/1.3.1-1794775613396/Vortex Development Bridge 1.3.1.zip`.

The isolated utility-extension lifecycle suite passed with Vortex closed after
completion. Receipt: `.codex-temp/extension-native-ec7b0f45-a65c-4e98-9323-d58344d94be8/native-acceptance.json`.
The other three mandatory suites also passed, each with its isolated instance
closed afterward:

- Mod disable: `.codex-temp/extension-native-7073e493-2bad-49f2-9a61-bee15f7f5174/mod-disable-native-acceptance.json`.
- Stock ZIP installation: `.codex-temp/extension-native-228e94ed-486b-4f3f-bc6b-021165af9fd9/mod-install-native-acceptance.json`.
- Artifact cleanup: `.codex-temp/extension-native-0714b1b3-55a8-4fbd-b9b0-a48566bef01b/artifact-cleanup-native-acceptance.json`.

Notification persistence is covered
by automated API checks; no new manual GUI observation is claimed.

Release plans and compact logs are retained under
`.codex-temp/deployment-message-20261115`. The page and file descriptions are
unchanged; this release updates the existing main file group and its changelog.

Publication and installation
----------------------------

Published to [Vortex Development Bridge](https://www.nexusmods.com/site/mods/2303),
existing group `7955385`, immutable version `9856949957304`, file `12984`.
The completed journal is
`.codex-temp/nexus-releases/80a9f1bb4727781c6f5e2da17b655ebbf3e2fb26119a1f7aa0a2a628f54a4509.json`.
An authenticated repacked download matched all 27 member paths, sizes, and hashes.
Its container hash differs because Nexus uses compression method 93. Fresh API
status confirms 1.3.1 as main. The separate Vortex catalog still listed 1.3.0 at
20:59 UTC; publication does not imply immediate catalog refresh.

Installed 1.3.1 into the existing plugin directory named
`Vortex Development Bridge 1.2.1`, preserving its directory identity. The installer
first rejected the default target because it correctly detected this existing
installation; no replacement occurred before selecting that exact directory.
The previous extension and installation receipt remain under
`.codex-temp/extension-installs/1aeaac6dc91242c4a925e221f9b74079`.
Vortex remains closed, so working-instance loading is pending.

The accompanying ME3 Support 1.6.1 update passed 731 automated tests and was
installed from its reserved 84-file candidate with verified previous-install
backups. Its native launch behavior remains for the next normal launch.

Sovereign 4.5.8 was queued for explicit stage-only restoration from the unchanged
prepared payload. Request `b866a325-5d96-4da8-a4c8-7dddf715e42a` preserves build
`bdbb6145b75ae4c45d484af0` and all 150 file identities. Staging is queued, not
completed; no working-game deployment, profile selection, or Vortex launch was
performed. The original failed deployment was not replayed.
