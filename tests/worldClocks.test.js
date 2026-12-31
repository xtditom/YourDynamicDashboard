// World clocks: the times of other zones, the list on the dashboard, the city
// search of the dialog, data that does not fit the limits, other tabs, and
// backup, restore and reset. The fake DOM shows no layout; the browser checks
// are in tests/run-interface.js.

// The zone "here" for every test in this file.
process.env.TZ = "Asia/Dhaka";

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONSENTED, openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";
import { openSettings } from "./helpers/restore.js";

const json = (value) => JSON.stringify(value);
const LONDON = { id: "w1", label: "London", timeZone: "Europe/London" };
const TOKYO = { id: "w2", label: "Tokyo", timeZone: "Asia/Tokyo" };
const DELHI = { id: "w3", label: "Delhi", timeZone: "Asia/Kolkata" };
const HONOLULU = { id: "w4", label: "Honolulu", timeZone: "Pacific/Honolulu" };
const FOUR = [LONDON, TOKYO, DELHI, HONOLULU];
// 12:00 UTC is 18:00 in Dhaka.
const NOON = new Date("2026-01-15T12:00:00Z");

const stored = (context) => JSON.parse(context.storage.getItem("worldClocks"));
const copies = (context) =>
  JSON.parse(context.storage.getItem("ydd_recovery:worldClocks") ?? "[]");

async function load(storage = {}) {
  const browser = setupBrowser(storage);
  const tab = openTab();
  const state = await tab.state();
  const module = await tab.load("modules/worldClocks.js");
  return { ...browser, tab, state, ...module };
}

// The dashboard's list as words: "London 12:00", "Tokyo 21:00 PM Tomorrow".
const shown = (context) =>
  context.document.getElementById("world-clocks").children.map((item) =>
    item.children.map((part) =>
      [part.textContent, ...part.children.map((child) => child.textContent)]
        .join(" ")
    ).join(" ")
  );

test("the time here is set for these tests", () => {
  assert.equal(NOON.getHours(), 18);
});

test("times of zones with whole, half and quarter hours", async () => {
  const { timeInZone } = await load();
  const at = (zone) => {
    const time = timeInZone(zone, NOON);
    return [time.hours, time.minutes, time.dayOffset];
  };
  assert.deepEqual(at("Europe/London"), [12, 0, 0]);
  assert.deepEqual(at("Asia/Kolkata"), [17, 30, 0]);
  assert.deepEqual(at("Asia/Kathmandu"), [17, 45, 0]);
  assert.deepEqual(at("America/St_Johns"), [8, 30, 0]);
});

test("summer time starts and ends when it does there", async () => {
  const { timeInZone } = await load();
  const hour = (zone, time) => timeInZone(zone, new Date(time)).hours;
  assert.equal(hour("Europe/London", "2026-03-29T00:59:00Z"), 0);
  assert.equal(hour("Europe/London", "2026-03-29T01:00:00Z"), 2);
  assert.equal(hour("America/New_York", "2026-11-01T05:59:00Z"), 1);
  assert.equal(hour("America/New_York", "2026-11-01T06:00:00Z"), 1);
  assert.equal(hour("America/New_York", "2026-11-01T07:00:00Z"), 2);
  // South of the equator, the other way round.
  assert.equal(hour("Australia/Sydney", "2026-01-15T00:00:00Z"), 11);
  assert.equal(hour("Australia/Sydney", "2026-07-15T00:00:00Z"), 10);
});

test("a different date is marked, over midnight and the new year", async () => {
  const { timeInZone, dayLabel } = await load();
  const day = (zone, time) =>
    dayLabel(timeInZone(zone, new Date(time)).dayOffset);
  assert.equal(day("Asia/Tokyo", "2026-01-15T16:00:00Z"), "Tomorrow");
  assert.equal(day("Pacific/Honolulu", "2026-01-15T02:00:00Z"), "Yesterday");
  assert.equal(day("Europe/London", "2026-12-31T20:00:00Z"), "Yesterday");
  assert.equal(day("Europe/London", "2026-12-31T12:00:00Z"), "");
  assert.equal(dayLabel(2), "+2 days");
  assert.equal(dayLabel(-2), "−2 days");
});

test("with no clocks the list is hidden and nothing is stored", async () => {
  const context = await load();
  new context.WorldClocks().update(NOON, false);
  assert.equal(context.state.get("worldClocks").length, 0);
  assert.equal(context.document.getElementById("world-clocks").hidden, true);
  assert.equal(context.storage.getItem("worldClocks"), null);
});

test("the list shows each clock in order, in either hour format", async () => {
  const context = await load({ worldClocks: json(FOUR) });
  const clocks = new context.WorldClocks();
  clocks.update(NOON, false);
  assert.equal(context.document.getElementById("world-clocks").hidden, false);
  assert.deepEqual(shown(context), [
    "London 12:00",
    "Tokyo 21:00",
    "Delhi 17:30",
    "Honolulu 02:00",
  ]);
  clocks.update(NOON, true);
  assert.deepEqual(shown(context), [
    "London 12:00 PM",
    "Tokyo 09:00 PM",
    "Delhi 05:30 PM",
    "Honolulu 02:00 AM",
  ]);
  clocks.update(new Date("2026-01-15T00:00:00Z"), true);
  assert.deepEqual(shown(context).slice(0, 2), [
    "London 12:00 AM",
    "Tokyo 09:00 AM",
  ]);
});

test("the list is drawn again only when the minute changes", async () => {
  const context = await load({ worldClocks: json([LONDON]) });
  const clocks = new context.WorldClocks();
  const list = context.document.getElementById("world-clocks");
  let draws = 0;
  const replace = list.replaceChildren.bind(list);
  list.replaceChildren = (...items) => {
    draws++;
    replace(...items);
  };
  for (let second = 0; second < 60; second++) {
    clocks.update(new Date(NOON.getTime() + second * 1000), false);
  }
  assert.equal(draws, 1);
  clocks.update(new Date(NOON.getTime() + 60000), false);
  assert.equal(draws, 2);
});

test("the clock's one timer drives the world clocks", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOON.getTime() });
  const browser = setupBrowser({
    worldClocks: json([LONDON]),
    disableAnimations: "true",
    hideGreetings: "true",
  });
  const ticks = [];
  browser.window.setTimeout = (tick) => ticks.push(tick);
  const timers = t.mock.method(globalThis, "setInterval");
  browser.document.querySelector = () => new FakeElement("div");
  const tab = openTab();
  const { Clock } = await tab.load("modules/clock.js");
  new Clock();
  const state = await tab.state();
  assert.equal(ticks.length, 1);
  assert.equal(timers.mock.callCount(), 0);
  assert.deepEqual(shown(browser), ["London 12:00 PM"]);

  t.mock.timers.setTime(NOON.getTime() + 61000);
  ticks[0]();
  assert.match(shown(browser)[0], /^London 12:01/);
  state.set("clockFormat", "24");
  assert.deepEqual(shown(browser), ["London 12:01"]);
  state.set("clockFormat", "12");
  assert.deepEqual(shown(browser), ["London 12:01 PM"]);
});

test("an unknown time zone is kept and shown as a dash", async () => {
  const odd = [{ id: "a", label: "Atlantis", timeZone: "Sea/Atlantis" }];
  const context = await load({ worldClocks: json(odd) });
  new context.WorldClocks().update(NOON, false);
  assert.deepEqual(shown(context), ["Atlantis —"]);
  assert.equal(context.storage.getItem("worldClocks"), json(odd));
});

test("a change in another tab shows here", async () => {
  const context = await load();
  new context.WorldClocks().update(NOON, false);
  const other = await openTab().state();
  other.set("worldClocks", [TOKYO]);
  await settle();
  assert.equal(shown(context).length, 1);
  other.set("worldClocks", []);
  await settle();
  assert.equal(shown(context).length, 0);
  assert.equal(context.document.getElementById("world-clocks").hidden, true);
});

// The dialog

const place = (name, timezone, extra = {}) => ({
  name,
  timezone,
  latitude: 1,
  longitude: 2,
  country: "Somewhere",
  ...extra,
});

// The dialog, with the city search answered by `results` (a list, an Error, or
// a function). Requests are recorded.
async function dialog(t, storage = {}, results = []) {
  const context = await load({ ...CONSENTED, ...storage });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(String(url));
    const answer = typeof results === "function"
      ? await results(url, options)
      : results;
    if (answer instanceof Error) throw answer;
    return { ok: true, json: async () => ({ results: answer }) };
  });
  const { openListModal } = await context.tab.load("modules/listModal.js");
  const modal = openListModal({ ...context.WORLD_CLOCK_LIST });
  context.storage.writes.length = 0;
  const saveButton = () => modal.form.children[2].children[1];
  const type = (value) => {
    const { input } = modal.controls[0];
    input.value = value;
    input.fire("input");
  };
  const search = async (city) => {
    modal.addButton.click();
    type(city);
    await modal.submit();
  };
  return { ...context, modal, requests, type, search, saveButton };
}

test("a city is searched only on Search, and adds name and zone", async (t) => {
  const context = await dialog(t, {}, [place("London", "Europe/London")]);
  const { modal, requests } = context;
  modal.addButton.click();
  context.type("Lond");
  context.type("London ");
  assert.equal(context.saveButton().textContent, "Search");
  assert.equal(requests.length, 0);
  await modal.submit();
  assert.deepEqual(requests, [
    "https://geocoding-api.open-meteo.com/v1/search" +
    "?name=London&count=5&language=en&format=json",
  ]);
  const [clock] = stored(context);
  assert.deepEqual(Object.keys(clock).sort(), ["id", "label", "timeZone"]);
  assert.equal(clock.label, "London");
  assert.equal(clock.timeZone, "Europe/London");
  assert.equal(modal.form.hidden, true);
  assert.equal(modal.list.children.length, 1);
});

test("an empty city asks nothing", async (t) => {
  const context = await dialog(t);
  await context.search("   ");
  assert.equal(context.requests.length, 0);
  assert.match(context.modal.controls[0].error.textContent, /empty/);
});

test("no match, no zone and no network are said in the form", async (t) => {
  let answer = [];
  const context = await dialog(t, {}, () => answer);
  const { modal } = context;
  for (
    const [reply, message] of [
      [[], /Could not find city: "Nowhere"/],
      [[place("Nowhere", "Sea/Atlantis")], /No time zone is known/],
      [[place("Nowhere", undefined)], /No time zone is known/],
      [new TypeError("offline"), /Check your connection/],
    ]
  ) {
    answer = reply;
    await context.search("Nowhere");
    assert.match(modal.formError.textContent, message);
    assert.equal(modal.form.hidden, false);
    assert.equal(modal.controls[0].input.value, "Nowhere");
    assert.equal(context.saveButton().disabled, false);
    assert.equal(context.saveButton().textContent, "Search");
    modal.cancelButton.click();
  }
  assert.equal(context.storage.getItem("worldClocks"), null);
});

test("several matches are offered, and Cancel adds nothing", async (t) => {
  const matches = [
    place("London", "Europe/London", { country: "United Kingdom" }),
    place("London", "America/Toronto", { country: "Canada" }),
  ];
  const context = await dialog(t, {}, matches);
  const { modal } = context;
  let done = context.search("London");
  let choice = await waitForModal(context.document, /Several places match/);
  assert.equal(context.saveButton().disabled, true);
  const heading = context.document.body.children.at(-1).children[0].children[0];
  assert.equal(heading.textContent, "Choose a City");
  choice.click("Cancel");
  await done;
  assert.equal(context.storage.getItem("worldClocks"), null);
  assert.equal(modal.form.hidden, false);

  await closed();
  done = modal.submit();
  choice = await waitForModal(context.document, /Several places match/);
  choice.click("2. London, Canada");
  await done;
  assert.equal(stored(context)[0].timeZone, "America/Toronto");
});

test("a search left behind is aborted and adds nothing", async (t) => {
  let aborted = false;
  const context = await dialog(t, {}, (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      });
    }));
  const { modal } = context;
  const done = context.search("London");
  modal.cancelButton.click();
  await done;
  assert.equal(aborted, true);
  assert.equal(modals(context.document).length, 0);
  assert.equal(context.storage.getItem("worldClocks"), null);
  modal.addButton.click();
  assert.equal(context.saveButton().disabled, false);
});

test("a long place name is shortened to the label's limit", async (t) => {
  const context = await dialog(t, {}, [
    place("L".repeat(60), "Europe/London"),
  ]);
  await context.search("Long");
  assert.equal(stored(context)[0].label.length, 40);
});

test("four can be added; a fifth is refused without a request", async (t) => {
  const context = await dialog(t, { worldClocks: json(FOUR.slice(0, 3)) }, [
    place("Paris", "Europe/Paris"),
  ]);
  await context.search("Paris");
  assert.equal(stored(context).length, 4);
  assert.equal(context.modal.addButton.disabled, true);
  // As another tab would leave it: the form was opened before the fourth.
  await context.search("Paris");
  assert.equal(context.requests.length, 1);
  assert.match(context.modal.formError.textContent, /up to 4 clocks/);
  assert.equal(stored(context).length, 4);
});

test("more than four stored clocks all stay, and can be edited", async () => {
  const many = [...FOUR, { ...LONDON, id: "w5", label: "n".repeat(90) }];
  const context = await load({ worldClocks: json(many) });
  const { openListModal } = await context.tab.load("modules/listModal.js");
  const modal = openListModal({ ...context.WORLD_CLOCK_LIST });
  new context.WorldClocks().update(NOON, false);
  assert.equal(shown(context).length, 5);
  assert.equal(modal.list.children.length, 5);
  modal.list.children[0].editButton.click();
  modal.controls[0].input.value = "Home office";
  await modal.submit();
  assert.equal(stored(context)[0].label, "Home office");
  assert.equal(stored(context)[0].timeZone, "Europe/London");
  assert.equal(stored(context)[4].label, "n".repeat(90));
  modal.list.children[4].deleteButton.click();
  assert.equal(stored(context).length, 4);
});

test("a damaged entry is copied before the list is changed", async () => {
  const damaged = json([LONDON, { label: "No zone" }, "a string", null]);
  const context = await load({ worldClocks: damaged });
  const { openListModal } = await context.tab.load("modules/listModal.js");
  const modal = openListModal({ ...context.WORLD_CLOCK_LIST });
  assert.equal(modal.list.children.length, 1);
  assert.equal(context.storage.getItem("worldClocks"), damaged);
  modal.list.children[0].deleteButton.click();
  await settle();
  assert.deepEqual(stored(context), []);
  assert.equal(copies(context)[0].value, damaged);
});

test("a list that is not a list shows none and is kept", async () => {
  const context = await load({ worldClocks: json("London") });
  assert.deepEqual(context.state.get("worldClocks"), []);
  assert.equal(context.storage.getItem("worldClocks"), json("London"));
});

test("full storage refuses a clock with nothing lost", async (t) => {
  const context = await dialog(t, { worldClocks: json([LONDON]) }, [
    place("Paris", "Europe/Paris"),
  ]);
  context.storage.quota = context.storage.size;
  const before = context.storage.getItem("worldClocks");
  await context.search("Paris");
  (await waitForModal(context.document, /could not be saved/)).click("OK");
  await closed();
  assert.match(context.modal.formError.textContent, /could not be saved/);
  assert.equal(context.storage.getItem("worldClocks"), before);
});

test("backup, restore and reset carry the clocks", async () => {
  const many = [...FOUR, { ...TOKYO, id: "w5" }];
  const source = await openSettings({ worldClocks: json(many) });
  await source.manager.backup();
  const file = JSON.parse(await source.downloads.at(-1).blob.text());

  const target = await openSettings({ worldClocks: json([LONDON]) });
  await target.restore(file);
  assert.deepEqual(stored(target), many);
  assert.equal(target.storage.getItem("ydd_recovery:worldClocks"), null);

  const done = target.manager.resetAll();
  (await waitForModal(target.document, /Resetting all/)).click("Yes");
  await done;
  assert.equal(target.storage.getItem("worldClocks"), null);
});

test("restoring a backup without clocks leaves none", async () => {
  const source = await openSettings({ userName: json("Alex") });
  await source.manager.backup();
  const file = await source.downloads.at(-1).blob.text();

  const target = await openSettings({ worldClocks: json(FOUR) });
  await target.restore(file);
  assert.equal(target.storage.getItem("worldClocks"), null);
});

test("a damaged clock in a backup goes to recovery", async () => {
  const damaged = json([LONDON, { timeZone: 5 }]);
  const context = await openSettings({ userName: json("Alex") });
  const done = context.restore({
    format: "YourDynamicDashboard",
    version: 2,
    localStorage: { worldClocks: damaged },
    backgroundImage: null,
  });
  (await waitForModal(context.document, /world clocks/)).click("OK");
  await done;
  assert.equal(stored(context).length, 1);
  assert.equal(copies(context)[0].value, damaged);
});
// [tests/worldClocks.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
