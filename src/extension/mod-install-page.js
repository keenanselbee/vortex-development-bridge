"use strict";
const React = require("react");
const client = require("../client/client");
const queue = require("../protocol/queue");
const h = React.createElement;

class ModInstallPanel extends React.Component {
  constructor(props) {
    super(props);
    this.state = { project: "", packageId: "", archivePath: "", nexus: true, gameDomain: "", modId: "", fileId: "",
      preview: null, requestId: null, inventory: null, busy: false, message: "" };
  }
  componentDidMount() {
    this.mounted = true;
    this.timer = setInterval(() => { void this.refresh().catch(error => this.mounted && this.setState({ message: error.message })); }, 2000);
  }
  componentWillUnmount() { this.mounted = false; clearInterval(this.timer); }
  change(key, value) { this.setState({ [key]: value, preview: null, requestId: null, message: "" }); }
  async refresh() {
    const id = this.state.requestId;
    if (!id) return;
    const receipt = await queue.receipt(this.props.root, id);
    if (!this.mounted || this.state.requestId !== id) return;
    if (receipt.operation === "plan-mod-install" && receipt.status === "completed") {
      this.setState({ preview: receipt, message: "Review the archive, destination, and retained versions before installing." });
    } else if (receipt.operation === "list-mods" && receipt.status === "completed") {
      this.setState({ inventory: receipt.result, message: "Installed mods include disabled and retained versions." });
    } else {
      const result = receipt.result;
      this.setState({ message: receipt.status === "completed" && result?.verification === "verified"
        ? `${result.status === "already-installed" ? "Existing installation verified" : "Installed and verified"}. ${result.enabled ? "Existing enabled state unchanged" : "Mod remains inactive"}. No deployment requested.`
        : `${receipt.status}: ${receipt.error || receipt.phase || "Waiting for Vortex"}${receipt.recovery ? " " + receipt.recovery : ""}` });
    }
  }
  async run(action) {
    const reviewed = this.state.preview, snapshot = this.props.snapshot;
    if (snapshot.stale || !snapshot.activeProfileId || (action === "apply" && reviewed?.result.profileId !== snapshot.activeProfileId)) return;
    this.setState({ busy: true, message: "Submitting...", preview: null });
    try {
      const input = { archivePath: this.state.archivePath, profileId: snapshot.activeProfileId,
        nexus: this.state.nexus ? { gameDomain: this.state.gameDomain || snapshot.activeGameId,
          gameScopedModId: this.state.modId, gameScopedFileId: this.state.fileId } : null };
      const request = action === "inventory"
        ? await client.listMods(this.props.root, this.state.project, this.state.packageId, snapshot.activeProfileId)
        : await client.modInstall(this.props.root, this.state.project, this.state.packageId,
          action === "apply" ? { planId: reviewed.id } : input);
      if (!this.mounted) return;
      this.setState({ requestId: request.id, message: `Queued: ${request.id}` });
      await this.props.engine.tick();
      await this.refresh();
    } catch (error) { if (this.mounted) this.setState({ message: error.message }); }
    finally { if (this.mounted) this.setState({ busy: false }); }
  }
  render() {
    const state = this.state, s = this.props.snapshot, preview = state.preview?.result;
    const blocked = state.busy || s.stale || !s.activeProfileId || !s.capabilities?.includes("mod-install-v1");
    const context = s.projects?.find(p => p.id === state.project && p.gameId === s.activeGameId)?.packages?.some(p => p.id === state.packageId);
    const fields = [["project", "Registered project ID"], ["packageId", "Registered package ID"], ["archivePath", "Local ZIP path"]];
    if (state.nexus) fields.push(["gameDomain", "Nexus game domain (defaults to active game)"], ["modId", "Nexus page ID"], ["fileId", "Nexus downloadable file ID"]);
    return h("section", null,
      h("h3", null, "Install a game mod"),
      h("p", null, "Install a reviewed copy-only ZIP while retaining older versions. New installations stay inactive. No deployment or dependency installation is requested."),
      h("p", null, "Start in a fresh Vortex session with at least two game profiles. Other installer or dependency activity requires a restart before using this workflow."),
      ...fields.map(([key, label]) => h("label", { key, style: { marginRight: 12 } }, label,
        h("input", { className: "form-control", value: state[key], disabled: state.busy, onChange: e => this.change(key, e.target.value) }))),
      h("label", null, h("input", { type: "checkbox", checked: state.nexus, disabled: state.busy,
        onChange: e => this.change("nexus", e.target.checked) }), " Verify Nexus archive identity"),
      h("p", null, `Profile: ${s.profiles?.find(p => p.id === s.activeProfileId)?.name || s.activeProfileId || "none"}`),
      h("button", { className: "btn btn-default", disabled: blocked || !context, onClick: () => this.run("inventory") }, "List installed mods"),
      h("button", { className: "btn btn-default", disabled: blocked || !context || !state.archivePath || (state.nexus && (!state.modId || !state.fileId)),
        onClick: () => this.run("preview") }, "Preview installation"),
      preview ? h("div", null,
        h("pre", null, JSON.stringify({ archive: preview.archive.originalName, bytes: preview.archive.size, sha256: preview.archive.sha256,
          nexus: preview.nexus, profile: preview.profileName, destination: preview.deploymentRoot,
          files: preview.outputFiles.length, retainedVersions: preview.predecessors.map(p => ({ id: p.id, name: p.record.attributes?.name, version: p.record.attributes?.version })),
          mode: "Install inactive; preserve selections; no deployment" }, null, 2)),
        h("button", { className: "btn btn-primary", disabled: blocked || preview.profileId !== s.activeProfileId,
          onClick: () => this.run("apply") }, preview.existing ? "Verify existing installation" : "Install disabled")) : null,
      state.inventory ? h("details", null, h("summary", null, `${state.inventory.mods.length} installed or retained records`),
        h("pre", null, JSON.stringify(state.inventory.mods, null, 2))) : null,
      h("p", { role: "status" }, state.message));
  }
}

module.exports = { ModInstallPanel };
