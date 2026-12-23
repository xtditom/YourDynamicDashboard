// Applying a theme saves several values. When storage cannot take one of them,
// none of them changes, and neither does what the page shows.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";

async function startup(browser) {
  const tab = openTab();
  const { SettingsManager, THEMES } = await tab.load("modules/settings.js");
  const { secondStorage } = await tab.load("secondStorage.js");
  secondStorage.getImage = async () => null;
  const manager = Object.create(SettingsManager.prototype);
  manager.els = lazyElements({ tabs: [], panes: [], fontFamily: null });
  browser.window.__settingsManagerInstance = manager;
  manager.loadInitialState();
  const uses = [];
  manager.recordThemePresetUse = (id) => uses.push(id);
  const normal = (id) => THEMES.normal.find((theme) => theme.id === id);
  const shown = () => ({
    background: browser.document.body.style.getPropertyValue("--bg-primary"),
    gradient: browser.document.body.style.getPropertyValue(
      "--gradient-color-1",
    ),
    id: browser.document.body.getAttribute("data-theme-id"),
    mode: browser.document.body.getAttribute("data-theme"),
  });
  return { manager, THEMES, normal, shown, uses, state: await tab.state() };
}

// Writing a new value under `key` fails, as when storage has no more room. The
// writes before it succeed.
function refuse(storage, key) {
  const set = storage.setItem;
  storage.setItem = (name, value) => {
    if (name === key && storage.getItem(name) !== String(value)) {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    set(name, value);
  };
}

// A dark theme with automatic theming on, then storage stops taking `key`.
async function prepared(key, extra = {}) {
  const browser = setupBrowser(extra);
  const app = await startup(browser);
  app.manager.applyNormalTheme(app.normal("theme-1"));
  app.state.set("autoTheme", true);
  refuse(browser.storage, key);
  return {
    ...app,
    browser,
    before: browser.storage.snapshot(),
    look: app.shown(),
  };
}

const unchanged = (app) => {
  assert.deepEqual(app.browser.storage.snapshot(), app.before);
  assert.deepEqual(app.shown(), app.look);
};

test("a preset that cannot be saved whole changes nothing", async () => {
  // The last color of the preset is the value that does not fit.
  const app = await prepared("custom---glow-color");
  const theme = app.normal("theme-3");
  precondition(
    Object.keys(theme.colors).includes("--glow-color"),
    "the theme has no glow color",
  );
  assert.equal(await app.manager.applySelectedTheme(theme), false);
  unchanged(app);
  assert.equal(app.state.get("autoTheme"), true);
  assert.deepEqual(app.uses, []);
});

test("a preset that fits is saved whole", async () => {
  const app = await prepared("unused");
  const theme = app.normal("theme-3");
  assert.equal(await app.manager.applySelectedTheme(theme), true);
  assert.equal(app.state.get("normalThemeId"), "theme-3");
  assert.equal(app.state.get("autoTheme"), false);
  for (const [name, value] of Object.entries(theme.colors)) {
    assert.equal(app.state.get(`custom-${name}`), value, name);
  }
  assert.deepEqual(app.uses, ["theme-3"]);
});

test("a gradient that cannot be saved whole changes nothing", async () => {
  const app = await prepared("gradientColor2");
  assert.equal(
    await app.manager.applySelectedTheme(app.THEMES.gradient[1], true),
    false,
  );
  unchanged(app);
  assert.deepEqual(app.uses, []);
});

test("a generated theme that cannot be saved changes nothing", async () => {
  const app = await prepared("custom---accent-color");
  assert.equal(app.manager.generateCuratedTheme("dark"), false);
  unchanged(app);
});

test("a failed dark mode change leaves the theme and the switch", async () => {
  const app = await prepared("custom---bg-primary");
  app.manager.els.dark = new FakeElement("input", "dark-mode-toggle");
  precondition(app.state.get("darkMode") === true, "not a dark theme");
  app.manager.els.dark.checked = false;
  assert.equal(app.manager.applyDarkModePreference(false), false);
  unchanged(app);
  // The switch is back where the stored theme has it.
  assert.equal(app.manager.els.dark.checked, true);
});

test("a custom background is kept when the theme cannot be saved", async () => {
  const browser = setupBrowser();
  const app = await startup(browser);
  app.manager.applyNormalTheme(app.normal("theme-1"));
  app.manager.hasCustomBackground = () => true;
  let removed = 0;
  app.manager.removeCustomBg = async () => (removed++, true);
  refuse(browser.storage, "custom---glow-color");
  const before = browser.storage.snapshot();

  const applying = app.manager.applySelectedTheme(app.normal("theme-3"));
  // The question about removing the background is answered "yes".
  await settle();
  const confirm = browser.document.body.children.at(-1);
  precondition(confirm, "no confirmation was asked");
  const buttons = [];
  const collect = (element) => {
    if (element.tagName === "BUTTON") buttons.push(element);
    element.children.forEach(collect);
  };
  collect(confirm);
  precondition(buttons.length, "the question has no buttons");
  const ok = buttons.find((button) => /ok|yes/i.test(button.textContent));
  (ok.onclick || (() => ok.click()))();

  assert.equal(await applying, false);
  assert.equal(removed, 0);
  assert.deepEqual(browser.storage.snapshot(), before);
});
