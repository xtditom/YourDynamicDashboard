// The color theme-init.js paints before the modules load is the color the app
// then applies. The script runs in node:vm against the storage that the real
// settings code wrote, so a changed theme color cannot drift from its copy.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";

const SCRIPT = readFileSync(
  new URL("../src/theme-init.js", import.meta.url),
  "utf8",
);

// What the script paints for the storage as it is now.
function prepaint(storage) {
  const root = new FakeElement("html");
  runInContext(
    SCRIPT,
    createContext({
      localStorage: storage,
      document: {
        documentElement: root,
        baseURI: "https://ydd.test/",
        getElementById: () => null,
        addEventListener() {},
      },
      window: { addEventListener() {} },
      URL,
      console: { log() {}, warn() {}, error() {} },
    }),
  );
  return {
    color: root.style.getPropertyValue("--ydd-prepaint-bg").toLowerCase(),
    root,
  };
}

// A new tab's settings module, after it has applied the stored settings.
async function startup(browser) {
  const tab = openTab();
  const { SettingsManager, THEMES } = await tab.load("modules/settings.js");
  const { secondStorage } = await tab.load("secondStorage.js");
  secondStorage.getImage = async () => null;
  browser.document.body = new FakeElement("body");
  const manager = Object.create(SettingsManager.prototype);
  manager.els = lazyElements({ tabs: [], panes: [], fontFamily: null });
  browser.window.__settingsManagerInstance = manager;
  manager.loadInitialState();
  const shown = (name) =>
    browser.document.body.style.getPropertyValue(name).toLowerCase();
  return { manager, THEMES, shown, state: await tab.state() };
}

// Pre-paint, the color applied now and the color after a reload are one color.
async function assertSame(browser, applied, name, label) {
  const { color, root } = prepaint(browser.storage);
  assert.equal(color, applied, `${label}: painted before the modules`);
  assert.equal(root.style.backgroundColor.toLowerCase(), applied, label);
  const reloaded = await startup(browser);
  assert.equal(reloaded.shown(name), applied, `${label}: after a reload`);
}

test("a first start paints the default theme's color", async () => {
  const browser = setupBrowser();
  const { color } = prepaint(browser.storage);
  const { shown } = await startup(browser);
  assert.equal(color, shown("--bg-primary"));
});

test("every built-in theme paints its own color, in each mode", async () => {
  const { THEMES } = await startup(setupBrowser());
  let cases = 0;
  for (const { id } of THEMES.normal) {
    for (const dark of [null, true, false]) {
      const browser = setupBrowser();
      const app = await startup(browser);
      const theme = app.THEMES.normal.find((item) => item.id === id);
      assert.equal(app.manager.applyNormalTheme(theme), true);
      if (dark !== null) {
        if (!app.manager.isDarkModeAvailableForTheme(theme)) continue;
        app.manager.applyDarkModePreference(dark);
      }
      await assertSame(
        browser,
        app.shown("--bg-primary"),
        "--bg-primary",
        `${id}, ${dark === null ? "as chosen" : dark ? "dark" : "light"}`,
      );
      cases++;
    }
  }
  assert.ok(cases > THEMES.normal.length, `${cases} cases`);
});

test("every gradient paints its first color", async () => {
  const { THEMES } = await startup(setupBrowser());
  assert.ok(THEMES.gradient.length >= 10);
  for (const { id } of THEMES.gradient) {
    const browser = setupBrowser();
    const app = await startup(browser);
    const theme = app.THEMES.gradient.find((item) => item.id === id);
    assert.equal(app.manager.applyGradientTheme(theme), true);
    await assertSame(
      browser,
      app.shown("--gradient-color-1"),
      "--gradient-color-1",
      id,
    );
    assert.equal(
      prepaint(browser.storage).root.getAttribute("data-theme-id"),
      `gradient-${id}`,
    );
  }
});

test("a gradient color chosen by the user is the one painted", async () => {
  const browser = setupBrowser();
  const app = await startup(browser);
  app.manager.applyGradientTheme(app.THEMES.gradient[1]);
  app.manager.updateGradientColor(0, "#123456");
  await assertSame(browser, "#123456", "--gradient-color-1", "chosen color");
});

test("colors left over from another gradient are not painted", async () => {
  const browser = setupBrowser();
  const app = await startup(browser);
  app.manager.applyGradientTheme(app.THEMES.gradient[1]);
  app.manager.updateGradientColor(0, "#123456");
  app.state.set("gradientThemeId", app.THEMES.gradient[2].id);
  const reloaded = await startup(browser);
  assert.equal(
    prepaint(browser.storage).color,
    reloaded.shown("--gradient-color-1"),
  );
});

test("an unknown gradient paints what the app falls back to", async () => {
  const browser = setupBrowser({
    gradientModeActive: "true",
    gradientThemeId: '"retired-gradient"',
  });
  const { color } = prepaint(browser.storage);
  const { shown } = await startup(browser);
  assert.equal(color, shown("--gradient-color-1"));
});

test("generated themes paint their own background", async () => {
  for (const mode of ["dark", "light"]) {
    const browser = setupBrowser();
    const app = await startup(browser);
    assert.equal(app.manager.generateCuratedTheme(mode), true);
    await assertSame(
      browser,
      app.shown("--bg-primary"),
      "--bg-primary",
      `generated ${mode}`,
    );
  }
});

test("a saved preset paints its background", async () => {
  const preset = {
    id: "preset-1",
    name: "Mine",
    type: "dark",
    colors: { "--bg-primary": "#203040" },
  };
  const browser = setupBrowser({
    normalThemeId: JSON.stringify(preset.id),
    userSavedThemes: JSON.stringify([preset]),
    // Left from an earlier theme.
    "custom---bg-primary": '"#eeeeee"',
  });
  assert.equal(prepaint(browser.storage).color, "#203040");
});

test("a stored value that is not a color is not painted", () => {
  const { storage } = setupBrowser({
    normalThemeId: '"custom"',
    "custom---bg-primary": '"url(https://example.com/x)"',
  });
  assert.equal(prepaint(storage).color, "#0a0a0a");
});
// [tests/theme-init.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
