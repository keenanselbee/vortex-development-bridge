"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function fixture() {
  const calls = [];
  let snapshot = {};
  const client = {
    status: async () => snapshot,
    submit: async (...args) => { calls.push(args); return { id: "request", status: "queued" }; },
  };
  class Component {
    constructor(props) { this.props = props; }
    setState(update) { Object.assign(this.state, typeof update === "function" ? update(this.state) : update); }
  }
  const React = { Component, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) };
  const MainPage = { Body: "body" };
  const context = { module: { exports: {} }, require(name) {
    if (name === "react") return React;
    if (name === "vortex-api") return { MainPage };
    if (name === "../client/client") return client;
    if (name === "./mod-disable-page") return { ModDisablePanel: "mod-disable-panel" };
    if (name === "./mod-install-page") return { ModInstallPanel: "mod-install-panel" };
    if (name === "../extensions/page") return { ExtensionPanel: "extension-panel" };
    throw new Error(`Unexpected page dependency: ${name}`);
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve("src/extension/page.js"), "utf8"), context);
  const page = new context.module.exports.BridgePage({ root: "isolated", engine: { tick: async () => {} } });
  page.mounted = true;
  page.state.snapshot = { activeGameId: "game", activeProfileId: "profile", managed: [{
    id: "mod", name: "Test", gameId: "game", vdbProjectId: "test", vdbPackageId: "main", vdbBuildId: "build", enabled: false,
  }] };
  function nodes(node) { return node && typeof node === "object" ? [node, ...node.children.flatMap(nodes)] : []; }
  return { page, calls, snapshot: value => { snapshot = value; }, nodes: () => nodes(page.render()) };
}

test("page Verify checks staging for disabled builds and deployment for enabled builds", async () => {
  for (const enabled of [false, true]) {
    const f = fixture();
    f.page.state.snapshot.managed[0].enabled = enabled;
    const button = f.nodes().find(node => node.type === "button" && node.children[0] === "Verify");
    await button.props.onClick();
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0][3], "verify");
    assert.equal(f.calls[0][4].buildId, "build");
    assert.equal(f.calls[0][4].profileId, enabled ? "profile" : undefined);
  }
});

test("page replaces queued feedback with the matching verification result", async () => {
  const f = fixture();
  const button = f.nodes().find(node => node.type === "button" && node.children[0] === "Verify");
  await button.props.onClick();
  assert.match(f.page.state.message, /queued/);
  f.snapshot({ receipts: [{ id: "unrelated", operation: "verify", status: "failed", error: "Unrelated failure" },
    { id: "request", projectId: "test", packageId: "main", operation: "verify", status: "completed",
      verification: { staged: "verified", deployed: "not-checked" } }] });
  await f.page.refresh();
  assert.match(f.page.state.message, /Staged files verified; deployment not checked/);
  assert.doesNotMatch(f.page.state.message, /queued|differ|Unrelated/);
  assert.ok(f.nodes().some(node => node.type === "li" && node.children[0] === f.page.state.message));
});

test("page keeps real verification differences and failures visible", async () => {
  const f = fixture();
  f.page.state.requestId = "request";
  const receipt = { id: "request", projectId: "test", packageId: "main", operation: "verify", status: "completed",
    verification: { staged: "verified", deployed: "differences" } };
  f.snapshot({ receipts: [receipt] });
  await f.page.refresh();
  assert.match(f.page.state.message, /Deployed files differ/);
  receipt.status = "failed";
  receipt.error = "Staged payload drift";
  await f.page.refresh();
  assert.match(f.page.state.message, /failed: Staged payload drift/);
});

test("stale bridge snapshots visibly distinguish historical results from current processing", () => {
  const f = fixture();
  f.page.state.snapshot.stale = true;
  assert.ok(f.nodes().some(node => node.props.role === "alert" && /Results below may be old/.test(node.children[0])));
  f.page.state.snapshot.stale = false;
  assert.ok(!f.nodes().some(node => node.props.role === "alert"));
});
