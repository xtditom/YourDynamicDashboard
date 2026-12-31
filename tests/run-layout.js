// Layout checks: loads YDD into headless Edge or Firefox with a throwaway
// profile and measures the dashboard at the reference window sizes, with 5, 20,
// 27 and 60 shortcuts in all four positions. Your own profiles are not used.
//
//   node tests/run-layout.js [edge] [firefox]
//   options: --ref=<commit>      an older build, to compare with
//            --shots=<directory> screenshots of selected cases
//            --report=<file>     every result as JSON
//            --only=<text>       cases whose name contains the text, or one of
//                                behaviour, scroll, clicks, panels, news
//            --scrollbars=classic or overlay: Firefox's kind of scroll bar
//            --zoom=1.25         with the browser's own zoom set to this
//
// Each case is measured with a plain dashboard and with a crowded one: a long
// city name in Roboto Mono, three-digit temperatures, an old forecast, five
// pinned tasks, four world clocks with long names, a 150-character quote of the
// user's own and hidden seconds, on a 12 hour, 24 hour or analog clock in turn.
// Forecast requests are blocked; fonts and favicons are loaded.
// Then come the other display settings, the labels of a scrolling bar, resizing
// an open page, the search list, scrolling with the wheel, clicking the icons
// of a scrolling bar up to their edges, the panels behind the corner buttons and
// the news feed (with stored stories and the publisher access granted in the
// test copy only; none is fetched).
// Set EDGE_PATH or FIREFOX_PATH if a browser is installed elsewhere.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BROWSERS,
  setZoom,
  sleep,
  waitFor,
} from "./helpers/browsers.js";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) =>
    arg.slice(2).split("=")
  ),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));
const zoom = Number(flags.zoom || 1);
const GROUPS = ["behaviour", "scroll", "clicks", "panels", "news"];

// The reference sizes, and two more: a common desktop and a narrow tall window.
const SIZES = [
  [1920, 1080],
  [1366, 650],
  [1280, 650],
  [1271, 700],
  [1200, 800],
  [1079, 957],
  [1024, 768],
  [390, 844],
  [1600, 1000],
  [768, 1024],
];
const COUNTS = [5, 20, 27, 60];
const POSITIONS = ["bottom", "top", "left", "right"];

const SITES = [
  "youtube.com", "linkedin.com", "facebook.com", "reddit.com", "amazon.com",
  "github.com", "wikipedia.org", "spotify.com", "netflix.com", "pinterest.com",
];

// Five tasks of the 50 characters a task may have.
const PINNED = [
  "Renew the passport before the trip in March, soon",
  "Buy milk, bread, eggs, rice, lentils and some tea",
  "Supercalifragilisticexpialidocious-and-then-more-x",
  "Call the bank about the card that expires in April",
  "Send the signed tenancy agreement back to the agent",
].map((text) => text.slice(0, 50));

// Two of them are 25 hours apart, so a day label always shows.
const CLOCKS = [
  ["Kiritimati Island of the Line Islands Ab", "Pacific/Kiritimati"],
  ["Pago Pago in American Samoa, South Pacif", "Pacific/Pago_Pago"],
  ["Kathmandu Metropolitan City of Nepal Abc", "Asia/Kathmandu"],
  ["Llanfairpwllgwyngyllgogerychwyrndrobwlll", "Europe/London"],
].map(([label, timeZone], index) => ({ id: `c${index}`, label, timeZone }));

const QUOTE = ("Pneumonoultramicroscopicsilicovolcanoconiosis is a long word, " +
  "and a quote of the full length should still stay inside its card " +
  "however narrow it gets, always.").padEnd(150, "!").slice(0, 150);

// Which clock a crowded case shows.
const CLOCK_KINDS = [
  { clockType: "digital", clockFormat: "12" },
  { clockType: "digital", clockFormat: "24" },
  { clockType: "analog", clockFormat: "12" },
];

function storage({ count, position, crowded, extra = {} }) {
  const place = {
    city: crowded ? "Llanfairpwllgwyngyllgogerychwyrndrobwll" : "Dhaka",
    latitude: 23.81,
    longitude: 90.41,
  };
  const temperature = crowded ? -74 : 31;
  const entries = {
    "welcomeShown_v3.0.0": "true",
    yd_city: place.city,
    yd_lat: place.latitude,
    yd_lon: place.longitude,
    disableAnimations: true,
    userName: "Alex",
    // Otherwise the first load gives up the publisher access, which Firefox
    // lets it do, and the news checks later have none.
    newsPermissionModelVersion: 1,
    shortcutsPosition: position,
    userShortcuts: Array.from({ length: count }, (_, index) => ({
      name: `${SITES[index % SITES.length].split(".")[0]} ${index + 1}`,
      url: `https://www.${SITES[index % SITES.length]}/?n=${index + 1}`,
    })),
    ydd_weather_cache: {
      latitude: place.latitude,
      longitude: place.longitude,
      fetchedAt: Date.now() - (crowded ? 23 * 60 : 1) * 60000,
      current: {
        temperature_2m: temperature,
        relative_humidity_2m: 100,
        apparent_temperature: temperature - 4,
        weather_code: crowded ? 99 : 1,
      },
      daily: {
        temperature_2m_min: [temperature - 5],
        temperature_2m_max: [temperature + 1],
      },
    },
    ...extra,
    ...(crowded && {
      fontFamily: "roboto-mono",
      tempUnit: "imperial",
      tempDisplayMode: true,
      todos: PINNED.map((text, index) => ({
        id: `t${index}`,
        text,
        completed: false,
        pinned: true,
      })),
      worldClocks: CLOCKS,
      quoteSource: "mine",
      customQuotes: [
        { id: "q0", text: QUOTE, author: "A".repeat(60) },
      ],
      hideSeconds: true,
      ...CLOCK_KINDS[
        (POSITIONS.indexOf(position) + COUNTS.indexOf(count) + 6) % 3
      ],
    }),
  };
  if (extra.newsEnabled) Object.assign(entries, newsEntries());
  // Written the way YDD reads them: JSON.
  return Object.fromEntries(
    Object.entries(entries).map(([key, value]) => [
      key,
      key === "welcomeShown_v3.0.0" ? value : JSON.stringify(value),
    ]),
  );
}

// Six stories that are current and not due for a refresh.
function newsEntries() {
  const now = Date.now();
  return {
    newsPermissionModelVersion: 1,
    newsCache: {
      version: 2,
      imageParserVersion: 6,
      ageMinutes: 0,
      selectionKey: JSON.stringify({
        sourceVersion: 3,
        providers: ["bbc", "cnn", "guardian"],
        categories: ["top", "world"],
      }),
      lastAttemptAt: now,
      fetchedAt: now,
      items: Array.from({ length: 6 }, (_, index) => ({
        providerId: "bbc",
        providerName: "BBC News",
        categoryId: "top",
        title: `A headline long enough to run to several lines, number ${index}`,
        url: `https://www.bbc.com/news/${index}`,
        publishedAt: now - (index + 1) * 60000,
      })),
      failures: [],
    },
  };
}

// Measured inside the page. A difference under a pixel is ignored.
const MEASURE = `
  const W = document.documentElement.clientWidth, H = innerHeight;
  const container = document.querySelector(".layout-container");
  const bar = document.getElementById("shortcuts-container");
  const rect = (el) => el.getBoundingClientRect();
  const shown = (el) => el && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden" &&
    getComputedStyle(el).opacity !== "0" && rect(el).width > 0;
  const cut = (a, b) => ({
    left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
  });
  const hits = (a, b) => Math.min(a.right, b.right) -
    Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 &&
    a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  const viewport = { left: 0, top: 0, right: W, bottom: H };
  const name = (el) => el.id || el.className;
  const content = [...document.querySelectorAll(
    "#clock-hours, #clock-seconds, #clock-ampm, #clock-date-row, " +
    "#analog-clock-container, " +
    "#greeting-text, #welcome-text, #pinned-tasks-widget, #weather-widget, " +
    "#search-form, #quote-widget, #world-clocks, .news-feed-header span, " +
    ".news-card",
  )].filter(shown);
  const news = document.getElementById("news-feed-container");
  const corners = [...document.querySelectorAll(".corner-button")]
    .filter(shown);
  const items = [...bar.querySelectorAll(".shortcut-item")];
  const problems = [];
  const add = (kind, what) => problems.push(kind + ": " + what);

  // Sideways overflow.
  const wide = container.scrollWidth - container.clientWidth;
  if (wide > 1) add("sideways", "content " + wide + "px");
  if (document.documentElement.scrollWidth - W > 1) add("sideways", "page");

  // Everything can be scrolled into view.
  const box = rect(container);
  if (!inside(box, viewport)) add("unreachable", "container leaves the window");
  container.scrollTop = 0;
  for (const el of content) {
    const r = rect(el);
    if (r.top < box.top - 1) {
      add("unreachable", name(el) + " " + Math.round(box.top - r.top) +
        "px above the top");
    }
    if (r.left < box.left - 1 || r.right > box.left + container.clientWidth + 1) {
      add("sideways", name(el) + " leaves the content area");
    }
  }

  // Shortcuts: each is on screen, or can be scrolled to, and nothing covers it.
  const barScrolls = /auto|scroll/.test(getComputedStyle(bar).overflowY) &&
    bar.scrollHeight - bar.clientHeight > 1;
  if (shown(bar)) {
    let lost = 0, covered = 0;
    const coveredBy = new Set();
    for (const item of items) {
      const icon = item.querySelector(".shortcut-icon");
      if (barScrolls) {
        const delta = rect(icon).top - rect(bar).top;
        if (delta < 0 || rect(icon).bottom > rect(bar).bottom) {
          bar.scrollTop += delta - 4;
        }
      }
      const r = rect(icon);
      if (!inside(r, barScrolls ? cut(viewport, rect(bar)) : viewport)) {
        lost++;
        continue;
      }
      const top = document.elementFromPoint(
        (r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!item.contains(top)) {
        covered++;
        coveredBy.add(name(top));
      }
    }
    bar.scrollTop = 0;
    if (lost) add("shortcuts", lost + " of " + items.length + " off screen");
    if (covered) {
      add("shortcuts", covered + " covered by " + [...coveredBy].join(", "));
    }
  }

  // Overlap, at both ends of the content's scroll.
  const visibleIcons = () => {
    const clip = barScrolls ? cut(viewport, rect(bar)) : viewport;
    return shown(bar)
      ? items.map((item) => cut(rect(item.querySelector(".shortcut-icon")), clip))
      : [];
  };
  const overlaps = new Set();
  for (const end of [0, container.scrollHeight]) {
    container.scrollTop = end;
    const clip = cut(viewport, rect(container));
    for (const el of content) {
      const r = cut(rect(el), clip);
      if (r.right - r.left <= 1 || r.bottom - r.top <= 1) continue;
      if (visibleIcons().some((icon) => hits(icon, r))) {
        overlaps.add("shortcuts over " + name(el));
      }
      if (end === 0 && corners.some((button) => hits(rect(button), r))) {
        overlaps.add("corner button over " + name(el));
      }
    }
  }
  container.scrollTop = 0;
  if (corners.some((b) => visibleIcons().some((i) => hits(rect(b), i)))) {
    overlaps.add("corner button over shortcuts");
  }
  // The news feed takes its own room: nothing lies under it.
  if (shown(news)) {
    const area = rect(news);
    for (const el of content) {
      if (!news.contains(el) && hits(area, rect(el))) {
        overlaps.add("news over " + name(el));
      }
    }
    for (const end of [0, container.scrollHeight]) {
      container.scrollTop = end;
      for (const card of news.querySelectorAll(".news-card")) {
        const r = cut(rect(card), cut(viewport, rect(container)));
        if (r.right - r.left <= 1 || r.bottom - r.top <= 1) continue;
        if (corners.some((button) => hits(rect(button), r))) {
          overlaps.add("corner button over a news card");
        }
      }
    }
    container.scrollTop = 0;
  }
  overlaps.forEach((what) => add("overlap", what));

  // Each element can be scrolled wholly into view with nothing over it.
  const seen = (el) => {
    const r = rect(el);
    if (!inside(r, cut(viewport, rect(container)))) return false;
    return [0.1, 0.5, 0.9].every((x) => [0.15, 0.5, 0.85].every((y) =>
      el.contains(document.elementFromPoint(
        r.left + r.width * x, r.top + r.height * y))));
  };
  const most = container.scrollHeight - container.clientHeight;
  const reachable = (el) => {
    container.scrollTop = 0;
    const r = rect(el);
    const start = r.top - rect(container).top;
    const spare = container.clientHeight - r.height;
    return [0, most, start, start - spare, start - spare / 2,
      start - spare / 4, start - spare * 3 / 4].some((at) => {
        container.scrollTop = at;
        return seen(el);
      });
  };
  // A card taller than the content area cannot be seen whole at once. Then each
  // of its parts must be, and the case is listed.
  const tall = [];
  for (const el of content) {
    if (rect(el).height <= container.clientHeight + 1) {
      if (!reachable(el)) add("hidden", name(el) + " cannot be seen whole");
      continue;
    }
    const parts = [...el.querySelectorAll("*")].filter((part) =>
      !part.closest("svg:not(:scope)") && !part.children.length && shown(part));
    const lost = parts.filter((part) => !reachable(part));
    if (!parts.length || lost.length) {
      add("hidden", name(el) + " has parts that cannot be seen: " +
        lost.map(name).join(", "));
    } else {
      tall.push(name(el) + " " + Math.round(rect(el).height) + "px in " +
        container.clientHeight + "px, all " + parts.length + " parts reachable");
    }
  }
  // The last card, at the end of the scroll.
  const last = shown(news) && news.classList.contains("position-bottom")
    ? [...news.querySelectorAll(".news-card")].at(-1)
    : document.getElementById("quote-widget");
  if (shown(last)) {
    container.scrollTop = most;
    if (!seen(last)) add("hidden", name(last) + " is not whole at the end");
  }
  container.scrollTop = 0;

  // Weather card.
  const card = document.getElementById("weather-widget");
  if (shown(card)) {
    const ids = ["weather-condition", "humidity-value", "feels-like-temp",
      "location", "weather-icon", "current-temp", "weather-updated"];
    const parts = ids.map((id) => document.getElementById(id)).filter(shown);
    for (const part of parts) {
      if (!inside(rect(part), rect(card))) add("weather", part.id + " leaves");
    }
    const text = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    // Text that runs past its own box. The city may be shortened with "…".
    for (const part of parts) {
      if (part.id === "weather-icon") continue;
      if (getComputedStyle(part).textOverflow === "ellipsis") continue;
      if (text(part).right > rect(part).right + 1) {
        add("weather", part.id + " text runs out of its box");
      }
    }
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        if (hits(rect(parts[i]), rect(parts[j]))) {
          add("weather", parts[i].id + " over " + parts[j].id);
        }
      }
    }
  }
  const quote = document.getElementById("quote-widget");
  if (shown(quote) && quote.scrollHeight - quote.clientHeight > 1) {
    add("unreachable", "quote cut off");
  }

  // The stored clocks, pins and quote are what show, and stay in their place.
  const kept = (key) => JSON.parse(window.localStorage.getItem(key));
  const within = (part, box, what) => {
    const r = rect(part), b = rect(box);
    if (r.left < b.left - 1 || r.right > b.right + 1) add("crowded", what);
  };
  const clocks = [...document.querySelectorAll(".world-clock")];
  const wantedClocks = kept("worldClocks")?.length || 0;
  if (clocks.length !== wantedClocks) add("crowded", clocks.length + " clocks");
  clocks.forEach((clock, i) => {
    within(clock, document.getElementById("world-clocks"), "a clock leaves");
    within(clock.querySelector(".world-clock-time"), clock, "a time leaves");
    if (clocks.slice(i + 1).some((other) => hits(rect(clock), rect(other)))) {
      add("crowded", "clocks overlap");
    }
  });
  if (wantedClocks && !document.querySelector(".world-clock-day")) {
    add("crowded", "no day label");
  }
  if (kept("hideSeconds")) {
    const seconds = document.getElementById(
      kept("clockType") === "analog" ? "second-dot" : "clock-seconds");
    if (getComputedStyle(seconds).visibility !== "hidden") {
      add("crowded", "seconds show");
    }
  }
  const pins = [...document.querySelectorAll(".pinned-task-item")];
  const wantedPins = (kept("todos") || []).filter((t) => t.pinned).length;
  const pinnedCard = document.getElementById("pinned-tasks-widget");
  if (shown(pinnedCard)) {
    if (pins.length !== wantedPins) add("crowded", pins.length + " pins");
    pins.forEach((pin) => within(pin, pinnedCard, "a pin leaves"));
  }
  const quoteText = document.getElementById("quote-text");
  if (kept("quoteSource") === "mine" && shown(quote)) {
    if (!quoteText.textContent.includes(kept("customQuotes")[0].text)) {
      add("crowded", "another quote");
    }
    const range = document.createRange();
    range.selectNodeContents(quoteText);
    for (const r of range.getClientRects()) {
      if (r.left < rect(quote).left - 1 || r.right > rect(quote).right + 1) {
        add("crowded", "quote text leaves");
        break;
      }
    }
  }

  // For comparing the normal appearance between builds.
  const places = {};
  for (const selector of [".master-clock-container", "#greeting-text",
    "#weather-widget", "#search-form", "#quote-widget"]) {
    const el = document.querySelector(selector);
    if (shown(el)) {
      const r = rect(el);
      places[selector] = [r.x, r.y, r.width, r.height].map(Math.round);
    }
  }
  if (items.length && shown(bar)) {
    const boxes = items.map((item) =>
      rect(item.querySelector(".shortcut-icon")));
    places.shortcuts = [
      Math.min(...boxes.map((b) => b.left)),
      Math.min(...boxes.map((b) => b.top)),
      Math.max(...boxes.map((b) => b.right)),
      Math.max(...boxes.map((b) => b.bottom)),
    ].map(Math.round);
  }
  return JSON.stringify({
    problems, places, tall, W, H,
    font: getComputedStyle(document.body).fontFamily.split(",")[0],
    contentScrolls: container.scrollHeight - container.clientHeight > 1,
    barScrolls,
  });
`;

// Loaded, shortcuts drawn, fonts and icons settled.
const READY = `return document.body.classList.contains("loaded") &&
  document.querySelectorAll(".shortcut-item").length > 0 &&
  document.fonts.status === "loaded" &&
  [...document.querySelectorAll("link[data-ydd-font]")]
    .every((link) => link.dataset.loadState !== "loading");`;

// Screenshots: [name, size, count, position, crowded].
const SHOTS = [
  ["1920x1080-5-bottom", [1920, 1080], 5, "bottom", false],
  ["1920x1080-27-left", [1920, 1080], 27, "left", false],
  ["1366x650-5-bottom", [1366, 650], 5, "bottom", false],
  ["1366x650-27-bottom", [1366, 650], 27, "bottom", false],
  ["1366x650-60-right-crowded", [1366, 650], 60, "right", true],
  ["1280x650-20-left", [1280, 650], 20, "left", false],
  ["1271x700-5-bottom-crowded", [1271, 700], 5, "bottom", true],
  ["1200x800-27-top", [1200, 800], 27, "top", false],
  ["1079x957-60-bottom", [1079, 957], 60, "bottom", false],
  ["1024x768-5-bottom-crowded", [1024, 768], 5, "bottom", true],
  ["768x1024-27-bottom", [768, 1024], 27, "bottom", false],
  ["390x844-5-bottom-crowded", [390, 844], 5, "bottom", true],
  ["390x844-27-left", [390, 844], 27, "left", false],
  ["1600x1000-5-bottom-crowded", [1600, 1000], 5, "bottom", true],
];

let failed = false;
const report = {};

// Whether the page came out at the size asked for.
const reached = (result, size) =>
  Math.abs(result.H - size[1] / zoom) <= 1.5 &&
  Math.abs(result.W - size[0] / zoom) <= 20;

async function open(browser, options) {
  await browser.go("privacy-policy.html");
  await browser.resize(...options.size);
  await browser.run(
    `const storage = window.localStorage;
     storage.clear();
     for (const [key, value] of ${
      JSON.stringify(Object.entries(storage(options)))
    }) {
       storage.setItem(key, value);
     }`,
  );
  await browser.go("index.html");
  await waitFor("the dashboard", () => browser.run(READY), 20);
  await sleep(options.settle || 350);
}

const read = async (browser) => JSON.parse(await browser.run(MEASURE));

async function measure(browser, options) {
  await open(browser, options);
  return read(browser);
}

function check(what, ok, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
}

const clean = (what, result, more = true) =>
  check(what, !result.problems.length && more, result.problems.join("; "));

const PANEL_SIZES = [
  [1920, 1080],
  [1366, 650],
  [1280, 650],
  [1024, 768],
  [390, 844],
];

const click = (selector) =>
  `document.querySelector(${JSON.stringify(selector)}).click();`;

// Panels: [name, clicks that open it, the panel].
const SETTINGS_BUTTON = "#settings-toggle-button";
const PANELS = [
  ["To-Do", ["#todo-toggle-button"], "#todo-popup"],
  ["apps", ["#apps-toggle-button"], "#apps-popup"],
  ["AI tools", ["#ai-tools-toggle-button"], "#ai-tools-popup"],
  ["social links", [
    "#ai-tools-toggle-button",
    '.tool-tab-button[data-tab="social"]',
  ], "#ai-tools-popup"],
  ["mini settings", [SETTINGS_BUTTON], "#settings-popup"],
  ...[1, 2, 3, 4, 5].map((tab) => [
    `full settings, tab ${tab}`,
    [SETTINGS_BUTTON, "#open-full-settings-btn", `.fs-tab-btn:nth-child(${tab})`],
    "#full-settings-modal",
  ]),
];

// Every control of an open panel is on screen, or can be scrolled to within the
// panel, and nothing covers it.
const reach = (selector) => `
  const panel = document.querySelector(${JSON.stringify(selector)});
  if (!panel || getComputedStyle(panel).visibility === "hidden") {
    return JSON.stringify({ open: false });
  }
  const found = [...panel.querySelectorAll(
    "button, input:not([type=hidden]):not([type=file]), select, textarea, " +
    "a[href], .ydd-switch, .ydd-segmented, .todo-item, .app-item, .ai-tool-item",
  )].filter((el) => !el.matches(".ydd-switch input, .ydd-segmented input") &&
    el.getClientRects().length && el.getBoundingClientRect().width > 0 &&
    getComputedStyle(el).visibility !== "hidden" &&
    getComputedStyle(el).opacity !== "0");
  // A disabled control is not meant to be clicked. Nothing else may ignore the
  // pointer. A segmented control is disabled when every choice in it is.
  const disabled = (el) => el.matches(":disabled") ||
    Boolean(el.querySelector(":scope > input:disabled")) ||
    (el.matches(".ydd-segmented") &&
      [...el.querySelectorAll("input")].every((input) => input.disabled));
  const controls = found.filter((el) => !disabled(el));
  const called = (el) => el.id || el.getAttribute("aria-label") ||
    el.textContent.trim().slice(0, 20) || el.className;
  // A visually hidden checkbox is worked through its label.
  const target = (el) => el.getBoundingClientRect().width <= 2
    ? el.closest("label") || el
    : el;
  const lost = [];
  const box = panel.getBoundingClientRect();
  if (box.top < -1 || box.bottom > innerHeight + 1) {
    lost.push("the panel runs off screen, " + Math.round(box.top) + " to " +
      Math.round(box.bottom) + " of " + innerHeight);
  }
  for (const el of controls) {
    if (getComputedStyle(el).pointerEvents === "none") {
      lost.push(called(el) + " is enabled but ignores the pointer");
      continue;
    }
    target(el).scrollIntoView({ block: "nearest", inline: "nearest" });
    // A person can scroll only what shows a scroll bar.
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(up).overflowY)) up.scrollTop = 0;
      if (!/auto|scroll/.test(getComputedStyle(up).overflowX)) up.scrollLeft = 0;
    }
    // A link that wraps has a box on each line, and the middle of the box
    // around them can be blank: the first line is where it is clicked.
    const r = target(el).getClientRects()[0] ||
      target(el).getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const label = el.closest("label");
    if (!top || !(el.contains(top) || label?.contains(top))) {
      lost.push(called(el) +
        (top ? " under " + (top.id || top.className) : " off screen") +
        " at " + Math.round(y));
    }
  }
  // Keyboard focus brings each control into view, and does not scroll the full
  // settings dialog's title away. Partly in view counts: Firefox does not
  // scroll further for a tile that already shows.
  for (const el of controls.filter((el) => el.tabIndex >= 0)) {
    el.focus();
    if (document.activeElement !== el) continue;
    const r = target(el).getBoundingClientRect();
    const shows = Math.min(r.bottom, innerHeight, box.bottom) -
      Math.max(r.top, 0, box.top);
    if (shows < Math.min(12, r.height)) {
      lost.push(called(el) + " is focused out of view at " + Math.round(r.top));
    }
    if (panel.id === "full-settings-modal" && panel.scrollTop > 0) {
      lost.push(called(el) + " focused scrolls the dialog " + panel.scrollTop);
      panel.scrollTop = 0;
    }
  }
  return JSON.stringify({
    open: true, total: controls.length, disabled: found.length - controls.length,
    lost,
  });
`;

async function panelChecks(browser, results) {
  const todos = Array.from({ length: 20 }, (_, index) => ({
    id: `t${index}`,
    text: `Task number ${index + 1} with enough words to wrap`,
    completed: false,
    pinned: index < 5,
  }));
  for (const size of PANEL_SIZES) {
    for (const [name, clicks, selector] of PANELS) {
      await open(browser, {
        size,
        count: 27,
        position: "bottom",
        // Without the first-use hint, which lies over the panel for a while.
        extra: { todos, fullSettingsEverOpened: true },
      });
      const at = JSON.parse(
        await browser.run(
          `return JSON.stringify({ W: innerWidth, H: innerHeight });`,
        ),
      );
      if (!reached(at, size)) {
        console.log(
          `  NOT VERIFIED, size not reached: ${name} at ${size.join("x")}`,
        );
        continue;
      }
      for (const target of clicks) {
        await browser.run(click(target));
        await sleep(450);
      }
      const result = JSON.parse(await browser.run(reach(selector)));
      const caseName = `${name} at ${size.join("x")}`;
      results[caseName] = result;
      check(
        caseName,
        result.open && !result.lost.length,
        !result.open ? "did not open" : result.lost.length
          ? `${result.lost.length} of ${result.total} out of reach, e.g. ` +
            result.lost.slice(0, 4).join(", ")
          : "",
      );
    }
  }
}

// The feed goes opposite a top or bottom shortcut bar, and where the setting
// says beside a side one.
const NEWS_PLACES = [
  ["bottom", "bottom"],
  ["top", "bottom"],
  ["left", "bottom"],
  ["left", "top"],
  ["right", "bottom"],
  ["right", "top"],
];

async function newsChecks(browser, results) {
  const skipped = new Set();
  let cases = 0, bad = 0;
  for (const size of SIZES) {
    for (const crowded of [false, true]) {
      for (const [position, newsPosition] of NEWS_PLACES) {
        for (const count of COUNTS) {
          // Crowded cards only with the fewest and the most shortcuts.
          if (crowded && count !== 5 && count !== 60) continue;
          const caseName = `news ${newsPosition}, ${size.join("x")} ${
            crowded ? "crowded" : "plain"
          } ${position} ${count}`;
          const result = await measure(browser, {
            size,
            count,
            position,
            crowded,
            extra: { newsEnabled: true, newsPosition },
          });
          if (!reached(result, size)) {
            skipped.add(`${size.join("x")} (got ${result.W}x${result.H})`);
            continue;
          }
          results[caseName] = result;
          cases++;
          const cards = await browser.run(
            `return document.querySelectorAll(".news-card").length;`,
          );
          if (cards === 6 && !result.problems.length) continue;
          bad++;
          check(
            caseName,
            false,
            cards === 6 ? result.problems.join("; ") : `${cards} stories shown`,
          );
        }
      }
    }
  }
  check(`news feed, ${cases} cases`, cases > 0 && !bad, bad ? `${bad} failed` : "");
  if (skipped.size) {
    console.log(`  NOT VERIFIED, size not reached: ${[...skipped]}`);
    failed = true;
  }
}

// Turns the wheel over the content to its end, as a person would.
const SCROLL_CASES = [[1079, 957], [1271, 700]].flatMap((size) =>
  [false, true].flatMap((crowded) =>
    POSITIONS.flatMap((position) =>
      [5, 60].map((count) => ({ size, crowded, position, count }))
    )
  )
);

const AT_END = `
  const container = document.querySelector(".layout-container");
  const quote = document.getElementById("quote-widget");
  // The short-window styles leave the quote card out.
  if (!quote.getClientRects().length) {
    return JSON.stringify({ hidden: true,
      left: container.scrollHeight - container.clientHeight -
        container.scrollTop });
  }
  const r = quote.getBoundingClientRect();
  const box = container.getBoundingClientRect();
  const covered = [0.1, 0.5, 0.9].some((x) => [0.1, 0.5, 0.9].some((y) =>
    !quote.contains(document.elementFromPoint(
      r.left + r.width * x, r.top + r.height * y))));
  return JSON.stringify({
    scrolled: container.scrollTop,
    left: container.scrollHeight - container.clientHeight - container.scrollTop,
    whole: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 &&
      r.bottom <= innerHeight + 1,
    covered,
  });
`;

async function scrollChecks(browser) {
  for (const options of SCROLL_CASES) {
    const { size, crowded, position, count } = options;
    await open(browser, options);
    const at = JSON.parse(
      await browser.run(
        `const box = document.getElementById("search-form")
           .getBoundingClientRect();
         const area = document.querySelector(".layout-container")
           .getBoundingClientRect();
         return JSON.stringify({
           x: box.left + 20,
           y: Math.max(area.top + 20, Math.min(box.top + 10, area.bottom - 20)),
         });`,
      ),
    );
    for (let turn = 0; turn < 6; turn++) {
      await browser.wheel(at.x, at.y, 400);
      await sleep(120);
    }
    await sleep(500);
    const end = JSON.parse(await browser.run(AT_END));
    check(
      `wheel to the end, ${size.join("x")} ${
        crowded ? "crowded" : "plain"
      } ${position} ${count}`,
      end.left <= 1 && (end.hidden || end.whole && !end.covered),
      JSON.stringify(end),
    );
    const shot = !crowded && count === 60 && position === "bottom" ||
      crowded && count === 5 && position === "bottom";
    if (flags.shots && shot) {
      await mkdir(flags.shots, { recursive: true });
      await browser.shot(join(
        flags.shots,
        `${browser.name}-scrolled-${size.join("x")}-${count}-${position}${
          crowded ? "-crowded" : ""
        }.png`,
      ));
    }
  }
}

// Notes which shortcut a click reaches, and follows none.
const CATCH = `
  window.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const item = event.target.closest?.(".shortcut-item");
    document.body.dataset.hit = item
      ? [...document.querySelectorAll(".shortcut-item")].indexOf(item)
      : event.target.id || event.target.tagName;
  }, true);
`;

// The icons wholly inside a scrolling bar.
const ICONS = `
  const bar = document.getElementById("shortcuts-container");
  const box = bar.getBoundingClientRect();
  return JSON.stringify([...document.querySelectorAll(".shortcut-item")]
    .map((item, index) => {
      const r = item.querySelector(".shortcut-icon").getBoundingClientRect();
      return { index, x: r.x, y: r.y, width: r.width, height: r.height,
        inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 &&
          r.left >= box.left - 1 && r.right <= box.right + 1 };
    })
    .filter((icon) => icon.inside));
`;

// The bar's scroll bar, while it is showing, must not take clicks meant for an
// icon.
async function clickChecks(browser) {
  // A small-icon window and a full-size one.
  const cases = [[1366, 650], [1920, 850]].flatMap((size) =>
    POSITIONS.map((position) => [size, position])
  );
  for (const [size, position] of cases) {
    await open(browser, { size, count: 60, position });
    await browser.run(CATCH);
    const icons = JSON.parse(await browser.run(ICONS));
    const missed = [];
    let tried = 0, turn = 1;
    // The first column or row is enough to meet either edge of the bar.
    const rows = icons.filter((icon) =>
      icon.y - icons[0].y < 1 || Math.abs(icon.x - icons[0].x) < 1 ||
      icon.index >= icons.at(-1).index - 2
    );
    for (const icon of rows) {
      for (const across of [0.03, 0.5, 0.97]) {
        const x = icon.x + icon.width * across;
        const y = icon.y + icon.height / 2;
        // Turning the wheel brings the scroll bar out.
        await browser.wheel(x, y, turn = -turn);
        await browser.run(`document.body.dataset.hit = "";`);
        await browser.click(x, y);
        const hit = await browser.run(`return document.body.dataset.hit;`);
        tried++;
        if (hit !== String(icon.index)) {
          missed.push(`${icon.index} at ${across} gave ${hit || "nothing"}`);
        }
      }
    }
    check(
      `clicks on a scrolling bar, ${size.join("x")} ${position}`,
      tried > 0 && !missed.length,
      `${missed.length} of ${tried} missed ${missed.slice(0, 3).join(", ")}`,
    );
  }
}

// Other display settings: [name, size, count, position, stored values].
const SETTINGS = [
  ...[[1920, 1080], [1366, 650], [390, 844]].map((size) =>
    ["analog clock", size, 27, "bottom", { clockType: "analog" }]
  ),
  ...[[1920, 1080], [1366, 650]].flatMap((size) =>
    ["bottom", "left"].map((position) =>
      ["no widgets", size, 27, position, { widgetControl: "nothing" }]
    )
  ),
  ["quote only", [1366, 650], 5, "bottom", { widgetControl: "quote-only" }],
  ["shortcuts hidden", [1366, 650], 27, "hide", {}],
  ["zen mode", [1366, 650], 60, "bottom", {
    zenMode: true,
    zenNoticeAcknowledged: true,
  }],
  ["animations on", [1366, 650], 27, "bottom", { disableAnimations: false }],
  ["animations on", [1366, 650], 60, "right", { disableAnimations: false }],
];

// Points at the last shortcut of a scrolling bar and reports its label.
const LABEL = `
  const item = [...document.querySelectorAll(".shortcut-item")].at(-1);
  item.focus();
  item.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  const label = document.querySelector(".shortcut-floating-label");
  const r = label?.getBoundingClientRect();
  const icon = item.getBoundingClientRect();
  const result = {
    text: label?.textContent,
    onScreen: !!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth &&
      r.bottom <= innerHeight,
    besideIcon: !!r && (r.right <= icon.left || r.left >= icon.right ||
      r.bottom <= icon.top || r.top >= icon.bottom),
    focusedInView: icon.top >= 0 && icon.bottom <= innerHeight,
  };
  item.dispatchEvent(new PointerEvent("pointerout", { bubbles: true }));
  result.removed = !document.querySelector(".shortcut-floating-label");
  return JSON.stringify(result);
`;

// Scrolls to the last search provider and tries to reach it.
const LAST_PROVIDER = `
  const item = [...document.querySelectorAll(
    "#dropdown-platforms .dropdown-item")].at(-1);
  if (!item?.getClientRects().length) return "not open";
  item.scrollIntoView({ block: "nearest" });
  const r = item.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  if (item.contains(top)) return "reached";
  const list = document.getElementById("search-dropdown");
  return JSON.stringify({
    under: top?.id || top?.className || null,
    item: [Math.round(r.top), Math.round(r.bottom)],
    list: getComputedStyle(list).position,
    in: list.parentNode.id || list.parentNode.tagName,
    scrollTop: document.querySelector(".layout-container").scrollTop,
  });
`;

// The recent searches list, once the search box has focus.
const HISTORY = `
  const list = document.getElementById("sh-quick-dropdown");
  if (!list) return "not open";
  const r = list.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight && r.height >= 100
    ? "inside"
    : JSON.stringify([Math.round(r.top), Math.round(r.bottom), innerHeight]);
`;

async function behaviourChecks(browser) {
  for (const [name, size, count, position, extra] of SETTINGS) {
    const result = await measure(browser, {
      size,
      count,
      position,
      extra,
      settle: extra.disableAnimations === false ? 5000 : 800,
    });
    const clock = result.places[".master-clock-container"];
    // With no cards the clock is centred, or as near as a side bar allows.
    const centred = extra.widgetControl !== "nothing" || position !== "bottom" ||
      Math.abs(clock[0] + clock[2] / 2 - result.W / 2) <= 8;
    clean(
      `${name}, ${size.join("x")}, ${count} ${position}`,
      result,
      centred,
    );
  }

  for (const position of POSITIONS) {
    await open(browser, { size: [1366, 650], count: 60, position });
    const label = JSON.parse(await browser.run(LABEL));
    check(
      `scrolling bar, ${position}: focus and label of the last shortcut`,
      label.text === "pinterest 60" && label.onScreen && label.besideIcon &&
        label.focusedInView && label.removed,
      JSON.stringify(label),
    );
  }

  for (const position of ["left", "bottom"]) {
    await open(browser, { size: [390, 844], count: 27, position });
    for (const size of [[1920, 1080], [390, 844], [1366, 650]]) {
      await browser.resize(...size);
      await sleep(600);
      const result = await read(browser);
      clean(
        `resized to ${size.join("x")}, ${position}`,
        result,
        size[0] !== 1920 || !result.barScrolls,
      );
    }
  }

  for (const size of [[1920, 1080], [1366, 650], [1024, 768]]) {
    await open(browser, { size, count: 27, position: "bottom" });
    await browser.run(
      `document.getElementById("search-provider-button").click();`,
    );
    await sleep(600);
    const state = await browser.run(LAST_PROVIDER);
    check(
      `search providers at ${size.join("x")}`,
      state === "reached",
      state,
    );

    const searchHistory = Array.from({ length: 12 }, (_, index) => ({
      query: `earlier search ${index + 1}`,
      engineId: "google",
      timestamp: Date.now() - index * 60000,
    }));
    await open(browser, {
      size,
      count: 27,
      position: "bottom",
      extra: { searchHistory },
    });
    await browser.run(`document.getElementById("search-input").focus();`);
    await sleep(600);
    const history = await browser.run(HISTORY);
    check(
      `recent searches at ${size.join("x")}`,
      history === "inside",
      history,
    );
  }
}

for (const browserName of wanted.length ? wanted : ["edge"]) {
  const config = BROWSERS[browserName];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${browserName}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-layout-"));
  let browser = null;
  try {
    browser = await config.start(config.path, work, flags);
    browser.name = browserName;
    await setZoom(browser, zoom);
    console.log(
      `\n${browser.version}: ${flags.ref || "working copy"}` +
        (zoom === 1 ? "" : `, zoom ${zoom * 100}%`),
    );
    const results = report[browserName] = {};
    const skipped = new Set();
    const tally = {};
    let cases = 0, bad = 0;
    for (const size of SIZES) {
      for (const crowded of [false, true]) {
        for (const position of POSITIONS) {
          for (const count of COUNTS) {
            const caseName = `${size.join("x")} ${
              crowded ? "crowded" : "plain"
            } ${position} ${count}`;
            if (flags.only && !caseName.includes(flags.only)) continue;
            if (GROUPS.includes(flags.only)) continue;
            const result = await measure(browser, {
              size,
              count,
              position,
              crowded,
            });
            if (!reached(result, size)) {
              skipped.add(`${size.join("x")} (got ${result.W}x${result.H})`);
              continue;
            }
            results[caseName] = result;
            cases++;
            if (result.problems.length) bad++;
            for (const problem of result.problems) {
              const key = problem.replace(/\d+/g, "N");
              (tally[key] ||= []).push(caseName);
            }
          }
        }
      }
    }
    console.log(`  ${cases} cases, ${cases - bad} clean, ${bad} with problems`);
    for (const [problem, names] of Object.entries(tally)) {
      console.log(`  ${problem} (${names.length}, e.g. ${names[0]})`);
    }
    if (bad) failed = true;
    if (skipped.size) {
      console.log(`  NOT VERIFIED, size not reached: ${[...skipped]}`);
      failed = true;
    }
    const group = (name) => !flags.only || flags.only === name;
    // These assume an unzoomed window.
    if (group("behaviour") && zoom === 1) await behaviourChecks(browser);
    if (group("scroll")) await scrollChecks(browser);
    if (group("clicks")) await clickChecks(browser);
    if (group("panels")) await panelChecks(browser, results);
    if (group("news")) await newsChecks(browser, results);
    for (const [name, result] of Object.entries(results)) {
      for (const card of result.tall || []) {
        console.log(`  taller than the content area, ${name}: ${card}`);
      }
    }
    if (flags.shots) {
      await mkdir(flags.shots, { recursive: true });
      for (const [shot, size, count, position, crowded] of SHOTS) {
        if (flags.only && !shot.includes(flags.only)) continue;
        const result = await measure(browser, {
          size,
          count,
          position,
          crowded,
        });
        if (!reached(result, size)) continue;
        await browser.shot(join(flags.shots, `${browserName}-${shot}.png`));
      }
    }
    if (browser.errors?.length) {
      console.log(`  uncaught: ${browser.errors.join("; ").slice(0, 500)}`);
      failed = true;
    }
  } catch (error) {
    console.log(`  NOT VERIFIED: ${error.stack}`);
    failed = true;
  } finally {
    await browser?.quit();
    // Only the process tree this script started.
    if (browser?.child.exitCode === null) {
      spawnSync("taskkill", ["/pid", String(browser.child.pid), "/t", "/f"]);
    }
    await rm(work, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 500,
    }).catch((error) =>
      console.log(`Could not delete ${work}: ${error.message}`)
    );
  }
}
if (flags.report) await writeFile(flags.report, JSON.stringify(report));
process.exitCode = failed ? 1 : 0;
// [tests/run-layout.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
