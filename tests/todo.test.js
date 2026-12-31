// #21: what hiding To-Do does to the pinned card, what the checkbox, the task
// text and the pencil do, and the pin limit. Handlers on a fake DOM; real clicks, keys and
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

const fieldOf = (app, id) =>
  app.row(id).item.children.find((child) => child.type === "text");
const key = (name, extra = {}) => ({ ...EVENT, key: name, ...extra });

test("clicking the text completes the task and brings it back", async () => {
  const app = await todo([task("a")]);
  app.row("a").text.onclick(EVENT);
  assert.equal(app.stored()[0].completed, true);
  assert.equal(fieldOf(app, "a"), undefined, "nothing to edit opens");
  app.row("a").text.onclick(EVENT);
  assert.equal(app.stored()[0].completed, false);
});

test("the pencil edits the task, and focus comes back to it", async () => {
  const app = await todo([task("a")]);
  app.row("a").edit.onclick(EVENT);
  assert.equal(app.stored()[0].completed, false);
  const field = fieldOf(app, "a");
  assert.ok(field, "no edit field");
  assert.equal(app.document.activeElement, field);

  field.value = "Changed";
  field.onkeydown(key("Enter"));
  assert.equal(app.stored()[0].text, "Changed");
  assert.equal(app.document.activeElement, app.row("a").edit);
});

test("Escape leaves the text as it was and returns to the pencil", async () => {
  const app = await todo([task("a")]);
  app.row("a").edit.onclick(EVENT);
  const field = fieldOf(app, "a");
  field.value = "Changed";
  field.onkeydown(key("Escape"));
  assert.equal(app.stored()[0].text, "Task a");
  assert.equal(app.document.activeElement, app.row("a").edit);
});

test("Tab saves an edit and goes on as the row is ordered", async () => {
  const app = await todo([task("a")]);
  for (const [shiftKey, part] of [[false, "edit"], [true, "checkbox"]]) {
    app.row("a").edit.onclick(EVENT);
    const field = fieldOf(app, "a");
    field.value = `Saved for ${part}`;
    field.onkeydown(key("Tab", { shiftKey }));
    assert.equal(app.stored()[0].text, `Saved for ${part}`);
    assert.equal(app.document.activeElement, app.row("a")[part], part);
  }
});

test("a held Enter does not close the field it opened", async () => {
  const app = await todo([task("a")]);
  app.row("a").edit.onclick(EVENT);
  const field = fieldOf(app, "a");
  field.value = "Changed";
  field.onkeydown(key("Enter", { repeat: true }));
  assert.equal(app.stored()[0].text, "Task a");
  assert.equal(app.document.activeElement, field);
});

test("a task deleted elsewhere while edited is not brought back", async () => {
  const app = await todo([task("a"), task("b")]);
  app.row("a").edit.onclick(EVENT);
  const field = fieldOf(app, "a");
  const add = app.manager.els.input;
  add.focus = () => (app.document.activeElement = add);
  app.storage.setItem("todos", JSON.stringify([task("b")]));
  app.state.clearCache("todos");
  field.value = "Changed";
  field.onkeydown(key("Enter"));
  assert.deepEqual(app.stored().map((item) => item.text), ["Task b"]);
  assert.equal(app.document.activeElement, app.manager.els.input);
});

test("the controls say which task they act on", async () => {
  const app = await todo([task("a", { pinned: true }), task("b")]);
  const { item, checkbox, text, edit, pin, del } = app.row("a");
  assert.equal(checkbox.getAttribute("aria-label"), "Complete task: Task a");
  assert.equal(edit.getAttribute("aria-label"), "Edit task: Task a");
  assert.equal(pin.getAttribute("aria-label"), "Pin to Dashboard: Task a");
  assert.equal(pin.getAttribute("aria-pressed"), "true");
  assert.equal(pin.title, "Unpin from Dashboard");
  assert.equal(app.row("b").pin.title, "Pin to Dashboard");
  assert.equal(del.getAttribute("aria-label"), "Delete task: Task a");
  // The checkbox first, then the three buttons; the text is no tab stop.
  const [first, second, actions] = item.children;
  assert.equal(first, checkbox);
  assert.equal(second, text);
  assert.deepEqual(actions.children, [edit, pin, del]);
  assert.equal(text.getAttribute("role"), null);
  assert.ok(!("tabIndex" in text) && !("tabIndex" in item));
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
  app.row("g").edit.onclick(EVENT);
  const field = fieldOf(app, "g");
  field.value = "Changed";
  field.onkeydown(key("Enter"));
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
// [tests/todo.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
