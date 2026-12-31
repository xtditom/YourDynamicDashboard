// The web demo is the dashboard on an ordinary web page, without the browser's
// search API. The page's address is read once, when config.js is first loaded,
// so these tests have a file, and so a process, of their own.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";

const google = { id: "google", type: "engines" };
const browserDefault = { id: "browser", type: "engines" };

// A search box served over https. Timers run only when a test says so.
async function demoTab(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const browser = setupBrowser({ disableAnimations: "true" });
  Object.assign(browser.window, {
    setInterval,
    clearInterval,
    getComputedStyle: () => ({}),
    innerWidth: 1366,
    innerHeight: 768,
  });
  browser.window.location.protocol = "https:";
  const tab = openTab();
  const state = await tab.state();
  const { Search } = await tab.load("modules/search.js");
  const search = new Search();
  return {
    browser,
    tab,
    state,
    search,
    typed(value) {
      search.els.input.value = value;
      search.els.input.fire("input");
    },
  };
}

test("the web demo searches with Google and offers no Browser Default", async (t) => {
  const app = await demoTab(t);
  assert.deepEqual(app.state.get("searchProvider"), google);
  assert.equal(app.search.getProvider("browser", "engines"), null);

  const { BANG_MAP } = await app.tab.load("modules/palette.js");
  assert.equal(
    Object.values(BANG_MAP).some((target) => target.id === "browser"),
    false,
  );
  // !d is ordinary text here, as any unknown bang is.
  app.typed("!d ");
  assert.equal(app.search.els.input.value, "!d ");
  assert.deepEqual(app.state.get("searchProvider"), google);

  app.typed("two words");
  app.search.els.form.fire("submit");
  assert.equal(
    app.browser.window.location.href,
    "https://www.google.com/search?q=two+words",
  );
});

test("a saved Browser Default becomes Google in the web demo", async (t) => {
  const app = await demoTab(t);
  assert.deepEqual(
    app.state.normalizeValue("searchProvider", browserDefault),
    google,
  );
});

// [tests/web-demo.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
