Nexus Release Record: 1.2.6
===========================

Superseded local candidate; not published. This repository-only record is outside
packaged inputs. At this candidate's closeout, the Nexus Main version was 1.2.5.

Candidate identity
------------------

The new workflow imports a reviewed local ZIP through Vortex's stock copy installer
and keeps the resulting mod inactive. It retains original archives, prior versions,
and existing profile selections. Separate preview/apply commands, exact Nexus
identity checks, early installer-session checks, and retained failure receipts
define the supported boundary. No dependency, activation, or deployment action is
part of this workflow.

Candidate archive SHA-256:
`5fb49f217e50eff9ab4ae21a580bcda28a018632faa0e5662d273c90cc813acf`.

Local-only artifact:
`dist/1.2.6-1794028301765/Vortex Development Bridge 1.2.6.zip`.
The canonical build passed 379 automated tests and archive inspection (27 members).
An additional runner-only interruption case passed its 11 focused tests after the
build; packaged inputs were unchanged.

Native qualification
--------------------

On Vortex 2.10.1, the exact candidate passed isolated game-mod disable-only,
already-disabled, stale-preview, and disable-and-deploy regression cases.
Other profiles, unrelated mods, and installed files were retained. The instance
closed normally and its runner cleaned its disposable payloads.

Local-only receipt:
`.codex-temp/extension-native-87c4a45f-fbbf-447c-95e5-bb9699e790f2/mod-disable-native-acceptance.json`.

The first archive-installation run stopped during disposable fixture setup, before
the planned bridge installations. The fixture lacked a downloads ownership marker
and its synthetic metadata lookup did not settle. It closed normally; the failed
evidence is retained for fixture correction and is not a pass.

Local-only failed receipt:
`.codex-temp/extension-native-aaa048a8-2d59-4563-a8f7-f452103d39c8/mod-install-native-acceptance.json`.

Working-game and publication gates remain pending. Logs, archive-admission results,
description comparison, and current progress are retained under local-only
`.codex-temp/mod-install-126/`. No commit or push has been performed.

The exact candidate also passed all eleven isolated utility-extension lifecycle
scenarios and closed normally. Local-only receipt:
`.codex-temp/extension-native-d2097e25-400b-4e4f-8271-1331aa3c7358/native-acceptance.json`.

Review then identified two recovery gaps: a returned download ID could be lost
when later import verification failed, and an orphaned destination without a mod
record was not refused during preview. These were corrected in 1.2.7, with checks
at both planning and native installation boundaries. Version 1.2.6 remains reserved
for its tested payload; it was never installed into the working instance or published.
