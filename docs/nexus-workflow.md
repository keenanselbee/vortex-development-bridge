Nexus Release Workflow
======================

The repository follows Grailwright's authored short/file/full-description and
reviewed-changelog filenames. Full description uses Nexus BBCode. Local checks
retain the existing 350-character short and 255-character file description limits.
CHANGELOG.txt contains complete history; nexus-changelog.txt starts with exact
TargetVersion and BaselineVersion headers followed by reviewed release entries.

Listing identity and authored copy
---------------------------------

Use the stable title **Vortex Development Bridge** for the page and main file.
The extension belongs on its own Nexus Modding Tools page (`gameDomain: site`),
in the applicable Vortex User Extensions category. Do not publish it as a
Grailwright game mod or install its ZIP through the game's Mods page.

Keep the authored surfaces separate:

| Source | Purpose |
| --- | --- |
| `nexus-short-desc.txt` | Plain-text page summary, at most 350 characters |
| `nexus-file-desc.txt` | Plain-text main-download pitch, at most 255 characters |
| `nexus-full-desc.txt` | Full BBCode page: purpose, requirements, setup, profiles and troubleshooting |
| `CHANGELOG.txt` | Complete local version history |
| `nexus-changelog.txt` | Reviewed changes since the live Nexus baseline, posted under one target version |

`package.json` owns the extension version; the build generates matching `info.json`.
The Nexus upload uses that same version. Page/file titles and short/file pitches
stay stable between ordinary releases. Update the full page when durable behavior
or requirements change, and consolidate unpublished changes into the Nexus changelog.

The full description adapts Grailwright's visual template: a centered size-6 title
and italic subtitle, `[line]` dividers, a bold mod-name opening, six labelled feature
bullets, and `[heading]` size-5 section titles. Use the orange accent `#DA8E35` on
the title and every major header. Keep extension-specific installation and update
instructions; the Grailwright logo, game requirements and config-import prose do
not apply to this independent tool.

Record real values in `mod.json` after the page exists:

| Field | Meaning |
| --- | --- |
| `nexus.url` | Public Nexus page URL |
| `nexus.gameDomain` | `site` for the Modding Tools page |
| `nexus.gameScopedModId` | Page's numeric ID within `site` |
| `nexus.modId` | Global mod ID returned by the API |
| `nexus.groupId` | Stable main file group used for subsequent releases |

An immutable version ID and a game-scoped downloadable file ID belong to the
release receipt; neither replaces the stable group ID. Leave unknown identity
fields unset until verified. Keep the API key only in `NEXUS_API_KEY`.

The configured page is [Vortex Development Bridge](https://www.nexusmods.com/site/mods/2303).
On 2026-09-12 the API verified site page ID `2303`, global mod ID
`9856949946623`, and main file group `7955385`. Its existing main version was
`0.0.1`, immutable version ID `9856949954002`, game-scoped file ID `9682`.
The author's screenshot showed the page as unpublished. These identity checks
do not verify the uploaded archive, publication status or Vortex catalog visibility.
Use the existing group for updates; do not use `-CreateFile` for this page.
The 2026-10-21 API observation showed a published page with main version `1.0.0`.
The local changelog targets the version in `package.json` from that baseline;
release preparation must recheck the live baseline before any upload.
Extension release preparation and the checks before upload/version creation also
compare the complete current build-input list against the reviewed candidate.
Added or removed inputs require a new build and release plan.

First upload and later updates
------------------------------

1. Create the Nexus page and record/verify its page IDs. If a main group already
   exists, configure it rather than creating another.
2. Complete the release checklist and choose the distribution license. Build the
   final extension ZIP after metadata and packaged documentation are finalized.
3. Run local checks and an offline archive preview. Review the exact build receipt.
4. For the first file only, use `tools/Publish-NexusMod.ps1 -CreateFile` to prepare
   an online plan. For later versions use `tools/Publish-NexusMod.ps1` without that
   switch. The live file version supplies the changelog baseline.
5. After release authorization, publish the prepared plan with
   `tools/Publish-NexusMod.ps1 -Publish`. The existing-group path creates a new
   version and archives its previous version. It refuses duplicate version labels.
6. After the first successful upload, verify the returned group ID and record it
   in `mod.json` for future releases. Retain the completed first-upload plan and
   journal before changing that metadata; do not rerun it as a new upload.
7. Compare/save the authored page descriptions through the separate description
   tool, then verify the short description, full page, file pitch, changelog and
   active download independently. A description save does not update the file pitch.
8. Check catalog discovery independently with `node tools/nexus.js catalog`.

Use description-only updates when the intended file version already exists.
The extension's own updates use Vortex's extension installation/update mechanism;
the bridge's game-profile staging and promotion commands are for the mods it manages.
They must not deploy the extension into a game directory.

Nexus's [upload guide](https://github.com/Nexus-Mods/Vortex/wiki/How-to-upload-an-extension-to-nexus)
points to Modding Tools. Its [legacy general packaging guide](https://github.com/Nexus-Mods/Vortex/wiki/LEGACY-General-Packaging-extensions)
documents root `index.js`/`info.json`, stable extension names, matching semantic
versions and a single main download for general extensions. Catalog listing also
requires Nexus review; confirm the current review route for this general tool.
Do not promise automatic discovery solely from a successful upload.

Commands
--------

```powershell
tools/Build-Extension.ps1
node tools/nexus.js check
tools/Publish-NexusMod.ps1 -Offline
tools/Get-NexusLiveState.ps1
tools/Update-NexusDescription.ps1
tools/Update-NexusDescription.ps1 -LoginOnly
tools/Update-NexusDescription.ps1 -Save
tools/Publish-NexusMod.ps1
tools/Publish-NexusMod.ps1 -Publish
```

Check and offline preparation need no account. Online file inspection and uploads
use NEXUS_API_KEY from the environment. It is never stored in project configuration
or sent to storage servers. Description review/save uses a dedicated normal Chrome
profile and playwright-core; npm ci installs the driver, not a separate browser.
The wrapper refuses to attach if its debugging port is already occupied. It does
not launch Chrome with --no-sandbox. Saved descriptions are backed up and reread.

Publication requires a real page URL/global mod ID/game-scoped mod ID in mod.json,
a public license and releaseReady=true. A first upload can use -CreateFile after
the page exists; subsequent releases use the recorded groupId. Distinguish global
mod IDs, game-scoped mod IDs, file-group IDs, immutable version IDs and game-scoped
file IDs. They are not interchangeable.

Preparation writes .codex-temp/nexus-plan.json. Publish consumes that exact plan;
it rechecks source and archive hashes. It retains an upload journal under
.codex-temp/nexus-releases. A known created version can resume later verification
without another upload. An uncertain version/changelog POST is never blindly
repeated. Preserve the journal and reconcile the remote result first.

The publisher sends uploads using Nexus v3's signed storage URLs. Small uploads
include hexadecimal MD5 in the API request, base64 Content-MD5 on storage PUT,
and Content-Disposition with the exact requested filename for the signed request;
larger archives use bounded multipart uploads. Page descriptions remain a separate
browser operation because the inspected API has no general mod-description writer.

Failure diagnosis and recovery
------------------------------

The description helper discovers Chrome in system, x86 and per-user installations.
An explicit `-Chrome` path takes precedence and must exist. It uses only its isolated
profile. The editor must finish loading before a login error is reported; a transient
Log in header is not proof that authentication failed. `-LoginOnly` also verifies
access to the target editor before reporting success.

Each browser run replaces the prior result with a running record. Editor failures
record the last phase, backup path and whether a save was attempted. After an
uncertain save, run a fresh review and compare the stored text before saving again.
The save workflow rereads the target and skips a write when it already matches.
Successful saves are reported only after reopening and comparing both descriptions.

Upload failures preserve the last journal phase and upload ID, with a safe error
code, HTTP status and recovery instruction. Storage diagnostics expose only known
error codes; raw storage XML, signed URLs and upstream exception text are omitted.
Transport failures and server errors retain an unknown outcome. No automatic
retries were added. Even an HTTP rejection requires reconciliation before recovery:
inspect the recorded upload and live version list, retain the failed journal as
evidence, and prepare a fresh upload only after ruling out a created release.
Never repeat an uncertain file-version or changelog POST.

The repacked-download endpoint has an explicitly validated unwrapped response;
other API calls still require their normal data envelope. Repacked ZIP compression
may differ from the uploaded ZIP. Compare member contents, not container hashes.
Zstandard repack verification currently uses the recorded repository-only helper
and a capable Node runtime; it is not a new decoder in the shipped extension.

Extension packaging and discovery
---------------------------------

The ZIP has index.js and info.json at its root. Its bundled client, examples and
dependency licenses are included; repository publishing credentials and sources are
not included. Generated info.json and upload version match package.json.

Publish to the appropriate Vortex extension category on the Nexus site domain,
keeping one active main extension download. Publication and catalog visibility are
separately verified. The current OpenAPI includes unauthenticated GET
https://api.nexusmods.com/v3/vortex/extensions. A live read on 2026-09-10 returned
Ale and Tale Tavern mod 1599, file 6644, version 1.0.1. That exact extension also has
a public review submission; category placement alone is not assumed to guarantee
immediate visibility. Follow current Nexus guidance for general tool extensions.

- https://api.nexusmods.com/openapi.yaml
- https://github.com/Nexus-Mods/Vortex/issues/19193
- https://github.com/Nexus-Mods/Vortex/wiki/LEGACY-General-Packaging-extensions

Promoting a mod build
---------------------

Configure the package's nexus.gameDomain, gameScopedModId and groupId before staging.
Run vdb promote with the completed release journal and the retained build ID. The
extension compares the queued archive to the stage, asks Vortex to resolve its exact
published MD5/size/page/file identity, imports the archive and attaches its download
record. The extension uses Vortex's Nexus connection; it does not store its own API
key. Version labels alone are insufficient.
Version 1 expects archive paths to equal prepared staging paths; installer transforms
require a future explicit mapping adapter. A metadata-only registration change may
reuse an exact completed build when its ownership, game, deployment type and full
staged inventory still match. Queued requests require the current configuration
fingerprint; stale requests must be submitted again.
Promotion may be submitted before the stage consumer finishes. Missing build state,
an inactive target game, and not-yet-indexed exact Nexus metadata remain pending and
retry automatically until the request expires. Failures after an import may have
started are terminal and require inspection before a fresh request.

Promotion bypasses Vortex's in-memory lookup cache because an earlier empty result
can outlive Nexus indexing. Its persistent metadata database can still return an
incomplete cached record. When the lookup cannot prove the exact identity, the
bridge uses Vortex's optional Nexus integration to query MD5 directly. That response
must match the configured Nexus game domain, mod ID, file ID, MD5 and byte size.
Unmatched results or unavailable Nexus access wait thirty seconds before the next
attempt; the receipt records bounded lookup results without upstream request data.
Known page/file IDs still require matching MD5 and size, alongside the
bridge's SHA-256 and staged-file checks. A pending lookup does not require another
upload. After updating the extension and restarting Vortex, an unexpired pending
request resumes automatically; inspect terminal requests before recovery.
