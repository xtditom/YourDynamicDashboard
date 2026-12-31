// Behaviour that works in v3.0.0 and must keep working. All must pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";
import { blackGradientStorage } from "./fixtures/black-theme.js";
import {
  CUSTOM_LIGHT_COLORS,
  v300Backup,
  v300Storage,
  v300Values,
} from "./fixtures/v3.0.0.js";

// Shortcuts and tasks are given an id when read, if they have none.
const withoutAddedIds = (items, original) =>
  items.map((item, index) => {
    if ("id" in original[index]) return item;
    const { id, ...rest } = item;
    return rest;
  });

test("reading valid v3.0.0 data returns it and writes nothing", async () => {
  const { storage } = setupBrowser(v300Storage());
  const state = await openTab().state();
  for (const [key, value] of Object.entries(v300Values())) {
    const read = state.get(key);
    assert.deepEqual(
      ["userShortcuts", "todos"].includes(key)
        ? withoutAddedIds(read, value)
        : read,
      value,
      key,
    );
  }
  assert.deepEqual(storage.writes, []);
});

test("reading a black gradient leaves it exactly as stored", async () => {
  const { storage } = setupBrowser(blackGradientStorage());
  const state = await openTab().state();
  assert.equal(state.get("gradientColor1"), "#000000");
  assert.equal(state.get("gradientColor2"), "#000000");
  assert.equal(state.get("gradientModeActive"), true);
  assert.deepEqual(storage.writes, []);
});

test("a save that fails on full storage keeps the old value", async () => {
  const { storage } = setupBrowser(v300Storage());
  const state = await openTab().state();
  const before = storage.snapshot();
  storage.full = true;
  assert.equal(state.set("userName", "Sam"), false);
  assert.equal(state.get("userName"), "Alex");
  assert.deepEqual(storage.snapshot(), before);
});

test("backup entries of v3.0.0 data pass restore validation unchanged", async () => {
  setupBrowser(v300Storage());
  const { getYddStorageEntries, validateYddStorageEntries } = await openTab()
    .load("storageKeys.js");
  const entries = getYddStorageEntries();
  const restored = validateYddStorageEntries(entries);
  assert.deepEqual(Object.keys(restored).sort(), Object.keys(entries).sort());
  for (const key of Object.keys(entries)) {
    if (key === "activeToolTab") continue;
    assert.deepEqual(JSON.parse(restored[key]), JSON.parse(entries[key]), key);
  }
});

// Importing the settings module can itself tidy a cache key, so tests load it
// before taking a snapshot of storage.
async function settingsTab() {
  const tab = openTab();
  await tab.load("modules/settings.js");
  return tab;
}

// Runs the real restore() of the settings module with a chosen backup file.
async function restoreBackup(tab, backup) {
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
}

test("restoring a valid v3.0.0 backup brings back its data and reloads", async () => {
  const { storage, log } = setupBrowser({ userName: JSON.stringify("Other") });
  await restoreBackup(await settingsTab(), v300Backup());
  assert.equal(JSON.parse(storage.getItem("userName")), "Alex");
  assert.equal(JSON.parse(storage.getItem("userShortcuts")).length, 6);
  assert.equal(
    JSON.parse(storage.getItem("custom---bg-primary")),
    CUSTOM_LIGHT_COLORS["--bg-primary"],
  );
  assert.ok(log.some(([type]) => type === "reload"));
});

test("a damaged backup is rejected and changes nothing", async () => {
  const { storage, log } = setupBrowser(v300Storage());
  const tab = await settingsTab();
  const before = storage.snapshot();
  const backup = v300Backup();
  backup.localStorage.userShortcuts = "{not json";
  await restoreBackup(tab, backup);
  assert.deepEqual(storage.snapshot(), before);
  assert.equal(log.some(([type]) => type === "reload"), false);
});

test("a restore that fails while writing rolls back", async () => {
  const { storage, log } = setupBrowser(v300Storage());
  const tab = await settingsTab();
  const before = storage.snapshot();
  const setItem = storage.setItem.bind(storage);
  let failed = false;
  storage.setItem = (key, value) => {
    if (!failed && key === "todos") {
      failed = true;
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    setItem(key, value);
  };
  const backup = v300Backup();
  backup.localStorage.userName = JSON.stringify("Sam");
  await restoreBackup(tab, backup);
  precondition(failed, "the simulated write failure did not happen");
  assert.deepEqual(storage.snapshot(), before);
  assert.equal(log.some(([type]) => type === "reload"), false);
});

// The full settings panel with only what its core event binding needs.
async function fullSettings(tab) {
  const { FullSettingsModal } = await tab.load("modules/settingsModal.js");
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = lazyElements({ tabBtns: [], panes: [] });
  panel.overlay = new FakeElement("div");
  panel.overlay.classList.add("hidden");
  panel.isOpen = false;
  panel._updateColorControlsState = () => {};
  panel.bindCoreEvents();
  return panel;
}

test("a colour picked in the open full settings panel is saved", async () => {
  const { storage, window } = setupBrowser(v300Storage());
  const tab = openTab();
  const panel = await fullSettings(tab);
  panel.isOpen = true;
  panel.overlay.classList.remove("hidden");
  navigator.userActivation.hasBeenActive = true;
  navigator.userActivation.isActive = true;
  window.__settingsManagerInstance = null;

  const picker = new FakeElement("input", "fs-color-bg-primary");
  picker.classList.add("color-picker");
  picker.value = "#112233";
  panel.els.fsColorControls.fire("input", { target: picker });

  assert.equal(JSON.parse(storage.getItem("custom---bg-primary")), "#112233");
  assert.equal(JSON.parse(storage.getItem("normalThemeId")), "custom");
});
// [tests/baseline.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
