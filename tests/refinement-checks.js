// The compact recent searches list and the settings that follow the widgets
// shown, in a real browser. Run by run-interface.js.

import { otherTab, sleep } from "./helpers/browsers.js";

export async function recent(browser, { base, check, click, open, press, q }) {
  const now = Date.now();
  await open(
    browser,
    base({
      searchHistory: [
        { query: "weather in Oslo", engineId: "google", timestamp: now - 1000 },
        { query: "sourdough bread", engineId: "google", timestamp: now - 2000 },
      ],
    }),
    { size: [1366, 930] },
  );
  const state = async () =>
    JSON.parse(
      await browser.run(
        `const input = document.getElementById("search-input");
         const list = document.getElementById("sh-quick-dropdown");
         const options = [...(list?.querySelectorAll('[role="option"]') || [])];
         const on = options.filter((o) => o.classList.contains("is-active"));
         return JSON.stringify({
           options: options.length,
           on: on.map((o) => o.textContent.trim().slice(0, 30)),
           selected: options.filter((o) =>
             o.getAttribute("aria-selected") === "true").length,
           follows: (input.getAttribute("aria-activedescendant") || "") ===
             (on[0]?.id || ""),
           focus: document.activeElement === input,
           history: Boolean(document.querySelector("#sh-modal-overlay.is-open")),
         });`,
      ),
    );
  const say = (value) => JSON.stringify(value);

  await browser.run(`${q("#search-input")}.focus();`);
  await sleep(400);
  await press(browser, "ArrowUp");
  let seen = await state();
  check(
    "recent searches: the up arrow reaches Full Search History from the field",
    seen.options === 3 && seen.selected === 1 && seen.follows && seen.focus &&
      seen.on.join() === "Full Search History",
    say(seen),
  );
  await press(browser, "ArrowDown");
  seen = await state();
  check(
    "recent searches: the down arrow goes round to the first search",
    seen.selected === 1 && seen.follows &&
      seen.on[0]?.startsWith("weather in Oslo"),
    say(seen),
  );
  await press(browser, "ArrowUp");
  await press(browser, "Enter");
  await sleep(500);
  seen = await state();
  check(
    "recent searches: Enter opens the full history",
    seen.history && seen.options === 0,
    say(seen),
  );
  await press(browser, "Escape");
  await sleep(500);
  seen = await state();
  check(
    "recent searches: Escape returns from the full history to the field",
    !seen.history && seen.focus,
    say(seen),
  );
  if (seen.options === 0) {
    await browser.run(`${q("#search-input")}.blur(); ${q("#search-input")}.focus();`);
    await sleep(400);
  }
  await click(browser, "#sh-full-history");
  await sleep(300);
  seen = await state();
  check(
    "recent searches: a click on Full Search History opens it",
    seen.history,
    say(seen),
  );
}

export async function widgetsettings(
  browser,
  { base, check, click, open, q, stored },
) {
  const now = Date.now();
  await open(
    browser,
    base({
      widgetControl: "all",
      yd_city: "Oslo",
      yd_lat: 59.91,
      yd_lon: 10.75,
      tempDisplayMode: true,
      tempUnit: "imperial",
      searchSuggestionMode: "history-only",
      quoteSource: "both",
      ydd_weather_cache: {
        latitude: 59.91,
        longitude: 10.75,
        fetchedAt: now,
        current: {
          temperature_2m: 4,
          relative_humidity_2m: 40,
          apparent_temperature: 2,
          weather_code: 3,
        },
        daily: { temperature_2m_min: [-1], temperature_2m_max: [6] },
      },
    }),
  );
  const KEPT = [
    "yd_city",
    "tempDisplayMode",
    "tempUnit",
    "searchSuggestionMode",
    "quoteSource",
  ];
  const kept = async () =>
    JSON.stringify(
      await Promise.all(KEPT.map((key) => stored(browser, key))),
    );
  const before = await kept();

  // Which groups of settings are offered, in Mini or in Full Settings.
  const MINI = `
    const by = (id) => document.getElementById(id);
    return [
      ["temperature", by("mini-temp-display").closest(".setting-row")],
      ["location", by("custom-location-input").closest(".api-key-section")],
      ["suggestions",
        by("search-suggestion-mode-select").closest(".setting-row")],
      ["control", by("widget-control-select").closest(".setting-row")],
    ].filter(([, el]) => el.getClientRects().length).map(([n]) => n).join();`;
  const FULL = `
    const section = (title) => [...document.querySelectorAll(".fs-section")]
      .find((s) => s.querySelector(".fs-section-title")?.textContent === title);
    const by = (id) => document.getElementById(id);
    return [
      ["weather", section("Weather")],
      ["search", section("Search Suggestions")],
      ["quotes", section("Quotes")],
      ["voice", by("fs-hide-voice-toggle").closest(".setting-row")],
      ["searchlink", by("fs-link-searchOpen-label").closest(".key-row")],
      ["control", by("fs-widget-control").closest(".setting-row")],
    ].filter(([, el]) => !el.closest(".hidden")).map(([n]) => n).join();`;
  const choose = async (id, value) => {
    await browser.run(
      `const select = document.getElementById("${id}");
       select.value = "${value}";
       select.dispatchEvent(new Event("change", { bubbles: true }));`,
    );
    await sleep(400);
  };
  const top = (id) =>
    browser.run(
      `return Math.round(document.getElementById("${id}")
         .getBoundingClientRect().top);`,
    );

  await click(browser, "#settings-toggle-button");
  const all = await browser.run(MINI);
  check(
    "widget settings: Mini shows every card's settings with all cards shown",
    all === "temperature,location,suggestions,control",
    all,
  );
  await browser.run(
    `${q("#widget-control-select")}.scrollIntoView({ block: "center" });`,
  );
  await sleep(300);
  const at = await top("widget-control-select");
  await choose("widget-control-select", "quote-only");
  const quoteOnly = await browser.run(MINI);
  const moved = await top("widget-control-select");
  check(
    "widget settings: Mini leaves only Widget Control for the quote card",
    quoteOnly === "control",
    quoteOnly,
  );
  check(
    "widget settings: Widget Control stays where it was in Mini",
    Math.abs(moved - at) <= 2,
    `${at} then ${moved}`,
  );
  await choose("widget-control-select", "search-quote");
  const searchQuote = await browser.run(MINI);
  check(
    "widget settings: Mini brings back the search card's setting",
    searchQuote === "suggestions,control",
    searchQuote,
  );

  await click(browser, "#open-full-settings-btn");
  await sleep(400);
  const open1 = await browser.run(FULL);
  check(
    "widget settings: Full Settings has no Weather section without its card",
    open1 === "search,quotes,voice,searchlink,control",
    open1,
  );
  const fullAt = await top("fs-widget-control");
  const seen = {};
  for (const choice of ["weather-only", "nothing", "all"]) {
    await choose("fs-widget-control", choice);
    seen[choice] = await browser.run(FULL);
  }
  check(
    "widget settings: Full Settings follows Widget Control, which stays put",
    seen["weather-only"] === "weather,control" && seen.nothing === "control" &&
      seen.all === "weather,search,quotes,voice,searchlink,control" &&
      Math.abs(await top("fs-widget-control") - fullAt) <= 2,
    JSON.stringify(seen),
  );
  await otherTab(browser, "widgetControl", "weather-quote");
  await sleep(400);
  const remote = await browser.run(FULL);
  check(
    "widget settings: a change in another tab shows here",
    remote === "weather,quotes,control" &&
      await browser.run(`return ${q("#fs-widget-control")}.value;`) ===
        "weather-quote",
    remote,
  );
  check(
    "widget settings: the hidden settings keep their values",
    await kept() === before,
    `${before} then ${await kept()}`,
  );
}
