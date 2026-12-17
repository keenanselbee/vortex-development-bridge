Vortex Development Bridge
=========================

Send finished mod builds to Vortex, keep older versions for rollback, and update
profiles without changing which mods are enabled. Use the Development Bridge page
or connect the bundled command-line client to your existing build script.

Prepared intake copies are reclaimed after their registered Vortex staging copies
are verified. Retained installed versions still support rollback. Local third-party
ZIP installation is a separate reviewed workflow. See the
[acceptance record](docs/test-matrix.md) for the results and remaining limits.

Installation and first use
-------------------------

1. Install the release ZIP through Vortex's **Extensions** screen, enable it and
   restart Vortex.
2. Open **Development Bridge**. Follow the [setup guide](docs/workflow.md#quick-start)
   to create a project configuration and register it.
3. Send a finished mod folder using **Finish a build**. Choose all game profiles,
   the active profile, or **Stage only**.
4. With the game closed, use **Activate and deploy** once for a new mod in each
   profile where you want it enabled. Later automatic updates keep those choices.

Your game must already be managed by Vortex, and your output folder must match its
deployment layout. Your existing tools compile your code. **Finish a build**
accepts prepared folders. The page requires no separate Node.js installation or
Nexus API key.

To disable one installed game mod, use **Disable an installed mod** on the bridge
page. Preview the exact mod and active profile, choose whether to deploy, and
apply the reviewed plan. This also supports third-party mods. Disabling without
deployment leaves existing game files until the next deployment. See
[the disable workflow](docs/workflow.md#disabling-an-installed-game-mod).

Use **Install a game mod** for a separate, reviewed local ZIP installation.
Ordinary copy layouts retain their archive paths, including nested assets.
New installations stay inactive alongside older versions. Start with a fresh
Vortex session, at least two existing game profiles, and the intended profile
active. Previous versions must be disabled in that active profile. Exact Nexus
page and file IDs can be verified through Vortex before installation. See
[the installation workflow](docs/workflow.md#installing-a-third-party-game-mod)
for preview, recovery, and supported layouts.

For command-line use, install Node.js 22 or newer and extract the release ZIP to a
convenient folder. Run `node client/vdb.cjs help` there. Keep that extracted client
on the same release as the installed extension; a Vortex update does not update a
separate extracted copy.

How updates behave
------------------

Finish can queue files while Vortex is closed. Enabled updates wait for their
profile to become active and the game to close. Disabled mods stay disabled;
absent mods stay absent. The bridge never switches profiles automatically.

Use a new version number when files change. Older builds remain available for
explicit rollback. **Stage only** stores a build without changing profile
selections or deployment. Manual activation and rollback are immediate actions;
close the game first.

Automatic cleanup keeps prepared intake only while it is needed or a safety check
requires review. It preserves source folders, installed stages, downloads, release
archives, and version history. Older cache contents can be reviewed with the
[artifact cleanup commands](docs/workflow.md#artifact-storage-and-cleanup).

Read **Recent operations** for the result: queued or staged does not mean deployed.
Verification compares files, including conflict winners; it does not test gameplay.

If a package's intended deployment type changes, the CLI can preview and apply a
guarded correction to its disabled, undeployed retained builds. Review
[the type-change workflow](docs/workflow.md#changing-a-retained-mod-type) first;
normal Finish never changes existing mod types automatically.

Documentation
-------------

| Need | Guide |
| --- | --- |
| Setup, a complete example and troubleshooting | [Using the bridge](docs/workflow.md) |
| Queueing, versions, rollback, batches and cancellation | [Finalization](docs/finalization.md) |
| Supported Vortex operations and boundaries | [Vortex operations](docs/vortex-operations.md) |
| Client/extension data contracts | [Protocol](docs/protocol.md) |
| Extension installation, activation, and recovery | [Extension workflow](docs/extension-workflow.md) |
| What was actually tested | [Acceptance matrix](docs/test-matrix.md) |
| Preparing and publishing the extension | [Release checklist](docs/public-release-checklist.md) and [Nexus workflow](docs/nexus-workflow.md) |

For bug reports on the [Nexus page](https://www.nexusmods.com/site/mods/2303),
include bridge/Vortex versions, game and game-support extension version,
reproduction steps, expected/actual behavior and the relevant operation result.
Review copied output for personal paths or account information before sharing.

Development extensions
----------------------

Use `node client/vdb.cjs extensions help` for a separate utility-extension workflow
on Windows with the required Vortex APIs. Version 1.2.4 checks each operation's
capabilities instead of blocking newer Vortex versions. Review exact plans before
applying local ZIP installs, updates, activation changes, removal, or replacement. Retained backups support
recovery; restart verification distinguishes installed files from a loaded version.
Extension authors must declare utility classification and dependencies. Game-support
handover, bundled extensions, and bridge self-update/removal remain protected. See
the [extension workflow](docs/extension-workflow.md) for setup and these boundaries.


Development
-----------

Run `npm ci`, then `tools/Build-Extension.ps1` for source checks, bundling and
tests. Builds never install or deploy. Generated files go to ignored `dist/`;
local evidence and scratch files stay in `.codex-temp/`.

Use `node src/client/cli.js` from a checkout. Use Vortex's Extensions screen for
normal installation and upgrades. The repository's `tools/Install-DevExtension.ps1`
only installs when explicitly invoked with its install options.

License
--------

Source-available under [LICENSE](LICENSE): free use and private modification are
permitted. Redistribution, mirrors and repackaging require written permission;
link to the [official download](https://www.nexusmods.com/site/mods/2303).
Bundled third-party components retain their own licenses.
