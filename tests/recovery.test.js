// Recovery copies: what is kept before stored data is overwritten.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";
import { webShortcuts } from "./fixtures/v2.2.0.js";
import { troubledStorage, UNREADABLE_TODOS } from "./fixtures/troubled.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

async function load(storage) {
  const browser = setupBrowser(storage);
  const tab = openTab();
  return { ...browser, tab, state: await tab.state() };
}

const copiesOf = (storage, key) =>
  JSON.parse(storage.getItem(`ydd_recovery:${key}`) ?? "[]").map((copy) =>
    copy.value
  );

const task = [{ id: 2, text: "New", completed: false, pinned: false }];

test("the original is copied before it is overwritten", async () => {
  const { state, storage, document } = await load(troubledStorage());
  assert.equal(state.set("todos", task), true);
  assert.deepEqual(copiesOf(storage, "todos"), [UNREADABLE_TODOS]);
  const order = storage.writes.map(([, key]) => key);
  assert.ok(order.indexOf("ydd_recovery:todos") < order.indexOf("todos"));
  const notice = await waitForModal(document, /kept: tasks/);
  assert.deepEqual(notice.buttons, ["Download", "Close"]);
});

test("the notice downloads the recovered data as readable JSON", async () => {
  const stored = troubledStorage();
  const { state, document, downloads } = await load(stored);
  state.set("userName", "Sam");
  state.set("todos", task);
  const notice = await waitForModal(document, /kept: /);
  assert.match(notice.message, /the "userName" setting, tasks/);
  notice.click("Download");
  const [file] = downloads;
  assert.equal(file.name, "ydd-recovered-data.json");
  const { recovery } = JSON.parse(await file.blob.text());
  assert.equal(recovery.userName[0].data, "Alex");
  assert.equal(recovery.userName[0].version, "2");
  assert.equal(recovery.todos[0].text, UNREADABLE_TODOS);
  await closed();
});

test("data that loses nothing is overwritten without a copy", async () => {
  const stored = v300Storage();
  stored.userShortcuts = JSON.stringify([
    { name: " Padded ", url: "https://EXAMPLE.com", icon: "assets/icons/icon32.png" },
    ...webShortcuts(5),
  ]);
  const { state, storage } = await load(stored);
  const list = state.get("userShortcuts");
  list[1].name = "Renamed";
  assert.equal(state.set("userShortcuts", list), true);
  assert.equal(state.set("userName", "Sam"), true);
  assert.equal(
    storage.writes.some(([, key]) => key.startsWith("ydd_recovery:")),
    false,
  );
});

test("search history and caches are never copied", async () => {
  const stored = v300Storage();
  stored.searchHistory = JSON.stringify([{ query: "secret" }]);
  stored.newsCache = "{broken";
  const { state, storage } = await load(stored);
  state.set("searchHistory", [
    { query: "new", engineId: "google", timestamp: 1 },
  ]);
  state.set("newsCache", { items: [] });
  assert.equal(
    Object.keys(storage.snapshot()).some((key) => key.startsWith("ydd_recovery:")),
    false,
  );
});

test("a fourth original is refused rather than pushing one out", async () => {
  const { state, storage, document, downloads } = await load({});
  const overwrite = (number) => {
    storage.setItem("todos", `broken ${number}`);
    state.clearCache("todos");
    return state.set("todos", [{ ...task[0], id: number }]);
  };
  for (const number of [1, 2, 3]) assert.equal(overwrite(number), true);
  assert.equal(overwrite(4), false);
  assert.equal(storage.getItem("todos"), "broken 4");
  const kept = ["broken 1", "broken 2", "broken 3"];
  assert.deepEqual(copiesOf(storage, "todos"), kept);

  const notice = await waitForModal(document, /was not saved/);
  assert.match(notice.message, /3 earlier originals are already kept/);
  notice.click("Download");
  const { recovery } = JSON.parse(await downloads.at(-1).blob.text());
  assert.deepEqual(
    recovery.todos.map((copy) => copy.text),
    [...kept, "broken 4"],
  );
  await closed();

  // Once the user has deleted the recovered data, the change goes through.
  storage.removeItem("ydd_recovery:todos");
  assert.equal(state.set("todos", task), true);
  assert.deepEqual(copiesOf(storage, "todos"), ["broken 4"]);
});

test("the copy check reads storage, not this tab's cache", async () => {
  const { state, storage } = await load(v300Storage());
  state.get("todos");
  storage.setItem("todos", "changed elsewhere");
  state.set("todos", task);
  assert.deepEqual(copiesOf(storage, "todos"), ["changed elsewhere"]);
});

test("if the copy cannot be saved, the write is refused", async () => {
  const stored = troubledStorage();
  const { state, storage, document, downloads } = await load(stored);
  storage.quota = storage.size;
  const before = storage.snapshot();
  assert.equal(state.set("todos", task), false);
  assert.deepEqual(storage.snapshot(), before);
  const notice = await waitForModal(document, /was not saved/);
  assert.match(notice.message, /tasks/);
  notice.click("Download");
  const { recovery } = JSON.parse(await downloads[0].blob.text());
  assert.equal(recovery.todos[0].text, UNREADABLE_TODOS);
  assert.deepEqual(storage.snapshot(), before);
  await closed();
});

test("a failed version write leaves the old value in place", async () => {
  const stored = v300Storage();
  delete stored["ydd_state_version:userName"];
  const { state, storage } = await load(stored);
  storage.quota = storage.size + 2;
  assert.equal(state.set("userName", "Samm"), false);
  assert.equal(storage.getItem("userName"), stored.userName);
});

test("copies made together are reported once", async () => {
  const { state, document } = await load(troubledStorage());
  state.set("todos", task);
  state.set("userSavedThemes", []);
  state.set("newsPosition", "top");
  await waitForModal(document, /tasks, saved themes/);
  assert.equal(modals(document).filter((m) => /kept: /.test(m.message)).length, 1);
});

test("an unreadable shortcut list shows the defaults without saving", async () => {
  const stored = v300Storage();
  stored.userShortcuts = "{broken";
  const { state, storage, tab } = await load(stored);
  const { Shortcuts } = await tab.load("modules/shortcuts.js");
  new Shortcuts();
  assert.equal(state.get("userShortcuts").length, 5);
  assert.equal(storage.getItem("userShortcuts"), "{broken");
});

test("startup does not replace unreadable tasks", async () => {
  const { storage, tab } = await load(troubledStorage());
  const { initializeDefaultTasks } = await tab.load("utils.js");
  initializeDefaultTasks();
  assert.equal(storage.getItem("todos"), UNREADABLE_TODOS);
});

const dataNotices = (document) =>
  document.body.children.filter((element) =>
    element.classList.contains("ydd-data-notice")
  );

async function visit(storage) {
  const browser = setupBrowser(storage);
  const state = await openTab().state();
  state.get("todos");
  state.get("userName");
  state.get("searchHistory");
  await settle();
  return { ...browser, state };
}

test("defaults shown for unusable data are announced once, not saved", async () => {
  const stored = { ...troubledStorage(), searchHistory: "{broken" };
  const first = await visit(stored);
  const [notice, ...others] = dataNotices(first.document);
  assert.equal(others.length, 0);
  const [text, button] = notice.children;
  assert.match(text.textContent, /tasks, the "userName" setting\./);
  assert.doesNotMatch(text.textContent, /searchHistory/);
  assert.deepEqual(first.storage.writes, []);
  assert.equal(modals(first.document).length, 0);

  // Dismissing is the only write; the next page stays quiet.
  button.click();
  assert.deepEqual(first.storage.writes, [["set", "ydd_unusable_notice"]]);
  const second = await visit(first.storage.snapshot());
  assert.equal(dataNotices(second.document).length, 0);
  assert.equal(second.storage.getItem("todos"), UNREADABLE_TODOS);

  // A different unusable value is a new problem.
  const third = await visit({ ...first.storage.snapshot(), todos: "[{" });
  assert.match(
    dataNotices(third.document)[0].children[0].textContent,
    /for: tasks\./,
  );
});

test("valid and default settings raise no notice and no copy", async () => {
  const { storage, document } = setupBrowser(v300Storage());
  const tab = openTab();
  const state = await tab.state();
  const { CONFIG, DEFAULT_KEY_MAP } = await tab.load("config.js");
  const defaults = { ...CONFIG.defaults, keyMap: DEFAULT_KEY_MAP };
  for (const [key, value] of Object.entries(defaults)) {
    if (value === undefined) continue;
    storage.setItem(key, JSON.stringify(value));
  }
  for (const key of Object.keys(defaults)) {
    state.get(key);
    const raw = storage.getItem(key);
    if (raw !== null) assert.ok(state.isPreserved(key, raw), key);
  }
  await settle();
  assert.equal(dataNotices(document).length, 0);
  assert.equal(modals(document).length, 0);
});
// [tests/recovery.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
