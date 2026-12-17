"use strict";
const React = require("react");
const { MainPage } = require("vortex-api");
const client = require("../client/client");
const { ExtensionPanel } = require("../extensions/page");
const { ModDisablePanel } = require("./mod-disable-page");
const { ModInstallPanel } = require("./mod-install-page");
const h = React.createElement;

function operationSummary(receipt) {
  const prefix = `${receipt.projectId}/${receipt.packageId}: ${receipt.operation} - ${receipt.status}`;
  if (receipt.operation === "apply-mod-install") {
    const detail = receipt.installation || {};
    return [prefix, detail.verification === "verified" ? (detail.enabled ? "Existing enabled installation verified" : "Inactive installation verified")
      : "Installation not yet verified", "No deployment requested", receipt.error || detail.recovery || ""].filter(Boolean).join(" | ");
  }
  if (receipt.operation === "apply-mod-disable") {
    const detail = receipt.disable || {};
    return [prefix, detail.disabled ? "Mod disabled" : "Disablement not confirmed",
      "Deployment: " + (detail.deployment || (detail.deploymentStarted ? "outcome unknown" : "not completed")),
      receipt.error || ""].filter(Boolean).join(" | ");
  }
  if (receipt.error) return `${prefix}: ${receipt.error}`;
  const verification = Array.isArray(receipt.verification) ? receipt.verification : [receipt.verification];
  if (verification.some(item => item?.deployed === "differences")) return `${prefix} | Deployed files differ`;
  if (receipt.operation === "verify" && receipt.status === "completed") {
    if (receipt.verification?.deployed === "not-checked") return `${prefix} | Staged files verified; deployment not checked`;
    if (receipt.verification?.deployed === "verified") return `${prefix} | Staged and deployed files verified`;
  }
  if (receipt.operation === "finish") return `${prefix} | Staging: ${receipt.staging || "pending"} | Deployment: ${receipt.deployment || "pending"}`;
  return prefix;
}

class BridgePage extends React.Component {
  constructor(props) {
    super(props);
    this.state = { snapshot: {}, message: "", requestId: null, busy: false, configPath: "", project: "", packageId: "", artifact: "", version: "0.1.0" };
  }
  componentDidMount() {
    this.mounted = true;
    void this.refresh();
    this.timer = setInterval(() => this.refresh(), 5000);
  }
  componentWillUnmount() { this.mounted = false; clearInterval(this.timer); }
  async refresh() {
    try {
      const snapshot = await client.status(this.props.root);
      if (this.mounted) this.setState(previous => {
        const receipt = snapshot.receipts?.find(item => item.id === previous.requestId);
        return { snapshot, ...(receipt ? { message: operationSummary(receipt) } : {}) };
      });
    } catch (error) { if (this.mounted) this.setState({ message: error.message }); }
  }
  async run(action) {
    this.setState({ busy: true, requestId: null, message: "Working..." });
    try {
      const result = await action();
      if (this.mounted) this.setState({ requestId: result.id || null,
        message: result.id ? `Request ${result.status || "queued"}: ${result.id}` : `Registered ${result.project}` });
      await this.props.engine.tick();
      await this.refresh();
    } catch (error) { if (this.mounted) this.setState({ message: error.message }); }
    finally { if (this.mounted) this.setState({ busy: false }); }
  }
  field(key, label) {
    return h("label", { key, style: { marginRight: 12, display: "inline-block" } }, label,
      h("input", { className: "form-control", value: this.state[key], onChange: event => this.setState({ [key]: event.target.value }) }));
  }
  render() {
    const s = this.state.snapshot, disabled = this.state.busy;
    const action = (label, callback, extraDisabled = false) => h("button", {
      className: "btn btn-default", style: { marginRight: 8 }, disabled: disabled || extraDisabled,
      onClick: () => this.run(callback),
    }, label);
    const builds = s.managed || [];
    const rows = builds.map(build => h("tr", { key: build.id },
      h("td", null, build.name), h("td", null, build.version), h("td", null, build.vdbPublication || "local"),
      h("td", null, h("code", null, build.vdbBuildId)),
      h("td", null, build.enabled ? "Enabled" : "Staged"),
      h("td", null,
        action("Verify", () => client.submit(this.props.root, build.vdbProjectId, build.vdbPackageId, "verify", { buildId: build.vdbBuildId, profileId: build.enabled ? s.activeProfileId : undefined }), build.gameId !== s.activeGameId),
        action("Activate and deploy", () => client.submit(this.props.root, build.vdbProjectId, build.vdbPackageId, "deploy", { buildId: build.vdbBuildId, profileId: s.activeProfileId }), build.gameId !== s.activeGameId || !s.activeProfileId),
      )));
    return h(MainPage, null, h(MainPage.Body, { style: { display: "block", overflow: "auto", minHeight: 0, flex: "1 1 0", padding: 16 } },
      h("h2", null, "Vortex Development Bridge"),
      h("p", null, "Stage mod builds, switch versions and verify deployment. Select a retained build to restore it; build IDs distinguish outputs with the same version."),
      h("p", null, `Active game: ${s.activeGameId || "none"} | Profile: ${s.activeProfileId || "none"}${s.stale ? " | Status is stale" : ""}`),
      s.stale ? h("p", { role: "alert" }, "Bridge status is not updating. Results below may be old; check Vortex notifications for waiting operations or errors.") : null,
      h("p", null, "Prepared copies are reclaimed after verified staging. Installed versions remain available for rollback."),
      s.artifactCleanup?.state ? h("p", { role: "status" }, s.artifactCleanup.state === "reclaimed"
        ? `Last cleanup reclaimed ${(s.artifactCleanup.reclaimedBytes / 1048576).toFixed(1)} MiB.`
        : `Prepared copy retained${Number.isFinite(s.artifactCleanup.expectedHeldBytes) ? ` (expected ${(s.artifactCleanup.expectedHeldBytes / 1048576).toFixed(1)} MiB)` : ""}: ${s.artifactCleanup.reason}`) : null,
      s.artifactCleanup?.error ? h("p", { role: "alert" }, `Cleanup needs attention: ${s.artifactCleanup.error}`) : null,
      h("h3", null, "Register a project"), this.field("configPath", "Project configuration path"),
      action("Register", () => client.register(this.props.root, this.state.configPath)),
      h("h3", null, "Finish a build"),
      ...[["project", "Project ID"], ["packageId", "Package ID"], ["artifact", "Prepared directory"], ["version", "Version"]].map(([key, label]) => this.field(key, label)),
      action("Update all game profiles", () => client.finish(this.props.root, this.state.project,
        [{ packageId: this.state.packageId, artifact: this.state.artifact, version: this.state.version }])),
      action("Update active profile only", () => client.finish(this.props.root, this.state.project,
        [{ packageId: this.state.packageId, artifact: this.state.artifact, version: this.state.version }], s.activeProfileId),
        !s.activeProfileId || s.projects?.find(p => p.id === this.state.project)?.gameId !== s.activeGameId),
      action("Stage only", () => client.finish(this.props.root, this.state.project,
        [{ packageId: this.state.packageId, artifact: this.state.artifact, version: this.state.version }], undefined, true)),
      h("p", null, "Updates preserve each profile's enabled state. Disabled versions update without deployment; enabled versions deploy when that profile is active and the game is closed. Absent mods stay absent. Stage only changes no profiles."),
      h("p", { role: "status" }, this.state.message),
      h(ModDisablePanel, { root: this.props.root, engine: this.props.engine, snapshot: s }),
      h(ModInstallPanel, { root: this.props.root, engine: this.props.engine, snapshot: s }),
      h(ExtensionPanel, { root: this.props.root }),
      h("h3", null, "Managed builds"),
      h("table", { className: "table" }, h("thead", null, h("tr", null, ...["Package", "Version", "Publication", "Build ID", "State", "Actions"].map(x => h("th", { key: x }, x)))), h("tbody", null, ...rows)),
      h("h3", null, "Recent operations"),
      h("ul", null, ...(s.receipts || []).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 20).map(r => h("li", { key: r.id },
        operationSummary(r),
        ...(r.skipped || []).map(item => h("span", { key: item.packageId }, ` | ${item.packageId}: ${item.reason}`)),
        ...(r.profiles || []).map(item => h("span", { key: item.profileId }, ` | Profile ${item.profileId}: ${item.status}${item.reason ? " - " + item.reason : ""}`)),
        r.operation === "finish" && r.status === "pending" && !r.deploymentStarted
          ? action("Cancel", () => require("../protocol/intents").cancel(this.props.root, r.id)) : null,
      ))),
    ));
  }
}
module.exports = { BridgePage };
