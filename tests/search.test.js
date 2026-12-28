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
    { disableAnimations: false, ...values },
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
  const [, text, actions] = overlay.children[0].children;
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
