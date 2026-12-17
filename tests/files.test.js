"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { renameWithRetry } = require("../src/protocol/files");

test("rename retries transient contention with the unchanged source and destination", async t => {
  const attempts = [], delays = [];
  const codes = ["EPERM", "EACCES", "EBUSY"];
  t.mock.method(fs, "rename", async (...paths) => {
    attempts.push(paths);
    if (attempts.length <= codes.length) throw Object.assign(new Error("Contended"), { code: codes[attempts.length - 1] });
  });
  t.mock.method(global, "setTimeout", (callback, delay) => {
    delays.push(delay);
    queueMicrotask(callback);
  });
  await renameWithRetry("prepared-directory", "published-directory");
  assert.deepEqual(attempts, Array.from({ length: 4 }, () => ["prepared-directory", "published-directory"]));
  assert.deepEqual(delays, [25, 50, 75]);
});

test("rename rejects nontransient failures immediately without scheduling another attempt", async t => {
  const failure = Object.assign(new Error("Destination already exists"), { code: "EEXIST" });
  const rename = t.mock.method(fs, "rename", async () => { throw failure; });
  const timeout = t.mock.method(global, "setTimeout", () => { throw new Error("Unexpected retry"); });
  await assert.rejects(renameWithRetry("prepared-directory", "published-directory"), error => error === failure);
  assert.equal(rename.mock.callCount(), 1);
  assert.equal(timeout.mock.callCount(), 0);
});

test("rename exhausts its bounded attempts and preserves the final error and paths", async t => {
  const attempts = [], delays = [], failures = [];
  t.mock.method(fs, "rename", async (...paths) => {
    attempts.push(paths);
    const error = Object.assign(new Error(`Contended attempt ${attempts.length}`), { code: "EPERM" });
    failures.push(error);
    throw error;
  });
  t.mock.method(global, "setTimeout", (callback, delay) => {
    delays.push(delay);
    queueMicrotask(callback);
  });
  await assert.rejects(renameWithRetry("prepared-directory", "published-directory"), error => error === failures[19]);
  assert.deepEqual(attempts, Array.from({ length: 20 }, () => ["prepared-directory", "published-directory"]));
  assert.deepEqual(delays, Array.from({ length: 19 }, (_, index) => Math.min(25 * (index + 1), 250)));
});
