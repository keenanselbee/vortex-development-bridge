Nexus Release Record: 1.2.9
===========================

Published with user authorization on 2026-11-07 UTC. The exact qualified archive
was uploaded unchanged, and the authored description was saved and reread. This
repository-only record is outside the packaged inputs.


Changes and qualification
-------------------------

The Development Bridge page and client now offer a separate reviewed local ZIP
installation workflow through Vortex's stock copy installer. It retains archive
paths, older versions, and existing profile selections. New installations remain
inactive. Exact optional Nexus association binds game, page, file, archive hash,
and size; complete installed payloads and linked downloads are verified.
Unexpected prompts and partial effects retain their IDs for inspection, without
automatic replay, deletion, or rollback. Installation does not request activation,
deployment, or dependency installation. Finish retains its prepared-build workflow.

Working-library checks exposed Vortex's differing display-version spellings:
FoA Mod Manager resolves as 19.0.0 but installs as 19; VSG resolves as 1.0.1 while
Nexus labels its exact file 1.0.1a. Version labels are retained verbatim in receipts.
Exact archive and Nexus identity, rather than display-label equality, establish
the installed artifact. Changes after preview still invalidate that preview.

Repeated Windows EPERM failures were reproduced at local directory publication
with all VDB hash streams already closed. Client preparation and staging now use
the existing bounded transient-rename policy. Exhaustion retains the failure;
this does not replay installation or deployment.

The canonical build passed all 405 automated tests. The exact candidate contains
27 members and is 190,469 bytes. All three native suites passed on Vortex 2.10.1:
stock ZIP installation (including collision, interruption, cancellation, and page/CLI
checks), mod-disable regression, and utility-extension lifecycle/recovery. Each
instance closed normally. Synthetic fixture metadata is separate from genuine
Nexus identity checks in the working library. The exact receipts are recorded in
local-only `.codex-temp/mod-install-126/qualification-129.json`.

Archive SHA-256:
`d7727effad16c9d9bbfd8db79c173542a16046eec9fd9820579201b27f21ed89`.

Local-only canonical artifact:
`dist/1.2.9-1794030981983/Vortex Development Bridge 1.2.9.zip`.


Candidate history and working-library evidence
---------------------------------------------

Versions 1.2.6, 1.2.7, and 1.2.8 remain reserved for their original payloads and
were not published. The 1.2.6/1.2.7 installer fixture work corrected downloads
ownership initialization and asynchronous synthetic metadata indexing. The exact
1.2.8 ZIP passed 387 automated tests and all three native suites, then exposed the
real display-label mismatch during the inactive FoA Mod Manager install. Its
original failed receipt is retained alongside the successful 1.2.9 reconciliation.

Better UI is held because its retained predecessor contains a linked README that
targets an older Wyrd Sight directory. No Better UI import occurred. Preserve that
existing arrangement rather than silently following or replacing the link.

Final working-instance verification retained all 703 prior mod records, profile
selections, 7,203 config files, thirteen prepared diagnostic configs, and deployment
ownership. The only pre-selection profile difference was Grailwright's normal
last-activated timestamp. Its enabled-mod count remains zero. All eight new records
are disabled; no working-game deployment or gameplay test was requested.

| Package | Installed label | Result |
| --- | --- | --- |
| BetterMovement 1.3.2 | 1.3.2 | Verified, disabled |
| FoA Mod Manager | 19 | Verified, disabled |
| BlockwSpellinOffhand | 1 | Verified, disabled |
| GlowingOres 1.0.3 | 1.0.3 | Verified, disabled |
| VSG | 1.0.1a | Verified, disabled |
| AvalonOptimized | 2.4 | Verified, disabled |
| WyrdSight 1.3.0 | 1.3.0 | Verified, disabled |
| ImmersiveFootsteps | 4.0.0 | Verified, disabled |

FoA Mod Manager's retained install was verified by 1.2.9 without importing or
installing it again. Better Movement was installed by 1.2.8 and reverified through
a fresh 1.2.9 preview. The other six updates installed through 1.2.9. Original
archives and old versions remain intact. The working extension's 1.2.8 rollback
payload is retained under local-only
`.codex-temp/extension-installs/266b6a9b476e439a8c64a89751c058bb/previous-install`.
Per-package requests and holds are in local-only
`.codex-temp/mod-install-126/working-summary.json`.
The old loose Versatile Weapons DLL remains a separate unresolved baseline issue.

The three optional candidates and twelve inaccessible upstream identities remain
held. Avalon Optimized must remain inactive with BetterLOD excluded from the
intended activation selection. No BepInEx dependency update is implied by an
archive install. Gameplay compatibility with Halloween 1.31 remains untested.


Publication and retention
-------------------------

Target: [Nexus page](https://www.nexusmods.com/site/mods/2303), existing group
`7955385`, verified live baseline 1.2.5. The short and file pitches are unchanged.
The reviewed full description adds the third-party installation workflow.
Publication and independent verification completed:

- Main/primary version 1.2.9, immutable version ID `9856949957092`, file ID `12772`.
- Predecessor 1.2.5 archived; no duplicate file group created.
- All 27 Nexus repacked members match by path, size, and SHA-256.
- Published changelog and stable file description match the reviewed plan.
- Full description saved and reread at 10,214 characters; short pitch unchanged
  at 247 characters. The file pitch remains 129 characters.
- The catalog still advertises 1.2.5 immediately after publication. The direct
  Nexus download is independently verified at 1.2.9.

The completed upload journal is local-only
`.codex-temp/nexus-releases/fac12839c423b79f1c7344a6073b4d6ebd5bd962b17144c06ccb03565e9c31df.json`.
Metadata, download, description, and catalog observations are summarized in
local-only `.codex-temp/mod-install-126/publication-summary.json`.

Local-only evidence is retained under `.codex-temp/mod-install-126/`, including
the 1.2.8 working-install failure, preserved before-state, 1.2.9 build logs, and
offline plan. Windows contention reproduction and diagnostics are retained under
`.codex-temp/windows-rename-87f70acd46b64e1baceedd97feaee90c/`.
Approximately 151 MiB across eleven isolated native runs is retained
for qualification, failure diagnosis, and recovery. Successful disposable disable
fixtures cleaned their own payloads after normal closure. Failed evidence was not
swept. The inventory and reproduction references are local-only
`.codex-temp/mod-install-126/native-retention-129.json` and the native receipts.
Original third-party archives, installed versions, and extension rollback payloads
remain protected. No commit or push was performed.


Subsequent local readiness repair
--------------------------------

On 2026-11-07, the user separately authorized resolving the two working-library
holds. Better UI's README was a dangling symbolic link; it was quarantined, and
Better UI 1.1.0 then installed and verified disabled through VDB. The old live
Versatile Weapons 0.7.6 DLL was a stale symbolic link into retained Vortex staging
with no current deployment manifest claim. Only the live link was moved outside
the plugin load path, with link metadata and exact DLL bytes preserved. No staged
DLL or configuration was removed.

Final checks found zero enabled mods in Grailwright and zero live plugin/patcher
DLLs, with all 711 pre-repair mod records, profile selections, and 7,203 config
files unchanged. All nine selected updates are installed inactive. No game was
launched or deployment requested. Local-only repair receipts and recovery notes:
`C:\Repositories\Grailwright\.codex-temp\disabled-test-readiness-20261107-01`.

The saved Nexus URL and source documentation now use the verified public page
`https://www.nexusmods.com/site/mods/2303`; the `/games/site/mods/2303` public route
returned 404. The editor review succeeds with the corrected URL and finds both
descriptions current. The published 1.2.9 archive remains immutable. Source
documentation changes require a future package version, so `releaseReady` is false
until that future candidate is qualified.
