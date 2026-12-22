// Known bugs in which one open tab destroys what another saved (planned: M3).
// Each tab below runs the real modules with its own cache over shared storage.
// No `storage` events pass between them yet; M3 must add delivery to the helper
// when the source starts listening.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

const stored = (storage, key) => JSON.parse(storage.getItem(key));
const texts = (storage) => stored(storage, "todos").map((todo) => todo.text);
const names = (storage) =>
  stored(storage, "userShortcuts").map((item) => item.name);

async function todoTab(document) {
  const tab = openTab();
  const { TodoManager } = await tab.load("modules/todo.js");
  globalThis.document = document();
  const todo = new TodoManager();
  return { todo, state: await tab.state() };
}

async function shortcutTab() {
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const manager = Object.create(SettingsManager.prototype);
  manager.renderShortcutEditor = () => {};
  return { manager, state: await tab.state() };
}

async function twoTodoTabs() {
  const browser = setupBrowser(v300Storage());
  const { createDocument } = await import("./helpers/dom.js");
  const first = await todoTab(createDocument);
  const second = await todoTab(createDocument);
  return { ...browser, first, second };
}

test("[BUG-11] tasks added in two tabs are both kept", async () => {
  const { storage, first, second } = await twoTodoTabs();
  first.todo.add("From the first tab");
  second.todo.add("From the second tab");
  await settle();
  assert.ok(texts(storage).includes("From the second tab"));
  assert.ok(texts(storage).includes("From the first tab"));
});

test("[BUG-12] shortcuts added in two tabs are both kept", async () => {
  const { storage } = setupBrowser(v300Storage());
  const first = await shortcutTab();
  const second = await shortcutTab();
  first.state.get("userShortcuts");
  second.state.get("userShortcuts");
  precondition(
    await first.manager.addShortcut("First", "https://first.example.com/"),
    "the first tab could not add",
  );
  precondition(
    await second.manager.addShortcut("Second", "https://second.example.com/"),
    "the second tab could not add",
  );
  assert.ok(names(storage).includes("Second"));
  assert.ok(names(storage).includes("First"));
});

test("[BUG-13] editing a shortcut in one tab keeps another tab's delete", async () => {
  const { storage } = setupBrowser(v300Storage());
  const first = await shortcutTab();
  const second = await shortcutTab();
  first.state.get("userShortcuts");
  precondition(second.manager.deleteShortcut(5), "the delete failed");
  precondition(!names(storage).includes("Site 6"), "Site 6 was not deleted");
  first.manager.updateShortcut(0, "Renamed", "https://site1.example.com/");
  assert.ok(!names(storage).includes("Site 6"), "the deleted shortcut came back");
});

test("[BUG-14] searches from two tabs are both kept in history", async () => {
  const { storage } = setupBrowser(v300Storage());
  const searchTab = async () => {
    const tab = openTab();
    const { Search } = await tab.load("modules/search.js");
    const search = Object.create(Search.prototype);
    search.scheduleHistoryExpiry = () => {};
    search.refreshOpenHistoryViews = () => {};
    const state = await tab.state();
    state.get("searchHistory");
    return search;
  };
  const first = await searchTab();
  const second = await searchTab();
  first.saveSearch("first query", "google");
  second.saveSearch("second query", "google");
  await settle();
  const queries = stored(storage, "searchHistory").map((item) => item.query);
  assert.deepEqual(queries.sort(), ["first query", "second query"]);
});

test("[BUG-15] a choice equal to a tab's stale value is still saved", async () => {
  const { storage } = setupBrowser(v300Storage());
  const first = await openTab().state();
  const second = await openTab().state();
  precondition(first.get("userName") === "Alex", "unexpected starting name");
  second.set("userName", "Sam");
  precondition(first.set("userName", "Alex"), "the save was rejected");
  assert.equal(stored(storage, "userName"), "Alex");
});

test("[BUG-16] finishing a task edit keeps a task added in another tab", async () => {
  const { storage, first, second } = await twoTodoTabs();
  const item = new FakeElement("div");
  const label = item.appendChild(new FakeElement("span"));
  first.todo.startNativeEdit(1, label, item);
  const input = item.children[0];
  precondition(input.tagName === "INPUT", "the edit field was not created");
  second.todo.add("Added meanwhile");
  input.value = "Call home tonight";
  input.onblur();
  await settle();
  precondition(texts(storage).includes("Call home tonight"), "edit not saved");
  assert.ok(texts(storage).includes("Added meanwhile"));
});
