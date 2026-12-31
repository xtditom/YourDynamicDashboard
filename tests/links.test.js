// Links YDD cannot open, and lists longer than the add limit.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";
import { shortcuts27, v220Storage } from "./fixtures/v2.2.0.js";

const UNSUPPORTED = [
  "chrome://bookmarks/",
  "file:///C:/Users/example/notes.html",
  "http://admin:secret@192.168.0.1/",
  "javascript:alert(1)",
  "data:text/html,hello",
  "about:blank",
  "example.com",
  "",
  undefined,
];

function list() {
  const items = shortcuts27();
  items[1] = { name: "Script", url: "javascript:alert(1)" };
  items[3] = { name: "Router", url: "http://admin:secret@192.168.0.1/" };
  return items;
}

async function load(storage = v220Storage(list())) {
  const browser = setupBrowser(storage);
  const opened = [];
  browser.window.open = (url) => opened.push(url);
  const tab = openTab();
  return { ...browser, opened, tab, state: await tab.state() };
}

async function manager(context) {
  const { SettingsManager } = await context.tab.load("modules/settings.js");
  const instance = Object.create(SettingsManager.prototype);
  instance.els = { shortcutList: new FakeElement("div") };
  // Importing the settings module tidies a cache key; count writes from here on.
  context.storage.writes.length = 0;
  return instance;
}

const find = (element, test) =>
  test(element)
    ? [element]
    : element.children.flatMap((child) => find(child, test));

const notes = (container) =>
  find(container, (el) => el.tagName === "SMALL").filter((el) => !el.hidden);

test("only HTTP and HTTPS links without credentials are navigable", async () => {
  const { tab } = await load();
  const { isNavigableUrl } = await tab.load("validators.js");
  assert.equal(isNavigableUrl("https://example.com/a"), true);
  assert.equal(isNavigableUrl("http://localhost:8080/"), true);
  for (const url of UNSUPPORTED) assert.equal(isNavigableUrl(url), false, url);
});

test("the shortcut bar shows every entry and links only the safe ones", async () => {
  const context = await load();
  const { Shortcuts } = await context.tab.load("modules/shortcuts.js");
  const shortcuts = new Shortcuts();
  const links = shortcuts.container.children;
  assert.equal(links.length, 27);
  const unsupported = links.filter((link) =>
    link.classList.contains("is-unsupported")
  );
  assert.equal(unsupported.length, 4);
  for (const link of unsupported) assert.equal(link.href, undefined);
  for (const link of links) {
    if (link.href !== undefined) assert.match(link.href, /^https:\/\//);
  }
  // No favicon request reveals an address YDD will not open.
  assert.equal(
    unsupported[0].children[0].children[0].src,
    "assets/icons/icon32.png",
  );
});

test("number keys never open an unsupported link", async () => {
  const context = await load();
  const { KeyboardManager } = await context.tab.load("modules/keyboard.js");
  const keyboard = Object.create(KeyboardManager.prototype);
  for (let index = 0; index < 9; index += 1) keyboard.launchShortcut(index);
  assert.equal(context.opened.length, 5);
  for (const url of context.opened) assert.match(url, /^https:\/\/site/);
});

test("the settings editor lists 27 shortcuts and marks unsupported ones", async () => {
  const context = await load();
  const settings = await manager(context);
  settings.renderShortcutEditor();
  assert.equal(settings.els.shortcutList.children.length, 27);
  assert.equal(notes(settings.els.shortcutList).length, 4);
});

test("the full settings editor does the same", async () => {
  const context = await load();
  const { FullSettingsModal } = await context.tab.load(
    "modules/settingsModal.js",
  );
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = { fsShortcutList: new FakeElement("div") };
  panel._renderShortcutEditor();
  assert.equal(panel.els.fsShortcutList.children.length, 27);
  assert.equal(notes(panel.els.fsShortcutList).length, 4);
});

test("leaving the fields of an unsupported link saves nothing", async () => {
  const context = await load();
  const settings = await manager(context);
  const item = context.state.get("userShortcuts")[2];
  assert.equal(settings.updateShortcut(2, item.name, item.url), true);
  assert.deepEqual(context.storage.writes, []);
  assert.equal(modals(context.document).length, 0);
});

test("an unsupported link can be renamed, fixed or deleted", async () => {
  const context = await load();
  const settings = await manager(context);
  const stored = () => context.state.get("userShortcuts");

  assert.equal(settings.updateShortcut(2, "Bookmarks", stored()[2].url), true);
  assert.equal(stored()[2].name, "Bookmarks");
  assert.equal(stored()[2].url, "chrome://bookmarks/");

  assert.equal(settings.updateShortcut(2, "Bookmarks", "file:///x"), false);
  assert.equal(stored()[2].url, "chrome://bookmarks/");

  assert.equal(settings.updateShortcut(2, "Bookmarks", "example.org"), true);
  assert.equal(stored()[2].url, "https://example.org/");

  assert.equal(settings.deleteShortcut(1), true);
  assert.equal(stored().length, 26);
  await closed();
});

test("the limit of 60 applies to adding, not to what is stored", async () => {
  const long = Array.from({ length: 65 }, (_, index) => ({
    name: `Site ${index + 1}`,
    url: `https://site${index + 1}.example.com/`,
  }));
  const context = await load(v220Storage(long));
  const settings = await manager(context);
  const added = settings.addShortcut("One more", "example.org");
  (await waitForModal(context.document, /up to 60/)).click("OK");
  assert.equal(await added, false);
  assert.equal(context.state.get("userShortcuts").length, 65);
});

test("recovered data is offered only when some exists", async () => {
  const context = await load();
  const { FullSettingsModal } = await context.tab.load(
    "modules/settingsModal.js",
  );
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = {
    fsRecoveryRow: new FakeElement("div"),
    fsRecoveryLabel: new FakeElement("span"),
  };
  panel._renderRecoveryRow();
  assert.equal(panel.els.fsRecoveryRow.classList.contains("hidden"), true);
  context.storage.setItem("ydd_recovery:todos", '[{"value":"a"},{"value":"b"}]');
  panel._renderRecoveryRow();
  assert.equal(panel.els.fsRecoveryRow.classList.contains("hidden"), false);
  assert.equal(panel.els.fsRecoveryLabel.textContent, "Recovered data (2)");
});

test("an opened page gets no link back to the dashboard", async () => {
  const context = await load();
  const calls = [];
  context.window.open = (...args) => calls.push(args);
  const { openLink } = await context.tab.load("utils.js");
  openLink("https://a.example.com/", "_self");
  openLink("https://b.example.com/");
  openLink("https://c.example.com/", "");
  assert.deepEqual(calls, [
    ["https://a.example.com/", "_self", "noopener"],
    ["https://b.example.com/", "_blank", "noopener"],
    ["https://c.example.com/", "_blank", "noopener"],
  ]);
});

test("every window is opened through openLink", () => {
  const source = new URL("../src/", import.meta.url);
  const callers = readdirSync(source, { recursive: true })
    .filter((name) => name.endsWith(".js"))
    .filter((name) =>
      readFileSync(new URL(name.replaceAll("\\", "/"), source), "utf8")
        .includes("window.open(")
    );
  assert.deepEqual(callers, ["utils.js"]);
});
// [tests/links.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
