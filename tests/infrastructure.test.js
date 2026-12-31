// Tests of the test tools themselves. All must pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { MemoryStorage } from "./helpers/storage.js";
import { blackThemeStorage } from "./fixtures/black-theme.js";
import { shortcuts27, v220Storage } from "./fixtures/v2.2.0.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

test("storage stub behaves like Web Storage", () => {
  const storage = new MemoryStorage({ a: "1" });
  storage.setItem("b", 2);
  assert.equal(storage.getItem("b"), "2");
  assert.equal(storage.getItem("missing"), null);
  assert.equal(storage.length, 2);
  assert.deepEqual([storage.key(0), storage.key(1)], ["a", "b"]);
  storage.removeItem("a");
  assert.deepEqual(storage.snapshot(), { b: "2" });
  assert.deepEqual(storage.writes, [["set", "b"], ["remove", "a"]]);
});

test("a full storage stub rejects writes and keeps its data", () => {
  const storage = new MemoryStorage({ a: "1" });
  storage.full = true;
  assert.throws(() => storage.setItem("a", "2"), { name: "QuotaExceededError" });
  assert.equal(storage.getItem("a"), "1");
});

test("tabs have separate module state and share storage", async () => {
  setupBrowser();
  const first = await openTab().state();
  const second = await openTab().state();
  assert.notEqual(first, second);
  assert.notEqual(first.constructor, second.constructor);
  first.set("userName", "Alex");
  assert.equal(second.get("userName"), "Alex");
});

test("the v2.2.0 fixture has 27 shortcuts with chrome:// and file:// links", () => {
  const list = JSON.parse(v220Storage().userShortcuts);
  assert.equal(list.length, 27);
  assert.deepEqual(list, shortcuts27());
  assert.ok(list.slice(0, 20).some((item) => item.url.startsWith("chrome://")));
  assert.ok(list.slice(0, 20).some((item) => item.url.startsWith("file://")));
  assert.equal(
    Object.keys(v220Storage()).some((key) => key.startsWith("ydd_state_")),
    false,
  );
});

test("fixtures use only keys that YDD recognises", async () => {
  setupBrowser();
  const { isYddStorageKey } = await openTab().load("storageKeys.js");
  for (const fixture of [v220Storage(), v300Storage(), blackThemeStorage()]) {
    const unknown = Object.keys(fixture).filter((key) =>
      !key.startsWith("ydd_state_version:") && !isYddStorageKey(key)
    );
    assert.deepEqual(unknown, []);
  }
});
// [tests/infrastructure.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
