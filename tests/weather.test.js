// The weather widget: the forecast cache, network failures and location changes.
// The network is a stand-in that answers when the test says so.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONSENTED, openTab, settle, setupBrowser } from "./helpers/env.js";

const MINUTE = 60000;
const CACHE_KEY = "ydd_weather_cache";
const OSLO = { city: "Oslo", latitude: 59.91, longitude: 10.75 };
const DHAKA = { city: "Dhaka", latitude: 23.81, longitude: 90.41 };

const located = (place) => ({
  yd_city: JSON.stringify(place.city),
  yd_lat: JSON.stringify(place.latitude),
  yd_lon: JSON.stringify(place.longitude),
});

const forecast = (temperature) => ({
  current: {
    temperature_2m: temperature,
    relative_humidity_2m: 40,
    apparent_temperature: temperature - 2,
    weather_code: 3,
  },
  daily: {
    temperature_2m_min: [temperature - 5],
    temperature_2m_max: [temperature + 5],
  },
});

const cached = (place, temperature, minutesOld) =>
  JSON.stringify({
    latitude: place.latitude,
    longitude: place.longitude,
    fetchedAt: Date.now() - minutesOld * MINUTE,
    ...forecast(temperature),
  });

function fakeNetwork() {
  const requests = [];
  globalThis.fetch = (url, { signal } = {}) =>
    new Promise((resolve, reject) => {
      const abort = () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort);
      requests.push({
        url,
        signal,
        answer: (body, ok = true) =>
          resolve({ ok, status: ok ? 200 : 500, json: async () => body }),
        fail: () => reject(new TypeError("Failed to fetch")),
      });
    });
  return requests;
}

function browserWith(storage) {
  const browser = setupBrowser({ ...CONSENTED, ...storage });
  browser.window.setInterval = () => 0;
  return { ...browser, requests: fakeNetwork() };
}

async function startWeather(tab = openTab()) {
  const { Weather } = await tab.load("modules/weather.js");
  const weather = new Weather();
  await settle();
  return weather;
}

function card(document) {
  const byId = (id) => document.getElementById(id);
  return {
    city: byId("location").textContent,
    temperature: byId("current-temp").textContent,
    condition: byId("weather-condition").textContent,
    note: byId("weather-updated").classList.contains("hidden")
      ? ""
      : byId("weather-updated").textContent,
  };
}

test("a forecast is cached and reused for 15 minutes without a request", async () => {
  const { document, requests, storage } = browserWith(located(OSLO));
  await startWeather();
  assert.equal(requests.length, 1);
  requests[0].answer(forecast(10));
  await settle();
  assert.deepEqual(card(document), {
    city: "Oslo",
    temperature: "10°",
    condition: "Overcast",
    note: "",
  });
  assert.equal(JSON.parse(storage.getItem(CACHE_KEY)).latitude, OSLO.latitude);

  const second = await startWeather();
  second.handleOnline();
  await settle();
  assert.equal(requests.length, 1);
  assert.equal(card(document).temperature, "10°");
});

test("an older forecast is shown with its age until a new one arrives", async () => {
  const { document, requests } = browserWith({
    ...located(OSLO),
    [CACHE_KEY]: cached(OSLO, 4, 20),
  });
  await startWeather();
  assert.equal(card(document).temperature, "4°");
  assert.equal(card(document).note, "Updated 20 min ago");
  assert.equal(requests.length, 1);
  requests[0].answer(forecast(9));
  await settle();
  assert.equal(card(document).temperature, "9°");
  assert.equal(card(document).note, "");
});

test("offline, the city, the last result and its age stay on the card", async () => {
  const { document, requests } = browserWith({
    ...located(OSLO),
    [CACHE_KEY]: cached(OSLO, 4, 125),
  });
  await startWeather();
  requests[0].fail();
  await settle();
  assert.deepEqual(card(document), {
    city: "Oslo",
    temperature: "4°",
    condition: "Overcast",
    note: "Updated 2 h ago",
  });
});

test("a forecast over 24 hours old is not shown as the weather", async () => {
  const unavailable = {
    city: "Oslo",
    temperature: "--°",
    condition: "Weather Unavailable",
    note: "",
  };
  const { document, requests } = browserWith({
    ...located(OSLO),
    [CACHE_KEY]: cached(OSLO, 4, 24 * 60 + 1),
  });
  await startWeather();
  assert.equal(card(document).temperature, "--°");
  assert.equal(card(document).condition, "Loading Weather...");
  requests[0].fail();
  await settle();
  assert.deepEqual(card(document), unavailable);

  const younger = browserWith({
    ...located(OSLO),
    [CACHE_KEY]: cached(OSLO, 4, 24 * 60 - 1),
  });
  await startWeather();
  assert.equal(card(younger.document).temperature, "4°");
  assert.equal(card(younger.document).note, "Updated 23 h ago");
});

test("figures that expire on an open tab are cleared", async (t) => {
  for (const redraw of ["refresh", "unit change"]) {
    const { document, requests } = browserWith(located(OSLO));
    const tab = openTab();
    const weather = await startWeather(tab);
    requests[0].answer(forecast(10));
    await settle();
    assert.equal(card(document).temperature, "10°");

    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.now() + 25 * 60 * MINUTE,
    });
    if (redraw === "refresh") void weather.fetchData();
    else (await tab.state()).set("tempUnit", "imperial");
    await settle();
    requests.at(-1).fail();
    await settle();
    t.mock.timers.reset();
    assert.equal(requests.length, 2, redraw);
    assert.deepEqual(card(document), {
      city: "Oslo",
      temperature: "--°",
      condition: "Weather Unavailable",
      note: "",
    }, redraw);
    assert.equal(document.getElementById("humidity-value").textContent, "--%");
  }
});

test("with nothing cached, a failure shows the city and no figures", async () => {
  for (const answer of [
    (request) => request.fail(),
    (request) => request.answer({}, false),
    (request) => request.answer({ current: {} }),
  ]) {
    const { document, requests, storage } = browserWith(located(OSLO));
    await startWeather();
    answer(requests[0]);
    await settle();
    assert.deepEqual(card(document), {
      city: "Oslo",
      temperature: "--°",
      condition: "Weather Unavailable",
      note: "",
    });
    assert.equal(storage.getItem(CACHE_KEY), null);
  }
});

test("a forecast for the previous location is never shown for the new one", async () => {
  const { document, requests } = browserWith(located(OSLO));
  const tab = openTab();
  const weather = await startWeather(tab);
  requests[0].answer(forecast(10));
  await settle();

  const state = await tab.state();
  state.set("yd_city", DHAKA.city);
  state.set("yd_lat", DHAKA.latitude);
  state.set("yd_lon", DHAKA.longitude);
  state.set("locationUpdate", Date.now());
  await settle();
  const waiting = {
    city: "Dhaka",
    temperature: "--°",
    condition: "Loading Weather...",
    note: "",
  };
  assert.deepEqual(card(document), waiting);
  assert.match(requests.at(-1).url, /latitude=23\.81&longitude=90\.41/);

  requests.at(-1).fail();
  await settle();
  const failed = { ...waiting, condition: "Weather Unavailable" };
  assert.deepEqual(card(document), failed);
  // Redrawing for a unit change does not bring the old figures back.
  state.set("tempUnit", "imperial");
  await settle();
  assert.deepEqual(card(document), failed);

  void weather.fetchData();
  await settle();
  requests.at(-1).answer(forecast(30));
  await settle();
  assert.equal(card(document).temperature, "86°");
});

test("a location changed by another tab while waiting takes over", async () => {
  const { document, requests, storage } = browserWith(located(OSLO));
  await startWeather();
  const other = await openTab().state();
  other.set("yd_city", DHAKA.city);
  other.set("yd_lat", DHAKA.latitude);
  other.set("yd_lon", DHAKA.longitude);
  other.set("locationUpdate", Date.now());
  // Oslo's answer arrives before this tab has heard of the change.
  requests[0].answer(forecast(10));
  await settle();
  assert.equal(storage.getItem(CACHE_KEY), null);
  assert.notEqual(card(document).temperature, "10°");
  assert.equal(card(document).city, "Dhaka");
  const last = requests.at(-1);
  assert.match(last.url, /latitude=23\.81/);
  last.answer(forecast(30));
  await settle();
  assert.equal(card(document).temperature, "30°");
  assert.equal(JSON.parse(storage.getItem(CACHE_KEY)).latitude, DHAKA.latitude);
});

test("one request is made for a place, and none while hidden", async () => {
  const { document, requests } = browserWith(located(OSLO));
  const weather = await startWeather();
  void weather.fetchData();
  void weather.fetchData();
  await settle();
  assert.equal(requests.length, 1);

  document.hidden = true;
  document.fire("visibilitychange");
  await settle();
  assert.equal(requests[0].signal.aborted, true);
  void weather.fetchData();
  await settle();
  assert.equal(requests.length, 1);
  document.hidden = false;
  document.fire("visibilitychange");
  await settle();
  assert.equal(requests.length, 2);
});

test("a returning connection retries a failed request", async () => {
  const { window, requests } = browserWith(located(OSLO));
  await startWeather();
  requests[0].fail();
  await settle();
  window.fire("online");
  await settle();
  assert.equal(requests.length, 2);
});

test("a request that never answers times out and the card says so", async (t) => {
  const { document, requests } = browserWith(located(OSLO));
  const tab = openTab();
  const { Weather } = await tab.load("modules/weather.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  new Weather();
  t.mock.timers.tick(12000);
  t.mock.timers.reset();
  await settle();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(card(document).condition, "Weather Unavailable");
});

test("a timeout and a replaced request are told apart", async () => {
  setupBrowser();
  fakeNetwork();
  const { fetchJson } = await openTab().load("utils.js");
  await assert.rejects(
    fetchJson("https://example.invalid/", { timeoutMs: 5 }),
    { name: "TimeoutError" },
  );
  const controller = new AbortController();
  const request = fetchJson("https://example.invalid/", {
    signal: controller.signal,
    timeoutMs: 5000,
  });
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
});

test("an unusable or future-dated cache is not trusted", async () => {
  for (const value of ["{not json", "null", '{"fetchedAt":1}']) {
    const { document, requests } = browserWith({
      ...located(OSLO),
      [CACHE_KEY]: value,
    });
    await startWeather();
    assert.equal(requests.length, 1);
    assert.equal(card(document).temperature, "--°");
  }
  const { requests } = browserWith({
    ...located(OSLO),
    [CACHE_KEY]: cached(OSLO, 4, -60),
  });
  await startWeather();
  assert.equal(requests.length, 1);
});

test("a forecast that cannot be saved is still shown and reused here", async () => {
  const { document, requests, storage } = browserWith(located(OSLO));
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === CACHE_KEY) throw new Error("full");
    setItem(key, value);
  };
  const weather = await startWeather();
  requests[0].answer(forecast(10));
  await settle();
  void weather.fetchData();
  await settle();
  assert.equal(requests.length, 1);
  assert.equal(card(document).temperature, "10°");
});

test("the cache is not backed up, and a tab from before a restore leaves it", async () => {
  const { requests, storage } = browserWith(located(OSLO));
  await startWeather();
  const keys = await openTab().load("storageKeys.js");
  storage.setItem(CACHE_KEY, cached(OSLO, 4, 1));
  const backup = keys.buildBackupEntries(keys.getYddOwnedEntries());
  assert.equal(CACHE_KEY in backup.localStorage, false);

  const other = await openTab().state();
  keys.clearYddLocalStorage();
  other.startNewEpoch();
  assert.equal(storage.getItem(CACHE_KEY), null);
  // A restore brings back the same place. The request made before it answers
  // afterwards.
  for (const [key, value] of Object.entries(located(OSLO))) {
    storage.setItem(key, value);
  }
  requests[0].answer(forecast(10));
  await settle();
  assert.equal(storage.getItem(CACHE_KEY), null);
});

// What reaches the browser's Errors page is a warning or an error.
const warned = (log) =>
  log.filter(([level, first]) => level === "warn" && first === "Weather Error:");

test("a failure while online is warned about, with its cause", async () => {
  const { requests, log } = browserWith(located(OSLO));
  await startWeather();
  requests[0].fail();
  await settle();
  assert.equal(warned(log).length, 1);
  assert.equal(warned(log)[0][2].message, "Failed to fetch");
});

test("having no connection is noted, not warned about", async () => {
  const { document, requests, log } = browserWith(located(OSLO));
  navigator.onLine = false;
  await startWeather();
  requests[0].fail();
  await settle();
  assert.equal(warned(log).length, 0);
  assert.equal(card(document).condition, "Weather Unavailable");
});

test("a request dropped because the tab is leaving is not warned about", async () => {
  const { window, requests, log } = browserWith(located(OSLO));
  await startWeather();
  window.fire("beforeunload");
  requests[0].fail();
  await settle();
  assert.equal(warned(log).length, 0);
  // Nothing is listened for once no request is out.
  assert.equal(window.listenerCount("beforeunload"), 0);
});
// [tests/weather.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
