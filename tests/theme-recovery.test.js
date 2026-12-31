// #27: the picker guard, and the offer made for a theme already saved all black.
// Logic only, on a fake DOM. Firefox's restore itself is checked by
// tests/run-restore.js.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { modals, waitForModal } from "./helpers/modals.js";
import { precondition } from "./helpers/expect.js";
import { blackGradientStorage, blackThemeStorage } from "./fixtures/black-theme.js";
import { customThemeValues, v300Storage } from "./fixtures/v3.0.0.js";

const BLACK_KEYS = Object.keys(blackThemeStorage()).filter((key) =>
  key.startsWith("custom---")
);
const DEFAULT_DARK_BG = "#0a0a0a";

const themeEntries = (storage) =>
  Object.fromEntries(
    Object.entries(storage.snapshot()).filter(([key]) =>
      /^(custom---|normalThemeId$|darkMode$|gradient|autoTheme$)/.test(key)
    ),
  );
const stored = (storage, key) => JSON.parse(storage.getItem(key));

function activate() {
  navigator.userActivation.hasBeenActive = true;
}

async function fullPanel(tab, { open = false } = {}) {
  const { FullSettingsModal } = await tab.load("modules/settingsModal.js");
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = lazyElements({ tabBtns: [], panes: [] });
  panel.overlay = new FakeElement("div");
  panel.isOpen = open;
  panel._updateColorControlsState = () => {};
  panel.bindCoreEvents();
  return panel;
}

// The settings module as it loads stored settings at startup.
async function startup(browser) {
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const { secondStorage } = await tab.load("secondStorage.js");
  secondStorage.getImage = async () => null;
  const manager = Object.create(SettingsManager.prototype);
  // The font list needs a real <select>.
  manager.els = lazyElements({ tabs: [], panes: [], fontFamily: null });
  browser.window.__settingsManagerInstance = manager;
  manager.loadInitialState();
  const recovery = await tab.load("themeRecovery.js");
  const state = await tab.state();
  return { tab, manager, recovery, state };
}

function notice(document) {
  const element = document.body.children.findLast((child) =>
    child.classList.contains("ydd-theme-notice")
  );
  if (!element) return null;
  const [close, , actions] = element.children;
  const find = (label) =>
    actions.children.find((button) => button.textContent === label);
  return {
    element,
    buttons: actions.children.map((button) => button.textContent),
    close: () => close.click(),
    useDefault: () => find("Use default theme").click(),
    keepBlack: () => find("Keep black").click(),
  };
}

function pick(panel, id, value) {
  const picker = new FakeElement("input", id);
  picker.classList.add("color-picker");
  picker.value = value;
  panel.fire("input", { target: picker });
}

// Guard

test("a closed panel ignores picker input even after the page was used", async () => {
  const { storage } = setupBrowser(v300Storage());
  const panel = await fullPanel(openTab());
  activate();
  const before = themeEntries(storage);
  pick(panel.els.fsColorControls, "fs-color-bg-primary", "#000000");
  assert.deepEqual(themeEntries(storage), before);
});

test("an open panel ignores picker input before any interaction", async () => {
  const { storage } = setupBrowser(v300Storage());
  const panel = await fullPanel(openTab(), { open: true });
  const before = themeEntries(storage);
  pick(panel.els.fsColorControls, "fs-color-bg-primary", "#000000");
  assert.deepEqual(themeEntries(storage), before);
});

test("an ignored value is replaced in the picker by the real colour", async () => {
  const { document } = setupBrowser(v300Storage());
  const panel = await fullPanel(openTab());
  const picker = document.getElementById("fs-color-bg-primary");
  picker.classList.add("color-picker");
  picker.value = "#000000";
  panel.els.fsColorControls.fire("input", { target: picker });
  assert.equal(picker.value, "#f4efe6");
});

test("a replay on a gradient picker leaves the gradient colours", async () => {
  const { storage } = setupBrowser(v300Storage({
    gradientModeActive: true,
    gradientColor1: "#123456",
    gradientColor2: "#654321",
  }));
  const panel = await fullPanel(openTab());
  const before = themeEntries(storage);
  pick(panel.els.fsColorControls, "fs-color-gradient-1", "#000000");
  pick(panel.els.fsColorControls, "fs-color-bg-primary", "#000000");
  assert.deepEqual(themeEntries(storage), before);
});

test("pickers are given six-digit values", async () => {
  const { document } = setupBrowser(v300Storage(customThemeValues({
    "--bg-primary": "#FFA9D2CC",
    "--bg-secondary": "#abc",
  })));
  const panel = await fullPanel(openTab());
  panel._syncColorPickers();
  const value = (id) => document.getElementById(id).value;
  assert.equal(value("fs-color-bg-primary"), "#ffa9d2");
  assert.equal(value("fs-color-bg-secondary"), "#aabbcc");
});

test("a colour picked in the open mini popup is saved", async () => {
  const { storage } = setupBrowser(v300Storage());
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const manager = Object.create(SettingsManager.prototype);
  manager.els = lazyElements({ tabs: [], panes: [] });
  manager.setupEventListeners();
  manager.els.popup.classList.add("visible");
  activate();
  pick(manager.els.colorControls, "bg-primary-picker", "#112233");
  await settle();
  assert.equal(stored(storage, "custom---bg-primary"), "#112233");
  assert.equal(stored(storage, "normalThemeId"), "custom");
});

test("settings controls ask the browser not to keep their values", async () => {
  setupBrowser();
  const { FullSettingsModal } = await openTab().load(
    "modules/settingsModal.js",
  );
  for (const tag of ["input", "select", "textarea"]) {
    const element = FullSettingsModal.prototype._el.call({}, tag);
    assert.equal(element.getAttribute("autocomplete"), "off", tag);
  }
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const popup = html.slice(
    html.indexOf('id="settings-popup"'),
    html.indexOf("<!-- Dashboard layout -->"),
  );
  const controls = popup.match(/<(input|select|textarea)\b[^>]*>/g);
  precondition(controls?.length > 5, "the mini popup controls were not found");
  for (const control of controls) {
    assert.match(control, /autocomplete="off"/);
  }
});

// Recovery offer

test("an all-black theme shows the default dark one and writes nothing", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const before = themeEntries(browser.storage);
  const { recovery } = await startup(browser);
  await settle();
  assert.equal(recovery.isThemeRecoveryPending(), true);
  assert.ok(notice(browser.document));
  const { body } = browser.document;
  assert.equal(body.style.getPropertyValue("--bg-primary"), DEFAULT_DARK_BG);
  assert.equal(body.getAttribute("data-theme-id"), "default-dark");
  assert.deepEqual(themeEntries(browser.storage), before);
});

for (
  const [name, storage] of [
    ["a black gradient", blackGradientStorage()],
    ["one colour that is not black", {
      ...blackThemeStorage(),
      "custom---glow-color": '"#000001"',
    }],
    ["a black built-in theme id", {
      ...blackThemeStorage(),
      normalThemeId: '"theme-1"',
    }],
    ["an ordinary custom theme", v300Storage()],
  ]
) {
  test(`${name} is not treated as damaged`, async () => {
    const browser = setupBrowser(storage);
    const { recovery } = await startup(browser);
    assert.equal(recovery.isThemeRecoveryPending(), false);
    assert.equal(notice(browser.document), null);
  });
}

test("closing the notice changes nothing and it returns next time", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const before = themeEntries(browser.storage);
  await startup(browser);
  notice(browser.document).close();
  assert.deepEqual(themeEntries(browser.storage), before);
  assert.equal(browser.storage.getItem("ydd_black_theme_kept"), null);
  const next = await startup(browser);
  assert.equal(next.recovery.isThemeRecoveryPending(), true);
});

test("Use default theme copies the originals, then saves it", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { storage } = browser;
  const { recovery } = await startup(browser);
  notice(browser.document).useDefault();
  assert.equal(recovery.isThemeRecoveryPending(), false);
  assert.equal(stored(storage, "normalThemeId"), "default-dark");
  assert.equal(stored(storage, "custom---bg-primary"), DEFAULT_DARK_BG);
  for (const key of BLACK_KEYS) {
    const [copy] = stored(storage, `ydd_recovery:${key}`);
    assert.equal(copy.value, '"#000000"', key);
  }
  const [id] = stored(storage, "ydd_recovery:normalThemeId");
  assert.equal(id.value, '"custom"');
  const order = storage.writes.map(([, key]) => key);
  assert.ok(
    order.indexOf("ydd_recovery:custom---glow-color") <
      order.indexOf("custom---bg-primary"),
  );
});

test("with storage full, Use default theme changes nothing", async () => {
  const browser = setupBrowser(blackThemeStorage());
  await startup(browser);
  const before = themeEntries(browser.storage);
  browser.storage.full = true;
  notice(browser.document).useDefault();
  assert.deepEqual(themeEntries(browser.storage), before);
  await waitForModal(browser.document, /was not saved/);
});

test("Keep black saves only that choice and is not asked again", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const before = themeEntries(browser.storage);
  await startup(browser);
  notice(browser.document).keepBlack();
  assert.deepEqual(themeEntries(browser.storage), before);
  assert.equal(browser.storage.getItem("ydd_black_theme_kept"), "true");
  assert.equal(
    browser.document.body.style.getPropertyValue("--bg-primary"),
    "#000000",
  );
  const next = await startup(browser);
  assert.equal(next.recovery.isThemeRecoveryPending(), false);
});

test("restore and reset forget a kept black theme", async () => {
  const { storage } = setupBrowser(blackThemeStorage());
  storage.setItem("ydd_black_theme_kept", "true");
  const { clearYddLocalStorage } = await openTab().load("storageKeys.js");
  clearYddLocalStorage();
  assert.equal(storage.getItem("ydd_black_theme_kept"), null);
});

test("a stale notice does not overwrite a theme chosen in another tab", async () => {
  const browser = setupBrowser(blackThemeStorage());
  await startup(browser);
  const other = await openTab().state();
  other.set("normalThemeId", "theme-1");
  other.set("custom---bg-primary", "#101010");
  const before = browser.storage.snapshot();
  notice(browser.document).useDefault();
  assert.deepEqual(browser.storage.snapshot(), before);
});

test("choosing another theme withdraws the offer", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { manager, recovery } = await startup(browser);
  const { THEMES } = await openTab().load("modules/settings.js");
  manager.applyNormalTheme(THEMES.normal[2]);
  assert.equal(recovery.isThemeRecoveryPending(), false);
});

test("saving a preset during the offer does not save the black colours", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { manager, state } = await startup(browser);
  const before = state.get("userSavedThemes");
  manager.saveCurrentTheme();
  assert.deepEqual(state.get("userSavedThemes"), before);
  assert.equal(modals(browser.document).length, 1);
});

test("picking a colour during the offer keeps the shown theme and the pick", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { storage } = browser;
  const { tab } = await startup(browser);
  const panel = await fullPanel(tab, { open: true });
  browser.window.__fullSettingsModalInstance = panel;
  activate();
  pick(panel.els.fsColorControls, "fs-color-accent", "#ff8800");
  assert.equal(stored(storage, "custom---accent-color"), "#ff8800");
  assert.equal(stored(storage, "custom---bg-primary"), DEFAULT_DARK_BG);
  assert.equal(stored(storage, "normalThemeId"), "custom");
  assert.equal(
    stored(storage, "ydd_recovery:custom---bg-primary")[0].value,
    '"#000000"',
  );
});

test("a replay during the offer writes nothing", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { tab, recovery } = await startup(browser);
  const panel = await fullPanel(tab);
  const before = browser.storage.snapshot();
  pick(panel.els.fsColorControls, "fs-color-bg-primary", "#000000");
  assert.deepEqual(browser.storage.snapshot(), before);
  assert.equal(recovery.isThemeRecoveryPending(), true);
});

// Kept black: the way back stays

async function keepBlack() {
  const browser = setupBrowser(blackThemeStorage());
  await startup(browser);
  notice(browser.document).keepBlack();
  return browser;
}

const background = (document) =>
  document.body.style.getPropertyValue("--bg-primary");

test("Keep black leaves a way back at once", async () => {
  const browser = await keepBlack();
  assert.deepEqual(notice(browser.document).buttons, ["Use default theme"]);
  notice(browser.document).useDefault();
  assert.equal(stored(browser.storage, "normalThemeId"), "default-dark");
  assert.equal(background(browser.document), DEFAULT_DARK_BG);
});

test("every later tab offers the way back, even after Close", async () => {
  const browser = await keepBlack();
  notice(browser.document).close();
  for (let tab = 0; tab < 2; tab += 1) {
    browser.document.body.children = [];
    await startup(browser);
    assert.equal(background(browser.document), "#000000");
    assert.ok(notice(browser.document), "no notice on a later tab");
    notice(browser.document).close();
  }
  browser.document.body.children = [];
  await startup(browser);
  notice(browser.document).useDefault();
  assert.equal(stored(browser.storage, "custom---bg-primary"), DEFAULT_DARK_BG);
  for (const key of BLACK_KEYS) {
    assert.equal(
      stored(browser.storage, `ydd_recovery:${key}`)[0].value,
      '"#000000"',
      key,
    );
  }
});

test("a colour picked on a kept black theme changes only that colour", async () => {
  const browser = await keepBlack();
  const { tab } = await startup(browser);
  const panel = await fullPanel(tab, { open: true });
  activate();
  pick(panel.els.fsColorControls, "fs-color-text-primary", "#eeeeee");
  assert.equal(stored(browser.storage, "custom---text-primary"), "#eeeeee");
  assert.equal(stored(browser.storage, "custom---bg-primary"), "#000000");
});

// All or nothing

// Lets the recovery copies be saved, then fails partway through the theme.
function failWriting(storage, failingKey) {
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === failingKey && value !== storage.getItem(key)) {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    setItem(key, value);
  };
}

for (
  const failingKey of [
    "custom---bg-primary",
    "custom---glow-color",
    "darkMode",
    "ydd_state_version:darkMode",
  ]
) {
  test(`a failed write of ${failingKey} leaves the whole theme`, async () => {
    const storage = blackThemeStorage();
    // Without its version key, so that saving it has to add one.
    delete storage["ydd_state_version:darkMode"];
    const browser = setupBrowser(storage);
    const { recovery } = await startup(browser);
    const before = themeEntries(browser.storage);
    const version = browser.storage.getItem("ydd_state_version:darkMode");
    failWriting(browser.storage, failingKey);
    notice(browser.document).useDefault();
    assert.deepEqual(themeEntries(browser.storage), before);
    assert.equal(
      browser.storage.getItem("ydd_state_version:darkMode"),
      version,
    );
    assert.equal(recovery.isThemeRecoveryPending(), true);
    await waitForModal(browser.document, /could not be saved/);
  });
}

test("a failed save from a kept black theme shows a readable one", async () => {
  const browser = await keepBlack();
  const { recovery } = await startup(browser);
  const before = themeEntries(browser.storage);
  failWriting(browser.storage, "custom---glow-color");
  notice(browser.document).useDefault();
  assert.deepEqual(themeEntries(browser.storage), before);
  assert.equal(background(browser.document), DEFAULT_DARK_BG);
  assert.equal(recovery.isThemeRecoveryPending(), true);
  assert.ok(notice(browser.document));
});

test("a colour pick is refused if the shown theme cannot be saved", async () => {
  const browser = setupBrowser(blackThemeStorage());
  const { tab } = await startup(browser);
  const panel = await fullPanel(tab, { open: true });
  activate();
  const before = themeEntries(browser.storage);
  failWriting(browser.storage, "custom---glow-color");
  pick(panel.els.fsColorControls, "fs-color-accent", "#ff8800");
  assert.deepEqual(themeEntries(browser.storage), before);
});

// Picker ids

// Firefox finds saved values by id, so none of the ids of v3.0.0 may return.
test("no colour picker has an id that v3.0.0 used", async () => {
  const { document } = setupBrowser();
  document.createTextNode = () => new FakeElement("#text");
  const source = execFileSync("git", [
    "show",
    "v3.0.0:src/modules/settingsModal.js",
  ], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const old = new Set(
    [...source.matchAll(/id: "(fs-[a-z0-9-]+-picker)"/g)].map(([, id]) => id),
  );
  precondition(old.size === 10, `found ${old.size} old picker ids, not 10`);

  const { FullSettingsModal } = await openTab().load(
    "modules/settingsModal.js",
  );
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = {};
  const pickers = [];
  const walk = (element) => {
    if (element.getAttribute?.("type") === "color") {
      pickers.push(element.getAttribute("id"));
    }
    element.children?.forEach(walk);
  };
  walk(panel.buildAppearancePane());
  assert.equal(pickers.length, 10);
  assert.deepEqual(pickers.filter((id) => old.has(id)), []);
});

test("each colour picker saves its own colour", async () => {
  const { storage } = setupBrowser(v300Storage());
  const panel = await fullPanel(openTab(), { open: true });
  activate();
  const pickers = {
    "fs-color-bg-primary": "--bg-primary",
    "fs-color-bg-secondary": "--bg-secondary",
    "fs-color-bg-tertiary": "--bg-tertiary",
    "fs-color-accent": "--accent-color",
    "fs-color-text-primary": "--text-primary",
    "fs-color-text-secondary": "--text-secondary",
    "fs-color-text-placeholder": "--text-placeholder",
    "fs-color-glow": "--glow-color",
  };
  Object.entries(pickers).forEach(([id, cssVar], index) => {
    const color = `#10203${index}`;
    pick(panel.els.fsColorControls, id, color);
    assert.equal(stored(storage, `custom-${cssVar}`), color, id);
  });
});
// [tests/theme-recovery.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
