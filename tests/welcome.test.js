// The welcome tasks: what a new user gets, how they are completed and skipped,
// and that someone who already has tasks keeps them as they were.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";

const stored = (storage, key) => JSON.parse(storage.getItem(key));
const pinned = (storage) =>
  stored(storage, "todos")
    .filter((task) => task.pinned && !task.completed)
    .map((task) => task.id);

const NEW_IDS = [
  "wt-name",
  "wt-engine",
  "wt-theme",
  "wt-shortcut",
  "wt-cards",
  "wt-todo",
];

// Tasks as 3.0.0 left them for someone who had done two.
const old = (extra = {}) => ({
  defaultTasksPinned: "true",
  completedDefaultTaskIds: JSON.stringify(["dt-1", "dt-2"]),
  todos: JSON.stringify([
    ["dt-1", "Checkout the Setting for Functions & Customization", true],
    ["dt-2", "Click INFO button in the corner of Settings", true],
    ["dt-3", "Double-Click the Greeting text to set your Name", false, true],
    ["dt-4", "Click the Google icon in Search Box to change it", false, true],
    ["dt-5", "Go to Settings > Appearance & select a Theme", false],
  ].map(([id, text, completed, isPinned = false]) => ({
    id,
    text,
    completed,
    pinned: isPinned,
  }))),
  ...extra,
});

async function start(initial = {}) {
  const browser = setupBrowser(initial);
  const tab = openTab();
  const utils = await tab.load("utils.js");
  utils.initializeDefaultTasks();
  return { ...browser, ...utils, tab };
}

test("a new user gets six tasks with the first two pinned", async () => {
  const { storage } = await start();
  const todos = stored(storage, "todos");
  assert.deepEqual(todos.map((task) => task.id), NEW_IDS);
  assert.deepEqual(pinned(storage), ["wt-name", "wt-engine"]);
  for (const { text } of todos) {
    assert.ok(text.length <= 50, `${text} can be edited without being cut`);
    // None needs a permission or an online service.
    assert.doesNotMatch(text, /weather|location|news|suggestion|most visited/i);
  }
});

test("doing what a task says completes it and pins the next", async () => {
  const { storage, completeDefaultTask } = await start();
  completeDefaultTask("wt-engine");
  assert.deepEqual(pinned(storage), ["wt-name", "wt-theme"]);
  completeDefaultTask("dt-3", "wt-name");
  assert.deepEqual(pinned(storage), ["wt-theme", "wt-shortcut"]);
  assert.deepEqual(stored(storage, "completedDefaultTaskIds"), [
    "wt-engine",
    "wt-name",
  ]);
});

test("finishing them all says so once, briefly", async () => {
  const { document, storage, completeDefaultTask } = await start();
  completeDefaultTask(...NEW_IDS);
  const done = await waitForModal(document, /welcome tasks/);
  assert.ok(done.message.length < 80);
  assert.doesNotMatch(done.message, /review|store|rat(e|ing)/i);
  assert.deepEqual(done.buttons, ["Done"]);
  done.click("Done");
  await closed();
  assert.equal(stored(storage, "welcomeRewardShown"), true);

  completeDefaultTask(...NEW_IDS);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(modals(document).length, 0);
});

test("skipping removes the welcome tasks and they stay away", async () => {
  const first = await start();
  // One is made the person's own, and one task was theirs all along.
  const todos = stored(first.storage, "todos");
  todos[4].text = "Tidy the cards";
  todos.push({ id: "mine", text: "Buy milk", completed: false, pinned: true });
  first.storage.setItem("todos", JSON.stringify(todos));

  first.dismissWelcomeTasks();
  const kept = () => stored(first.storage, "todos").map((task) => task.text);
  assert.deepEqual(kept(), ["Tidy the cards", "Buy milk"]);
  assert.equal(stored(first.storage, "welcomeRewardShown"), true);

  // The next new tab adds nothing, and doing things shows no popup.
  const tab = openTab();
  const later = await tab.load("utils.js");
  later.initializeDefaultTasks();
  later.completeDefaultTask("wt-cards", "wt-engine");
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(kept(), ["Tidy the cards", "Buy milk"]);
  assert.equal(modals(first.document).length, 0);
});

test("someone with the old tasks keeps them and their ticks", async () => {
  const before = old();
  const { storage } = await start(before);
  const was = JSON.parse(before.todos);
  const now = stored(storage, "todos");
  // Only the untrue instruction is reworded; nothing is added or restarted.
  was[3].text = "Click the icon in the Search Box to change it";
  assert.deepEqual(now, was);
  assert.equal(
    storage.getItem("completedDefaultTaskIds"),
    before.completedDefaultTaskIds,
  );
  assert.equal(storage.getItem("welcomeRewardShown"), null);
});

test("an old task's action completes it, and finishing says so", async () => {
  const { document, storage, completeDefaultTask } = await start(old());
  completeDefaultTask("dt-3");
  completeDefaultTask("wt-engine");
  completeDefaultTask("dt-4");
  completeDefaultTask("dt-5", "wt-theme");
  assert.ok(stored(storage, "todos").every((task) => task.completed));
  assert.equal(stored(storage, "todos").length, 5);
  const done = await waitForModal(document, /welcome tasks/);
  done.click("Done");
  await closed();
});

test("someone who finished long ago is not started again", async () => {
  const { storage } = await start({
    defaultTasksPinned: "true",
    welcomeRewardShown: "true",
    todos: "[]",
  });
  assert.equal(storage.getItem("todos"), "[]");
});

test("a list of one's own gets no welcome tasks", async () => {
  const mine = JSON.stringify([
    { id: "mine", text: "Buy milk", completed: false, pinned: false },
  ]);
  const { storage } = await start({ todos: mine });
  await settle();
  assert.deepEqual(
    stored(storage, "todos").map((task) => task.id),
    ["mine"],
  );
});
// [tests/welcome.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
