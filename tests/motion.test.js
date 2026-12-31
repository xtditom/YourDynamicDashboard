// Reduce Motion (src/motion.js): YDD's switch or the system's setting, what is
// done to the animations on the page when it changes, and what the scripts that
// move things do. The fake DOM draws nothing; what is seen on screen is checked
// by the `motion` group of tests/run-interface.js.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";

// The system's "reduce motion" setting, which the test can change.
function systemSetting(browser, on = false) {
  const query = new FakeElement("#query");
  query.matches = on;
  browser.window.matchMedia = () => query;
  return (value) => {
    query.matches = value;
    query.fire("change");
  };
}

async function motionTab() {
  const tab = openTab();
  const motion = await tab.load("motion.js");
  return { tab, ...motion, state: await tab.state() };
}

const isReduced = (browser) =>
  browser.document.documentElement.classList.contains("disable-animations");

test("YDD's switch and the system setting each reduce motion", async () => {
  const browser = setupBrowser();
  const system = systemSetting(browser);
  const app = await motionTab();
  const told = [];
  app.onMotionChange((reduced) => told.push(reduced));
  app.followMotionPreference();
  assert.equal(isReduced(browser), false);

  app.state.set("disableAnimations", true);
  assert.equal(isReduced(browser), true);
  assert.equal(app.prefersReducedMotion(), true);
  system(true);
  app.state.set("disableAnimations", false);
  assert.equal(isReduced(browser), true, "the system still asks for less");
  system(false);
  assert.equal(isReduced(browser), false);
  // Told only when what applies changes, not on each of the four changes.
  assert.deepEqual(told, [true, false]);
});

test("a tab follows the switch of another tab", async () => {
  const browser = setupBrowser();
  const first = await motionTab();
  const second = await motionTab();
  const told = [];
  second.onMotionChange((reduced) => told.push(reduced));
  second.followMotionPreference();

  first.state.set("disableAnimations", true);
  await settle();
  first.state.set("disableAnimations", false);
  await settle();
  assert.deepEqual(told, [true, false]);
  assert.equal(isReduced(browser), false);
});

test("one-off animations are finished; repeating ones and countdowns are not", async () => {
  const browser = setupBrowser();
  const animation = (animationName, endTime) => ({
    animationName,
    finished: 0,
    finish() {
      this.finished += 1;
    },
    effect: { getComputedTiming: () => ({ endTime }) },
  });
  const entrance = animation("fade-up", 2100);
  const pulse = animation("digit-glow", Infinity);
  const countdown = animation("zen-notice-countdown", 10000);
  const transition = animation(undefined, 200);
  browser.document.getAnimations = () => [
    entrance,
    pulse,
    countdown,
    transition,
  ];
  const app = await motionTab();
  app.followMotionPreference();

  app.state.set("disableAnimations", true);
  app.state.set("disableAnimations", false);
  assert.deepEqual(
    [entrance, pulse, countdown, transition].map((item) => item.finished),
    [2, 0, 0, 0],
  );
});

test("the class is there from the first paint", () => {
  const script = readFileSync(
    new URL("../src/theme-init.js", import.meta.url),
    "utf8",
  );
  for (
    const [stored, system, expected] of [
      [null, false, false],
      ["false", false, false],
      ["true", false, true],
      [null, true, true],
    ]
  ) {
    const browser = setupBrowser(
      stored === null ? {} : { disableAnimations: stored },
    );
    const root = new FakeElement("html");
    runInContext(
      script,
      createContext({
        localStorage: browser.storage,
        document: {
          documentElement: root,
          getElementById: () => null,
          addEventListener() {},
        },
        window: {
          addEventListener() {},
          matchMedia: () => ({ matches: system }),
        },
        URL,
        console: { log() {}, warn() {}, error() {} },
      }),
    );
    assert.equal(
      root.classList.contains("disable-animations"),
      expected,
      `stored ${stored}, system ${system}`,
    );
  }
});

test("a greeting being typed is completed when motion is reduced", async () => {
  const browser = setupBrowser({ userName: '"Alex"' });
  // Hidden while it is set up, so that no timer is started.
  browser.document.hidden = true;
  browser.document.querySelector = () => new FakeElement("div");
  const app = await motionTab();
  app.followMotionPreference();
  const { Clock } = await app.tab.load("modules/clock.js");
  const clock = new Clock();
  const greeting = clock.els.greeting;

  browser.document.hidden = false;
  clock.currentGreeting = "";
  greeting.textContent = "";
  clock.updateGreeting();
  assert.equal(greeting.textContent, "");

  app.state.set("disableAnimations", true);
  assert.equal(greeting.textContent, clock.currentGreeting);
  assert.match(greeting.textContent, /Alex/);
  assert.equal(clock._greetingDelayTimer, null);
  assert.equal(clock._greetingTypingTimer, null);
});

test("a quote fading out is swapped at once when motion is reduced", async () => {
  const browser = setupBrowser();
  browser.document.hidden = true;
  const app = await motionTab();
  app.followMotionPreference();
  const { QuoteWidget } = await app.tab.load("modules/quotes.js");
  const widget = new QuoteWidget();
  browser.document.hidden = false;
  const fading = () => widget.els.text.classList.contains("quote-fading");

  widget.cycleQuote();
  assert.equal(fading(), true);
  app.state.set("disableAnimations", true);
  assert.equal(fading(), false);
  assert.equal(widget._quoteFadeTimer, null);

  widget.cycleQuote();
  assert.equal(fading(), false, "the next quote does not fade");
});

test("the search placeholder stands still with motion reduced", async () => {
  const browser = setupBrowser();
  const app = await motionTab();
  const { Search } = await app.tab.load("modules/search.js");
  const search = Object.create(Search.prototype);
  search.els = { input: new FakeElement("input") };
  search._typewriterRunId = 0;
  search._suggestion = "";
  const shown = () => search.els.input.placeholder;
  const typing = () =>
    Boolean(search._typewriterTimer || search._typewriterInterval);

  app.state.set("disableAnimations", true);
  search.startTypewriterEffect();
  const suggestion = shown();
  assert.ok(suggestion.length > 0);
  assert.equal(suggestion, search._suggestion);
  assert.equal(typing(), false);

  // Motion again: the text stays to be read before anything is erased.
  app.state.set("disableAnimations", false);
  search.applyTypewriterMotion(false);
  assert.equal(shown(), suggestion);
  assert.equal(typing(), true);

  app.state.set("disableAnimations", true);
  search.applyTypewriterMotion(true);
  assert.equal(shown(), suggestion);
  assert.equal(typing(), false);

  // Voice search's own message is left alone.
  search.isListening = true;
  search.els.input.placeholder = "Listening...";
  search.applyTypewriterMotion(true);
  assert.equal(shown(), "Listening...");
  app.state.set("disableAnimations", false);
  search.applyTypewriterMotion(false);
  assert.equal(shown(), "Listening...");
  assert.equal(typing(), false);
  assert.equal(browser.log.some(([level]) => level === "error"), false);
});
// [tests/motion.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
