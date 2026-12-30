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

// Which cards each Widget Control choice leaves on: search, weather, quote.
const CHOICES = {
  "all": "swq",
  "search-only": "s",
  "weather-only": "w",
  "quote-only": "q",
  "search-weather": "sw",
  "search-quote": "sq",
  "weather-quote": "wq",
  "nothing": "",
};

// The settings that belong to a card, as [name, card, element].
const MINI = [
  ["temperature", "w",
    'document.getElementById("mini-temp-display").closest(".setting-row")'],
  ["location", "w",
    'document.getElementById("custom-location-input")' +
    '.closest(".api-key-section")'],
  ["suggestions", "s",
    'document.getElementById("search-suggestion-mode-select")' +
    '.closest(".setting-row")'],
];
const section = (title) =>
  '[...document.querySelectorAll(".fs-section")].find((s) => ' +
  's.querySelector(".fs-section-title")?.textContent === "' + title + '")';
const FULL = [
  ["weather", "w", section("Weather")],
  ["search", "s", section("Search Suggestions")],
  ["quotes", "q", section("Quotes")],
  ["voice", "s",
    'document.getElementById("fs-hide-voice-toggle").closest(".setting-row")'],
  ["searchlink", "s",
    'document.getElementById("fs-link-searchOpen-label")' +
    '.closest(".key-row")'],
];
const CONTROLS = "input, select, button, textarea, [tabindex]";
const list = (groups) =>
  "[" + groups.map(([name, , el]) => '["' + name + '", ' + el + "]") + "]";

export async function widgetsettings(
  browser,
  { base, check, click, open, press, q, stored },
) {
  const now = Date.now();
  const values = {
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
  };
  await open(browser, base(values));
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
  const everything = () =>
    browser.run(
      "return JSON.stringify(Object.entries(localStorage)" +
        '.filter(([k]) => k !== "ydd_weather_cache").sort());',
    );

  // Full Settings keeps some groups on other tabs; each is looked at on its own.
  const showTabOf = (element) =>
    browser.run(
      "const pane = " + element + '.closest(".fs-pane");' +
        "if (pane) document.querySelectorAll('.fs-tab-btn')" +
        "[[...document.querySelectorAll('.fs-pane')].indexOf(pane)].click();",
    );
  const each = async (groups, probe) => {
    const results = [];
    for (const group of groups) {
      await showTabOf(group[2]);
      await sleep(350);
      results.push(...await probe([group]));
    }
    if (groups === FULL) await showTabOf(groups[0][2]);
    return results;
  };

  // Each group: laid out, inert or not, and how strongly its label and its
  // controls show (one figure for the controls when they all agree).
  const look = (groups) => each(groups, lookHere);
  const focusable = (groups) => each(groups, focusHere);
  const lookHere = async (groups) =>
    JSON.parse(
      await browser.run(
        "const strength = (el) => { let o = 1; " +
          "for (; el; el = el.parentElement) " +
          "o *= Number(getComputedStyle(el).opacity); return o; };" +
          "return JSON.stringify(" + list(groups) + ".map(([n, el]) => {" +
          '  const label = el.querySelector(".label > span, ' +
          '.fs-section-title") || el.querySelector("span");' +
          '  const controls = [...el.querySelectorAll(".ydd-button, ' +
          '.ydd-select, .ydd-segmented, .ydd-field, .ydd-switch .slider")]' +
          "    .filter((c) => c.getClientRects().length);" +
          "  const round = (c) => Math.round(strength(c) * 100) / 100;" +
          "  return [n, el.getClientRects().length > 0, " +
          '    Boolean(el.closest("[inert]")), round(label), ' +
          "    [...new Set(controls.map(round))].join()];" +
          "}));",
      ),
    );
  // Controls of the groups that take focus when asked to.
  const focusHere = async (groups) =>
    JSON.parse(
      await browser.run(
        "const took = [];" +
          "for (const [name, el] of " + list(groups) + ") {" +
          '  for (const c of el.querySelectorAll("' + CONTROLS + '")) {' +
          "    document.activeElement?.blur(); c.focus();" +
          "    if (document.activeElement === c) took.push(name);" +
          "  } }" +
          "return JSON.stringify([...new Set(took)]);",
      ),
    );
  // Tab from Widget Control; the groups the focus lands in.
  const tabbed = async (control, groups) => {
    await browser.run(q(control) + ".focus();");
    const seen = new Set();
    for (let i = 0; i < 30; i++) {
      await press(browser, "Tab");
      const name = await browser.run(
        "return (" + list(groups) + ".find(([, el]) => " +
          'el.contains(document.activeElement)) || [""])[0];',
      );
      if (name) seen.add(name);
    }
    return [...seen];
  };
  const choose = async (id, value) => {
    await browser.run(
      'const select = document.getElementById("' + id + '");' +
        'select.value = "' + value + '";' +
        'select.dispatchEvent(new Event("change", { bubbles: true }));',
    );
    await sleep(450);
  };

  // Every choice, in the panel now open.
  const matrix = async (panel, id, groups) => {
    const wrong = [];
    for (const [choice, cards] of Object.entries(CHOICES)) {
      await choose(id, choice);
      for (const [name, shown, inert, label, rest] of await look(groups)) {
        const card = groups.find((group) => group[0] === name)[1];
        const off = !cards.includes(card);
        if (!shown || inert !== off || (off && (label !== 0.75 ||
          rest !== "0.45")) || (!off && label !== 1)) {
          wrong.push([choice, name, shown, inert, label, rest]);
        }
      }
      const took = await focusable(groups);
      const expected = groups.filter((group) => cards.includes(group[1]))
        .map((group) => group[0]);
      if (took.join() !== expected.join()) {
        wrong.push([choice, "takes focus", took.join()]);
      }
      const free = await browser.run(
        'return !document.getElementById("' + id + '")' +
          '.closest("[inert], .widget-off");',
      );
      if (!free) wrong.push([choice, "Widget Control is off"]);
    }
    check(
      "widget settings: " + panel + " keeps every setting in place and " +
        "turns off those of hidden cards, for all eight choices",
      wrong.length === 0,
      JSON.stringify(wrong),
    );
  };
  const top = (id) =>
    browser.run(
      'return document.getElementById("' + id + '")' +
        '.closest(".setting-row").offsetTop;',
    );
  // A real click on each, which must change nothing stored.
  const inertClicks = async (panel, selectors) => {
    const start = await everything();
    const missed = [];
    for (const selector of selectors) {
      await showTabOf(q(selector));
      await sleep(350);
      if (!await browser.run(
        "return " + q(selector) + ".getClientRects().length > 0;",
      )) missed.push(selector);
      else await click(browser, selector);
    }
    if (panel === "Full") await showTabOf(FULL[0][2]);
    const end = await everything();
    check(
      "widget settings: clicks on " + panel + "'s dimmed controls do nothing",
      start === end && missed.length === 0,
      missed.join() + " " + start + " then " + end,
    );
  };
  const tabCheck = async (panel, id, start, groups) => {
    await choose(id, "nothing");
    const none = await tabbed(start, groups);
    await choose(id, "all");
    const some = await tabbed(start, groups);
    check(
      "widget settings: Tab in " + panel + " passes over the dimmed settings",
      none.length === 0 && some.length > 0,
      JSON.stringify({ none, some }),
    );
  };

  // Mini Settings
  await click(browser, "#settings-toggle-button");
  await browser.run(
    q("#widget-control-select") + '.scrollIntoView({ block: "center" });',
  );
  await sleep(300);
  const miniAt = await top("widget-control-select");
  await matrix("Mini", "widget-control-select", MINI);
  check(
    "widget settings: Widget Control stays where it was in Mini",
    Math.abs(await top("widget-control-select") - miniAt) <= 2,
  );
  await tabCheck("Mini", "widget-control-select", "#info-btn", MINI);
  await choose("widget-control-select", "nothing");
  await inertClicks("Mini", [
    '#mini-temp-display input[value="true"] ~ span',
    '#mini-temp-display input[value="false"] ~ span',
    "#custom-location-input",
  ]);
  await choose("widget-control-select", "all");

  // Full Settings
  await click(browser, "#open-full-settings-btn");
  await sleep(400);
  const fullAt = await top("fs-widget-control");
  await matrix("Full", "fs-widget-control", FULL);
  check(
    "widget settings: Widget Control stays where it was in Full",
    Math.abs(await top("fs-widget-control") - fullAt) <= 2,
  );
  await tabCheck("Full", "fs-widget-control", "#fs-widget-control", FULL);
  await choose("fs-widget-control", "nothing");
  await inertClicks("Full", [
    '#fs-temp-unit input[value="metric"] ~ span',
    '#fs-temp-display input[value="false"] ~ span',
    "#fs-hide-voice-toggle ~ .slider",
    '#fs-quote-source input[value="builtin"] ~ span',
    '#fs-link-searchOpen input[value="_self"] ~ span',
    ".fs-manage-quotes",
  ]);
  check(
    "widget settings: the dimmed settings keep their values",
    await kept() === before &&
      !await browser.run(
        "return Boolean(" + q(".ydd-custom-modal-overlay") + ");",
      ),
    before + " then " + await kept(),
  );

  // Back on, a setting works at once and shows what was saved.
  await choose("fs-widget-control", "all");
  const shows = await browser.run(
    'return ["fs-temp-unit", "fs-temp-display", "fs-quote-source", ' +
      '"fs-search-suggestion-mode"]' +
      ".map((id) => document.getElementById(id).value).join();",
  );
  // Disabled for its own reason (History Only), so still disabled.
  const relay = () =>
    browser.run(
      "return " + q("#fs-suggestion-relay-url") + ".disabled;",
    );
  const localOnly = await relay();
  await otherTab(browser, "searchSuggestionMode", "history-custom");
  await sleep(450);
  const custom = await relay();
  await choose("fs-widget-control", "nothing");
  await choose("fs-widget-control", "all");
  const after = await relay();
  await click(browser, '#fs-temp-unit input[value="metric"] ~ span');
  const unit = await stored(browser, "tempUnit");
  check(
    "widget settings: back on, settings show what was saved and work, and " +
      "the relay keeps its own rule",
    shows === "imperial,true,both,history-only" && localOnly && !custom &&
      !after && unit === "metric",
    JSON.stringify({ shows, localOnly, custom, after, unit }),
  );

  await otherTab(browser, "widgetControl", "weather-quote");
  await sleep(450);
  const remote = (await look(FULL)).filter(([, , off]) => off)
    .map(([name]) => name).join();
  check(
    "widget settings: a change in another tab shows here",
    remote === "search,voice,searchlink",
    remote,
  );
  await click(browser, ".fs-manage-quotes");
  await otherTab(browser, "widgetControl", "nothing");
  await sleep(450);
  await press(browser, "Escape");
  await sleep(450);
  const back = await browser.run("return document.activeElement?.id;");
  check(
    "widget settings: a dialog whose button went off returns to Widget Control",
    back === "fs-widget-control",
    String(back),
  );

  // With no location the temperature settings stay off when the card is on.
  const unlocated = { ...values };
  delete unlocated.yd_lat;
  delete unlocated.yd_lon;
  delete unlocated.yd_city;
  delete unlocated.ydd_weather_cache;
  await open(browser, base(unlocated));
  await click(browser, "#settings-toggle-button");
  const temperature = () =>
    browser.run(
      "return " + q("#mini-temp-display") + ".disabled;",
    );
  const first = await temperature();
  await choose("widget-control-select", "nothing");
  await choose("widget-control-select", "all");
  const again = await temperature();
  check(
    "widget settings: without a location the temperature setting stays " +
      "disabled",
    first === true && again === true,
    JSON.stringify({ first, again }),
  );
}
