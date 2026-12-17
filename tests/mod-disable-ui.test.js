"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { main, outcomeCode } = require("../src/client/cli");
const { makeRequest } = require("../src/protocol/queue");

function fixture() {
  const calls = [];
  let receipt = { id: "preview", operation: "plan-mod-disable", status: "completed",
    result: { modId: "third-party", name: "Third party", version: "1.0.0", profileId: "active",
      profileName: "Current", previousEnabled: true, deploy: true } };
  class Component {
    constructor(props) { this.props = props; }
    setState(update) { Object.assign(this.state, typeof update === "function" ? update(this.state) : update); }
  }
  const React = { Component, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) };
  const context = { module: { exports: {} }, require(name) {
    if (name === "react") return React;
    if (name === "../client/client") return { modDisable: async (...args) => { calls.push(args); return { id: "preview" }; } };
    if (name === "../protocol/queue") return { receipt: async () => receipt };
    throw new Error(name);
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve("src/extension/mod-disable-page.js"), "utf8"), context);
  const panel = new context.module.exports.ModDisablePanel({ root: "isolated", engine: { tick: async () => {} },
    snapshot: { activeGameId: "game", activeProfileId: "active", capabilities: ["mod-disable-v1"],
      profiles: [{ id: "active", name: "Current" }], projects: [{ id: "project", gameId: "game", packages: [{ id: "main" }] }] } });
  panel.componentDidMount();
  Object.assign(panel.state, { project: "project", packageId: "main", modId: "third-party", deploy: true });
  function nodes(node) { return node && typeof node === "object" ? [node, ...node.children.flat(Infinity).flatMap(nodes)] : []; }
  return { panel, calls, receipt: value => { receipt = value; }, nodes: () => nodes(panel.render()) };
}

test("disable panel requires a rendered exact preview and pins its deployment choice", async () => {
  const f = fixture();
  assert.ok(!f.nodes().some(n => n.children[0] === "Disable and deploy"));
  await f.panel.run(true);
  assert.equal(f.calls.length, 0);
  await f.panel.run(false);
  assert.equal(f.calls[0][3].modId, "third-party");
  assert.equal(f.calls[0][3].profileId, "active");
  assert.equal(f.calls[0][3].deploy, true);
  const preview = f.nodes().find(n => n.type === "pre");
  assert.match(preview.children[0], /Third party/);
  assert.match(preview.children[0], /currentlyEnabled/);
  const apply = f.nodes().find(n => n.children[0] === "Disable and deploy");
  assert.equal(apply.props.disabled, false);
  await apply.props.onClick();
  assert.equal(f.calls[1][3].planId, "preview");
  assert.equal(Object.keys(f.calls[1][3]).length, 1);
});

test("disable panel invalidates changed fields and blocks stale or switched profiles", async () => {
  const f = fixture();
  await f.panel.run(false);
  f.panel.props.snapshot.activeProfileId = "other";
  await f.panel.run(true);
  assert.equal(f.calls.length, 1);
  f.panel.props.snapshot.activeProfileId = "active";
  f.panel.props.snapshot.stale = true;
  await f.panel.run(true);
  assert.equal(f.calls.length, 1);
  f.panel.change("deploy", false);
  assert.equal(f.panel.state.preview, null);
  assert.equal(f.panel.state.requestId, null);
});

test("disable CLI rejects apply overrides and malformed preview targets", async () => {
  await assert.rejects(main(["apply-mod-disable", "--profile", "other"]), /exact profile/);
  await assert.rejects(main(["apply-mod-disable", "--deploy"]), /options for plan-mod-disable/);
  await assert.rejects(main(["verify", "--mod", "third-party"]), /options for plan-mod-disable/);
  const registration = { config: { id: "project" } };
  for (const payload of [ { modId: "", profileId: "active", deploy: false },
    { modId: "third-party", profileId: "active" },
    { modId: "third-party", profileId: "active", deploy: false, allProfiles: true } ]) {
    assert.throws(() => makeRequest(registration, "main", "plan-mod-disable", payload), /exact mod\/profile/);
  }
  assert.equal(makeRequest(registration, "main", "plan-mod-disable",
    { modId: "Third Party-123", profileId: "active", deploy: false }).operation, "plan-mod-disable");
  assert.equal(outcomeCode({ status: "completed", result: { disabled: true, deployment: "not-requested" } }), 0);
  assert.equal(outcomeCode({ status: "failed", disabled: true, deploymentStarted: true }), 1);
  assert.equal(outcomeCode({ status: "completed", result: { disabled: true, deployment: "pending-verification" } }), 3);
});
