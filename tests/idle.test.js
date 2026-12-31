// What an open tab keeps doing: nothing that draws while it is hidden, and no
// more drawing than it needs when seen. tests/run-perf.js --work counts the
// same in real browsers.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";

async function searchBar(browser) {
  const tab = openTab();
  const { Search } = await tab.load("modules/search.js");
  const search = Object.create(Search.prototype);
  search.els = { input: new FakeElement("input") };
  search._typewriterRunId = 0;
  search._suggestion = "";
  return search;
}
const typing = (search) =>
  Boolean(search._typewriterTimer || search._typewriterInterval);

test("a hidden tab types nothing in the search bar", async () => {
  const browser = setupBrowser();
  browser.document.hidden = true;
  const search = await searchBar(browser);

  search.startTypewriterEffect();
  assert.equal(search.els.input.placeholder, search._suggestion);
  assert.ok(search._suggestion.length > 0);
  assert.equal(typing(search), false);

  // Seen again, the suggestion is read and the typing goes on.
  browser.document.hidden = false;
  search.resumeTypewriter();
  assert.equal(search.els.input.placeholder, search._suggestion);
  assert.equal(typing(search), true);
  search.pauseTypewriter();
});

test("a suggestion half typed when the tab is hidden is left whole", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const browser = setupBrowser();
  browser.window.setTimeout = setTimeout;
  browser.window.setInterval = setInterval;
  const search = await searchBar(browser);

  search.startTypewriterEffect();
  t.mock.timers.tick(1);
  t.mock.timers.tick(150);
  assert.match(search.els.input.placeholder, /\|$/);

  browser.document.hidden = true;
  search.pauseTypewriter();
  assert.equal(search.els.input.placeholder, search._suggestion);
  assert.equal(typing(search), false);
});

test("a hidden tab does not count the news ages", async () => {
  const browser = setupBrowser({
    newsEnabled: "true",
    newsCache: JSON.stringify({ fetchedAt: Date.now(), items: [] }),
  });
  const tab = openTab();
  const { NewsManager } = await tab.load("modules/news.js");
  const news = Object.create(NewsManager.prototype);
  news.container = new FakeElement("section");

  news.scheduleAgeTicker();
  assert.ok(news.ageTimer);
  browser.document.hidden = true;
  news.scheduleAgeTicker();
  assert.equal(news.ageTimer, null);
});

async function analogClock(entries) {
  const browser = setupBrowser({ clockType: '"analog"', ...entries });
  const frames = [];
  const draw = (time = 0) => frames.splice(0).forEach((frame) => frame(time));
  browser.document.hidden = true;
  browser.document.querySelector = () => new FakeElement("div");
  browser.window.requestAnimationFrame = (draw) => frames.push(draw);
  browser.window.cancelAnimationFrame = () => {};
  const tab = openTab();
  const { Clock } = await tab.load("modules/clock.js");
  const clock = new Clock();
  assert.equal(clock._secondTimer, null, "nothing runs while hidden");
  assert.equal(frames.length, 0);
  const show = (hidden) => {
    browser.document.hidden = hidden;
    clock.handleVisibilityChange();
  };
  return { browser, clock, frames, draw, show };
}

test("with motion reduced the analog clock is drawn once a second", async () => {
  const { clock, frames, show } = await analogClock({
    disableAnimations: "true",
  });
  show(false);
  assert.ok(clock._secondTimer);
  assert.equal(frames.length, 0);
  show(true);
  assert.equal(clock._secondTimer, null);
});

test("the second dot sweeps only while the analog clock is seen", async (t) => {
  t.mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: new Date(2026, 0, 1, 12, 0, 15).getTime(),
  });
  const { browser, clock, frames, draw, show } = await analogClock({});
  browser.window.setTimeout = setTimeout;
  browser.window.clearTimeout = clearTimeout;
  const dot = () => Number(clock.els.secondDot.getAttribute("cy"));

  show(false);
  assert.equal(Math.round(dot()), 100, "at 15 s the dot is level");
  draw();
  assert.equal(frames.length, 0, "no frame is asked for at once");
  t.mock.timers.tick(45);
  assert.equal(frames.length, 1, "one is, a twentieth of a second later");
  t.mock.timers.setTime(Date.now() + 1000);
  draw();
  assert.ok(dot() > 105, "the frame moved the dot on");

  show(true);
  t.mock.timers.tick(1000);
  assert.equal(frames.length, 0);
});

test("what is drawn continuously shares its frames", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const browser = setupBrowser();
  const frames = [];
  let cancelled = 0;
  Object.assign(browser.window, {
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (frame) => frames.push(frame),
    cancelAnimationFrame: () => cancelled++,
  });
  const { startDrawing, stopDrawing } = await openTab().load("frames.js");
  const drawn = [];
  const drawer = (name, pause) => ({
    draw: () => drawn.push(name),
    every: () => pause,
  });
  const slow = drawer("slow", 100);
  const fast = drawer("fast", 50);

  startDrawing(slow);
  startDrawing(fast);
  assert.equal(frames.length, 1, "one frame for both");
  frames.shift()(0);
  assert.deepEqual(drawn, ["slow", "fast"]);
  t.mock.timers.tick(45);
  assert.equal(frames.length, 1, "as often as the faster one wants");

  // Hidden, nothing is asked for; seen again, the drawing goes on.
  const show = (hidden) => {
    browser.document.hidden = hidden;
    browser.document.fire("visibilitychange");
  };
  frames.shift()(50);
  show(true);
  t.mock.timers.tick(1000);
  assert.equal(frames.length, 0);
  show(false);
  assert.equal(frames.length, 1);

  stopDrawing(slow);
  assert.equal(cancelled, 0);
  stopDrawing(fast);
  assert.equal(cancelled, 1, "nothing left to draw");
});

test("the stepped easing keeps the curve, in flat steps", async () => {
  setupBrowser();
  const { steppedEasing } = await openTab().load("motion.js");

  assert.equal(
    steppedEasing("linear", 4),
    "linear(0 0% 25%, 0.25 25% 50%, 0.5 50% 75%, 0.75 75% 100%, 1 100%)",
  );
  // The stylesheet's copy for the glow is the ease curve in 15 steps.
  const sheet = await readFile(
    new URL("../css/variables.css", import.meta.url),
    "utf8",
  );
  const written = sheet.match(/--ydd-stepped-ease: (linear\([^)]*\));/)[1]
    .replace(/\s+/g, " ").replace("( ", "(").replace(" )", ")");
  assert.equal(written, steppedEasing("ease", 15));
});
// [tests/idle.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
