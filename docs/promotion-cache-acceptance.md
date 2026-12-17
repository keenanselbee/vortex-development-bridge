Nexus Promotion Cache Recovery
==============================

Native observation: 2026-09-13 UTC. This repository-only record documents the
installed 0.1.5 recovery; it is not part of that reserved extension payload.


Failure and correction
----------------------

Grail Floating Text 2.7.0 was already published as Nexus mod 247, file 1646 for
Tainted Grail. Nexus's MD5 endpoint returned the exact file, while Vortex promotion
remained pending. The old request expired without promotion.

The 0.1.4 native retry confirmed that bypassing `lookupModMeta`'s in-memory cache
was necessary but insufficient. Vortex's persistent metadata database returned a
record with the right MD5 and size but no Nexus source, mod ID or file ID. The
bridge correctly refused to import or promote it. Waiting receipts recorded the
incomplete candidate and thirty-second retry deadlines.

Version 0.1.5 additionally uses Vortex's optional Nexus integration to query the
MD5 endpoint when ordinary metadata cannot establish identity. It requires the
remote game domain, mod ID, file ID, MD5 and byte size to match. It retains the
archive SHA-256, staged-file comparison and post-import fingerprint checks.
Neither supplied IDs nor an unattributed hash-only record authorize promotion.

Vortex supplies its authenticated connection. The bridge does not copy account
credentials or persist upstream request objects and exception messages.


Verified native result
----------------------

| Evidence | Result |
| --- | --- |
| Installed extension | 0.1.5; all 23 installed files match the tested build receipt |
| Extension ZIP SHA-256 | `e247db72ddd125aa8150bcd469f85c2d5c49493c5f6897aab2f24387229d13d6` |
| Promotion request | `074e19d9-40e9-46a1-8852-a5bb7c97faa6` |
| Before upgrade | Pending with an unattributed exact-hash candidate under 0.1.4 |
| After upgrade | Same request completed at `2026-09-13T03:10:06.104Z` |
| Promotion result | `publication: verified`, archive ID `CJoredxFQ` |
| Retained build | `bd2949a510302005602e72b7` |
| Nexus identity | `taintedgrailthefallofavalon`, mod `247`, file `1646` |
| Mod archive MD5 | `6352a50b24f6c354fbb489fb3e58ec05` |
| Mod archive size | 1,936,043 bytes |
| Mod archive SHA-256 | `5e8f14bb3391f97b2adc4f32ce6cc27613eb08579cdbb58ac296fb90227af1e2` |

Recovery reused the published archive and existing pending request. It required
no additional Nexus upload. The installed extension version was confirmed from
a fresh bridge snapshot after restart, not just the on-disk manifest.


Automated coverage and limits
-----------------------------

The canonical 0.1.5 build passed all 110 tests, source/JSON checks and archive
checks. Regression coverage exercises cached empty results, persistent
unattributed records, spaced retries, exact remote identity rejection, upstream
error redaction, one import, unchanged profiles and no deployment side effects.
The bundled extension test also checks optional Nexus integration registration.

This observation proves the reported GFT promotion recovered. It does not prove
all games, authentication states, unrelated profile-update cases or gameplay.
The packaged [test matrix](test-matrix.md) retains its pre-installation status;
this later record supplies the bounded native evidence without changing an
already-installed version's payload.

The final fresh snapshot retained the same active profile (`k8cKjFZe0`), all three
profile IDs and all 68 active mod IDs from the pre-upgrade snapshot. GFT 2.7.0 and
Steel and Bone 4.5.0 remained enabled with verified Nexus publication identities.
Their existing finalization receipts both reported completed staging, activation,
deployment and active-profile file verification, with no pending work.
