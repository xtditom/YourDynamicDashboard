// Several open tabs: changes made in one must survive what another does next,
// and hearing about a change must not write anything back.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { createDocument, lazyElements } from "./helpers/dom.js";
import { precondition } from "./helpers/expect.js";

const stored = (storage, key) => JSON.parse(storage.getItem(key));
const json = (value) => JSON.stringify(value);

const SHORTCUTS = ["Twin", "Twin", "C", "D", "E", "F", "G"].map((name) => ({
  name,
  url: `https://${name.toLowerCase()}.example.com/`,
}));

const ICON = "data:image/png;base64,iVBORw0KGgo=";

const tool = (id) => ({
  id: `custom-ai-${id}`,
  name: id,
  url: `https://${id}.example.com/`,
  icon: ICON,
});

const engine = (id) => ({
  id: `custom-search-${id}`,
  name: id,
  url: `https://${id}.example.com/?q=`,
  icon: ICON,
  queryParams: ["q"],
  queryParam: "q",
});

const preset = (id) => ({
  id,
  name: id,
  type: "dark",
  colors: Object.fromEntries(
    [
      "--bg-primary",
      "--bg-secondary",
      "--bg-tertiary",
      "--accent-color",
      "--text-primary",
      "--text-secondary",
      "--text-placeholder",
      "--glow-color",
    ].map((key) => [key, "#101010"]),
  ),
});

// An instance of a tab's class without running its constructor, which would
// need the whole page.
async function make(tab, path, name, fields = {}) {
  const Class = (await tab.load(path))[name];
  return Object.assign(Object.create(Class.prototype), fields);
}

async function todoTab() {
  const tab = openTab();
  const todo = await make(tab, "modules/todo.js", "TodoManager", {
    render() {},
    renderPinned() {},
  });
  todo.getNormalizedTodos();
  return { todo, state: await tab.state() };
}

async function shortcutTab() {
  const tab = openTab();
  const manager = await make(tab, "modules/settings.js", "SettingsManager", {
    renderShortcutEditor() {},
  });
  const state = await tab.state();
  state.get("userShortcuts");
  return { manager, state };
}

test("identical tasks stay apart when another tab deletes one", async () => {
  const { storage } = setupBrowser({
    todos: json([{ text: "Same" }, { text: "Same" }]),
  });
  const first = await todoTab();
  const second = await todoTab();

  first.todo.remove(0);
  second.todo.toggleStatus(1);

  const todos = stored(storage, "todos");
  assert.equal(todos.length, 1);
  assert.equal(todos[0].completed, true);
});

test("a task deleted in one tab is not brought back by another", async () => {
  const { storage } = setupBrowser({
    todos: json([{ id: 1, text: "Gone" }, { id: 2, text: "Kept" }]),
  });
  const first = await todoTab();
  const second = await todoTab();

  first.todo.remove("1");
  second.todo.togglePin("1");
  second.todo.moveTo("1", "2");

  assert.deepEqual(stored(storage, "todos").map((t) => t.text), ["Kept"]);
});

test("moving a task keeps what another tab added and ticked", async () => {
  const { storage } = setupBrowser({
    todos: json([{ id: 1, text: "A" }, { id: 2, text: "B" }]),
  });
  const first = await todoTab();
  const second = await todoTab();

  first.todo.add("C");
  first.todo.toggleStatus("2");
  second.todo.moveTo(2, 1);

  const todos = stored(storage, "todos");
  assert.deepEqual(todos.map((t) => t.text), ["B", "A", "C"]);
  assert.equal(todos[0].completed, true);
});

test("identical shortcuts are edited and deleted one by one", async () => {
  const { storage } = setupBrowser({ userShortcuts: json(SHORTCUTS) });
  const first = await shortcutTab();
  const second = await shortcutTab();

  precondition(first.manager.deleteShortcut(0), "the delete failed");
  second.manager.updateShortcut(1, "Renamed", "https://twin.example.com/");

  const names = stored(storage, "userShortcuts").map((item) => item.name);
  assert.deepEqual(names, ["Renamed", "C", "D", "E", "F", "G"]);
});

test("a shortcut field nobody typed in keeps another tab's value", async () => {
  const { storage } = setupBrowser({ userShortcuts: json(SHORTCUTS) });
  const first = await shortcutTab();
  const second = await shortcutTab();
  const { id } = first.state.get("userShortcuts")[2];

  second.manager.updateShortcut(id, "Named elsewhere", undefined);
  first.manager.updateShortcut(id, undefined, "https://new.example.com/");

  const saved = stored(storage, "userShortcuts")[2];
  assert.equal(saved.name, "Named elsewhere");
  assert.equal(saved.url, "https://new.example.com/");
});

test("reordering shortcuts keeps another tab's add and delete", async () => {
  const { storage } = setupBrowser({ userShortcuts: json(SHORTCUTS) });
  const first = await shortcutTab();
  const second = await shortcutTab();

  precondition(
    await first.manager.addShortcut("New", "https://new.example.com/"),
    "the add failed",
  );
  precondition(first.manager.deleteShortcut(3), "the delete failed");
  second.manager.reorderShortcuts(6, 2);

  const names = stored(storage, "userShortcuts").map((item) => item.name);
  assert.deepEqual(names, ["Twin", "Twin", "G", "C", "E", "F", "New"]);
});

test("reordering AI tools does not bring a deleted one back", async () => {
  const { storage } = setupBrowser({
    customAiTools: json([tool("one"), tool("two")]),
    aiToolsOrder: json(["custom-ai-one", "custom-ai-two"]),
  });
  const aiTab = async () => {
    const tab = openTab();
    const tools = await make(tab, "modules/aitools.js", "AiTools", {
      activeTab: "ai",
    });
    const state = await tab.state();
    state.get("customAiTools");
    state.get("aiToolsOrder");
    return tools;
  };
  const first = await aiTab();
  const second = await aiTab();

  precondition(first.deleteCustomTool("custom-ai-one", "ai"), "not deleted");
  second.moveItem("custom-ai-two", -1);

  assert.deepEqual(
    stored(storage, "customAiTools").map((item) => item.id),
    ["custom-ai-two"],
  );
  assert.ok(!stored(storage, "aiToolsOrder").includes("custom-ai-one"));
});

test("reordering apps keeps an app added in another tab", async () => {
  const { storage } = setupBrowser({ googleAppsOrder: json(["a", "b", "c"]) });
  const first = await openTab().state();
  const tab = openTab();
  const apps = await make(tab, "modules/apps.js", "AppGrid");
  (await tab.state()).get("googleAppsOrder");

  first.update("googleAppsOrder", (order) => [...order, "added"]);
  apps.moveItem("b", -1);

  assert.deepEqual(stored(storage, "googleAppsOrder"), [
    "b",
    "a",
    "c",
    "added",
  ]);
});

test("search engines deleted and reordered in two tabs stay so", async () => {
  const { storage } = setupBrowser({
    customSearchEngines: json([engine("a"), engine("b"), engine("c")]),
  });
  const searchTab = async () => {
    const tab = openTab();
    const search = await make(tab, "modules/search.js", "Search", {
      current: { id: "google", type: "engines" },
      renderProviderDropdown() {},
      closeDropdown() {},
    });
    (await tab.state()).get("customSearchEngines");
    return search;
  };
  const first = await searchTab();
  const second = await searchTab();

  first.deleteCustomSearchEngine("custom-search-a");
  second.reorderCustomSearchEngines("custom-search-c", "custom-search-b");

  assert.deepEqual(
    stored(storage, "customSearchEngines").map((item) => item.name),
    ["c", "b"],
  );
});

test("removing a history entry keeps a search made elsewhere", async () => {
  const { storage, document } = setupBrowser({
    searchHistory: json([
      { query: "old", engineId: "google", timestamp: Date.now() - 1000 },
    ]),
  });
  const searchTab = async () => {
    const tab = openTab();
    const search = await make(tab, "modules/search.js", "Search", {
      scheduleHistoryExpiry() {},
      refreshOpenHistoryViews() {},
    });
    (await tab.state()).get("searchHistory");
    return search;
  };
  const first = await searchTab();
  const second = await searchTab();
  const list = document.createElement("div");
  first._renderModalList("", list);
  const row = list.children.find((item) => item.classList.contains("sh-row"));
  const remove = row.children.find((item) =>
    item.classList.contains("sh-delete-btn")
  );

  second.saveSearch("new", "google");
  remove.click();

  assert.deepEqual(
    stored(storage, "searchHistory").map((item) => item.query),
    ["new"],
  );
});

test("deleting a saved theme keeps one saved in another tab", async () => {
  const { storage, document } = setupBrowser({
    userSavedThemes: json([preset("preset-a"), preset("preset-b")]),
  });
  const tab = openTab();
  const manager = await make(tab, "modules/settings.js", "SettingsManager", {
    els: { savedContainer: document.createElement("div") },
    renderMiniThemes() {},
  });
  const other = await openTab().state();
  manager.renderSavedThemes();
  const [firstPreset] = manager.els.savedContainer.children;

  other.update("userSavedThemes", (themes) => [...themes, preset("preset-c")]);
  firstPreset.children[0].click();

  assert.deepEqual(
    stored(storage, "userSavedThemes").map((theme) => theme.id),
    ["preset-b", "preset-c"],
  );
});

test("switching a shortcut off keeps a key changed in another tab", async () => {
  const { storage, document } = setupBrowser();
  document.createTextNode ||= (text) => ({ textContent: text });
  const first = await openTab().state();
  const tab = openTab();
  const list = document.createElement("div");
  const modal = await make(
    tab,
    "modules/settingsModal.js",
    "FullSettingsModal",
    { els: { fsKeyList: list } },
  );
  modal._renderKeyEditor();
  // The rows follow the order of the labels; "Toggle Date" is the eighth.
  const [, controls] = list.children[7].children;
  const toggle = controls.children[1].children[0];
  assert.equal(toggle.getAttribute("id"), "fs-key-date");

  first.update("keyMap", (map) => ({
    ...map,
    clock: { key: "k", enabled: true },
  }));
  toggle.checked = true;
  toggle.fire("change");

  assert.equal(stored(storage, "keyMap").clock.key, "k");
  assert.equal(stored(storage, "keyMap").date.enabled, true);
});

test("hearing of another tab's changes writes nothing", async () => {
  const { storage } = setupBrowser({ userShortcuts: json(SHORTCUTS) });
  const first = await openTab().state();
  const tab = openTab();
  const { TodoManager } = await tab.load("modules/todo.js");
  const { AppGrid } = await tab.load("modules/apps.js");
  const { AiTools } = await tab.load("modules/aitools.js");
  globalThis.document = createDocument();
  // Picking a tab needs selectors the stand-in DOM does not have.
  AiTools.prototype.switchTab = () => {};
  new TodoManager();
  new AppGrid();
  new AiTools();
  await settle();

  first.update("todos", () => [{ text: "No id" }]);
  first.set("customApps", [{
    id: "custom-app-x",
    name: "X",
    url: "https://x.example.com/",
    icon: ICON,
  }]);
  first.set("customAiTools", [tool("new")]);
  first.set("hiddenApps", {});
  const written = storage.writes.length;
  await settle();

  assert.equal(storage.writes.length, written);
});

test("after a reset elsewhere a tab reloads and saves nothing", async () => {
  const { storage, log } = setupBrowser({
    userName: json("Alex"),
    todos: json([{ id: 1, text: "Old" }]),
  });
  const first = await openTab().state();
  const second = await openTab().state();
  second.get("userName");
  second.get("todos");

  storage.removeItem("userName");
  storage.removeItem("todos");
  first.startNewEpoch();
  const written = storage.writes.length;

  // Before the event arrives, as well as after it.
  assert.equal(second.set("userName", "Alex"), false);
  await settle();
  assert.equal(second.update("todos", (todos) => todos), false);
  assert.equal(second.setAll({ userName: "Alex" }), false);

  assert.equal(storage.writes.length, written);
  assert.ok(log.some(([entry]) => entry === "reload"));
});

test("another tab's theme is shown on request, not written back", async () => {
  const { storage, document } = setupBrowser({
    normalThemeId: json("default-light"),
  });
  const first = await openTab().state();
  const tab = openTab();
  const manager = await make(tab, "modules/settings.js", "SettingsManager", {
    els: lazyElements(),
    _backgroundOperationId: 0,
  });
  const second = await tab.state();
  second.subscribe((key, value, meta) => {
    if (meta?.remote) manager.showRemoteValue(key, value);
  });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

  first.set("normalThemeId", "default-dark");
  await pause();
  assert.equal(document.body.getAttribute("data-theme-id"), null);

  const written = storage.writes.length;
  manager.refreshAppearance();
  assert.equal(document.body.getAttribute("data-theme-id"), "default-dark");
  assert.equal(storage.writes.length, written);

  // With a panel open it is applied as soon as it arrives.
  manager.els.popup.classList.add("visible");
  first.set("darkMode", false);
  first.set("normalThemeId", "default-light");
  await pause();
  assert.equal(document.body.getAttribute("data-theme-id"), "default-light");
});
// [tests/tabs.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
