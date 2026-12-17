Using the Bridge
================

Install the extension ZIP through Vortex's Extensions screen, enable it and restart
Vortex. For command-line use, extract the same ZIP to a convenient folder and keep
its `client/vdb.cjs` with that release. Node.js 22 or newer is required for the CLI.
The Vortex page needs no separate Node installation. Local use needs no Nexus key.


Quick start
-----------

This example uses a prepared BepInEx mod for Tainted Grail. Replace the sample
paths with yours; keep quotes around paths containing spaces.

1. **Identify the game and layout.** With the game managed and active in Vortex,
   run `node "C:/Tools/VDB/client/vdb.cjs" status`. Use its `activeGameId` for
   `gameId`. An enabled mod's `activeMods[].type` can help identify a mod type, but
   confirm that its staging layout matches your output. `modType: ""` selects the
   game's default deployment type; it is not a universal BepInEx setting. The
   tested Tainted Grail setup deploys this type into `BepInEx/plugins` beneath the
   game folder. Confirm the destination for your installed game support.
2. **Save this as `C:/Projects/My Mod/vdb.json`.** Choose your own project/package
   IDs once and keep them stable. For other games, change the game and mod type.

```json
{
  "schemaVersion": 1,
  "id": "my-mod",
  "gameId": "taintedgrailthefallofavalon",
  "packages": [{
    "id": "main",
    "displayName": "My Mod",
    "installation": "prepared-directory",
    "modType": ""
  }]
}
```

3. **Build and check your mod.** For this layout, the finished file might be
   `C:/Projects/My Mod/output/MyMod/MyMod.dll`. Pass the `output` folder; Vortex
   supplies the `BepInEx/plugins` destination. Including that prefix again would
   create nested folders. Your existing tools compile your code; Finish takes
   the completed staging layout.
4. **Register and finish.** These commands work from any folder:

```powershell
node "C:/Tools/VDB/client/vdb.cjs" register --config "C:/Projects/My Mod/vdb.json"
node "C:/Tools/VDB/client/vdb.cjs" finish --project my-mod --package main --artifact "C:/Projects/My Mod/output" --version 1.0.0
```

Use the returned request ID to check progress:

```powershell
node "C:/Tools/VDB/client/vdb.cjs" wait --request "<returned-request-id>"
node "C:/Tools/VDB/client/vdb.cjs" receipt --request "<returned-request-id>"
```

Queued means the files are saved for Vortex to process. If Vortex is closed, open
it when ready. A new mod remains absent from profiles until you enable it. With the
game closed and your intended profile active, use **Activate and deploy** beside
its retained build on the bridge page. Repeat only for profiles where you want it.

For the next checked build, call `finish` with a new version, such as `1.0.1`.
Updates preserve each profile's enabled/disabled state. The latest submitted update
for matching package/profile work takes priority; this is not numeric version sorting.

Prefer the page? Enter the config path and click **Register**, then enter the
project ID, package ID, prepared directory and version under **Finish a build**.
Choose **Update all game profiles** and inspect **Recent operations**.

**Verify** checks staged files for disabled builds. For enabled builds it also
checks deployed files. The latest action's result appears above **Managed builds**;
scroll the page to see **Recent operations**.


Other choices
-------------

Add `--profile "<profile-id>"` to target one profile; IDs appear in `status`.
Add `--stage-only` and omit `--profile` to retain a build without changing profiles
or deployment. Both choices are also on the page. See [finalization](finalization.md)
for batches, cancellation and rollback. Legacy `stage`/`deploy` commands have
separate behavior; use `finish` for the normal build workflow.


Troubleshooting
---------------

| Result | Next step |
| --- | --- |
| Waiting for Vortex or stale status | Open Vortex with the extension enabled; check again. |
| Waiting for a profile or game | Activate the intended profile or close the running game/tool, as the receipt requests. |
| Bump the version | Use a new version for changed contents, or retry the original files unchanged. |
| Matching package has another mod type | Keep the intended configured type. Review a type-change preview below, or reconcile deployment ownership and types in Vortex; disabling a mod alone does not clear its claims. |
| Prepared or deployed files differ | Inspect the receipt, output layout and conflict winners before retrying. |
| Failed or interrupted | Compare the recorded phase with Vortex state before explicit recovery; do not blindly replay. |
| Waiting for exact Nexus promotion metadata | Use the current extension and inspect the fresh lookup details in the receipt. Known releases may require a refreshed Vortex lookup; do not upload the same release again. |

`doctor` reports client version, bridge location and Vortex status; it does not
repair configuration. `wait` returns exit code 2 while work is pending. A completed
deployment verifies file results, not gameplay correctness.

The bridge recovers confirmed abandoned locks, including reused Windows process
numbers, while retaining evidence. Live or unverifiable owners remain protected.
Waiting over thirty seconds for another operation produces a notification; stale
page results are labeled until processing resumes.


Artifact storage and cleanup
----------------------------

After successful staging, the bridge verifies the registered Vortex copy and
reclaims its redundant `artifacts/<buildId>` intake. Waiting profile updates and
retries use that verified stage, including after a restart. Retained installed
versions remain available for rollback. Source folders, installed staging,
downloads, release archives, and version reservations are preserved.

Cleanup runs one candidate at a time. It does not sweep the historical cache on
startup or delete by age. A failed cleanup leaves the operation's deployment
result unchanged and reports its hold through `status` and the bridge page.
Use the same current release for the client and extension; do not downgrade the
extension while Finish requests are waiting after intake reclamation.

To review historical intake, save a JSON array of 1-100 exact build IDs, such as
`["0123456789abcdef01234567"]`, and run:

```powershell
node client/vdb.cjs plan-artifact-cleanup --project my-mod --package main --builds build-ids.json
node client/vdb.cjs wait --request "<preview-request-id>"
node client/vdb.cjs apply-artifact-cleanup --project my-mod --package main --plan "<preview-request-id>"
node client/vdb.cjs wait --request "<apply-request-id>"
```

Read the completed preview before applying. It records exact eligible files,
logical bytes, and reasons for holding other entries. The normal preview requires
a verified retained stage. Add `--discard-unused` to the **preview** only when
retiring obsolete or never-staged intake. Stop all artifact-producing build scripts
first, including older clients, and leave them stopped until apply completes.
Vortex must be idle. Retirement requires terminal request history, no unresolved
recovery references, no registered mod or profile membership, no staging directory,
and no deployment ownership. Missing build records require an agreeing request
manifest and independently established game identity; absence alone is insufficient.

Apply permanently removes only the reviewed intake. It retains the small identity
and cleanup records, not another payload backup. Changed previews stop before new
deletion. Interrupted deletion retains an exact journal and a `.retiring-` folder;
after resolving the reported hold, preview the same build IDs to review recovery.
Recovery never replays deployment. Reclaimed values are logical payload bytes;
free space on the volume can differ.


Changing a retained mod type
---------------------------

Set the intended `modType` in the project configuration and register it. With the
game closed and its profile active, request a preview using the current client:

```powershell
node client/vdb.cjs plan-mod-type --project my-mod --package main
node client/vdb.cjs wait --request "<preview-request-id>"
node client/vdb.cjs apply-mod-type --project my-mod --package main --plan "<preview-request-id>"
node client/vdb.cjs wait --request "<apply-request-id>"
```

Review the completed preview before applying. It lists every retained version
that would change and the records already using the configured type. This explicit
operation changes only receipt-backed VDB builds that are disabled in every
profile, have no remaining deployment claims, and keep the same merged deployment
folder. Compatible external Nexus/legacy records need their own correction in
Vortex. It does not switch profiles, enable mods, move files, purge, or deploy.
Vortex may mark deployment as necessary after the type change.

If an affected version is enabled or still owns deployed files, stop and reconcile
its ownership in Vortex. Do not edit its database or delete deployment manifests.
If state or bytes change after preview, create and review a new preview. Vortex's
own Mod Type checks remain authoritative and can reject an individual change;
the apply receipt records partial progress and is never replayed automatically.
After verified migration, inspect any earlier failed Finish receipt, then submit
the exact unchanged payload as an explicit retry. Version reservations and old
requests remain intact. Type migration does not retry a failed deployment for you.


Disabling an installed game mod
------------------------------

Version 1.2.5 adds explicit disablement for one installed mod, including third-party
mods, in one active profile. Register a project/package for the managed game first.
The package provides operation context; the selected mod need not belong to it.
Find the exact installed mod ID in Vortex or enabled entries in the CLI status.
Close the game and other tools, and wait for Vortex's current work to finish.

~~~powershell
node client/vdb.cjs plan-mod-disable --project my-mod --package main --profile "<active-profile-id>" --mod "<installed-mod-id>" --deploy
node client/vdb.cjs wait --request "<preview-request-id>"
node client/vdb.cjs receipt --request "<preview-request-id>"
node client/vdb.cjs apply-mod-disable --project my-mod --package main --plan "<preview-request-id>"
node client/vdb.cjs wait --request "<apply-request-id>"
~~~

Omit --deploy at preview time for disable-only. Apply cannot change that choice,
the selected mod, or the profile. The page offers the same preview and apply steps.
Review the displayed name, version, exact IDs, prior state, and deployment choice.

The operation preserves installed files, mod settings, and other profiles.
Disable-only does not remove already-deployed game files. Deployment uses Vortex;
verification checks that the selected installation no longer owns deployment
entries, not that every former filename disappeared. Another conflict winner may
still supply a file. A pending-verification result means Vortex's callback completed
but ownership could not be established; CLI exit 3 requires inspection, not replay.

Changed configuration, profile, target identity, payload, or deployment ownership
invalidates a preview. A running game, active tool, or busy Vortex blocks applying.
Receipts retain previous selection state and effect checkpoints. A deployment
failure can leave the mod disabled. Inspect the receipt and Vortex before recovery:
to finish removal, make a new disable-and-deploy preview for the already-disabled
mod; to restore its prior state, re-enable it in Vortex and deploy after reviewing
current state. No automatic rollback, retry, uninstall, or profile switch occurs.
Automatic Finish updates retain their existing enabled-state preservation.


Installing a third-party game mod
--------------------------------

The separate installation workflow imports an existing local ZIP through Vortex's
stock copy installer. Register a project/package for the managed game first. Its
configured mod type supplies the reviewed deployment destination. The imported
mod retains its third-party identity. Finish continues to accept prepared authored
builds through its existing workflow.

Close the game and other tools. Have at least two existing profiles for the game,
select the intended active profile, and disable previous versions there. Older
versions can remain enabled in other profiles. Restart Vortex with the bridge
enabled before beginning. Other installer, activation, or dependency activity can
invalidate the fresh session; restart and make a fresh preview if requested.

Use **Install a game mod** on the page to list installed records, enter the ZIP
and registered context, and select **Preview installation**. Review the archive
hash, profile, destination, and retained versions before **Install disabled**.
The inventory includes disabled and retained mods. Optional Nexus verification
requires the exact game domain, page ID, and downloadable file ID. Vortex must
resolve those IDs to the same archive hash and size. Ambiguous or conflicting
identity stops the operation.

For the CLI, save an input file such as `C:/Mods/install.json`. Replace the sample
paths, active profile ID, and numeric Nexus IDs with the intended archive's values.
Nexus IDs are strings.

```json
{
  "archivePath": "C:/Mods/Downloads/Example Mod.zip",
  "profileId": "<active-profile-id>",
  "nexus": {
    "gameDomain": "taintedgrailthefallofavalon",
    "gameScopedModId": "1234",
    "gameScopedFileId": "5678"
  }
}
```

Use `"nexus": null` for explicitly local provenance. An optional `expectedSha256`
field pins the original ZIP's lowercase, 64-character SHA-256. The input supports
only these archive, profile, identity, and hash fields.

```powershell
node client/vdb.cjs list-mods --project my-mod --package main --profile "<active-profile-id>"
node client/vdb.cjs wait --request "<inventory-request-id>"
node client/vdb.cjs receipt --request "<inventory-request-id>"
node client/vdb.cjs plan-mod-install --project my-mod --package main --input "C:/Mods/install.json"
node client/vdb.cjs wait --request "<preview-request-id>"
node client/vdb.cjs receipt --request "<preview-request-id>"
node client/vdb.cjs apply-mod-install --project my-mod --package main --plan "<preview-request-id>"
node client/vdb.cjs wait --request "<apply-request-id>"
node client/vdb.cjs receipt --request "<apply-request-id>"
```

Apply uses the exact completed preview. Changed archive bytes, configuration,
profile, retained records, or session state require another preview. The original
ZIP and older installations are retained. New installations stay inactive, with
existing profile choices preserved. An identical retained installation reports its
actual enabled state without changing that choice.

The supported layout copies archive paths exactly. Flat DLLs and nested asset
folders can be inspected. Wrapper folders remain present, so check the complete
layout against the game's expected staging destination. RAR/7z, scripted
installers, generated files, and layout transformations are held for separate
qualification. Dependency installation, activation, and deployment are separate
decisions outside this installation operation.

During installation, Vortex's other UI actions are temporarily blocked. The bridge
can answer the exact reviewed side-by-side version choice while retaining disabled
predecessors. An unexpected installer prompt or uncertain completion requires
inspection. Read the retained request receipt and its download/install IDs, compare
Vortex state, and resolve any open prompt before a new explicit operation. A timeout
can still be followed by a late Vortex callback. Failed or interrupted installation
is never automatically retried, deleted, or rolled back. Verified installed bytes
establish file installation; gameplay compatibility requires separate testing.


Repository development and release
----------------------------------

From a source checkout, use `node src/client/cli.js` in place of the bundled client.
Run `npm ci` once, then `tools/Build-Extension.ps1` for source checks, tests,
bundling and archive verification. Builds never install or deploy. `dist/latest.json`
identifies the latest verified artifact; preserve its receipt and exact payload.
Use `--bridge <directory>` for isolated queue data when testing.

Publishing tools are separate from the everyday mod workflow. See
[Nexus publishing](nexus-workflow.md), [manual acceptance](test-matrix.md) and the
[release checklist](public-release-checklist.md). The development preview uses
the bounded acceptance scope recorded there; deferred checks are not passes.
Keep `releaseReady` false until the final candidate and publication review are
complete. Builds and offline release plans never publish or install anything.
