"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parse, main, outcomeCode } = require("../src/client/cli");
const { validateRequest } = require("../src/protocol/queue");
const { randomUUID } = require("node:crypto");

function fixture() {
  const calls = [];
  let receipt = { status: "pending" };
  class Component { constructor(props) { this.props = props; } setState(value) { Object.assign(this.state, value); } }
  const context = { module: { exports: {} }, require(name) {
    if (name === "react") return { Component, createElement: (type, props, ...children) => ({ type, props: props || {}, children }) };
    if (name === "../client/client") return {
      modInstall: async (...args) => { calls.push(args); return { id: "request" }; },
      listMods: async (...args) => { calls.push(["inventory", ...args]); return { id: "request" }; },
    };
    if (name === "../protocol/queue") return { receipt: async () => receipt };
    throw new Error("Unexpected dependency");
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../src/extension/mod-install-page.js"), "utf8"), context);
  const panel = new context.module.exports.ModInstallPanel({ root: "queue", engine: { tick: async () => {} }, snapshot: {
    activeGameId: "game", activeProfileId: "active", capabilities: ["mod-install-v1"], projects: [{ id: "context", gameId: "game", packages: [{ id: "main" }] }],
  } });
  panel.mounted = true;
  Object.assign(panel.state, { project: "context", packageId: "main", archivePath: path.resolve("vendor.zip"), modId: "12", fileId: "2" });
  const nodes = node => node && typeof node === "object" ? [node, ...node.children.flatMap(nodes)] : [];
  return { panel, calls, receipt: value => { receipt = value; }, nodes: () => nodes(panel.render()) };
}

test("install page submits exact active profile and Nexus IDs without enable/deploy options", async () => {
  const f = fixture();
  await f.panel.run("preview");
  const input = JSON.parse(JSON.stringify(f.calls[0][3]));
  assert.deepEqual(input, { archivePath: path.resolve("vendor.zip"), profileId: "active",
    nexus: { gameDomain: "game", gameScopedModId: "12", gameScopedFileId: "2" } });
});

test("changed input clears review and changed active profile prevents apply", async () => {
  const f = fixture();
  f.panel.state.preview = { id: "plan", result: { profileId: "active" } };
  f.panel.change("archivePath", "different.zip");
  assert.equal(f.panel.state.preview, null);
  await f.panel.run("apply");
  assert.equal(f.calls.length, 0);
  f.panel.state.preview = { id: "plan", result: { profileId: "other" } };
  await f.panel.run("apply");
  assert.equal(f.calls.length, 0);
});

test("page completed inactive install and uncertain effects remain distinct", async () => {
  const f = fixture();
  f.panel.state.requestId = "request";
  f.receipt({ status: "completed", operation: "apply-mod-install", result: { status: "installed-disabled", verification: "verified", enabled: false } });
  await f.panel.refresh();
  assert.match(f.panel.state.message, /Installed and verified.*inactive.*No deployment/);
  f.receipt({ status: "failed", phase: "mod-install-needs-inspection", error: "Timeout", recovery: "Inspect before retrying" });
  await f.panel.refresh();
  assert.match(f.panel.state.message, /failed.*Timeout.*Inspect/);
  assert.doesNotMatch(f.panel.state.message, /Installed and verified/);
});

test("inventory includes disabled records without offering activation", async () => {
  const f = fixture();
  f.receipt({ status: "completed", operation: "list-mods", result: { mods: [{ id: "retained", selection: { enabled: false } }] } });
  await f.panel.run("inventory");
  assert.equal(f.panel.state.inventory.mods[0].id, "retained");
  assert.equal(f.nodes().some(n => n.type === "button" && /enable|deploy/i.test(n.children.join(" "))), false);
});

test("CLI and queue recognize install preview/apply and reject extra effects", async () => {
  assert.equal(parse(["plan-mod-install", "--input", "request.json"]).input, "request.json");
  await assert.rejects(() => main(["apply-mod-install", "--profile", "wrong"]), /profile/);
  await assert.rejects(() => main(["plan-mod-install", "--deploy"]), /deploy/);
  const request = { id: randomUUID(), protocolVersion: 1, operation: "plan-mod-install", projectId: "context", packageId: "main",
    configHash: "hash", expiresAt: new Date(Date.now()+60000).toISOString(), payload: { archivePath: path.resolve("vendor.zip"), profileId: "active", nexus: null } };
  validateRequest(request);
  assert.throws(() => validateRequest({ ...request, payload: { ...request.payload, enable: true } }));
  assert.equal(outcomeCode({ operation: "apply-mod-install", status: "completed", result: { verification: "verified", enabled: false } }), 0);
  assert.equal(outcomeCode({ operation: "apply-mod-install", status: "failed" }), 1);
});
