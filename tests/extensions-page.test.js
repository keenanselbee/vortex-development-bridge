"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture() {
  const calls = [];
  let snapshot = { extensions: [], stale: false }, failure;
  class Component {
    constructor(props) { this.props = props; }
    setState(update) { Object.assign(this.state, typeof update === "function" ? update(this.state) : update); }
  }
  class Lifecycle {
    constructor(root) { calls.push(["constructor", root]); }
    async list() { if (failure) throw new Error(failure); return snapshot; }
    async plan(operation, options) {
      calls.push(["plan", operation, options]);
      return { status: "planned", plan: { id: "plan-123", operation, instance: { userData: "isolated" },
        source: { archiveSha256: "exact-hash", files: [{ path: "index.js", sha256: "payload-hash", size: 5 }] } }, recovery: "retained-store" };
    }
    async apply(id) { calls.push(["apply", id]); return { status: "queued", id }; }
    async status(id) { calls.push(["status", id]); return { status: "restart-required", id, events: [{ phase: "files-installed" }] }; }
  }
  const React = { Component, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) };
  const context = { module: { exports: {} }, require(name) {
    if (name === "react") return React;
    if (name === "./lifecycle") return { Lifecycle };
    throw new Error(`Unexpected extension panel dependency: ${name}`);
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve("src/extensions/page.js"), "utf8"), context);
  const panel = new context.module.exports.ExtensionPanel({ root: "C:\\isolated user's data\\bridge" });
  panel.mounted = true;
  const walk = node => node && typeof node === "object" ? [node, ...node.children.flatMap(walk)] : [];
  const nodes = () => walk(panel.render());
  const button = label => nodes().find(node => node.type === "button" && node.children[0] === label);
  const text = () => nodes().flatMap(node => node.children.filter(value => typeof value === "string")).join("\n");
  return { panel, calls, nodes, button, text, snapshot: value => { snapshot = value; }, failure: value => { failure = value; } };
}

test("extension panel shows installed, enabled, loaded, versions, failures, and stale observations", async () => {
  const f = fixture();
  f.snapshot({ stale: true, extensions: [{ id: "demo", manifest: { name: "Example", version: "2.0.0" }, installed: true,
    enabled: false, loaded: true, loadedVersion: "1.0.0", failures: ["Initialization failed"] }] });
  await f.panel.refresh();
  assert.match(f.text(), /Installed\nDisabled\nLoaded\n2.0.0\n1.0.0\nInitialization failed/);
  assert.ok(f.nodes().some(node => node.props.role === "alert" && /historical/.test(node.children[0])));
  f.panel.state.id = "demo";
  assert.equal(f.button("Prepare remove").props.disabled, true);
  f.failure("Register a Vortex instance first");
  await f.panel.refresh();
  assert.match(f.text(), /Register a Vortex instance first/);
  assert.equal(f.panel.state.snapshot, null);
});

test("extension panel prepares all author actions with exact inputs and exposes complete immutable plan evidence", async () => {
  const f = fixture();
  await f.panel.refresh();
  Object.assign(f.panel.state, { id: "old", archive: "C:\\build\\extension.zip", newId: "new" });
  for (const operation of ["install", "enable", "disable", "remove", "replace"]) {
    await f.button(`Prepare ${operation}`).props.onClick();
    const call = f.calls.at(-1);
    assert.equal(call[0], "plan");
    assert.equal(call[1], operation);
    assert.equal(call[2].id, "old");
    assert.equal(call[2].archive, "C:\\build\\extension.zip");
    assert.equal(call[2].newId, "new");
    const evidence = f.nodes().find(node => node.type === "pre" && node.children[0].includes('"archiveSha256"'));
    assert.equal(JSON.parse(evidence.children[0]).plan.source.files[0].sha256, "payload-hash");
    assert.equal(JSON.parse(evidence.children[0]).recovery, "retained-store");
  }
  assert.equal(f.calls.some(call => call[0] === "apply"), false);
});

test("extension panel offers file-operation application only as a correctly quoted offline CLI command", async () => {
  const f = fixture();
  await f.panel.refresh();
  Object.assign(f.panel.state, { id: "old", archive: "extension.zip", newId: "new" });
  for (const operation of ["install", "remove", "replace"]) {
    await f.button(`Prepare ${operation}`).props.onClick();
    assert.equal(f.button("Queue activation plan"), undefined);
    assert.match(f.text(), /close Vortex/);
    assert.ok(f.text().includes("node client/vdb.cjs extensions apply --plan 'plan-123' --bridge 'C:\\isolated user''s data\\bridge'"));
    await assert.rejects(f.panel.applyActivation(), /Only an enable or disable plan/);
  }
  assert.equal(f.calls.some(call => call[0] === "apply"), false);
});

test("extension panel queues only reviewed activation plans and reads retained operation status", async () => {
  for (const operation of ["enable", "disable"]) {
    const f = fixture();
    await f.panel.refresh();
    f.panel.state.id = "demo";
    await f.button(`Prepare ${operation}`).props.onClick();
    await f.button("Queue activation plan").props.onClick();
    assert.deepEqual(f.calls.at(-1), ["apply", "plan-123"]);
    assert.match(f.text(), /Activation request queued/);
    assert.equal(f.button("Queue activation plan").props.disabled, true);
    await f.button("Read extension status").props.onClick();
    assert.deepEqual(f.calls.at(-1), ["status", "plan-123"]);
    assert.match(f.text(), /restart-required/);
    assert.match(f.text(), /files-installed/);
  }
});
