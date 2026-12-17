"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { api, storage } = require("../src/publishing/api");
const { resolveChrome } = require("../src/publishing/browser");

test("Chrome discovery handles x86 and per-user installs, respecting an explicit path", async () => {
  const env = { PROGRAMFILES: "system", "PROGRAMFILES(X86)": "x86", LOCALAPPDATA: "user" };
  const chrome = root => path.join(root, "Google/Chrome/Application/chrome.exe");
  const stat = found => async candidate => {
    if (candidate === found) return { isFile: () => true };
    throw Object.assign(new Error("missing"), { code: "ENOENT" });
  };
  assert.equal(await resolveChrome(null, env, stat(chrome("x86"))), chrome("x86"));
  assert.equal(await resolveChrome(null, env, stat(chrome("user"))), chrome("user"));
  const explicit = path.resolve("custom/chrome.exe");
  assert.equal(await resolveChrome(explicit, env, stat(explicit)), explicit);
  await assert.rejects(resolveChrome("missing.exe", env, stat(chrome("x86"))), /explicit Chrome/);
  await assert.rejects(resolveChrome(null, env, async () => ({ isFile: () => false })), /Chrome was not found/);
});

test("storage diagnostics retain only allowlisted codes and never signed URLs or response text", async t => {
  const secret = "PRIVATE-SIGNATURE";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(`<Error><Code>SignatureDoesNotMatch</Code><Message>${secret}</Message></Error>`, { status: 403 });
  });
  await assert.rejects(storage("PUT", `https://storage.invalid/?signature=${secret}`, "bytes", {}), error => {
    assert.equal(error.code, "NEXUS_STORAGE_HTTP");
    assert.equal(error.httpStatus, 403);
    assert.equal(error.storageCode, "SignatureDoesNotMatch");
    assert.equal(error.outcome, "http-rejection");
    assert.doesNotMatch(error.stack + JSON.stringify(error), /PRIVATE-SIGNATURE/);
    return true;
  });
  assert.equal(calls, 1);
});

test("unrecognized storage codes are omitted and server failure remains uncertain", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("<Code>PrivateSecret</Code>", { status: 503 }));
  await assert.rejects(storage("PUT", "https://storage.invalid", "bytes", {}), error => {
    assert.equal(error.outcome, "unknown");
    assert.equal(error.storageCode, null);
    assert.doesNotMatch(error.stack + JSON.stringify(error), /PrivateSecret/);
    return true;
  });
});

test("transport failure cannot trigger a retry or leak an upstream exception", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; throw new Error("secret URL"); });
  for (const operation of [() => storage("PUT", "https://storage.invalid", "bytes", {}), () => api("POST", "/uploads", {}, { public: true })]) {
    await assert.rejects(operation(), error => {
      assert.equal(error.outcome, "unknown");
      assert.doesNotMatch(error.stack + JSON.stringify(error), /secret URL/);
      return true;
    });
  }
  assert.equal(calls, 2);
});

test("invalid successful API responses retain unknown write outcome", async t => {
  let payload = "not JSON";
  t.mock.method(globalThis, "fetch", async () => new Response(payload));
  for (const value of ["not JSON", '{"unexpected":true}']) {
    payload = value;
    await assert.rejects(api("POST", "/uploads", {}, { public: true }), { code: "NEXUS_RESPONSE", outcome: "unknown" });
  }
});

test("only the repacked-download endpoint accepts its documented unwrapped response", async t => {
  let payload = { download_url: "https://storage.invalid/?signed=private", expires_at: "2026-09-14T01:00:00Z" };
  t.mock.method(globalThis, "fetch", async () => Response.json(payload));
  const route = "/mod-file-versions/9856949954044/download-repacked";
  assert.deepEqual(await api("POST", route, undefined, { public: true }), payload);
  await assert.rejects(api("POST", "/uploads", {}, { public: true }), { code: "NEXUS_RESPONSE" });
  payload = { ...payload, download_url: "http://storage.invalid/?signed=private" };
  await assert.rejects(api("POST", route, undefined, { public: true }), error => {
    assert.equal(error.code, "NEXUS_RESPONSE");
    assert.doesNotMatch(error.stack, /signed=private/);
    return true;
  });
});

test("editor hydration takes precedence over a transient logged-out header", async () => {
  const { openEditor } = await import("../src/publishing/browser-editor.mjs");
  const calls = [];
  const page = {
    goto: async url => calls.push(url),
    getByText: text => ({
      waitFor: async () => calls.push(text), isVisible: async () => true,
      scrollIntoViewIfNeeded: async () => calls.push(text)
    })
  };
  await openEditor(page, "https://www.nexusmods.com/games/site/mods/2303", 1000);
  assert.deepEqual(calls, ["https://www.nexusmods.com/games/site/mods/2303/edit/general", "Short description", "Full description"]);
});

test("editor failure on the login page is classified as login required", async () => {
  const { openEditor } = await import("../src/publishing/browser-editor.mjs");
  const page = {
    goto: async () => {}, url: () => "https://users.nexusmods.com/auth/sign_in",
    getByText: () => ({ waitFor: async () => { throw new Error("editor missing"); } })
  };
  await assert.rejects(openEditor(page, "https://www.nexusmods.com/games/site/mods/2303", 1000), { code: "NEXUS_LOGIN_REQUIRED" });
});
