Nexus Release Record: 1.2.5
===========================

Published with user authorization on 2026-11-07 UTC. This repository-only record
is outside the packaged inputs. The qualified archive was uploaded unchanged.

Changes and qualification
-------------------------

The Development Bridge page and client now offer an exact, reviewed game-mod
disable operation. The preview binds the installed mod, active profile, and
optional deployment. Third-party installed mods are supported within a registered
game context. Installed payloads and other profiles are retained; deployment
verification checks ownership rather than requiring every conflicting filename
to disappear. Stale previews and busy or modal Vortex states are rejected.
Partial results remain explicit, with no automatic replay. Ordinary Finish
updates retain their existing enabled-state behavior.

The canonical build passed all 329 automated tests. The final ZIP passed both
isolated native suites on Windows with Vortex 2.10.1:

- Game-mod preview, disable-only, already-disabled handling, stale-preview
  rejection, and disable-and-deploy through the stock hardlink deployer.
- Preservation of the other profile, unrelated mod, and installed payloads.
- Utility-extension install, update, disable, removal, disabled restoration,
  enable, replacement, rollback, intentional load-failure detection, and recovery.

Both instances closed normally. The successful game-mod runner removed its
disposable game and staging folders after closure. These results qualify the
observed host and fixtures, not arbitrary game integrations or gameplay.
They supplement [the acceptance history](extension-acceptance.md).

Local-only final receipts:

- `.codex-temp/extension-native-1c407110-52ae-4607-9b12-e96b5bf08676/mod-disable-native-acceptance.json`
- `.codex-temp/extension-native-4360752c-5755-4533-b86a-7da1b936f461/native-acceptance.json`
- `.codex-temp/mod-disable-125/qualification.json`

Native testing corrected fixture initialization, staging ownership marking, and
payload comparison that had incorrectly included Vortex's deployment metadata.
The temporary staging-folder dialog belonged to the isolated fixture. Product
checks now recognize cleared non-finite progress and inspect Vortex's actual
modal-dialog collection. The closed-process query also has a bounded 30-second
timeout to accommodate slow Windows process inspection.

Publication verification
------------------------

- [Nexus page](https://www.nexusmods.com/site/mods/2303), existing group `7955385`.
- Primary Main version `1.2.5`; predecessor `1.2.4` archived.
- Immutable version ID `9856949957091`; game-scoped file ID `12771`.
- All 27 repacked download members match by path, size, and SHA-256.
- Published changelog and stable file description match the reviewed plan.
- Full description saved and reread successfully, including disable instructions,
  existing mod-type correction guidance, and current capability-based admission.
- Short description remains unchanged at 247 characters; full description is
  8,340 characters. The file pitch remains unchanged.
- The Vortex catalog still advertised `1.2.4` immediately after publication.
  The direct Nexus download is independently verified at `1.2.5`.

Uploaded archive SHA-256:
`db90ae98a40e4e6cb5acfd2d90558955a03908161c012e50941bd5482bb861da`.

Local-only plans, qualification, download, metadata checks, description receipt,
catalog observation, and retention inventory are under
`.codex-temp/mod-disable-125/`. The completed upload journal is
`.codex-temp/nexus-releases/99c79ae979e4e0a798f46d7fb8a109b559bf3ca494f25608d8d96795c5ce83d2.json`.

Approximately 140 MB of isolated native evidence is retained across successful
and failed runs for qualification, fixture diagnosis, and recovery. Failed runs
were not swept. The working Vortex extension was not installed or updated by
these tests. No commit or push was performed.
