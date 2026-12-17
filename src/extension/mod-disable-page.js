"use strict";
const React = require("react");
const client = require("../client/client");
const queue = require("../protocol/queue");
const h = React.createElement;

class ModDisablePanel extends React.Component {
  constructor(props) {
    super(props);
    this.state = { project: "", packageId: "", modId: "", deploy: false, preview: null,
      requestId: null, message: "", busy: false };
  }
  componentDidMount() { this.mounted = true; }
  componentWillUnmount() { this.mounted = false; }
  change(key, value) { this.setState({ [key]: value, preview: null, requestId: null, message: "" }); }
  async refresh() {
    if (!this.state.requestId) return;
    const requestId = this.state.requestId;
    const receipt = await queue.receipt(this.props.root, requestId);
    if (!this.mounted || this.state.requestId !== requestId) return;
    if (receipt.operation === "plan-mod-disable" && receipt.status === "completed") {
      this.setState({ preview: receipt, message: "Review the exact target and deployment choice below before applying." });
    } else {
      const detail = receipt.result || receipt;
      this.setState({ message: `${receipt.status}: ${(detail.disabled
        ? `Mod disabled; deployment ${detail.deployment || "pending"}.`
        : "No completed disablement recorded.")}${receipt.error ? " " + receipt.error : ""}` });
    }
  }
  async run(apply) {
    const reviewed = this.state.preview;
    const snapshot = this.props.snapshot;
    if (snapshot.stale || !snapshot.activeProfileId) return;
    if (apply && (!reviewed || reviewed.result.profileId !== snapshot.activeProfileId)) return;
    this.setState({ busy: true, message: "Submitting...", preview: null });
    try {
      const request = await client.modDisable(this.props.root, this.state.project, this.state.packageId,
        apply ? { planId: reviewed.id } : { modId: this.state.modId,
          profileId: snapshot.activeProfileId, deploy: this.state.deploy });
      if (!this.mounted) return;
      this.setState({ requestId: request.id, message: `Queued: ${request.id}` });
      await this.props.engine.tick();
      await this.refresh();
    } catch (error) { if (this.mounted) this.setState({ message: error.message }); }
    finally { if (this.mounted) this.setState({ busy: false }); }
  }
  render() {
    const s = this.props.snapshot, state = this.state, preview = state.preview?.result;
    const blocked = state.busy || s.stale || !s.activeProfileId || !s.capabilities?.includes("mod-disable-v1");
    const project = s.projects?.find(p => p.id === state.project && p.gameId === s.activeGameId);
    return h("section", null,
      h("h3", null, "Disable an installed mod"),
      h("p", null, "Disable one exact mod in the active profile, including third-party mods. Installed files and other profiles are retained. Deploying updates the game's files through Vortex."),
      ...[["project", "Registered project ID"], ["packageId", "Registered package ID"], ["modId", "Exact installed mod ID"]].map(([key, label]) =>
        h("label", { key, style: { marginRight: 12 } }, label,
          h("input", { className: "form-control", value: state[key], disabled: state.busy,
            onChange: e => this.change(key, e.target.value) }))),
      h("label", null, h("input", { type: "checkbox", checked: state.deploy, disabled: state.busy,
        onChange: e => this.change("deploy", e.target.checked) }), " Deploy after disabling"),
      h("p", null, `Target profile: ${s.profiles?.find(p => p.id === s.activeProfileId)?.name || s.activeProfileId || "none"}`),
      h("button", { className: "btn btn-default", disabled: blocked || !state.modId || !project?.packages?.some(p => p.id === state.packageId),
        onClick: () => this.run(false) }, "Preview disable"),
      state.requestId ? h("button", { className: "btn btn-default", disabled: state.busy,
        onClick: () => this.refresh().catch(error => this.setState({ message: error.message })) }, "Refresh result") : null,
      preview ? h("div", null,
        h("pre", null, JSON.stringify({ modId: preview.modId, name: preview.name, version: preview.version,
          profileId: preview.profileId, profileName: preview.profileName,
          currentlyEnabled: preview.previousEnabled, deploy: preview.deploy }, null, 2)),
        h("button", { className: "btn btn-warning", disabled: blocked || preview.profileId !== s.activeProfileId,
          onClick: () => this.run(true) }, preview.deploy ? "Disable and deploy" : "Disable only")) : null,
      h("p", { role: "status" }, state.message));
  }
}
module.exports = { ModDisablePanel };
