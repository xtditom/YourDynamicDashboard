// Optional consent for what YDD sends to other services, in three categories
// that are allowed and withdrawn one by one. Nothing in a category is sent
// while it is not allowed; the settings that use it are kept either way.
//
// Chrome and Edge: the user's answers, kept in this browser only and never part
// of a backup. Firefox: its own data permissions are the record, and what is
// stored here only says that the user has been asked.
import { state } from "./state.js";
import { CONSENT_KEY } from "./storageKeys.js";

export const CONSENT_CATEGORIES = Object.freeze({
  location: Object.freeze({
    title: "Location & City Search",
    // The line beside its switch in Full Settings.
    short: "For weather and city search. Uses Open-Meteo, plus BigDataCloud " +
      "for Detect Location.",
    detail: "For your weather, YDD sends the city you search for, or your " +
      "area (rounded to about 1 km), to Open-Meteo. Detect Location also " +
      "sends the area to BigDataCloud to name your city. YDD's developer " +
      "doesn't get it.",
    firefoxType: "locationInfo",
  }),
  icons: Object.freeze({
    title: "Website Icons",
    short: "For the icons on your links. Website names go to Google or the " +
      "site.",
    // Firefox has its own icons for the sites you visit most.
    detail: "For the icons on your links" +
      (isFirefox() ? "" : " and any most visited sites you show") +
      ", YDD sends just the website's name (like example.com) to Google, or " +
      "asks the website. YDD's developer doesn't get it. Without this, " +
      "you'll see letters.",
    firefoxType: "browsingActivity",
  }),
  suggestions: Object.freeze({
    title: "Online Suggestions",
    short: "Suggests searches as you type, through YDD's relay to " +
      "DuckDuckGo, or your own relay.",
    detail: "To suggest searches, YDD sends what you're typing to DuckDuckGo " +
      "through the developer's relay on Cloudflare, or to your own relay. " +
      "Your search history isn't sent. Suggestions stay in this browser for " +
      "up to 24 hours.",
    firefoxType: "searchTerms",
  }),
});

export const CONSENT_NAMES = Object.freeze(Object.keys(CONSENT_CATEGORIES));

export function isFirefox() {
  return typeof globalThis.browser?.runtime?.getBrowserInfo === "function";
}

const warn = (error) => console.warn("[YDD] Data permissions:", error);

// Firefox's granted data types. Null where YDD keeps the answers itself.
let granted = isFirefox() ? new Set() : null;
// Answers that storage refused, so that this tab still follows them.
let unsaved = {};
// Reads Firefox's permissions again. Set once they are first read.
let refresh = null;
const listeners = [];
let seen = null;

export function usesBrowserConsent() {
  return granted !== null;
}

function readRecord() {
  let record = null;
  try {
    record = JSON.parse(localStorage.getItem(CONSENT_KEY));
  } catch {
  }
  return record && typeof record === "object" && !Array.isArray(record)
    ? { ...record, ...unsaved }
    : { ...unsaved };
}

function writeRecord(answers) {
  // After a restore or reset elsewhere this tab must not save anything.
  if (state.expired()) return;
  try {
    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ ...readRecord(), ...answers }),
    );
    unsaved = {};
  } catch (error) {
    warn(error);
    unsaved = { ...unsaved, ...answers };
  }
}

export function isAllowed(category) {
  if (granted) {
    return granted.has(CONSENT_CATEGORIES[category].firefoxType);
  }
  return readRecord()[category] === true;
}

// Whether the user has answered for this category, either way.
export function wasAsked(category) {
  return typeof readRecord()[category] === "boolean";
}

// Voice search is not one of the categories: its audio goes to the browser's
// own speech service. The user is told so once, before the first use.
export function voiceNoticeAccepted() {
  return readRecord().voice === true;
}

export function acceptVoiceNotice() {
  writeRecord({ voice: true });
}

const current = () => CONSENT_NAMES.map(isAllowed);

// Tells the listeners which categories were allowed or withdrawn, here or in
// another tab or the browser's own settings.
function announce() {
  if (!seen) return;
  const now = current();
  const changed = new Set(
    CONSENT_NAMES.filter((name, index) => now[index] !== seen[index]),
  );
  seen = now;
  if (!changed.size) return;
  listeners.forEach((listener) => {
    try {
      listener(changed);
    } catch (error) {
      console.error("[YDD] A consent listener failed:", error);
    }
  });
}

export function onConsentChange(listener) {
  seen ??= current();
  listeners.push(listener);
}

// The user's answers, as { category: true or false }. Turning one off in
// Firefox also gives its permission back.
export function saveConsent(answers) {
  if (granted) {
    const types = Object.keys(answers)
      .filter((name) => answers[name] === false && isAllowed(name))
      .map((name) => CONSENT_CATEGORIES[name].firefoxType);
    if (types.length) {
      types.forEach((type) => granted.delete(type));
      globalThis.browser.permissions.remove({ data_collection: types })
        .catch(warn);
    }
  }
  writeRecord(answers);
  announce();
}

// Firefox's own prompt. Firefox allows it only while a click or key press is
// being handled, so nothing may be awaited before this is called.
export function requestFromBrowser(categories) {
  const types = categories.map((name) => CONSENT_CATEGORIES[name].firefoxType);
  return globalThis.browser.permissions.request({ data_collection: types })
    .then((allowed) => {
      if (allowed) types.forEach((type) => granted?.add(type));
      writeRecord(
        Object.fromEntries(categories.map((name) => [name, allowed])),
      );
      announce();
      return allowed;
    });
}

// Used by a reset: the permissions Firefox holds are part of what it removes.
export function revokeBrowserConsent() {
  if (!granted) return Promise.resolve();
  const types = CONSENT_NAMES.map((name) =>
    CONSENT_CATEGORIES[name].firefoxType
  );
  granted.clear();
  return globalThis.browser.permissions.remove({ data_collection: types })
    .catch(warn);
}

// Firefox has to be asked what it holds before the first request can be made.
// Null where there is nothing to wait for.
export function loadConsent() {
  if (!granted) return null;
  const api = globalThis.browser.permissions;
  refresh = async () => {
    const all = await api.getAll();
    // A Firefox without data permissions: YDD asks and keeps the answers.
    granted = Array.isArray(all?.data_collection)
      ? new Set(all.data_collection)
      : null;
    announce();
  };
  const update = () => void refresh().catch(warn);
  api.onAdded?.addListener(update);
  api.onRemoved?.addListener(update);
  return refresh().catch(warn);
}

globalThis.window?.addEventListener?.("storage", (event) => {
  if (event.key !== CONSENT_KEY && event.key !== null) return;
  unsaved = {};
  if (granted && refresh) void refresh().catch(warn);
  else announce();
});
// [src/consent.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
