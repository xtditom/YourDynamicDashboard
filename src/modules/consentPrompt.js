// The questions asked before anything in a consent category is sent, and the
// notice before the first voice search. consent.js holds the answers.
import { state } from "../state.js";
import {
  acceptVoiceNotice,
  CONSENT_CATEGORIES,
  CONSENT_NAMES,
  isAllowed,
  isFirefox,
  requestFromBrowser,
  saveConsent,
  usesBrowserConsent,
  voiceNoticeAccepted,
  wasAsked,
} from "../consent.js";
import { CONSENT_KEY } from "../storageKeys.js";
import {
  getBundledIcon,
  isValidCoordinate,
  showCustomModal,
} from "../utils.js";
import { canRequestIcon } from "../validators.js";
import { widgetVisibility } from "../widgetVisibility.js";

const settingsNote = (several) =>
  `Optional. Change ${several ? "these" : "this"} any time in Full Settings, ` +
  "under Privacy.";

const policyLink = (section) => ({
  text: "Privacy Policy",
  href: `privacy-policy.html#${section}`,
});

const warn = (error) => console.warn("[YDD] Data permissions:", error);

// Asks about the categories named, and resolves to whether any was allowed.
// Leaving the dialog any other way than by allowing is "Not now". `upgrade`
// words it for someone who used these before consent was asked for.
function showConsentCard(categories, { upgrade = false, extra = "" } = {}) {
  const only = categories.length === 1
    ? CONSENT_CATEGORIES[categories[0]]
    : null;
  const intro = "YDD now checks with you first. Your settings are kept, and " +
    "nothing is sent unless you allow it.";
  let message = intro;
  if (only) {
    message = upgrade ? `${intro}\n\n${only.title}: ${only.detail}` : [
      only.detail,
      extra,
    ].filter(Boolean).join("\n\n");
  }

  const settle = (chosen) => {
    const answers = Object.fromEntries(
      categories.map((name) => [name, chosen.includes(name)]),
    );
    if (!usesBrowserConsent()) {
      saveConsent(answers);
      return chosen.length > 0;
    }
    // Firefox wants the request straight from the click, so it goes first.
    const asked = chosen.length
      ? requestFromBrowser(chosen).catch((error) => {
        warn(error);
        return false;
      })
      : Promise.resolve(false);
    chosen.forEach((name) => delete answers[name]);
    saveConsent(answers);
    return asked;
  };

  // A card about several things closes if they are answered in another tab.
  const controller = new AbortController();
  const answeredElsewhere = (event) => {
    if (
      event.key === CONSENT_KEY &&
      categories.every((name) => isAllowed(name) || wasAsked(name))
    ) controller.abort();
  };
  if (upgrade) window.addEventListener("storage", answeredElsewhere);

  return showCustomModal(
    message,
    false,
    false,
    [
      // The two answers look alike, so that neither is pushed.
      {
        text: only ? "Allow" : "Allow selected",
        width: "150px",
        needsChoice: !only,
        value: ({ chosen }) => ({ allowed: settle(only ? categories : chosen) }),
      },
      { text: "Not now", value: "cancel", width: "150px" },
    ],
    false,
    {
      title: upgrade ? "Choose what to turn on" : only.title,
      choices: only ? null : categories.map((name) => ({
        id: name,
        label: CONSENT_CATEGORIES[name].title,
        detail: CONSENT_CATEGORIES[name].detail,
      })),
      note: settingsNote(!only),
      link: policyLink("your-choices"),
      signal: controller.signal,
    },
  ).then((result) => {
    window.removeEventListener?.("storage", answeredElsewhere);
    if (controller.signal.aborted) return false;
    return result?.allowed ?? settle([]);
  });
}

// Whether a category may be used, asking first if it is not allowed yet. Call it
// straight from a click or key press, before anything else is awaited: Firefox
// shows its prompt only then.
export function ensureConsent(category, { extra = "" } = {}) {
  if (isAllowed(category)) return Promise.resolve(true);
  if (!usesBrowserConsent()) return showConsentCard([category], { extra });
  return requestFromBrowser([category]).catch((error) => {
    // Not an event Firefox counts as the user's: ask again with a button.
    warn(error);
    return showConsentCard([category]);
  });
}

// Turned on by its switch in Full Settings, beside the description of what it
// sends. Call it straight from the change event.
export function allowFromSettings(category) {
  if (usesBrowserConsent()) return ensureConsent(category);
  saveConsent({ [category]: true });
  return Promise.resolve(true);
}

export function withdrawConsent(category) {
  saveConsent({ [category]: false });
}

// What the saved settings would send
const list = (key) => {
  const value = state.get(key);
  return Array.isArray(value) ? value : [];
};

function needsRemoteIcon(item) {
  return Boolean(item) && canRequestIcon(item.url) &&
    !getBundledIcon(item.url) && !item.customIcon &&
    !String(item.icon || "").startsWith("data:image/");
}

function needsWebsiteIcons() {
  if (state.get("shortcutsPosition") !== "hide") {
    const mode = state.get("shortcutsDisplayMode") || "shortcuts";
    if (mode !== "most-visited" && list("userShortcuts").some(needsRemoteIcon)) {
      return true;
    }
    // Firefox has its own icons for visited sites.
    if (mode !== "shortcuts" && !isFirefox()) return true;
  }
  return [
    "customApps",
    "customAiTools",
    "customSocialLinks",
    "customSearchEngines",
  ].some((key) => list(key).some(needsRemoteIcon));
}

const IN_USE = {
  location: () => {
    const city = state.get("yd_city");
    return widgetVisibility(state.get("widgetControl")).weather &&
      typeof city === "string" && Boolean(city.trim()) &&
      isValidCoordinate(state.get("yd_lat"), -90, 90) &&
      isValidCoordinate(state.get("yd_lon"), -180, 180);
  },
  icons: needsWebsiteIcons,
  suggestions: () => {
    const mode = state.get("searchSuggestionMode");
    return mode === "history-online" || mode === "history-local-online" ||
      (mode === "history-custom" &&
        Boolean(state.get("searchSuggestionProxyUrl")));
  },
};

export function categoriesInUse() {
  return CONSENT_NAMES.filter((name) => IN_USE[name]());
}

// One card at a time in a tab.
let openCard = null;

function open(categories, options) {
  openCard = showConsentCard(categories, options).finally(() => {
    openCard = null;
  });
  return openCard;
}

// For settings that were in use before YDD asked: one card, about only what is
// used and not yet answered. Zen mode puts it off to a later tab.
export function askAboutCategoriesInUse() {
  if (openCard) return openCard;
  if (state.get("zenMode") === true) return Promise.resolve(false);
  const pending = categoriesInUse().filter((name) =>
    !isAllowed(name) && !wasAsked(name)
  );
  return pending.length
    ? open(pending, { upgrade: true })
    : Promise.resolve(false);
}

const ICON_KEYS = new Set([
  "userShortcuts",
  "customApps",
  "customAiTools",
  "customSocialLinks",
  "customSearchEngines",
  "shortcutsDisplayMode",
]);

// The first link added here that needs an icon from outside is asked about.
export function watchForIconConsent() {
  let timer = null;
  state.subscribe((key, value, meta) => {
    if (meta?.remote || !ICON_KEYS.has(key)) return;
    clearTimeout(timer);
    // The dialog that made the change closes first.
    timer = setTimeout(() => {
      if (
        openCard || isAllowed("icons") || wasAsked("icons") ||
        !needsWebsiteIcons()
      ) return;
      void open(["icons"]);
    }, 400);
  });
}

// Voice search
export async function confirmVoiceNotice() {
  if (voiceNoticeAccepted()) return true;
  const answer = await showCustomModal(
    "Voice Search turns your words into text using your browser's own speech " +
      "service. Depending on the browser, that happens on your device or with " +
      "the browser's maker (such as Google or Microsoft). YDD doesn't record " +
      "or keep any audio.\n\nYou can hide the microphone in Full Settings.",
    false,
    false,
    [
      { text: "Continue", value: true, width: "150px" },
      { text: "Not now", value: "cancel", width: "150px" },
    ],
    false,
    { title: "Voice Search", link: policyLink("microphone") },
  );
  if (answer !== true) return false;
  acceptVoiceNotice();
  return true;
}
// [src/modules/consentPrompt.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
