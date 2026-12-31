// Custom quotes: what the card shows, the limits of the editor, data that does
// not fit them, other tabs, and backup, restore and reset.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { closed, waitForModal } from "./helpers/modals.js";
import { openSettings } from "./helpers/restore.js";

const json = (value) => JSON.stringify(value);
const quotes = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `q${index + 1}`,
    text: `Quote ${index + 1}`,
    author: index % 2 ? `Author ${index + 1}` : "",
  }));
const LONG = "l".repeat(400);

const stored = (context) =>
  JSON.parse(context.storage.getItem("customQuotes"));
const copies = (context) =>
  JSON.parse(context.storage.getItem("ydd_recovery:customQuotes") ?? "[]");

async function load(storage = {}) {
  const browser = setupBrowser(storage);
  browser.document.hidden = true; // No rotation timer is left running.
  const tab = openTab();
  const state = await tab.state();
  const quoteModule = await tab.load("modules/quotes.js");
  const { openListModal } = await tab.load("modules/listModal.js");
  const closes = [];
  const dialog = openListModal({
    ...quoteModule.QUOTE_LIST,
    onClose: () => closes.push(true),
  });
  browser.storage.writes.length = 0;
  return { ...browser, tab, state, dialog, closes, ...quoteModule };
}

// One row of the list.
const row = (context, index) => {
  const item = context.dialog.list.children[index];
  const [primary, secondary] = item.children[0].children;
  return {
    text: primary.textContent,
    author: secondary?.textContent ?? "",
    edit: () => item.editButton.click(),
    delete: () => item.deleteButton.click(),
  };
};
// The open form: typing into its fields, and what they say.
const type = (context, index, value) => {
  const { input } = context.dialog.controls[index];
  input.value = value;
  input.fire("input");
};
const problem = (context, index) =>
  context.dialog.controls[index].error.textContent;
const save = (context) => context.dialog.submit();
const press = (context, key) => context.document.fire("keydown", { key });

async function add(context, text, author = "") {
  context.dialog.addButton.click();
  type(context, 0, text);
  type(context, 1, author);
  await save(context);
}

// Opens a row's form, changes one field and saves.
async function change(context, rowIndex, field, value) {
  row(context, rowIndex).edit();
  type(context, field, value);
  await save(context);
}

test("the source decides which quotes the card picks from", async () => {
  const context = await load({ customQuotes: json(quotes(2)) });
  const { state, quotePool } = context;
  const { QUOTES } = await context.tab.load("config.js");
  assert.equal(state.get("quoteSource"), "builtin");
  assert.equal(quotePool(), QUOTES);
  state.set("quoteSource", "mine");
  assert.deepEqual(quotePool().map((quote) => quote.text), [
    "Quote 1",
    "Quote 2",
  ]);
  state.set("quoteSource", "both");
  assert.equal(quotePool().length, QUOTES.length + 2);
  state.set("quoteSource", "mine");
  state.set("customQuotes", []);
  assert.equal(quotePool(), QUOTES);
});

test("the card shows a quote as text and follows changes", async () => {
  const markup = '<img src=x onerror="alert(1)">';
  const context = await load({
    quoteSource: json("mine"),
    customQuotes: json([{ text: markup }]),
  });
  const widget = new context.QuoteWidget();
  const { text, author } = widget.els;
  assert.equal(text.textContent, `"${markup}"`);
  assert.equal(text.innerHTML, "");
  assert.equal(author.textContent, "");

  const other = await openTab().state();
  other.set("customQuotes", [
    ...other.get("customQuotes"),
    { id: "q2", text: "Second", author: "Me" },
  ]);
  await settle();
  // Still one of those to show, so it stays.
  assert.equal(text.textContent, `"${markup}"`);
  other.set("customQuotes", other.get("customQuotes").slice(1));
  await settle();
  assert.equal(text.textContent, '"Second"');
  assert.equal(author.textContent, "- Me");
});

test("fields appear only while adding or editing", async () => {
  const context = await load({ customQuotes: json(quotes(2)) });
  const { dialog } = context;
  assert.equal(dialog.form.hidden, true);
  assert.equal(dialog.controls.length, 0);
  assert.deepEqual(
    [row(context, 1).text, row(context, 1).author, row(context, 0).author],
    ["Quote 2", "Author 2", ""],
  );
  dialog.addButton.click();
  assert.equal(dialog.form.hidden, false);
  assert.deepEqual(dialog.controls.map(({ input }) => input.value), ["", ""]);
  for (const { input } of dialog.controls) {
    assert.equal(input.getAttribute("autocomplete"), "off");
  }
  dialog.cancelButton.click();
  row(context, 1).edit();
  assert.deepEqual(dialog.controls.map(({ input }) => input.value), [
    "Quote 2",
    "Author 2",
  ]);
  type(context, 0, "Not saved");
  dialog.cancelButton.click();
  assert.equal(dialog.form.hidden, true);
  assert.deepEqual(context.storage.writes, []);
});

test("Escape leaves the form first and then closes the dialog", async () => {
  const context = await load({ customQuotes: json(quotes(1)) });
  row(context, 0).edit();
  type(context, 0, "Not saved");
  press(context, "Escape");
  assert.equal(context.dialog.form.hidden, true);
  assert.equal(context.closes.length, 0);
  press(context, "Escape");
  press(context, "Escape");
  assert.equal(context.closes.length, 1);
  assert.deepEqual(context.storage.writes, []);
});

test("the 100th quote can be added and the 101st is refused", async () => {
  const context = await load({ customQuotes: json(quotes(99)) });
  await add(context, "Hundred");
  assert.equal(stored(context).length, 100);
  assert.equal(context.dialog.addButton.disabled, true);
  // Another tab fills the list while a form is open here.
  context.state.set("customQuotes", quotes(99));
  context.dialog.refresh();
  context.dialog.addButton.click();
  type(context, 0, "One more");
  const other = await openTab().state();
  other.set("customQuotes", quotes(100));
  await settle();
  await save(context);
  assert.match(context.dialog.formError.textContent, /up to 100 quotes/);
  assert.equal(context.dialog.controls[0].input.value, "One more");
  assert.equal(stored(context).length, 100);
});

test("a quote needs a text, of up to 150 characters", async () => {
  const context = await load();
  for (const [text, author, index, message] of [
    ["   ", "A", 0, /Quote cannot be empty/],
    ["x".repeat(151), "", 0, /up to 150 characters/],
    ["Fine", "a".repeat(61), 1, /up to 60 characters/],
  ]) {
    await add(context, text, author);
    assert.match(problem(context, index), message);
    assert.equal(context.dialog.form.hidden, false);
    context.dialog.cancelButton.click();
  }
  assert.deepEqual(context.storage.writes, []);
  await add(context, `  ${"x".repeat(150)}  `, "a".repeat(60));
  await add(context, "Two\r\nlines");
  assert.deepEqual(
    stored(context).map((quote) => quote.text),
    ["x".repeat(150), "Two lines"],
  );
});

test("a quote is edited and deleted by its id", async () => {
  const context = await load({ customQuotes: json(quotes(3)) });
  row(context, 1).edit();
  type(context, 0, "Changed");
  type(context, 1, "Someone");
  await save(context);
  assert.deepEqual(stored(context)[1], {
    id: "q2",
    text: "Changed",
    author: "Someone",
  });
  assert.equal(context.dialog.form.hidden, true);
  assert.equal(row(context, 1).text, "Changed");
  await change(context, 0, 0, "  ");
  assert.match(problem(context, 0), /cannot be empty/);
  context.dialog.cancelButton.click();
  row(context, 0).delete();
  assert.deepEqual(stored(context).map((quote) => quote.id), ["q2", "q3"]);
  assert.equal(context.dialog.list.children.length, 2);
});

test("over-limit quotes stay whole; a changed one must fit", async () => {
  const many = quotes(101);
  many[0] = { id: "q1", text: LONG, author: "a".repeat(90) };
  const context = await load({ customQuotes: json(many) });
  assert.equal(context.dialog.list.children.length, 101);
  // Saved without a change: nothing is written.
  row(context, 0).edit();
  await save(context);
  assert.equal(context.dialog.form.hidden, true);
  assert.deepEqual(context.storage.writes, []);
  await change(context, 0, 0, "l".repeat(200));
  assert.match(problem(context, 0), /up to 150/);
  assert.equal(context.dialog.controls[0].input.value, "l".repeat(200));
  assert.deepEqual(context.storage.writes, []);
  context.dialog.cancelButton.click();
  // Another field and another quote can change around the long one.
  await change(context, 0, 1, "Short");
  await change(context, 100, 0, "Last");
  assert.equal(stored(context)[0].text, LONG);
  assert.equal(stored(context)[0].author, "Short");
  assert.equal(stored(context).length, 101);
  await change(context, 0, 0, "Now it fits");
  assert.equal(stored(context)[0].text, "Now it fits");
});

test("a damaged entry is copied before the list is changed", async () => {
  const damaged = json([...quotes(2), { author: "No text" }, "a string", null]);
  const context = await load({ customQuotes: damaged });
  assert.equal(context.dialog.list.children.length, 2);
  assert.equal(context.storage.getItem("customQuotes"), damaged);
  await add(context, "New");
  await settle();
  assert.equal(stored(context).length, 3);
  assert.equal(copies(context)[0].value, damaged);
});

test("unusable quote settings show the defaults and are kept", async () => {
  const context = await load({
    customQuotes: json("not a list"),
    quoteSource: json("cloud"),
  });
  const { QUOTES } = await context.tab.load("config.js");
  assert.deepEqual(context.state.get("customQuotes"), []);
  assert.equal(context.state.get("quoteSource"), "builtin");
  assert.equal(context.quotePool(), QUOTES);
  assert.equal(context.storage.getItem("customQuotes"), json("not a list"));
  await add(context, "New");
  await settle();
  assert.equal(copies(context)[0].value, json("not a list"));
});

test("full storage refuses a quote with nothing lost", async () => {
  const context = await load({ customQuotes: json(quotes(2)) });
  context.storage.quota = context.storage.size;
  const before = context.storage.getItem("customQuotes");
  await add(context, "No room");
  (await waitForModal(context.document, /could not be saved/)).click("OK");
  await closed();
  assert.match(context.dialog.formError.textContent, /could not be saved/);
  assert.equal(context.dialog.controls[0].input.value, "No room");
  context.dialog.cancelButton.click();
  await change(context, 0, 0, "A much longer text than before it");
  (await waitForModal(context.document, /could not be saved/)).click("OK");
  await closed();
  assert.equal(context.dialog.form.hidden, false);
  assert.equal(context.storage.getItem("customQuotes"), before);
});

test("changes keep what another tab added, changed and deleted", async () => {
  const context = await load({ customQuotes: json(quotes(3)) });
  const other = await openTab().state();
  // A form opened before the other tab's change: only its field is written.
  row(context, 1).edit();
  other.set("customQuotes", [
    { ...quotes(2)[1], author: "Changed elsewhere" },
    quotes(3)[2],
    quotes(4)[3],
  ]);
  await settle();
  context.dialog.refresh();
  assert.equal(context.dialog.form.hidden, false);
  type(context, 0, "Mine");
  await save(context);
  assert.deepEqual(
    stored(context).map((quote) => [quote.text, quote.author]),
    [["Mine", "Changed elsewhere"], ["Quote 3", ""], ["Quote 4", "Author 4"]],
  );
  // A quote deleted elsewhere is not brought back.
  row(context, 0).edit();
  other.set("customQuotes", stored(context).slice(1));
  await settle();
  type(context, 0, "Gone");
  await save(context);
  assert.match(context.dialog.formError.textContent, /deleted in another tab/);
  assert.equal(stored(context).length, 2);
});

test("backup, restore and reset carry the quotes and the source", async () => {
  const many = quotes(101);
  many[0].text = LONG;
  const source = await openSettings({
    quoteSource: json("mine"),
    customQuotes: json(many),
  });
  await source.manager.backup();
  const file = JSON.parse(await source.downloads.at(-1).blob.text());

  const target = await openSettings({ customQuotes: json(quotes(1)) });
  await target.restore(file);
  assert.deepEqual(stored(target), many);
  assert.equal(target.storage.getItem("ydd_recovery:customQuotes"), null);
  assert.equal(target.storage.getItem("quoteSource"), json("mine"));

  const done = target.manager.resetAll();
  (await waitForModal(target.document, /Resetting all/)).click("Yes");
  await done;
  assert.equal(target.storage.getItem("customQuotes"), null);
  assert.equal(target.storage.getItem("quoteSource"), null);
});

test("a damaged quote in a backup goes to recovery", async () => {
  const damaged = json([...quotes(2), { text: 5 }]);
  const context = await openSettings({ userName: json("Alex") });
  const done = context.restore({
    format: "YourDynamicDashboard",
    version: 2,
    localStorage: { customQuotes: damaged },
    backgroundImage: null,
  });
  (await waitForModal(context.document, /custom quotes/)).click("OK");
  await done;
  assert.equal(stored(context).length, 2);
  assert.equal(copies(context)[0].value, damaged);
});
// [tests/quotes.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
