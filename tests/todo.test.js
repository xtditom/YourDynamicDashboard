// #21: what hiding To-Do does to the pinned card, what the checkbox and the task
// text do, and the pin limit. Handlers on a fake DOM; real clicks, keys and
// focus are checked in a browser by tests/run-interface.js.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { modals, waitForModal } from "./helpers/modals.js";

const task = (id, extra = {}) => ({
  id,
  text: `Task ${id}`,
  completed: false,
  pinned: false,
  ...extra,
});
const pins = (...ids) => ids.map((id) => task(id, { pinned: true }));
const THREE_PINNED = pins("a", "b", "c");
const FIVE_PINNED = pins("a", "b", "c", "d", "e");
// More than the limit, as stored by hand or by another build.
const SEVEN_PINNED = pins("a", "b", "c", "d", "e", "f", "g");
const EVENT = { preventDefault() {}, stopPropagation() {} };

async function todo(todos, showTodo = true) {
  const browser = setupBrowser({
    todos: JSON.stringify(todos),
    showTodo: JSON.stringify(showTodo),
  });
  // The fake DOM does not move focus by itself.
  const createElement = browser.document.createElement;
  browser.document.createElement = (tag) => {
    const element = createElement(tag);
    element.focus = () => (browser.document.activeElement = element);
    return element;
  };
  // Nor does emptying innerHTML remove its children.
  const pinned = browser.document.getElementById("pinned-tasks-list");
  Object.defineProperty(pinned, "innerHTML", {
    set: () => (pinned.children = []),
  });
  const tab = openTab();
  const { TodoManager } = await tab.load("modules/todo.js");
  const manager = new TodoManager();
  const state = await tab.state();
  return {
    ...browser,
    manager,
    state,
    row: (id) => manager.rows.get(id),
    stored: () => state.get("todos"),
    card: manager.els.pinnedWidget,
    cardTasks: () => manager.els.pinnedList.children.length,
  };
}

test("hiding To-Do hides the pinned card and keeps the pins", async () => {
  const app = await todo([task("a", { pinned: true }), task("b")]);
  assert.equal(app.card.classList.contains("hidden"), false);

  app.state.set("showTodo", false);
  assert.equal(app.card.classList.contains("hidden"), true);
  assert.equal(app.stored()[0].pinned, true);

  app.state.set("showTodo", true);
  assert.equal(app.card.classList.contains("hidden"), false);
  assert.equal(app.cardTasks(), 1);
});

test("with To-Do off at startup there is no pinned card", async () => {
  const app = await todo(THREE_PINNED, false);
  assert.equal(app.card.classList.contains("hidden"), true);
});

test("the checkbox completes the task", async () => {
  const app = await todo([task("a")]);
  app.row("a").checkbox.onclick(EVENT);
  assert.equal(app.stored()[0].completed, true);
  app.row("a").checkbox.onclick(EVENT);
  assert.equal(app.stored()[0].completed, false);
});

test("clicking the text edits the task and focuses the field", async () => {
  const app = await todo([task("a")]);
  const { item, text } = app.row("a");
  text.onclick(EVENT);
  assert.equal(app.stored()[0].completed, false);
  const field = item.children.find((child) => child.tagName === "INPUT" &&
    child.type === "text");
  assert.ok(field, "no edit field");
  assert.equal(app.document.activeElement, field);

  field.value = "Changed";
  field.onkeydown({ ...EVENT, key: "Enter" });
  assert.equal(app.stored()[0].text, "Changed");
  assert.equal(app.document.activeElement, app.row("a").text);
});

test("Escape leaves the text as it was and returns to it", async () => {
  const app = await todo([task("a")]);
  const { item, text } = app.row("a");
  text.onclick(EVENT);
  const field = item.children.find((child) => child.type === "text");
  field.value = "Changed";
  field.onkeydown({ ...EVENT, key: "Escape" });
  assert.equal(app.stored()[0].text, "Task a");
  assert.equal(app.document.activeElement, app.row("a").text);
});

test("the controls say which task they act on", async () => {
  const app = await todo([task("a", { pinned: true })]);
  const { checkbox, text, pin, del } = app.row("a");
  assert.equal(checkbox.getAttribute("aria-label"), "Complete task: Task a");
  assert.equal(text.getAttribute("aria-label"), "Edit task: Task a");
  assert.equal(text.getAttribute("role"), "button");
  assert.equal(pin.getAttribute("aria-pressed"), "true");
  assert.equal(del.getAttribute("aria-label"), "Delete task: Task a");
});

test("a fourth and a fifth task can be pinned", async () => {
  const app = await todo([...THREE_PINNED, task("d"), task("e")]);
  app.row("d").pin.onclick(EVENT);
  app.row("e").pin.onclick(EVENT);
  await settle();
  assert.equal(app.stored().filter((item) => item.pinned).length, 5);
  assert.equal(app.cardTasks(), 5);
  assert.equal(modals(app.document).length, 0);
});

test("a sixth task cannot be pinned", async () => {
  const app = await todo([...FIVE_PINNED, task("f")]);
  app.row("f").pin.onclick(EVENT);
  await waitForModal(app.document, /maximum of 5/);
  assert.equal(app.stored()[5].pinned, false);
  assert.equal(app.cardTasks(), 5);
});

test("bringing back a completed pinned task keeps the limit", async () => {
  const app = await todo([
    ...FIVE_PINNED,
    task("f", { pinned: true, completed: true }),
  ]);
  app.row("f").checkbox.onclick(EVENT);
  await waitForModal(app.document, /maximum of 5/);
  assert.equal(app.stored()[5].completed, false);
  assert.equal(app.stored()[5].pinned, false);
  assert.equal(app.stored().filter((item) => item.pinned).length, 5);
});

test("more than five stored pins all show and stay", async () => {
  const app = await todo([...SEVEN_PINNED, task("h")]);
  const before = app.storage.getItem("todos");
  assert.equal(app.cardTasks(), 7);
  assert.equal(app.storage.getItem("todos"), before);

  app.row("h").pin.onclick(EVENT);
  await waitForModal(app.document, /maximum of 5/);
  assert.equal(app.stored()[7].pinned, false);

  // Editing one and adding a task take no pin away.
  app.row("g").text.onclick(EVENT);
  const field = app.row("g").item.children.find((child) =>
    child.type === "text"
  );
  field.value = "Changed";
  field.onkeydown({ ...EVENT, key: "Enter" });
  app.manager.add("Another");
  assert.equal(app.stored().filter((item) => item.pinned).length, 7);
  assert.equal(app.cardTasks(), 7);

  // Unpinning still works above the limit.
  app.row("a").pin.onclick(EVENT);
  assert.equal(app.stored().filter((item) => item.pinned).length, 6);
  assert.equal(app.cardTasks(), 6);
});

test("the pinned card is compact from four tasks", async () => {
  const app = await todo([...THREE_PINNED, task("d")]);
  assert.equal(app.card.classList.contains("compact"), false);
  app.row("d").pin.onclick(EVENT);
  assert.equal(app.card.classList.contains("compact"), true);
  app.row("d").pin.onclick(EVENT);
  assert.equal(app.card.classList.contains("compact"), false);
});

test("bringing back a pinned task within the limit keeps its pin", async () => {
  const app = await todo([task("a", { pinned: true, completed: true })]);
  app.row("a").checkbox.onclick(EVENT);
  await settle();
  assert.equal(app.stored()[0].pinned, true);
  assert.equal(modals(app.document).length, 0);
});
