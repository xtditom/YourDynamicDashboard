// Issue #27. On tab restore Firefox sets saved values on the
// hidden colour pickers and fires `input`, and the handlers treated that as a
// user choice. Here the panel is closed and the page has had no user activation.
// This covers the handler's part only; the restore itself needs Firefox
// (tests/run-restore.js).

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

const themeEntries = (storage) =>
  Object.fromEntries(
    Object.entries(storage.snapshot()).filter(([key]) =>
      /^(custom---|normalThemeId$|darkMode$|gradient|autoTheme$)/.test(key)
    ),
  );

function replay(container, id) {
  precondition(
    container.listenerCount("input") > 0,
    "no input handler was attached",
  );
  const picker = new FakeElement("input", id);
  picker.classList.add("color-picker");
  picker.value = "#000000";
  container.fire("input", { target: picker });
}

test("a replayed value on a closed full settings panel is ignored", async () => {
  const { storage } = setupBrowser(v300Storage());
  const tab = openTab();
  const { FullSettingsModal } = await tab.load("modules/settingsModal.js");
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = lazyElements({ tabBtns: [], panes: [] });
  panel.overlay = new FakeElement("div");
  panel.overlay.classList.add("hidden");
  panel.isOpen = false;
  panel._updateColorControlsState = () => {};
  panel.bindCoreEvents();

  const before = themeEntries(storage);
  replay(panel.els.fsColorControls, "fs-color-bg-primary");
  await settle();
  assert.deepEqual(themeEntries(storage), before);
});

test("a replayed value on a closed mini settings popup is ignored", async () => {
  const { storage } = setupBrowser(v300Storage());
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const manager = Object.create(SettingsManager.prototype);
  manager.els = lazyElements({ tabs: [], panes: [] });
  manager.setupEventListeners();

  const before = themeEntries(storage);
  replay(manager.els.colorControls, "bg-primary-picker");
  await settle();
  assert.deepEqual(themeEntries(storage), before);
});
// [tests/bugs-theme.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
