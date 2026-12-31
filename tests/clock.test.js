// The "hide seconds" setting: its default, what it does to the clock, and that
// it travels with other tabs, backup, restore and reset like any setting. The
// fake DOM shows no layout; tests/run-interface.js checks that in a browser.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { waitForModal } from "./helpers/modals.js";
import { openSettings } from "./helpers/restore.js";

// One clock in one tab. Hidden, so that no timer or animation is started.
async function clockTab(browser) {
  const master = new FakeElement("div");
  browser.document.hidden = true;
  browser.document.querySelector = () => master;
  const tab = openTab();
  const { Clock } = await tab.load("modules/clock.js");
  new Clock();
  return {
    state: await tab.state(),
    hidden: () => master.classList.contains("seconds-hidden"),
  };
}

test("seconds are shown by default, and loading stores nothing", async () => {
  const browser = setupBrowser();
  const app = await clockTab(browser);
  assert.equal(app.state.get("hideSeconds"), false);
  assert.equal(app.hidden(), false);
  assert.equal(browser.storage.getItem("hideSeconds"), null);
});

test("a stored choice applies as the clock is set up", async () => {
  const app = await clockTab(setupBrowser({ hideSeconds: "true" }));
  assert.equal(app.hidden(), true);
});

test("changing the setting applies at once, analog or digital", async () => {
  for (const type of ["digital", "analog"]) {
    const app = await clockTab(
      setupBrowser({ clockType: JSON.stringify(type) }),
    );
    app.state.set("hideSeconds", true);
    assert.equal(app.hidden(), true, type);
    app.state.set("hideSeconds", false);
    assert.equal(app.hidden(), false, type);
  }
});

test("another tab follows the change", async () => {
  const browser = setupBrowser();
  const first = await clockTab(browser);
  const second = await clockTab(browser);
  first.state.set("hideSeconds", true);
  await settle();
  assert.equal(second.hidden(), true);
  first.state.set("hideSeconds", false);
  await settle();
  assert.equal(second.hidden(), false);
});

test("a value that is not true or false is not used", async () => {
  const app = await clockTab(setupBrowser({ hideSeconds: '"yes"' }));
  assert.equal(app.hidden(), false);
  assert.equal(app.state.set("hideSeconds", "yes"), false);
});

const STORED = {
  hideSeconds: "true",
  userName: '"Alex"',
  todos: JSON.stringify(
    ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({
      id,
      text: `Task ${id}`,
      completed: false,
      pinned: true,
    })),
  ),
};

test("a backup carries the setting and every pin back", async () => {
  const source = await openSettings(STORED);
  await source.manager.backup();
  const file = await source.downloads.at(-1).blob.text();

  const target = await openSettings({ userName: '"Sam"' });
  await target.restore(file);
  assert.equal(target.storage.getItem("hideSeconds"), "true");
  assert.equal(
    JSON.parse(target.storage.getItem("todos")).filter((t) => t.pinned).length,
    7,
  );
});

test("restoring a backup without the setting shows seconds again", async () => {
  const source = await openSettings({ userName: '"Alex"' });
  await source.manager.backup();
  const file = await source.downloads.at(-1).blob.text();

  const target = await openSettings(STORED);
  await target.restore(file);
  assert.equal(target.storage.getItem("hideSeconds"), null);
});

test("reset shows seconds again", async () => {
  const app = await openSettings(STORED);
  const done = app.manager.resetAll();
  (await waitForModal(app.document, /Resetting all/)).click("Yes");
  await done;
  assert.equal(app.storage.getItem("hideSeconds"), null);
});
// [tests/clock.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
