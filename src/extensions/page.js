"use strict";

const React = require("react");
const { Lifecycle } = require("./lifecycle");
const h = React.createElement;

function quotePowerShell(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

class ExtensionPanel extends React.Component {
  constructor(props) {
    super(props);
    this.lifecycle = props.root ? new Lifecycle(props.root) : null;
    this.state = { snapshot: null, message: "", busy: false, id: "", archive: "", newId: "", operationId: "", planResult: null, operation: null };
  }

  componentDidMount() {
    this.mounted = true;
    void this.refresh();
    this.timer = setInterval(() => this.refresh(), 5000);
  }

  componentWillUnmount() { this.mounted = false; clearInterval(this.timer); }

  async refresh() {
    try {
      if (!this.props.root) return;
      if (!this.lifecycle || this.lifecycle.root !== this.props.root) this.lifecycle = new Lifecycle(this.props.root);
      const snapshot = await this.lifecycle.list();
      if (this.mounted) this.setState({ snapshot });
    } catch (error) {
      if (this.mounted) this.setState({ snapshot: null, message: error.message });
    }
  }

  async run(action) {
    if (this.working) return;
    this.working = true;
    this.setState({ busy: true, message: "Working..." });
    try {
      await action();
    } catch (error) {
      if (this.mounted) this.setState({ message: error.message });
    } finally {
      this.working = false;
      if (this.mounted) this.setState({ busy: false });
    }
  }

  async prepare(operation) {
    const result = await this.lifecycle.plan(operation, { id: this.state.id, archive: this.state.archive, newId: this.state.newId });
    if (this.mounted) this.setState({ planResult: result, operation: null, operationId: result.plan.id,
      message: "Plan prepared. Review the exact instance, files, identities, and recovery location below." });
  }

  async applyActivation() {
    const plan = this.state.planResult?.plan;
    if (!plan || !["enable", "disable"].includes(plan.operation)) throw new Error("Only an enable or disable plan can be queued from this page");
    const operation = await this.lifecycle.apply(plan.id);
    if (this.mounted) this.setState({ operation, message: "Activation request queued. Read its operation status; loaded state requires restart verification." });
  }

  async readStatus() {
    const operation = await this.lifecycle.status(this.state.operationId);
    if (this.mounted) this.setState({ operation, message: `Extension operation: ${operation.status}` });
  }

  field(key, label) {
    return h("label", { key, style: { marginRight: 12, display: "inline-block" } }, label,
      h("input", { className: "form-control", value: this.state[key], onChange: event => this.setState({ [key]: event.target.value }) }));
  }

  render() {
    const snapshot = this.state.snapshot, plan = this.state.planResult?.plan;
    const disabled = this.state.busy;
    const action = (label, callback, unavailable = false) => h("button", { className: "btn btn-default",
      style: { marginRight: 8 }, disabled: disabled || unavailable, onClick: () => this.run(callback) }, label);
    const stale = snapshot?.stale;
    const cannotPlan = !snapshot || stale || !this.state.id.trim();
    const rows = (snapshot?.extensions || []).map((entry, index) => h("tr", { key: `${entry.id}:${entry.key || index}` },
      h("td", null, entry.manifest?.name || entry.id), h("td", null, entry.id),
      h("td", null, entry.installed === false ? "Absent" : "Installed"),
      h("td", null, entry.enabled === true ? "Enabled" : entry.enabled === false ? "Disabled" : "Unknown"),
      h("td", null, entry.loaded === true ? "Loaded" : entry.loaded === false ? "Not loaded" : "Unknown"),
      h("td", null, entry.manifest?.version || "Unknown"), h("td", null, entry.loadedVersion || "Unverified"),
      h("td", null, (entry.failures || []).map(value => typeof value === "string" ? value : JSON.stringify(value)).join("; ") || "None reported")));
    const offlinePlan = plan && !["enable", "disable"].includes(plan.operation);
    const command = offlinePlan ? `node client/vdb.cjs extensions apply --plan ${quotePowerShell(plan.id)} --bridge ${quotePowerShell(this.props.root)}` : "";
    return h("section", { "aria-label": "Extension management" },
      h("h3", null, "Extension management"),
      h("p", null, "Register this Vortex instance using the CLI first. Extension plans bind its executable, user-data directory, plugins directory, and bridge endpoint."),
      h("p", null, "Prepare and review utility extension changes here. Close Vortex before applying installation, removal, or replacement from the CLI. Game-support handovers require a migration adapter."),
      action("Refresh extension inventory", () => this.refresh()),
      stale ? h("p", { role: "alert" }, "Extension inventory is stale. The table shows historical observations; open the registered Vortex instance and refresh before preparing changes.") : null,
      h("table", { className: "table" }, h("thead", null, h("tr", null,
        ...["Extension", "Folder ID", "Installed", "Enabled", "Loaded", "Installed version", "Loaded version", "Failures"].map(label => h("th", { key: label }, label)))),
      h("tbody", null, ...rows)),
      ...[["id", "Extension folder ID"], ["archive", "Extension ZIP path"], ["newId", "Replacement folder ID"]].map(([key, label]) => this.field(key, label)),
      ...["install", "enable", "disable", "remove", "replace"].map(operation => action(`Prepare ${operation}`, () => this.prepare(operation),
        cannotPlan || (["install", "replace"].includes(operation) && !this.state.archive.trim()) || (operation === "replace" && !this.state.newId.trim()))),
      h("p", { role: "status" }, this.state.message),
      this.state.planResult ? h("div", null,
        h("h4", null, "Exact extension plan"),
        h("pre", { style: { maxHeight: 420, overflow: "auto", whiteSpace: "pre-wrap" } }, JSON.stringify(this.state.planResult, null, 2)),
        offlinePlan ? h("div", null,
          h("p", null, "After reviewing the plan, close Vortex. From the extracted bridge release folder, run this command in PowerShell:"),
          h("pre", null, command)) : action("Queue activation plan", () => this.applyActivation(), !snapshot || stale || !!this.state.operation),
      ) : null,
      h("h4", null, "Extension operation status"), this.field("operationId", "Extension operation ID"),
      action("Read extension status", () => this.readStatus(), !this.state.operationId.trim()),
      this.state.operation ? h("pre", { style: { maxHeight: 420, overflow: "auto", whiteSpace: "pre-wrap" } }, JSON.stringify(this.state.operation, null, 2)) : null,
    );
  }
}

module.exports = { ExtensionPanel };
