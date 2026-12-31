// Issue #27. When Firefox restores a tab it writes saved values into the hidden
// colour pickers and fires `input`, which v3.0.0 saved as an all-black custom
// theme. This module holds the guard against such events, and the offer made to
// users whose theme is already saved that way. No theme value is written until
// the user chooses, and a kept black theme can be left again at any time.

import { state } from "./state.js";
import {
  addRecoveryCopy,
  createRecoveryCopy,
  showRecoveryFailureNotice,
} from "./recovery.js";
import { BLACK_THEME_KEPT_KEY } from "./storageKeys.js";

const THEME_COLOR_VARS = [
  "--bg-primary",
  "--bg-secondary",
  "--bg-tertiary",
  "--accent-color",
  "--text-primary",
  "--text-secondary",
  "--text-placeholder",
  "--glow-color",
];

const THEME_KEYS = [
  "normalThemeId",
  "gradientModeActive",
  ...THEME_COLOR_VARS.map((cssVar) => `custom-${cssVar}`),
];

// Picker guard

// A picker value counts only if a person can have chosen it: its panel is open
// and the page has been interacted with. Activation is the sticky kind, since the
// system colour dialog can stay open longer than a transient one lasts.
export function isUserPickerInput(panelOpen) {
  return panelOpen && navigator.userActivation?.hasBeenActive !== false;
}

// <input type="color"> accepts only #rrggbb and shows anything else as black.
export function toPickerColor(value) {
  const raw = String(value || "").trim().replace(/^#/, "");
  if (![3, 4, 6, 8].includes(raw.length) || !/^[\da-f]+$/i.test(raw)) return "";
  const rgb = raw.length <= 4 ? raw.slice(0, 3) : raw.slice(0, 6);
  const expanded = rgb.length === 3
    ? rgb.split("").map((channel) => channel + channel).join("")
    : rgb;
  return `#${expanded}`.toLowerCase();
}

// Recovery offer

// Only what the bug leaves behind. A black gradient gets light text from the
// gradient UI, so it stays readable and is never treated as damage.
function isBlackCustomTheme() {
  return state.get("normalThemeId") === "custom" &&
    state.get("gradientModeActive") !== true &&
    THEME_COLOR_VARS.every((cssVar) =>
      state.get(`custom-${cssVar}`) === "#000000"
    );
}

// Null unless the stored theme is all black. In the "offer" mode the default dark
// theme is shown in its place; in the "kept" mode the black one is shown, with a
// way back that cannot be dismissed for good.
let recovery = null;

export function isThemeRecoveryPending() {
  return recovery?.mode === "offer";
}

// The colour an offer shows in place of the stored black one.
export function pendingThemeColor(cssVar) {
  return isThemeRecoveryPending()
    ? recovery.theme.colors[cssVar]
    : undefined;
}

function endRecovery() {
  recovery?.notice.remove();
  recovery?.unsubscribe();
  recovery = null;
}

// Another tab may have changed the theme since this one loaded.
function isStillBlack() {
  THEME_KEYS.forEach((key) => state.clearCache(key));
  return isBlackCustomTheme();
}

function keepThemeCopies() {
  for (const key of ["normalThemeId", ...THEME_KEYS.slice(2)]) {
    const copy = createRecoveryCopy(
      localStorage.getItem(key),
      localStorage.getItem(state.versionKey(key)),
    );
    try {
      addRecoveryCopy(key, copy);
    } catch (error) {
      console.error(`Could not keep a recovery copy of ${key}:`, error);
      showRecoveryFailureNotice(key, copy, error);
      return false;
    }
  }
  return true;
}

// Everything that saving the default theme changes, to be written as one.
function themeValues(theme) {
  return {
    gradientModeActive: false,
    normalThemeId: theme.id,
    ...Object.fromEntries(
      Object.entries(theme.colors).map((
        [cssVar, color],
      ) => [`custom-${cssVar}`, color]),
    ),
    darkMode: true,
  };
}

// The message about a failed save must be readable, so black is not left shown.
function offerAgain() {
  if (recovery.mode !== "kept") return;
  recovery.mode = "offer";
  recovery.showDefault();
  replaceNotice();
}

// Copies the black originals, then saves the default theme over them. Either all
// of it is saved or the theme is left as it was.
function replaceBlackTheme() {
  if (!recovery) return true;
  if (!isStillBlack()) {
    endRecovery();
    return true;
  }
  const { theme, useTheme } = recovery;
  if (!keepThemeCopies() || !state.setAll(themeValues(theme))) {
    offerAgain();
    return false;
  }
  endRecovery();
  useTheme();
  return true;
}

// For the colour pickers: a colour picked while the default theme is only shown
// saves that theme first. Returns false if nothing may be written.
export function useDefaultTheme() {
  return isThemeRecoveryPending() ? replaceBlackTheme() : true;
}

function keepBlackTheme() {
  if (!isThemeRecoveryPending()) return;
  if (!isStillBlack()) {
    endRecovery();
    return;
  }
  try {
    localStorage.setItem(BLACK_THEME_KEPT_KEY, "true");
  } catch (error) {
    console.warn("Could not remember the choice to keep black:", error);
  }
  recovery.mode = "kept";
  replaceNotice();
  recovery.showStored();
}

const NOTICE_TEXT = {
  offer:
    "Your saved theme is completely black, which can happen when Firefox " +
    "restores a tab. The default dark theme is shown instead, and your saved " +
    "theme is unchanged.",
  kept:
    "Your theme is completely black. You can switch to the default theme from " +
    "this notice, which appears on each new tab while the theme stays black.",
};

function createButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ydd-button ydd-button--compact settings-button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function showNotice(mode) {
  const notice = document.createElement("div");
  notice.className = "mini-settings-hint ydd-data-notice ydd-theme-notice";
  notice.setAttribute("role", "status");

  const text = document.createElement("p");
  text.textContent = NOTICE_TEXT[mode];

  const actions = document.createElement("div");
  actions.className = "ydd-notice-actions";
  actions.appendChild(createButton("Use default theme", replaceBlackTheme));
  if (mode === "offer") {
    actions.appendChild(createButton("Keep black", keepBlackTheme));
  }
  // Closing changes nothing, so the notice returns with the next new tab.
  const close = createButton("×", () => notice.remove());
  close.setAttribute("aria-label", "Close");
  close.className = "ydd-notice-close";

  notice.append(close, text, actions);
  document.body.appendChild(notice);
  window.requestAnimationFrame(() => notice.classList.add("visible"));
  return notice;
}

function replaceNotice() {
  recovery.notice.remove();
  recovery.notice = showNotice(recovery.mode);
}

// Does nothing unless the stored theme is the all-black one. `showDefault` shows
// the default theme without saving it, `useTheme` applies it once saved, and
// `showStored` shows the black one. Returns true if the default is now shown, so
// the caller must not apply the stored colours.
export function startThemeRecovery(
  { theme, showDefault, useTheme, showStored },
) {
  if (!isBlackCustomTheme()) return false;
  const mode = localStorage.getItem(BLACK_THEME_KEPT_KEY) === null
    ? "offer"
    : "kept";

  // Any other change of theme, by whatever control, makes the notice obsolete.
  const unsubscribe = state.subscribe((key) => {
    if (THEME_KEYS.includes(key) && !isBlackCustomTheme()) endRecovery();
  });
  recovery = {
    mode,
    theme,
    showDefault,
    useTheme,
    showStored,
    unsubscribe,
    notice: showNotice(mode),
  };
  if (mode !== "offer") return false;
  showDefault();
  return true;
}
// [src/themeRecovery.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
