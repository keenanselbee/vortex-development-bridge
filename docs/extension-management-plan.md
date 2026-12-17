Extension management plan
=========================

Status: implementation scope updated 2026-11-04. The utility-extension commands
are implemented; see [the current workflow](extension-workflow.md). Native acceptance
is recorded separately. The broader game-support migration adapter and bridge
self-updates remain deferred. The original design below records that larger scope;
it must not be interpreted as a claim that every migration is supported.

The purpose is to let extension authors install, update, test, replace, and recover
their extensions from a repeatable development workflow. Elden Ring ME3 Support is
the first intended integration case; the bridge must remain reusable across games.


User workflow and commands
--------------------------

Use a dedicated `extensions` command group and a corresponding page section. Keep
game-mod `finish`, `stage`, and `deploy` semantics unchanged. Commands that change
state prepare a reviewable plan first; applying an exact plan is a separate action.
These names and examples are proposed contracts, not runnable instructions.

| Proposed command | Behavior |
| --- | --- |
| `extensions list` | Inventory installed, enabled, loaded, and failed extensions in one named Vortex instance |
| `extensions status --operation <id>` | Read lifecycle progress and verification evidence |
| `extensions install --archive <zip>` | Plan a new installation or an update of the same registered identity |
| `extensions enable <id>` | Plan enablement after dependency and conflict checks |
| `extensions disable <id>` | Plan disablement, showing affected dependants and game support |
| `extensions remove <id>` | Plan recoverable removal of the exact installation, retaining settings and backups |
| `extensions replace <old-id> --archive <zip>` | Plan an explicit handover between different extension identities |
| `extensions rollback --operation <id>` | Plan restoration from a retained operation's verified backup |
| `extensions apply --plan <id>` | Revalidate and execute the exact reviewed plan |
| `extensions restart --operation <id>` | Request a supervised graceful restart for that pending operation |

Every command identifies a Vortex instance explicitly, or uses an explicitly
registered default. An instance binds the executable, user-data directory, plugins
root, and bridge endpoint. A bridge queue directory alone is not an instance.
Show these targets in the preview. Do not silently fall back to the main user profile.

An applied request authorizes only its bound files, identities, state changes, and
restart choice. Do not request the same permission at every internal phase. If the
target, archive, dependency set, or live state changes, invalidate the plan rather
than expanding its authority. Disable/remove must show consequences for dependent
extensions and refuse unresolved dependencies rather than cascading automatically.


Architecture and compatibility
------------------------------

Add an extension protocol namespace with advertised capabilities and its own schema
version. Old clients/bridges must reject unsupported extension requests without
falling through to game-mod operations. Keep existing protocol consumers compatible.

The in-Vortex adapter inventories extension state, uses supported lifecycle actions,
checks load failures, and records results. The external bundled client/helper owns
durable supervision across Vortex exit, restart, and failure to start. Do not ask a
running extension to finish work after its hosting process has stopped.

Prefer supported Vortex installation and state APIs. Verify local ZIP installation,
catalog/download installation, enablement, removal, and callback semantics against
each natively qualified Vortex version. Admit operations through their required API
capabilities, including on newer or unknown hosts, without an exact-version allowlist
or arbitrary major-version ceiling. Keep version information for diagnostics and
record native qualification separately from capability availability. All instance,
state, path, dependency, and recovery guards still apply. Catalog install events are
not proof that arbitrary local development archives use the same route. Unsupported APIs produce an explicit
capability limitation; do not edit live LevelDB as a fallback.

If an operation requires direct filesystem replacement, perform it only after
verified clean Vortex shutdown, with validated plugin roots and a retained journal.
An external helper may only perform defined extension operations and launch the
registered Vortex executable with validated instance arguments. Queue requests must
never contain arbitrary commands, shell fragments, or executable hooks.

Protect bundled/core extensions and bridge self-disable/removal in the first version.
Defer bridge self-updates until independent recovery is qualified. Display names
alone are insufficient identity: bind the installed extension key, canonical path,
manifest identity, version, and inventory hash. Keep Nexus page/file identity separate.


Plans, backups, and recovery
---------------------------

Store immutable inputs and journals outside all extension installation directories,
in a retained lifecycle store beneath the registered instance's bridge data root.
Do not use disposable scratch directories for the only recovery copy.

A plan records the exact instance, operation, expected installed state, source archive
SHA-256, validated payload inventory, version, previous enabled state, affected
dependencies, restart policy, backup location, and any required migration receipt.
Expire or reject stale plans after relevant state changes; do not use age alone to
decide whether a process or lock is abandoned.

Validate archive paths, Windows aliases, duplicate destinations, links/reparse points,
archive size/file-count limits, and extraction containment before installation.
Inspect metadata without executing the extension. Reject unknown target ownership,
ambiguous duplicate installations, and modified inputs. Hash checks establish the
selected bytes, not that third-party extension code is trustworthy.

Before mutation, check space and make independent, hash-verified copies of affected
files plus the relevant settings snapshot through supported mechanisms. Preserve
unknown files. Serialize against bridge lifecycle work and relevant Vortex operations;
also detect changes from Vortex's own updater/UI rather than assuming a bridge lock
controls them. Never install while a conflicting deployment is in flight.

Journal before each consequential effect and retain its observed result. A directory
swap or a sequence of Vortex actions is not an atomic transaction across application
state. On timeout/crash, mark the effect uncertain, inspect files and Vortex state,
and reconcile before retrying. Do not replay an install/remove action blindly.

Removal means disabling/unregistering through supported APIs and removing the exact
owned installation from the active plugin location after preserving it. It does not
erase extension settings by default. Never purge game deployments, staging folders,
download archives, saves, or unrelated extensions as part of removal.

Rollback restores only the affected files and activation state. It must detect edits
made since the operation and stop before overwriting them. Do not restore a whole
Vortex database snapshot over unrelated later changes. If safe rollback is uncertain,
retain both payloads and provide a concrete recovery report. Backup deletion is a
separate, explicit retention operation, outside this first implementation.


Restart and verification
------------------------

Use distinct states such as `planned`, `prepared`, `applying`, `restart-required`,
`verifying`, `completed`, `failed`, and `needs-recovery`. Retain separate observations
for installed version, configured enabled state, and actually loaded version.

Graceful shutdown/restart is explicit and instance-scoped. Wait for saves, active
operations, and confirmed process exit; do not force-kill Vortex to complete a plan.
Use supported restart mechanisms where available and verify the same user-data
instance returns. Launch only the registered executable, without escalating it.

After restart, compare the expected inventory and activation state, inspect loaded
extension identity/version and failures, and verify the expected game registration
where applicable. A version-specific handshake can strengthen verification for
cooperating development extensions. If the loaded version cannot be established,
report incomplete verification rather than claiming success from disk contents.

Install/enable/replace completes only after its required restart/load checks. Removal
or disablement completes when the expected absence from the loaded set is observed.
The external helper must retain recovery access if the new extension prevents Vortex
or the bridge from loading. Do not require the broken extension to repair itself.


Game-support replacement
------------------------

Replacing the extension that defines a game needs an additional preparation gate.
Inspect all affected profiles, mod types, deployment roots/manifests, tool selection,
and conflicts before enabling the replacement. A generic bridge must not invent how
to translate these structures. Require a versioned, validated preparation receipt
from the game's migration workflow or stop with a clear unsupported-replacement result.

Bind that receipt to the old/new extension identities and inspected state. Preserve
legacy destinations until the migration is ready; do not rely on a late deployment
hook to protect a root change. Ensure only the intended game-support registration
is active after restart. Keep the old extension available for rollback.

For Elden Ring, validate replacement of the existing support extension with ME3
Support separately from ordinary extension updates. Never interpret a root change
or missing deployed files as permission to delete mods. The bridge's generic removal
command must not become a shortcut around ME3 Support's migration gate.


Implementation milestones
--------------------------

| Milestone | Deliverable | Acceptance before proceeding |
| --- | --- | --- |
| 1. Inventory and contracts | Instance registration, capability discovery, extension identities, and read-only list/status | Distinguish installed/enabled/loaded/failed states; reject stale or wrong-instance evidence |
| 2. Plans and backup store | Archive inspection, immutable plans, lifecycle locks, verified backups, and recovery journal | Hostile paths, duplicate IDs, unknown ownership, disk-space failure, and concurrent changes fail safely |
| 3. Install and activation | Supported API adapters, local ZIP installation, enable/disable, and external supervision | New install and same-identity update pass in an isolated Vortex instance; missing required APIs refuse the affected operations |
| 4. Restart and recovery | Graceful restart, loaded-version checks, interrupted-operation inspection, and rollback | Failed startup and interruptions at each mutation boundary retain recoverability; later edits are preserved |
| 5. Remove and replace | Recoverable removal, dependency handling, and game migration preparation gate | Remove/restore and old-to-new game-support handover pass without touching unrelated user data |
| 6. Integration and release | Bridge page, CLI help, ME3 Support consumer, documentation, and release packaging | Native acceptance recorded; public descriptions claim only implemented, qualified behavior |

Start with pure planning/state-machine tests and mocked API contracts. Follow with
an isolated Vortex user-data directory, separate staging, and a disposable game
target. Separate user data alone does not protect a shared game directory.

Include cancelled shutdown, restart timeout, unsupported APIs, a disabled bridge,
missing dependencies, a load-failing extension, simultaneous updater/UI actions,
duplicate request delivery, moved instance roots, wrong backups, and rollback after
user edits. Test ordinary game-mod workflows for regressions. Record actual Vortex
versions and distinguish mocks, file checks, GUI observations, and game acceptance.

Live replacement of a working installation follows a reviewed concrete plan with
its applicable authorization. Development tests and successful ZIP creation alone
do not qualify the feature for broad use.


Descriptions and release handling
---------------------------------

Keep the public full description focused on available behavior and setup, with
release history in the changelog. The utility workflow has its own guide. Broader
game-support replacement remains a protected, deferred capability. Do not publish
new extension-control claims before native qualification.

Preserve the reserved 1.0.0 payload. Before packaging changed documentation or code,
select a new version under
the shared version policy and run the normal release checks. Publish the verified
artifact and reviewed descriptions through the existing Nexus workflow only when
that remote update is authorized. Do not overwrite an earlier release receipt.


Evidence and open questions
---------------------------

The utility implementation adds a separate lifecycle store, archive validation,
instance-bound plans, activation through Vortex's API, offline file swaps, retained
recovery, and loaded-version verification. It requires explicit utility/dependency
metadata and does not implement the broader game-support migration adapter.

Installed Vortex 2.9.0 source maps were inspected. Local ZIP installation is internal
and executes candidate code for dependency inspection; catalog install events are
not a replacement for it. The bridge instead inspects metadata and changes files
only while Vortex is closed. Native qualification remains separate from the passing
mock/API and filesystem tests. See the acceptance record for observations.

Sources: [extension events](https://github.com/Nexus-Mods/Vortex/blob/master/packages/vortex-api/docs/EVENTS.md),
[extension manager](https://github.com/Nexus-Mods/Vortex/blob/master/src/renderer/src/extensions/extension_manager/ExtensionManager.tsx),
[installation lifecycle](https://github.com/Nexus-Mods/Vortex/blob/master/src/renderer/src/extensions/extension_manager/index.ts),
and [Vortex instance arguments](https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Users-Troubleshooting-Command-Line-Parameters).
