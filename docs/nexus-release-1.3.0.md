Nexus Release Record: 1.3.0
==========================

Published with user authorization on 2026-11-14 UTC. The qualified archive was
uploaded unchanged to the existing main file group. This repository-only record
is outside the packaged inputs.


Changes and qualification
-------------------------

VDB now removes redundant intake after verifying its registered staging copy.
Deferred profile updates and retries reuse that verified stage after cleanup and
restart. Installed versions remain available for rollback. Historical cleanup
uses an exact preview and apply; explicit unused-intake retirement additionally
requires terminal references and absence of profile, installation, and deployment
ownership. Changed identities and unresolved recovery stop removal.

The canonical build passed 457 automated tests. The exact archive passed all four
isolated native suites: artifact cleanup, utility-extension lifecycle, mod disable,
and stock ZIP installation. Native cleanup covered automatic removal, hardlink
deployment, deferred restart/resume, retained-stage rollback, Windows lock
contention and recovery, and cancelled never-staged output. Partial file removal
is covered by automated fault tests, not a native partial-unlink observation.
See [cleanup acceptance](artifact-cleanup-acceptance.md) for receipts and limits.

The 27-member archive is 201,677 bytes, SHA-256
`24c8d6136468bf8b18efaa5cac25dbd514ae5465e7eaf00487153ab4bf433acb`.
Local-only artifact:
`dist/1.3.0-1794646285337/Vortex Development Bridge 1.3.0.zip`.
The matching extension and bundled client are installed locally; the previous
small extension payload is retained for rollback. No working-game deployment was
part of this release.


Publication and independent verification
---------------------------------------

Page: [Vortex Development Bridge](https://www.nexusmods.com/site/mods/2303).

| Identity | Value |
| --- | --- |
| Global mod ID | `9856949946623` |
| Existing file group | `7955385` |
| Immutable version ID | `9856949957255` |
| Game-scoped file ID | `12935` |
| Version and category | `1.3.0`, main and primary |
| Previous main | `1.2.9`, archived |

Fresh API reads verified the published page version, main/primary identity,
matching changelog, unchanged file pitch, and cleared security scan. Nexus briefly
returned a null main-file projection while the new upload was being scanned; the
subsequent read resolved to the expected immutable version. No upload was retried.

An independent authenticated Nexus repacked download matched every member path,
size, and SHA-256. Nexus used compression method 93, so its container SHA-256
`61f4012b1f9907a557204b69a7ee31042c90084513453298f3c7d56b09f248e3`
differs from the uploaded ZIP. The authored full description was saved and reread
exactly; the short description remained unchanged. At 09:12:40 UTC, the separate
Vortex catalog still listed 1.2.9; direct download verification does not imply
catalog freshness.

Local-only plan, download comparison, metadata verification, and description
evidence are under
`.codex-temp/artifact-cleanup-20261114-2a8c3881faf441dfb29751d9232e9c94`.
The completed upload journal is local-only
`.codex-temp/nexus-releases/005ab56fe9998a8d05897366481172fc0d0b1296f4e10a42c6b9a03ad43cadf3.json`.
Historical intake cleanup results are maintained separately in the acceptance
record. No commit or push was performed.
