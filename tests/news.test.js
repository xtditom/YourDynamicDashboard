// The News refresh cycle: how soon it asks the publishers again. The fake DOM
// draws nothing, and every request fails at once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { waitForModal } from "./helpers/modals.js";

const INTERVAL_MS = 2 * 60000;

async function newsFeed(t) {
  const browser = setupBrowser({
    newsEnabled: "true",
    newsProviderIds: '["bbc"]',
    newsCategoryIds: '["top"]',
    newsRefreshIntervalMinutes: "2",
  });
  const context = { ...browser, requests: 0, delays: [] };
  browser.window.setTimeout = (run, delay) => context.delays.push(delay);
  browser.window.clearTimeout = () => {};
  browser.window.dispatchEvent = () => true;
  globalThis.chrome = {
    runtime: {},
    permissions: {
      request() {},
      contains: (details, done) => done(true),
    },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    context.requests += 1;
    throw new Error("offline");
  };
  t.after(() => {
    delete globalThis.chrome;
    globalThis.fetch = realFetch;
  });

  const tab = openTab();
  context.state = await tab.state();
  context.state.showStorageWarning = () => {};
  const { NewsManager } = await tab.load("modules/news.js");
  const news = Object.create(NewsManager.prototype);
  news.container = new FakeElement("section");
  news.ownerId = "test";
  news.render = () => {};
  context.news = news;
  return context;
}

// The wait set by the last refresh; a request sets its own time limit first.
const nextRefreshIn = (context) => context.delays.at(-1);

const fullInterval = (delay) =>
  assert.ok(delay > INTERVAL_MS - 5000 && delay <= INTERVAL_MS, `${delay} ms`);

test("the next refresh waits for the chosen interval", async (t) => {
  const context = await newsFeed(t);
  await context.news.refresh({ reason: "automatic" });
  assert.equal(context.requests, 1);
  assert.ok(context.state.get("newsCache").lastAttemptAt > 0);
  fullInterval(nextRefreshIn(context));
});

test("an attempt that cannot be saved is not repeated at once", async (t) => {
  const context = await newsFeed(t);
  context.storage.full = true;
  await context.news.refresh({ reason: "automatic" });
  assert.equal(context.state.get("newsCache").lastAttemptAt, 0);
  fullInterval(nextRefreshIn(context));

  assert.equal(await context.news.refresh({ reason: "automatic" }), false);
  assert.equal(context.requests, 1);

  // A refresh asked for by hand still runs, and saving works again.
  context.storage.full = false;
  await context.news.refresh({ reason: "manual" });
  assert.equal(context.requests, 2);
  assert.equal(context.news.unsavedAttemptAt, 0);
  fullInterval(nextRefreshIn(context));
});

test("the note before News can be turned down with its box ticked", async (t) => {
  const context = await newsFeed(t);
  context.state.set("newsEnabled", false);
  const asked = context.news.applyConfiguration({
    enabled: true,
    providerIds: ["bbc"],
    categoryIds: ["top"],
  });
  const note = await waitForModal(context.document, /publishers you pick/);
  assert.deepEqual(note.buttons, ["Turn on", "Not now"]);
  const within = (element) => [element, ...element.children.flatMap(within)];
  const parts = within(context.document.body);
  const box = parts.find((part) => part.classList.contains("ydd-check"));
  box.checked = true;
  box.fire("change");
  assert.equal(
    parts.find((part) => part.textContent === "Not now").disabled,
    false,
  );
  note.click("Not now");
  assert.equal(await asked, false);
  assert.equal(context.state.get("newsEnabled"), false);
  assert.notEqual(context.state.get("newsConsentRemembered"), true);
});
// [tests/news.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
