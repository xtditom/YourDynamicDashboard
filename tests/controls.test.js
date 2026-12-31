// What the shared controls need from script (src/controls.js), and that letters
// typed in a dropdown are not dashboard shortcuts. The fake DOM has no focus
// rules or layout: what a browser draws is checked in one.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";

const load = (path) => openTab().load(path);

async function segmented() {
  setupBrowser();
  const { createSegmented } = await load("controls.js");
  const group = createSegmented("choice", [["a", "A"], ["b", "B"]]);
  const inputs = group.children.map((label) => label.children[0]);
  return { group, inputs };
}

test("a segmented choice reads and takes a value like a dropdown", async () => {
  const { group, inputs } = await segmented();
  assert.equal(group.value, "");
  group.value = "b";
  assert.deepEqual(inputs.map((input) => input.checked), [false, true]);
  assert.equal(group.value, "b");
});

test("a segmented choice is disabled and enabled as one", async () => {
  const { group, inputs } = await segmented();
  group.disabled = true;
  assert.deepEqual(inputs.map((input) => input.disabled), [true, true]);
  assert.equal(group.disabled, true);
  group.disabled = false;
  assert.deepEqual(inputs.map((input) => input.disabled), [false, false]);
});

test("its radios share a name and keep no value with a restored tab", async () => {
  const { inputs } = await segmented();
  for (const input of inputs) {
    assert.equal(input.type, "radio");
    assert.equal(input.name, "choice");
    assert.equal(input.getAttribute("autocomplete"), "off");
  }
});

// Firefox keeps a radio button with a tab when it differs from its default.
test("the default follows the choice, however it was made", async () => {
  const { group, inputs } = await segmented();
  const defaults = () => inputs.map((input) => input.defaultChecked);

  group.value = "b";
  assert.deepEqual(defaults(), [false, true]);

  // A click: the browser moves the dot, then tells the group.
  inputs[0].checked = true;
  inputs[1].checked = false;
  group.fire("change", { target: inputs[0] });
  assert.deepEqual(defaults(), [true, false]);
});

async function dropdown() {
  const browser = setupBrowser();
  const { trackDropdownFocus } = await load("controls.js");
  const page = new FakeElement("#document");
  trackDropdownFocus(page);
  const select = new FakeElement("select");
  select.className = "ydd-select";
  const marks = () => Object.keys(select.dataset).sort();
  const send = (type, target = select) => page.fire(type, { target });
  return { browser, select, marks, send };
}

test("a pointer press marks a dropdown, and a key takes the mark away", async () => {
  const { marks, send } = await dropdown();
  send("pointerdown");
  assert.deepEqual(marks(), ["pointer"]);
  send("keydown");
  assert.deepEqual(marks(), ["keys"]);
  send("pointerdown");
  assert.deepEqual(marks(), ["pointer"]);
});

test("the key up that closes a list counts as a key", async () => {
  const { marks, send } = await dropdown();
  send("pointerdown");
  send("keyup");
  assert.deepEqual(marks(), ["keys"]);
});

test("leaving a dropdown clears the mark, another window does not", async () => {
  const { browser, select, marks, send } = await dropdown();
  send("pointerdown");
  browser.document.activeElement = select;
  send("blur");
  assert.deepEqual(marks(), ["pointer"]);
  browser.document.activeElement = browser.document.body;
  send("blur");
  assert.deepEqual(marks(), []);
});

test("nothing else is marked", async () => {
  const { send } = await dropdown();
  const field = new FakeElement("input");
  send("pointerdown", field);
  assert.deepEqual(field.dataset, {});
});

async function keyboard() {
  const browser = setupBrowser();
  const tab = openTab();
  const { KeyboardManager } = await tab.load("modules/keyboard.js");
  const manager = new KeyboardManager();
  const done = [];
  manager.clickButton = (id) => done.push(id);
  manager.closeAllPopups = () => done.push("close");
  const press = (key, tagName) =>
    manager.handleKey({
      key,
      target: new FakeElement(tagName),
      preventDefault() {},
    });
  return { browser, press, done };
}

test("shortcut keys do nothing while a dropdown has focus", async () => {
  const { press, done } = await keyboard();
  press("t", "div");
  assert.deepEqual(done, ["todo-toggle-button"]);
  press("t", "select");
  press("g", "select");
  assert.deepEqual(done, ["todo-toggle-button"]);
});

test("Escape on a dropdown still closes popups", async () => {
  const { press, done } = await keyboard();
  press("Escape", "select");
  assert.deepEqual(done, ["close"]);
});

// A saved theme is such an element, and its delete button such a control.
test("a control inside a clickable element keeps its own keys", async () => {
  setupBrowser();
  const { makeKeyboardInteractive } = await load("utils.js");
  const element = new FakeElement("div");
  let handled = 0;
  let prevented = 0;
  makeKeyboardInteractive(element, () => handled++);
  const press = (target) => {
    for (const key of ["Enter", " "]) {
      element.fire("keydown", { key, target, preventDefault: () => prevented++ });
    }
  };

  press(new FakeElement("button"));
  assert.deepEqual([handled, prevented], [0, 0]);
  press(element);
  assert.deepEqual([handled, prevented], [2, 2]);
});
// [tests/controls.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
