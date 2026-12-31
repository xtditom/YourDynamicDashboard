// The address Open asks for, the address each way of searching goes to, and the
// voice search messages against the suggestions typed into the same box. A real
// browser is checked by the `search` scenario of tests/run-favicons.js.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";

const HOUR = 60 * 60 * 1000;

// A dashboard's search box, with what it opens and where it navigates. Timers
// run only when a test says so: a saved search sets one a year ahead.
// `prepare` may change the browser before the box is built.
async function searchTab(t, values = {}, prepare = () => {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const browser = setupBrowser(
    Object.fromEntries(
      Object.entries({ disableAnimations: true, ...values })
        .map(([key, value]) => [key, JSON.stringify(value)]),
    ),
  );
  const opened = [];
  Object.assign(browser.window, {
    open: (url, target) => opened.push([url, target]),
    setInterval,
    clearInterval,
    getComputedStyle: () => ({}),
    innerWidth: 1366,
    innerHeight: 768,
  });
  prepare(browser);
  const tab = openTab();
  const state = await tab.state();
  const { Search } = await tab.load("modules/search.js");
  const search = new Search();
  const { input, openBtn, searchBtn } = search.els;
  return {
    browser,
    tab,
    state,
    search,
    input,
    openBtn,
    searchBtn,
    // Clicks Open and says what it asked for.
    open() {
      opened.length = 0;
      // The name a screen reader says is the one the tooltip shows.
      assert.equal(openBtn.getAttribute("aria-label"), openBtn.title);
      openBtn.onclick();
      return [openBtn.title, ...opened.flat()];
    },
    typed(value) {
      input.value = value;
      input.fire("input");
    },
    // Where the page was sent by `action`.
    goes(action) {
      delete browser.window.location.href;
      action();
      return browser.window.location.href;
    },
  };
}

const google = { id: "google", type: "engines" };
const bing = { id: "bing", type: "engines" };

test("Open asks for the engine's home page, or for AI Mode", async (t) => {
  const app = await searchTab(t, { searchProvider: google });
  const home = ["Open Google", "https://www.google.com", "_blank"];
  const aiMode = [
    "Open Google AI Mode",
    "https://www.google.com/ai",
    "_blank",
  ];
  assert.deepEqual(app.open(), home);

  app.state.set("googleAiSearchActive", true);
  assert.deepEqual(app.open(), aiMode);

  // The badge stays on while another engine is in the box.
  app.search.setProvider("bing", "engines");
  assert.deepEqual(app.open(), [
    "Open Bing",
    "https://www.bing.com",
    "_blank",
  ]);
  app.search.setProvider("youtube", "platforms");
  assert.deepEqual(app.open(), [
    "Open YouTube",
    "https://www.youtube.com",
    "_blank",
  ]);

  app.search.setProvider("google", "engines");
  assert.deepEqual(app.open(), aiMode);
  app.state.set("googleAiSearchActive", false);
  assert.deepEqual(app.open(), home);
});

test("switching the AI badge on from another engine renames Open", async (t) => {
  const app = await searchTab(t, { searchProvider: bing });
  app.search.toggleGoogleAiSearch();
  assert.deepEqual(app.open(), [
    "Open Google AI Mode",
    "https://www.google.com/ai",
    "_blank",
  ]);
});

test("Open follows Link Direction, for AI Mode too", async (t) => {
  const app = await searchTab(t, {
    searchProvider: google,
    googleAiSearchActive: true,
  });
  app.state.set("linkTargets", { searchOpen: "_self" });
  assert.deepEqual(app.open(), [
    "Open Google AI Mode",
    "https://www.google.com/ai",
    "_self",
  ]);
});

test("after a bang empties the box, Open is shown again", async (t) => {
  const app = await searchTab(t, {
    searchProvider: bing,
    googleAiSearchActive: true,
  });
  app.typed("!g ");
  assert.equal(app.input.value, "");
  assert.equal(app.openBtn.classList.contains("hidden"), false);
  assert.equal(app.searchBtn.classList.contains("hidden"), true);
  assert.equal(app.openBtn.title, "Open Google AI Mode");
});

for (const ai of [false, true]) {
  const state = ai ? "on" : "off";
  test(`each way of searching keeps its address, AI ${state}`, async (t) => {
    const app = await searchTab(t, {
      searchProvider: google,
      googleAiSearchActive: ai,
    });
    const address = "https://www.google.com/search?q=two+words" +
      (ai ? "&udm=50" : "");
    const item = { query: "two words", engineId: "google", source: "history" };

    app.typed("two words");
    assert.equal(
      app.goes(() => app.input.fire("keydown", { key: "Enter" })),
      address,
      "Enter",
    );
    // The Search button, the palette's /s and voice search all submit the form.
    assert.equal(
      app.goes(() => app.search.els.form.fire("submit")),
      address,
      "the form",
    );
    assert.equal(
      app.goes(() => app.search._selectSuggestion(item)),
      address,
      "a recent search",
    );
    assert.equal(
      app.goes(() => app.search._executeViaEngine("two words", "google")),
      address,
      "the full history",
    );

    app.search.setProvider("bing", "engines");
    app.typed("two words");
    assert.equal(
      app.goes(() => app.search.els.form.fire("submit")),
      "https://www.bing.com/search?q=two+words",
    );
  });
}

// ---- Voice search ----

// A search box with a microphone and a recognition service the test controls.
async function voiceTab(t, values = {}) {
  const microphone = { requests: 0 };
  let recognition = null;
  const app = await searchTab(
    t,
    {
      disableAnimations: false,
      // The notice before the first voice search has been answered.
      dataConsent: { voice: true },
      ...values,
    },
    (browser) => {
      navigator.mediaDevices = {
        getUserMedia: () =>
          new Promise((resolve, reject) => {
            microphone.requests++;
            microphone.grant = () =>
              resolve({ getAudioTracks: () => [1], getTracks: () => [] });
            microphone.deny = () =>
              reject(
                Object.assign(new Error("no"), { name: "NotAllowedError" }),
              );
          }),
      };
      browser.window.SpeechRecognition = function () {
        recognition = { start() {}, stop() {}, abort() {} };
        return recognition;
      };
    },
  );
  const turn = async () => {
    for (let n = 0; n < 10; n++) await Promise.resolve();
  };
  return {
    ...app,
    microphone,
    turn,
    heard: () => recognition,
    async start() {
      void app.search.startVoiceSearch();
      await turn();
    },
    async answer(how) {
      microphone[how]();
      await turn();
    },
    // In steps, so that timers started on the way run too.
    wait(milliseconds) {
      for (let at = 0; at < milliseconds; at += 25) t.mock.timers.tick(25);
    },
    shown: () => app.input.placeholder,
  };
}

// Part way through typing the first suggestion, or with it typed and waiting.
for (const [when, delay] of [["being typed", 200], ["waiting", 6000]]) {
  test(`voice messages outlast a suggestion that is ${when}`, async (t) => {
    const app = await voiceTab(t);
    app.wait(delay);
    assert.notEqual(app.shown(), "");

    await app.start();
    app.wait(20000);
    assert.equal(app.shown(), "Requesting microphone...");
    await app.answer("grant");
    app.heard().onstart();
    app.wait(20000);
    assert.equal(app.shown(), "Listening...");

    app.search.stopVoiceSearch();
    // Two characters in: every suggestion, picked at random, is still typing.
    app.wait(200);
    assert.ok(app.shown().endsWith("|"), "typing again");
  });
}

const failures = {
  "a service error": ["Error. Try again.", (heard) => {
    heard.onerror({ error: "network" });
    heard.onend();
  }],
  "no speech": ["No speech detected. Try again.", (heard) => {
    heard.onerror({ error: "no-speech" });
    heard.onend();
  }],
  "nothing understood": ["Could not understand. Try again.", (heard) => {
    heard.onnomatch();
    heard.onend();
  }],
};

for (const [what, [message, fail]] of Object.entries(failures)) {
  test(`after ${what} the message is read before typing goes on`, async (t) => {
    const app = await voiceTab(t);
    app.wait(200);
    await app.start();
    await app.answer("grant");
    app.heard().onstart();
    fail(app.heard());

    assert.equal(app.shown(), message);
    app.wait(9000);
    assert.equal(app.shown(), message);
    app.wait(3000);
    assert.notEqual(app.shown(), message);
    assert.ok(app.shown() !== "", "a suggestion follows");
  });
}

test("a refused microphone leaves its message to be read", async (t) => {
  const app = await voiceTab(t);
  app.wait(200);
  await app.start();
  await app.answer("deny");
  app.wait(9000);
  assert.equal(app.shown(), "Voice search unavailable. Try again.");
});

test("with motion reduced, a failure message stays", async (t) => {
  const app = await voiceTab(t, { disableAnimations: true });
  await app.start();
  await app.answer("grant");
  app.heard().onstart();
  app.heard().onnomatch();
  app.heard().onend();
  app.wait(HOUR / 60);
  assert.equal(app.shown(), "Could not understand. Try again.");
});

// ---- The error dialog ----

// The dialog on screen, or null.
function dialog(app) {
  const overlay = app.browser.document.body.children.at(-1);
  if (!overlay) return null;
  const [, text] = overlay.children[0].children;
  const actions = overlay.children[0].children.at(-1);
  return {
    text: text.textContent,
    press: (label) =>
      actions.children.find((button) => button.textContent === label)
        .onclick(),
  };
}

// The dialog takes a moment to fade before the answer counts.
async function answerDialog(app, act) {
  act(dialog(app));
  app.wait(400);
  await app.turn();
}

async function failedTab(t) {
  const app = await voiceTab(t);
  app.focused = 0;
  app.search.els.voiceBtn.focus = () => app.focused++;
  await app.start();
  await app.answer("grant");
  app.heard().onstart();
  app.heard().onerror({ error: "network" });
  app.heard().onend();
  await app.turn();
  return app;
}

test("Try again asks for the microphone once, and listens", async (t) => {
  const app = await failedTab(t);
  const first = app.heard();
  assert.equal(app.microphone.requests, 1);

  await answerDialog(app, (box) => {
    box.press("Try again");
    box.press("Try again");
  });
  assert.equal(dialog(app), null);
  assert.equal(app.microphone.requests, 2);
  assert.equal(app.focused, 1);
  assert.equal(app.shown(), "Requesting microphone...");

  // Nothing else can start a second request while this one waits.
  await app.start();
  assert.equal(app.microphone.requests, 2);

  await app.answer("grant");
  assert.notEqual(app.heard(), first);
  app.heard().onstart();
  app.wait(20000);
  assert.equal(app.shown(), "Listening...");
});

test("a microphone still refused brings the dialog back", async (t) => {
  const app = await voiceTab(t);
  await app.start();
  await app.answer("deny");
  assert.match(dialog(app).text, /Microphone access is blocked/);

  await answerDialog(app, (box) => box.press("Try again"));
  assert.equal(app.microphone.requests, 2);
  await app.answer("deny");
  assert.match(dialog(app).text, /Microphone access is blocked/);

  await answerDialog(app, (box) => box.press("Try again"));
  await app.answer("grant");
  app.heard().onstart();
  assert.equal(app.shown(), "Listening...");
});

test("Escape and Hide ask for nothing more", async (t) => {
  const app = await failedTab(t);
  await answerDialog(
    app,
    () => app.browser.document.fire("keydown", { key: "Escape" }),
  );
  assert.equal(dialog(app), null);
  assert.equal(app.microphone.requests, 1);

  await app.start();
  await app.answer("deny");
  await answerDialog(app, (box) => box.press("Hide"));
  assert.equal(app.microphone.requests, 2);
  assert.equal(app.state.get("hideVoiceSearch"), true);
  assert.equal(app.search.els.voiceBtn.classList.contains("hidden"), true);
});

test("a change of widgets leaves a voice message alone", async (t) => {
  const app = await voiceTab(t);
  await app.start();
  app.state.set("widgetControl", "search-only");
  app.wait(20000);
  assert.equal(app.shown(), "Requesting microphone...");
});

// ---- Browser Default ----

// The extension API's search, which the browser answers.
function browserSearch(t, fails = false) {
  const queries = [];
  globalThis.chrome = {
    search: {
      query: async (options) => {
        queries.push(options);
        if (fails) throw new Error("no");
      },
    },
  };
  t.after(() => delete globalThis.chrome);
  return queries;
}

const browserDefault = { id: "browser", type: "engines" };

test("a new dashboard searches with the browser's own engine", async (t) => {
  const app = await searchTab(t);
  const queries = browserSearch(t);
  assert.deepEqual(app.state.get("searchProvider"), browserDefault);
  // There is no address to open, so the button is Search from the start.
  assert.equal(app.openBtn.classList.contains("hidden"), true);
  assert.equal(app.searchBtn.classList.contains("hidden"), false);

  // Search with nothing typed goes nowhere.
  app.search.els.form.fire("submit");
  assert.equal(queries.length, 0);
  assert.equal(app.state.get("searchHistory")?.length || 0, 0);

  app.typed("two words");
  assert.equal(
    app.goes(() => app.search.els.form.fire("submit")),
    undefined,
    "no address of YDD's choosing",
  );
  assert.deepEqual(queries, [
    { text: "two words", disposition: "CURRENT_TAB" },
  ]);
  assert.deepEqual(
    app.state.get("searchHistory").map((item) => item.engineId),
    ["browser"],
  );

  // From history, with whatever it was first searched with.
  app.search._executeViaEngine("again", "browser");
  assert.equal(queries.at(-1).text, "again");
});

test("an engine chosen earlier is kept, and AI Mode stays Google's", async (t) => {
  const app = await searchTab(t, {
    searchProvider: google,
    // Its hint needs a laid-out box.
    googleAiSearchHintShownCount: 99,
  });
  const queries = browserSearch(t);
  // The list of recent searches is placed against the box.
  app.input.getBoundingClientRect = () => ({ left: 0, bottom: 0, width: 0 });
  assert.deepEqual(app.state.get("searchProvider"), google);
  app.search.setProvider("browser", "engines");
  assert.equal(app.openBtn.classList.contains("hidden"), true);

  // The badge beside Google goes to Google.
  app.search.toggleGoogleAiSearch();
  assert.deepEqual(app.state.get("searchProvider"), google);
  app.typed("two words");
  assert.equal(
    app.goes(() => app.search.els.form.fire("submit")),
    "https://www.google.com/search?q=two+words&udm=50",
  );
  assert.equal(queries.length, 0);

  // !d goes back to the browser, which AI Mode does not follow.
  app.typed("!d ");
  assert.deepEqual(app.state.get("searchProvider"), browserDefault);
  app.typed("two words");
  app.search.els.form.fire("submit");
  assert.equal(queries.length, 1);
});

test("a browser that cannot search says so", async (t) => {
  const app = await searchTab(t);
  browserSearch(t, true);
  t.mock.method(console, "warn", () => {});
  app.typed("two words");
  app.search.els.form.fire("submit");
  for (let n = 0; n < 10; n++) await Promise.resolve();
  assert.match(dialog(app).text, /default engine/);
});

// A browser keeps the manifest it loaded until the extension is reloaded, while
// the dashboard's files are read afresh from disk.
test("an extension loaded without the permission asks to be reloaded", async (t) => {
  const app = await searchTab(t);
  globalThis.chrome = {
    runtime: { getManifest: () => ({ permissions: ["geolocation"] }) },
  };
  t.after(() => delete globalThis.chrome);
  t.mock.method(console, "warn", () => {});
  app.typed("two words");
  assert.equal(
    app.goes(() => app.search.els.form.fire("submit")),
    undefined,
    "no other engine in its place",
  );
  for (let n = 0; n < 10; n++) await Promise.resolve();
  assert.match(dialog(app).text, /reloaded/);
});

test("the nine engines fill three rows of three", async (t) => {
  const app = await searchTab(t);
  assert.deepEqual(app.search.getProviders("engines").map(({ id }) => id), [
    "browser",
    "google",
    "bing",
    "yahoo",
    "perplexity",
    "duckduckgo",
    "yandex",
    "brave",
    "ecosia",
  ]);
});

test("Brave and Ecosia are searched, opened and found by their bangs", async (t) => {
  const app = await searchTab(t);
  // The list of recent searches is placed against the box.
  app.input.getBoundingClientRect = () => ({ left: 0, bottom: 0, width: 0 });
  for (
    const [bang, id, name, origin] of [
      ["!br ", "brave", "Brave", "https://search.brave.com"],
      ["/brave ", "brave", "Brave", "https://search.brave.com"],
      ["!eco ", "ecosia", "Ecosia", "https://www.ecosia.org"],
      ["/ecosia ", "ecosia", "Ecosia", "https://www.ecosia.org"],
    ]
  ) {
    app.typed(bang);
    assert.deepEqual(app.state.get("searchProvider"), { id, type: "engines" });
    assert.deepEqual(app.open(), [`Open ${name}`, origin, "_blank"]);
    app.typed("two words");
    assert.equal(
      app.goes(() => app.search.els.form.fire("submit")),
      `${origin}/search?q=two+words`,
    );
    assert.equal(app.state.get("searchHistory")[0].engineId, id);
    app.search.setProvider("browser", "engines");
  }
});

// Version 3.0.0 moved a stored Brave choice to Perplexity. That choice is
// kept, as it cannot be told from one made since.
for (const id of ["brave", "ecosia", "perplexity"]) {
  test(`a stored ${id} choice is kept`, async (t) => {
    const app = await searchTab(t, {
      searchProvider: { id, type: "engines" },
    });
    assert.deepEqual(app.state.get("searchProvider"), { id, type: "engines" });
    assert.equal(app.search.current.id, id);
  });
}

test("an old Brave entry in history is searched with Brave", async (t) => {
  const app = await searchTab(t, { searchProvider: google });
  assert.equal(app.search._findHistoryEngine("brave").name, "Brave");
  assert.equal(
    app.goes(() => app.search._executeViaEngine("old", "brave")),
    "https://search.brave.com/search?q=old",
  );
  assert.equal(app.state.get("searchHistory")[0].engineId, "brave");
});

test("the first voice search says who turns speech into text", async (t) => {
  // Without the typing placeholder, only the dialog uses the timers.
  const app = await voiceTab(t, {
    dataConsent: {},
    disableAnimations: true,
  });
  await app.start();
  assert.match(dialog(app).text, /speech/i);
  await answerDialog(app, (shown) => shown.press("Not now"));
  assert.equal(app.microphone.requests, 0);
  assert.equal(
    JSON.parse(app.browser.storage.getItem("dataConsent"))?.voice,
    undefined,
  );

  await app.start();
  await answerDialog(app, (shown) => shown.press("Continue"));
  assert.equal(app.microphone.requests, 1);
  assert.equal(
    JSON.parse(app.browser.storage.getItem("dataConsent")).voice,
    true,
  );
});

test("an upgrade with the AI badge on keeps Google", async (t) => {
  // Google was the default then, so no engine was ever stored.
  const app = await searchTab(t, {
    googleAiSearchActive: true,
    googleAiSearchHintShownCount: 99,
  });
  assert.deepEqual(app.state.get("searchProvider"), google);
  assert.equal(app.openBtn.title, "Open Google AI Mode");
  app.state.set("googleAiSearchActive", false);
  assert.deepEqual(app.open(), [
    "Open Google",
    "https://www.google.com",
    "_blank",
  ]);
});
// [tests/search.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
