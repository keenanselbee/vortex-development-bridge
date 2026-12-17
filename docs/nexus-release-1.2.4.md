Nexus Release Record: 1.2.4
===========================

Published with user authorization on 2026-11-05. This repository-only record is
outside the packaged build inputs; the previously installed artifact was uploaded
unchanged. Package source and historical acceptance records remain tied to their
original build receipts.


Changes and qualification
-------------------------

Utility-extension operations now use their required API capabilities instead of
an exact Vortex version allowlist. Newer and unknown versions can attempt the
integration. State, instance, path, dependency, and recovery checks remain active.

The build passed all 292 automated tests. The exact final archive passed the
isolated native sequence on Vortex 2.10.0: settings isolation, startup, install,
update, disable, removal, disabled restoration, enable, replacement, rollback,
intentional load-failure detection, and recovery. The test instance closed normally.
These results qualify the observed host and operations, not future versions or
gameplay. They supplement [the acceptance history](extension-acceptance.md).

Local-only native receipt:
`.codex-temp/extension-native-439029a2-439e-414d-83be-2dbc775259c6/native-acceptance.json`.


Publication verification
------------------------

- [Nexus page](https://www.nexusmods.com/site/mods/2303), existing group `7955385`.
- Primary Main version: `1.2.4`; predecessor `1.2.3` is archived.
- Immutable version ID: `9856949956868`; game-scoped file ID: `12548`.
- Page API confirms the published page version and primary download identity.
- Changelog and stable file description match the reviewed upload plan.
- All 27 downloaded repacked members match by path, size, and SHA-256.
- The page description remains unchanged. Its optional browser review timed out
  before any save; the API comparison confirms no description change.
- The Vortex extension catalog still advertised `1.2.3` immediately after upload.
  Direct download availability does not establish catalog propagation.

Uploaded archive SHA-256:
`998f14393bc542cca8236c1d22faada90a1f262c96274350c70fbfb21878ae37`.

Local-only plans, metadata, downloaded archive, comparison helpers, catalog result,
and qualification copy are retained under
`.codex-temp/nexus-124-6f259e0b59df485385e84b176ac72a37/`.
The completed upload journal is
`.codex-temp/nexus-releases/28ca1f4b3bcf9c303fb55b5e5099d56baa111ce0d715ee391f93ed173a66a531.json`.
The native fixture retains approximately 14.4 MB of test and recovery evidence;
release verification adds approximately 0.25 MB. No commit or push was performed.
