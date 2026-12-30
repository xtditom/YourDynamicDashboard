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
    short: "Weather and city search: Open-Meteo, and BigDataCloud for " +
      "Detect Location.",
    detail: "YDD sends the city names you search for to Open-Meteo, and your " +
      "location rounded to about 1 km to Open-Meteo for the forecast. Detect " +
      "Location also sends it to BigDataCloud to find the city name.",
    firefoxType: "locationInfo",
  }),
  icons: Object.freeze({
    title: "Website Icons",
    short: "Icons for your links: Google's icon service, or the site itself.",
    detail: "YDD sends the host name of each of your own links (for example " +
      "example.com) to Google's icon service, or asks that site for its " +
      "icon. Without this, a letter is shown.",
    firefoxType: "browsingActivity",
  }),
  suggestions: Object.freeze({
    title: "Online Suggestions",
    short: "What you type goes to the suggestion relay, or your own.",
    detail: "Online search suggestions send only what you are currently " +
      "typing to the selected suggestion relay, which requests suggestions " +
      "from its provider. Submitted search history is not sent. Suggestions " +
      "are cached in this browser and deleted after 24 hours.",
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
