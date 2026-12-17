Managing development extensions
===============================

The `extensions` commands manage local utility extensions on Windows. They attempt
operations on newer or unknown Vortex versions when the required APIs are available;
there is no exact-version allowlist or major-version ceiling. They are separate from
game-mod Finish and deployment. Install only code you
trust: archive validation checks files and paths, not what extension code will do.

Inventory, activation, disabled registration, and graceful close advertise their
capabilities independently. A missing API disables the operations that need it;
instance, state, path, dependency, and recovery checks still apply. API availability
does not establish native qualification. See [the acceptance record](extension-acceptance.md)
for the exact versions and builds tested in Vortex.

Register your exact Vortex executable and user-data directory first. These examples
run from the extracted bridge download; replace the executable path with yours.

```powershell
node client/vdb.cjs extensions register --user-data "$env:APPDATA/Vortex" --exe "C:/Tools/Vortex/Vortex.exe"
node client/vdb.cjs extensions list --bridge "$env:APPDATA/Vortex/vortex-development-bridge"
```

Registration binds the executable, user-data, plugins, and bridge directories.
No default instance is guessed. For a disposable test instance, register its
separate user-data directory with `--isolated`. The launcher uses Vortex's early
test-environment path overrides because `--user-data` alone does not isolate initial
persistence in 2.9.0. Keep all other Vortex instances closed. Use separate staging
and game folders if you later manage a game in the test instance.


Prepare, review, and apply
-------------------------

Open the registered instance to capture its current state. A utility extension ZIP
must contain root `index.js`, supporting files, and an `info.json` declaration:

```json
{
  "id": "my-development-extension",
  "name": "My Development Extension",
  "author": "Your name",
  "version": "1.0.0",
  "vdbExtension": { "kind": "utility", "dependencies": [] }
}
```

Dependencies are exact installed folder IDs. This is an author contract; the bridge
does not execute archives to infer it. Game-support, unclassified, bundled, and
bridge extensions are protected. Changes stop when enabled user extensions have
unknown dependencies. Game-support migration requires a separate validated adapter;
these commands do not change deployment roots.

```powershell
node client/vdb.cjs extensions install my-development-extension --archive "C:/Builds/extension.zip" --bridge "$env:APPDATA/Vortex/vortex-development-bridge"
```

Review the returned plan's instance, identity, version, hashes, previous activation,
and recovery location. Matching identities update; different identities require
`replace old-id --new-id new-id --archive ...`. The page can also prepare plans.
Close every Vortex instance normally before applying file changes:

```powershell
node client/vdb.cjs extensions apply --plan "<plan-id>" --bridge "$env:APPDATA/Vortex/vortex-development-bridge"
node client/vdb.cjs extensions restart --operation "<plan-id>" --bridge "$env:APPDATA/Vortex/vortex-development-bridge"
node client/vdb.cjs extensions verify --operation "<plan-id>" --bridge "$env:APPDATA/Vortex/vortex-development-bridge"
```

Apply rechecks state, retains independent backups, and swaps complete folders while
Vortex is closed. Restart launches only the bound executable. When supported, it
requests a normal window close first; it never kills Vortex. If close is cancelled,
close normally and retry. Verification requires a new session and the expected
installed, enabled, and loaded identity. Copying files alone is `restart-required`.
Shutdown requests expire after twenty seconds; an expired request cannot close
Vortex later. After offline file changes, reopen the registered instance before
preparing additional work so its inventory reflects those changes.
Native window requests also stop waiting at that deadline so other bridge work can
resume. If a close request was sent but its response is uncertain, inspect Vortex
and close it normally before rerunning that restart operation. The bridge does not
resend an uncertain close request automatically.


Activation, removal, and recovery
--------------------------------

`enable <id>` and `disable <id>` prepare activation plans. Apply these while Vortex
is running, then restart and verify. `remove <id>` prepares recoverable file removal;
close Vortex before applying it. Unrelated extensions, game mods, downloads, and
saves are not deleted.

With Vortex closed, `rollback --operation <id>` or `recover --operation <id>` creates
a new plan from retained backups. Review and apply the new ID. Recovery refuses
later edits, damaged backups, and changes that would break enabled dependencies.
Offline recovery may use the inventory immediately preceding that operation's own
file swap. If another operation changed files afterward, refresh the registered
instance's inventory before preparing recovery. Older plans or journals without
the required inventory revision may also require refreshed inventory and a new plan.
If a restored extension's enabled state changed after the original operation,
reconcile that state explicitly before preparing recovery. Ordinary recovery plans
also become stale after Vortex inventory or session changes. For activation-only recovery, prepare enable or
disable using the original state in the journal; no whole database is restored.

A disabled replacement or restoration may list `registrations` in its plan. Open
the bound Vortex instance and apply to queue its disabled registration. Check status
until `registration-prepared`, close Vortex normally, and apply the same plan again
to change files. This prevents Vortex from enabling a rediscovered extension by
default. Restarting between those phases invalidates that preparation.

Use `status --operation <id>` for progress. `needs-recovery` means an effect may have
occurred: inspect before retrying. Backups, displaced originals, and journals remain
under `vortex-development-bridge/extension-lifecycle/<operation-id>` outside the
installed folders. Automatic backup deletion is not provided.

Exit code 2 indicates pending work; 1 indicates failure or required recovery. A
completed result verifies loading, not later extension behavior or game compatibility.
Activation verification also checks that installed files still match the reviewed plan.
Successful loading and native qualification remain separate from advertised API
capabilities; a newer host is attempted without being reported as already tested.
