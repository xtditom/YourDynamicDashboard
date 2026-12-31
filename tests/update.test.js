// state.update: the one-step change that every list edit goes through.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";

const KEY = "completedDefaultTaskIds";
const stored = (storage, key) => JSON.parse(storage.getItem(key));
// This key has no default, so the mutator may be handed undefined.
const append = (value) => (list = []) => [...list, value];

async function twoTabs(initial = {}) {
  const browser = setupBrowser(initial);
  const first = await openTab().state();
  const second = await openTab().state();
  return { ...browser, first, second };
}

test("update applies to what is stored, not to the tab's cache", async () => {
  const { storage, first, second } = await twoTabs({ [KEY]: '["a"]' });
  first.get(KEY);
  second.update(KEY, append("b"));
  assert.equal(first.update(KEY, append("c")), true);
  assert.deepEqual(stored(storage, KEY), ["a", "b", "c"]);
  assert.deepEqual(first.get(KEY), ["a", "b", "c"]);
});

test("update writes nothing when the mutator changes nothing", async () => {
  const { storage, first } = await twoTabs({ [KEY]: '["a"]' });
  storage.writes.length = 0;
  assert.equal(first.update(KEY, () => undefined), true);
  assert.equal(first.update(KEY, (list) => list), true);
  assert.deepEqual(storage.writes, []);
});

test("an update that changes nothing still refreshes a stale tab", async () => {
  const { first, second } = await twoTabs({ [KEY]: '["a"]' });
  const seen = [];
  first.get(KEY);
  first.subscribe((key, value) => seen.push([key, value]));
  second.update(KEY, append("b"));
  first.update(KEY, () => undefined);
  assert.deepEqual(seen, [[KEY, ["a", "b"]]]);
});

test("update rejects an invalid result and keeps the stored value", async () => {
  const { storage, first } = await twoTabs({ searchHistory: "[]" });
  assert.equal(first.update("searchHistory", () => "not a list"), false);
  assert.equal(storage.getItem("searchHistory"), "[]");
});

test("update refuses an async mutator", async () => {
  const { storage, first } = await twoTabs({ [KEY]: '["a"]' });
  assert.throws(() => first.update(KEY, async (list) => list), TypeError);
  assert.deepEqual(stored(storage, KEY), ["a"]);
});

test("update reports a failed write", async () => {
  const { storage, first } = await twoTabs({ [KEY]: '["a"]' });
  storage.full = true;
  assert.equal(first.update(KEY, append("b")), false);
  await settle();
  storage.full = false;
  assert.deepEqual(first.get(KEY), ["a"]);
});

test("update keeps a copy of an unreadable value before replacing it", async () => {
  const { storage, first } = await twoTabs({ [KEY]: "{broken" });
  assert.equal(first.update(KEY, append("b")), true);
  await settle();
  assert.deepEqual(stored(storage, KEY), ["b"]);
  assert.equal(stored(storage, `ydd_recovery:${KEY}`)[0].value, "{broken");
});
// [tests/update.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
