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

test("its radios share a name and ask for no value to be kept", async () => {
  const { inputs } = await segmented();
  for (const input of inputs) {
    assert.equal(input.type, "radio");
    assert.equal(input.name, "choice");
    assert.equal(input.getAttribute("autocomplete"), "off");
  }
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

test("opening Mini Settings shows the stored choices, whatever a restored tab left", async () => {
  setupBrowser({
    clockType: JSON.stringify("analog"),
    fullSettingsEverOpened: "true",
  });
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const { createSegmented } = await tab.load("controls.js");
  const group = createSegmented("mini-clock-type", [
    ["digital", "Digital"],
    ["analog", "Analog"],
  ]);
  const manager = Object.create(SettingsManager.prototype);
  manager._choices = new Map([["clockType", { group, shown: (v) => v }]]);
  // Firefox restores a radio button despite autocomplete="off".
  group.value = "digital";

  manager.handleMiniSettingsOpened();

  assert.equal(group.value, "analog");
});
