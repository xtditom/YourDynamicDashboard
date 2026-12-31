// What YDD may send to other services: three categories, each allowed and
// withdrawn on its own, nothing sent without, and saved settings kept either way.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONSENTED, openTab, settle, setupBrowser } from "./helpers/env.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";
import { openSettings } from "./helpers/restore.js";

const json = JSON.stringify;
const answers = (storage) => JSON.parse(storage.getItem("dataConsent"));
const HOSTS = ["a", "b", "c", "d", "e"].map((x) => `https://${x}.example.org/`);
const shortcuts = HOSTS.map((url, index) => ({
  id: `s${index}`,
  name: url,
  url,
}));

// Settings from an earlier version that use all three, with what it took for
// consent then. None of that counts now.
const inUse = () => ({
  yd_city: json("Oslo"),
  yd_lat: json(59.913868),
  yd_lon: json(10.752245),
  userShortcuts: json(shortcuts),
  searchSuggestionMode: json("history-online"),
  searchSuggestionConsentRemembered: json(true),
  hideGpsConsent: "true",
});
const PREFERENCES = [
  "yd_city",
  "yd_lat",
  "yd_lon",
  "userShortcuts",
  "searchSuggestionMode",
];
const preferences = (storage) => PREFERENCES.map((key) => storage.getItem(key));

// Records requests; each stays unanswered until the test ends.
function network(t) {
  const requests = [];
  t.mock.method(globalThis, "fetch", (url, options = {}) => {
    requests.push({ url: String(url), signal: options.signal });
    return new Promise((resolve, reject) =>
      options.signal?.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")))
    );
  });
  return requests;
}

// One tab's modules that send something.
async function dashboard(tab = openTab()) {
  const consent = await tab.load("consent.js");
  const prompt = await tab.load("modules/consentPrompt.js");
  const { getShortcutIconSources } = await tab.load("modules/shortcuts.js");
  const { SuggestionEngine } = await tab.load("modules/suggestions.js");
  const { Weather } = await tab.load("modules/weather.js");
  const weather = new Weather();
  const engine = new SuggestionEngine();
  await settle();
  return {
    tab,
    consent,
    prompt,
    weather,
    engine,
    icons: () => getShortcutIconSources({ url: HOSTS[0] }),
  };
}

function fresh(t, storage) {
  const browser = setupBrowser(storage);
  browser.window.setInterval = () => 0;
  return { ...browser, requests: network(t) };
}

const card = (document) => ({
  condition: document.getElementById("weather-condition").textContent,
  turnOn: !document.getElementById("weather-consent-btn").classList.contains(
    "hidden",
  ),
});

// The dialog's checkboxes, by category.
function boxes(document) {
  const overlay = document.body.children.find((element) =>
    element.classList.contains("ydd-custom-modal-overlay")
  );
  const list = overlay.children[0].children.find((element) =>
    element.classList.contains("ydd-modal-choices")
  );
  return Object.fromEntries(
    list.children.map((row) => [row.children[0].value, row.children[0]]),
  );
}

test("an upgrade sends nothing until a category is allowed, one by one", async (t) => {
  const { document, storage, requests } = fresh(t, inUse());
  const before = preferences(storage);
  const app = await dashboard();

  assert.deepEqual(card(document), {
    condition: "Weather is off",
    turnOn: true,
  });
  assert.deepEqual(app.icons(), []);
  assert.deepEqual(await app.engine.fetchOnlineSuggestions("hello"), []);
  assert.equal(requests.length, 0);
  assert.deepEqual(app.prompt.categoriesInUse(), [
    "location",
    "icons",
    "suggestions",
  ]);

  const done = app.prompt.askAboutCategoriesInUse();
  const dialog = await waitForModal(document, /YDD now checks/);
  assert.deepEqual(dialog.buttons, ["Allow selected", "Not now"]);
  const choice = boxes(document);
  assert.deepEqual(Object.keys(choice), ["location", "icons", "suggestions"]);
  assert.ok(Object.values(choice).every((box) => !box.checked));
  choice.location.checked = true;
  choice.location.fire("change");
  dialog.click("Allow selected");
  await done;
  await settle();

  assert.deepEqual(answers(storage), {
    location: true,
    icons: false,
    suggestions: false,
  });
  // Sent rounded; stored as it was.
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /latitude=59\.91&longitude=10\.75&/);
  assert.deepEqual(app.icons(), []);
  assert.deepEqual(await app.engine.fetchOnlineSuggestions("hello"), []);
  assert.equal(requests.length, 1);
  assert.deepEqual(preferences(storage), before);

  // Answered: not asked again, here or in a new tab.
  await app.prompt.askAboutCategoriesInUse();
  await (await dashboard()).prompt.askAboutCategoriesInUse();
  assert.equal(modals(document).length, 0);
});

test("'Not now' keeps every setting and sends nothing", async (t) => {
  const { document, storage, requests } = fresh(t, inUse());
  const before = preferences(storage);
  const app = await dashboard();

  const done = app.prompt.askAboutCategoriesInUse();
  (await waitForModal(document, /YDD now checks/)).click("Not now");
  await done;
  await settle();

  assert.deepEqual(answers(storage), {
    location: false,
    icons: false,
    suggestions: false,
  });
  assert.equal(requests.length, 0);
  assert.deepEqual(preferences(storage), before);
});

test("nothing in use: no card", async (t) => {
  const { document } = fresh(t);
  const app = await dashboard();
  await app.prompt.askAboutCategoriesInUse();
  assert.deepEqual(app.prompt.categoriesInUse(), []);
  assert.equal(modals(document).length, 0);
});

test("one card for one category, and it closes if answered in another tab", async (t) => {
  const { document } = fresh(t, {
    searchSuggestionMode: json("history-online"),
  });
  const app = await dashboard();
  const other = await dashboard();
  const done = app.prompt.askAboutCategoriesInUse();
  const dialog = await waitForModal(document, /Online Suggestions:/);
  assert.deepEqual(dialog.buttons, ["Allow", "Not now"]);

  other.consent.saveConsent({ suggestions: true });
  await done;
  await closed();
  assert.equal(modals(document).length, 0);
  assert.equal(app.consent.isAllowed("suggestions"), true);
});

test("withdrawing in one tab stops the others at once", async (t) => {
  const { document, storage, requests } = fresh(t, {
    ...CONSENTED,
    ...inUse(),
  });
  const before = preferences(storage);
  const app = await dashboard();
  const other = await dashboard();
  // A forecast request under way in each tab.
  assert.equal(requests.length, 2);
  const cacheKey = "ydd_search_suggestion_cache_v2";
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push({ url: String(url) });
    return { ok: true, json: async () => ({ suggestions: ["hello world"] }) };
  });
  assert.equal(
    (await app.engine.fetchOnlineSuggestions("hello")).length,
    1,
  );
  assert.ok(storage.getItem(cacheKey));
  requests.length = 2;

  other.prompt.withdrawConsent("location");
  other.prompt.withdrawConsent("suggestions");
  await settle();

  assert.ok(requests[0].signal.aborted && requests[1].signal.aborted);
  await app.weather.fetchData();
  assert.deepEqual(await app.engine.fetchOnlineSuggestions("hello"), []);
  assert.equal(requests.length, 2);
  assert.equal(storage.getItem(cacheKey), null);
  assert.equal(card(document).turnOn, true);
  // Icons were not withdrawn.
  assert.equal(app.icons().length, 2);
  assert.deepEqual(preferences(storage), before);

  other.prompt.withdrawConsent("icons");
  await settle();
  assert.deepEqual(app.icons(), []);

  // Allowed again, the other tab asks for its forecast.
  other.consent.saveConsent({ location: true });
  await settle();
  assert.ok(requests.length > 2);
});

test("built-in shortcuts have their own icons and need no consent", async (t) => {
  const { document } = fresh(t);
  const tab = openTab();
  const { getShortcutIconSources } = await tab.load("modules/shortcuts.js");
  const prompt = await tab.load("modules/consentPrompt.js");
  for (
    const [url, file] of [
      ["https://www.youtube.com", "youtube"],
      ["https://www.linkedin.com/", "linkedin"],
      ["https://www.facebook.com", "facebook"],
      ["https://www.reddit.com", "reddit"],
      ["https://www.amazon.com", "amazon"],
    ]
  ) {
    assert.deepEqual(getShortcutIconSources({ url }), [
      `assets/shortcuts/${file}.png`,
    ]);
  }
  assert.deepEqual(
    getShortcutIconSources({ url: "https://music.youtube.com/" }),
    [],
  );
  assert.deepEqual(prompt.categoriesInUse(), []);
  assert.equal(modals(document).length, 0);
});

test("the first link that needs an icon is asked about, once", async (t) => {
  const { document, storage } = fresh(t);
  const tab = openTab();
  const prompt = await tab.load("modules/consentPrompt.js");
  const state = await tab.state();
  prompt.watchForIconConsent();
  const add = (url) =>
    state.update("userShortcuts", (list = []) => [
      ...list,
      { id: "added" + list.length, name: url, url },
    ]);

  add(HOSTS[0]);
  const dialog = await waitForModal(document, /website's name/);
  dialog.click("Not now");
  await closed();
  assert.equal(answers(storage).icons, false);

  add(HOSTS[1]);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(modals(document).length, 0);
});

const within = (element) => [element, ...element.children.flatMap(within)];

test("the question pushes neither answer and leads to the policy", async (t) => {
  const { document } = fresh(t);
  const prompt = await openTab().load("modules/consentPrompt.js");
  const done = prompt.ensureConsent("icons");
  const dialog = await waitForModal(document, /website's name/);
  const parts = within(document.body.children.find((element) =>
    element.classList.contains("ydd-custom-modal-overlay")
  ));
  const buttons = parts.filter((part) =>
    part.classList.contains("ydd-button")
  );
  assert.deepEqual(
    buttons.map((button) => [
      button.textContent,
      button.classList.contains("ydd-button--primary"),
      button.style.width,
    ]),
    [["Allow", false, "150px"], ["Not now", false, "150px"]],
  );
  const link = parts.find((part) => part.classList.contains("ydd-dialog-link"));
  assert.equal(link.href, "privacy-policy.html#your-choices");
  assert.equal(link.target, "_blank");
  dialog.click("Not now");
  assert.equal(await done, false);
});

test("only a relay of the user's own is named in the question", async (t) => {
  const { document } = fresh(t);
  const { requestSearchSuggestionConsent } = await openTab().load(
    "modules/suggestions.js",
  );
  const first = requestSearchSuggestionConsent();
  const ours = await waitForModal(document, /DuckDuckGo/);
  assert.doesNotMatch(ours.message, /https:/);
  ours.click("Not now");
  await first;

  const second = requestSearchSuggestionConsent("https://relay.example.org/");
  const theirs = await waitForModal(
    document,
    /Your relay: https:\/\/relay\.example\.org\//,
  );
  theirs.click("Not now");
  await second;
});

test("a city search asks first, and sends nothing when refused", async (t) => {
  const { document, requests } = fresh(t);
  const tab = openTab();
  const { WORLD_CLOCK_LIST } = await tab.load("modules/worldClocks.js");
  const failures = [];
  const found = WORLD_CLOCK_LIST.makeItem({ city: "London" }, {
    signal: new AbortController().signal,
    fail: (message) => failures.push(message),
  });
  (await waitForModal(document, /Open-Meteo/)).click("Not now");
  assert.equal(await found, null);
  assert.equal(failures.length, 1);
  assert.equal(requests.length, 0);
});

test("a backup holds no consent, and a restore gives none", async () => {
  const app = await openSettings({ ...CONSENTED, ...inUse() });
  await app.manager.backup();
  const file = JSON.parse(await app.downloads[0].blob.text());
  assert.equal("dataConsent" in file.localStorage, false);

  // A file made to carry consent, and the old flags.
  file.localStorage.dataConsent = CONSENTED.dataConsent;
  file.localStorage.newsConsentRemembered = json(true);
  const other = await openSettings();
  await other.restore(file);
  const consent = await other.tab.load("consent.js");
  assert.equal(other.reloaded(), true);
  assert.equal(other.storage.getItem("dataConsent"), null);
  assert.equal(other.storage.getItem("newsConsentRemembered"), null);
  for (const name of consent.CONSENT_NAMES) {
    assert.equal(consent.isAllowed(name), false, name);
  }
});

test("a restore keeps what this browser allows", async () => {
  const mine = json({ location: true, icons: false });
  const app = await openSettings({ dataConsent: mine });
  await app.restore({
    format: "YourDynamicDashboard",
    version: 2,
    localStorage: { yd_city: json("Oslo") },
    backgroundImage: null,
  });
  assert.equal(app.reloaded(), true);
  assert.equal(app.storage.getItem("dataConsent"), mine);
});

test("a reset forgets what was allowed", async (t) => {
  const app = await openSettings({ ...CONSENTED, ...inUse() });
  const reset = app.manager.resetAll();
  (await waitForModal(app.document, /Resetting/)).click("Yes");
  await reset;
  assert.equal(app.storage.getItem("dataConsent"), null);
  t.diagnostic("reset done");
});

// ---- Firefox: its own data permissions ----

function firefox(t, granted = []) {
  const held = new Set(granted);
  const calls = [];
  const events = { added: [], removed: [] };
  globalThis.browser = {
    runtime: { getBrowserInfo: async () => ({}) },
    permissions: {
      getAll: async () => ({ data_collection: [...held] }),
      request: ({ data_collection }) => {
        calls.push(["request", ...data_collection]);
        data_collection.forEach((type) => held.add(type));
        return Promise.resolve(true);
      },
      remove: async ({ data_collection }) => {
        calls.push(["remove", ...data_collection]);
        data_collection.forEach((type) => held.delete(type));
        return true;
      },
      contains: async () => true,
      onAdded: { addListener: (listener) => events.added.push(listener) },
      onRemoved: { addListener: (listener) => events.removed.push(listener) },
    },
    topSites: {
      get: async (options) => {
        calls.push(["topSites", options]);
        return [
          { url: "https://news.example.com/", title: "News" },
          {
            url: "https://mail.example.com/",
            title: "Mail",
            favicon: "data:image/png;base64,iVBORw0KGgo=",
          },
        ];
      },
    },
  };
  t.after(() => delete globalThis.browser);
  return { held, calls, events };
}

test("Firefox's permissions are the record, asked for from the click", async (t) => {
  const { storage, requests } = fresh(t, {
    ...inUse(),
    // What YDD stored is not consent in Firefox.
    dataConsent: json({ location: true }),
  });
  const api = firefox(t);
  const tab = openTab();
  const consent = await tab.load("consent.js");
  await consent.loadConsent();
  assert.equal(consent.isAllowed("location"), false);
  const app = await dashboard(tab);
  assert.equal(requests.length, 0);

  const asked = app.prompt.ensureConsent("location");
  // Before anything is awaited.
  assert.deepEqual(api.calls, [["request", "locationInfo"]]);
  assert.equal(await asked, true);
  await settle();
  assert.equal(requests.length, 1);

  app.prompt.withdrawConsent("location");
  assert.deepEqual(api.calls.at(-1), ["remove", "locationInfo"]);
  assert.equal(consent.isAllowed("location"), false);
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(answers(storage).location, false);
});

test("Firefox: access removed in the browser's settings is noticed", async (t) => {
  const { requests } = fresh(t, inUse());
  const api = firefox(t, ["locationInfo"]);
  const tab = openTab();
  const consent = await tab.load("consent.js");
  await consent.loadConsent();
  await dashboard(tab);
  assert.equal(requests.length, 1);

  api.held.delete("locationInfo");
  api.events.removed.forEach((listener) => listener({}));
  await settle();
  assert.equal(consent.isAllowed("location"), false);
  assert.equal(requests[0].signal.aborted, true);
});

test("Firefox shows visited sites with its own icons and asks no one", async (t) => {
  fresh(t);
  const api = firefox(t, ["browsingActivity"]);
  const tab = openTab();
  const consent = await tab.load("consent.js");
  await consent.loadConsent();
  const { Shortcuts, getShortcutIconSources } = await tab.load(
    "modules/shortcuts.js",
  );
  const shortcutsModule = Object.create(Shortcuts.prototype);
  Object.assign(shortcutsModule, { _topSitesCache: null, _topSitesCacheAt: 0 });
  const sites = await shortcutsModule._getTopSites();
  assert.deepEqual(api.calls.at(-1), ["topSites", { includeFavicon: true }]);
  assert.deepEqual(sites.map((site) => getShortcutIconSources(site)), [
    [],
    ["data:image/png;base64,iVBORw0KGgo="],
  ]);
});
// [tests/consent.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
