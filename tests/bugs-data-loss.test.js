// Data-loss regressions on load, edit and restore.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";
import { shortcuts27, v220Storage, webShortcuts } from "./fixtures/v2.2.0.js";
import { CUSTOM_LIGHT_COLORS, v300Storage } from "./fixtures/v3.0.0.js";

async function load(storage) {
  const browser = setupBrowser(storage);
  const state = await openTab().state();
  return { ...browser, state };
}

const storedNames = (storage) =>
  JSON.parse(storage.getItem("userShortcuts") ?? "[]").map((item) => item.name);

// True if the text still exists anywhere in storage, in place or in a copy.
const survives = (storage, text) =>
  Object.values(storage.snapshot()).some((value) => value.includes(text));

test("loading keeps shortcuts beyond 20 in storage", async () => {
  const { state, storage } = await load(v220Storage(webShortcuts(27)));
  state.get("userShortcuts");
  assert.equal(storedNames(storage).length, 27);
});

test("loading shows every stored shortcut, also beyond 20", async () => {
  const { state } = await load(v220Storage(webShortcuts(27)));
  assert.equal(state.get("userShortcuts").length, 27);
});

test("loading keeps chrome:// and file:// shortcuts", async () => {
  const list = shortcuts27().slice(0, 8);
  const { state, storage } = await load(v220Storage(list));
  state.get("userShortcuts");
  assert.deepEqual(storedNames(storage), list.map((item) => item.name));
});

test("loading keeps a shortcut whose URL has credentials", async () => {
  const list = webShortcuts(6);
  list[1] = { name: "Router", url: "http://admin:secret@192.168.0.1/" };
  const { state, storage } = await load(v220Storage(list));
  state.get("userShortcuts");
  assert.ok(storedNames(storage).includes("Router"));
});

test("a value written by a newer version is not erased", async () => {
  const stored = v300Storage();
  stored["ydd_state_version:userShortcuts"] = "2";
  const { state, storage } = await load(stored);
  state.get("userShortcuts");
  assert.equal(storage.getItem("userShortcuts"), stored.userShortcuts);
});

test("an unreadable value is not erased by loading", async () => {
  const stored = v300Storage();
  stored.todos = '[{"id":1,"text":"Half written';
  const { state, storage } = await load(stored);
  state.get("todos");
  assert.equal(storage.getItem("todos"), stored.todos);
});

test("loading keeps a saved theme that fails validation", async () => {
  const stored = v300Storage({
    userSavedThemes: [
      { id: "theme-1", name: "Paper", colors: { ...CUSTOM_LIGHT_COLORS } },
      { id: "theme-2", name: "Half done", colors: { "--bg-primary": "#fff" } },
    ],
  });
  const { state, storage } = await load(stored);
  state.get("userSavedThemes");
  assert.ok(survives(storage, "Half done"));
});

test("editing after an upgrade loses no shortcut", async () => {
  const { state, storage } = await load(v220Storage());
  const list = state.get("userShortcuts");
  list[0].name = "Renamed";
  precondition(state.set("userShortcuts", list), "the edit was rejected");
  const lost = shortcuts27().slice(1).filter((item) =>
    !survives(storage, `"${item.name}"`)
  );
  assert.deepEqual(lost.map((item) => item.name), []);
});

// Restores a v2.2.0 backup (a flat dump of storage) with the real restore().
async function restoreOldBackup(backup) {
  const browser = setupBrowser();
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const { secondStorage } = await tab.load("secondStorage.js");
  Object.assign(secondStorage, {
    getImage: async () => null,
    saveImage: async () => {},
    deleteImage: async () => {},
    deleteRandomBackgroundQueue: async () => {},
    deleteRandomBackgroundCurrent: async () => {},
  });
  const manager = Object.create(SettingsManager.prototype);
  const input = new FakeElement("input");
  input.files = [{ text: async () => JSON.stringify(backup) }];
  await manager.restore({ target: input });
  precondition(
    browser.log.some(([type]) => type === "reload"),
    "the restore did not complete",
  );
  return browser;
}

test("restoring an old backup keeps shortcuts beyond 20", async () => {
  const { storage } = await restoreOldBackup(v220Storage(webShortcuts(27)));
  assert.equal(storedNames(storage).length, 27);
});

test("restoring an old backup keeps non-web shortcuts", async () => {
  const list = shortcuts27().slice(0, 8);
  const { storage } = await restoreOldBackup(v220Storage(list));
  assert.deepEqual(storedNames(storage), list.map((item) => item.name));
});
// [tests/bugs-data-loss.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
