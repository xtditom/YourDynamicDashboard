import { state } from "../state.js";
import { itemByRef, withoutSavedTheme } from "../items.js";
import { redrawWhenUnused, trackUserInput } from "../fields.js";
import {
  isUserPickerInput,
  pendingThemeColor,
  toPickerColor,
  useDefaultTheme,
} from "../themeRecovery.js";
import { syncFontSelect } from "./fontLoader.js";
import {
  bindTabKeys,
  chooseGeocodingResult,
  createHoverPauseTimer,
  fetchJson,
  GEOCODING_TIMEOUT_MS,
  getGeocodingResults,
  createLetterIcon,
  getIconUrl,
  makeKeyboardInteractive,
  playNotificationSound,
  showCustomModal,
  syncTabStops,
} from "../utils.js";
import {
  CONFIG,
  DEFAULT_KEY_MAP,
  FONT_OPTIONS,
  NEWS_CARD_COUNTS,
  NEWS_CATEGORIES,
  NEWS_HEADLINE_OPACITIES,
  NEWS_PROVIDERS,
  NEWS_REFRESH_INTERVALS,
} from "../config.js";
import {
  countRecoveryCopies,
  deleteRecoveryData,
  downloadRecovery,
} from "../recovery.js";
import {
  encodeShortcutIcon,
  loadShortcutIcon,
  UNSUPPORTED_LINK_NOTE,
} from "./shortcuts.js";
import { openListModal } from "./listModal.js";
import { QUOTE_LIST } from "./quotes.js";
import { WORLD_CLOCK_LIST } from "./worldClocks.js";
import {
  getBindableKey,
  isNavigableUrl,
  MAX_SHORTCUTS,
  MIN_SHORTCUTS,
  validateImageBlob,
} from "../validators.js";
import {
  dismissSearchSuggestionBadge,
  requestSearchSuggestionConsent,
  syncSuggestionModeSelect,
  validateCustomSuggestionRelay,
} from "./suggestions.js";
import { createSegmented, setBusy } from "../controls.js";
import { openModalLayer } from "../modalLayers.js";
import { dimChoice } from "../wallpaperDim.js";

// Modal configuration
const KEY_LABELS = Object.freeze({
  todo: "Toggle To-Do",
  ai: "Toggle AI Tools",
  apps: "Toggle Google Apps",
  settings: "Toggle Full Settings",
  miniSettings: "Toggle Mini Settings",
  search: "Focus On Search",
  clock: "Toggle Clock Mode",
  date: "Toggle Date",
  autoTheme: "Toggle Auto Theme",
  tempDisplay: "Toggle Temp Display",
  hideGreetings: "Toggle Greetings",
  showEditableText: "Toggle Editable Text",
  numKeys: "Keys for Shortcuts",
  zen: "Key for Zen Mode",
  voice: "Key for Voice Search",
});

// Safe SVG builders
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function createSvgNode(tagName, attributes = {}, children = []) {
  const node = document.createElementNS(SVG_NAMESPACE, tagName);
  Object.entries(attributes).forEach(([name, value]) => {
    node.setAttribute(name, value);
  });
  children.forEach((child) => node.appendChild(child));
  return node;
}

function createSvgIcon(attributes, children = []) {
  return createSvgNode(
    "svg",
    { xmlns: SVG_NAMESPACE, ...attributes },
    children,
  );
}

const FEATURE_BADGES = Object.freeze({
  new: Object.freeze({
    viewBox: "0 0 78 36",
    ariaLabel: "New",
    text: "NEW",
    textX: "39",
    pathWidth: "58",
    fontSize: "14",
    letterSpacing: "1",
  }),
  updated: Object.freeze({
    viewBox: "0 0 108 36",
    ariaLabel: "Updated",
    text: "UPDATED",
    textX: "54",
    pathWidth: "88",
    fontSize: "13",
    letterSpacing: "1.1",
  }),
});

function createFeatureBadge(type) {
  const badge = FEATURE_BADGES[type];
  if (!badge) return null;

  return createSvgIcon(
    {
      viewBox: badge.viewBox,
      role: "img",
      "aria-label": badge.ariaLabel,
    },
    [
      createSvgNode("title", {}, [document.createTextNode(badge.ariaLabel)]),
      createSvgNode("path", {
        d: `M10 3h${badge.pathWidth}l7 7v16l-7 7H10l-7-7V10z`,
        fill: "#ffe05b",
        stroke: "#141414",
        "stroke-width": "2.5",
        "stroke-linejoin": "round",
      }),
      createSvgNode("path", {
        d: `M13 8h${type === "new" ? "11" : "12"}`,
        stroke: "#ffffff",
        "stroke-width": "2",
        "stroke-linecap": "round",
        opacity: ".9",
      }),
      createSvgNode("text", {
        x: badge.textX,
        y: "24",
        fill: "#141414",
        "font-family": "Arial, sans-serif",
        "font-size": badge.fontSize,
        "font-weight": "800",
        "letter-spacing": badge.letterSpacing,
        "text-anchor": "middle",
      }, [document.createTextNode(badge.text)]),
    ],
  );
}

function createMiniSettingsIcon() {
  return createSvgIcon(
    {
      width: "24",
      height: "24",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    [
      createSvgNode("polyline", { points: "4 14 10 14 10 20" }),
      createSvgNode("polyline", { points: "20 10 14 10 14 4" }),
      createSvgNode("line", { x1: "14", y1: "10", x2: "21", y2: "3" }),
      createSvgNode("line", { x1: "3", y1: "21", x2: "10", y2: "14" }),
    ],
  );
}

function createLocationIcon() {
  return createSvgIcon({ width: "18", height: "18" }, [
    createSvgNode("g", { fill: "none", "fill-rule": "evenodd" }, [
      createSvgNode("path", { d: "M18 0v18H0V0z" }),
      createSvgNode("path", {
        fill: "currentColor",
        "fill-rule": "nonzero",
        d: "M5.04 12.48a.75.75 0 0 1 .42 1.44c-.375.11-.645.225-.818.33.178.107.46.227.852.339C6.36 14.836 7.6 15 9 15s2.64-.164 3.506-.411c.392-.112.674-.232.852-.339-.173-.105-.443-.22-.818-.33a.75.75 0 0 1 .42-1.44c.501.146.96.334 1.313.575.326.224.727.615.727 1.195 0 .587-.411.98-.743 1.205-.358.241-.827.43-1.34.576C11.884 16.327 10.5 16.5 9 16.5s-2.885-.173-3.918-.469c-.512-.146-.981-.335-1.34-.576C3.332 15.23 2.92 14.836 2.92 14.25c0-.58.401-.971.727-1.195.353-.241.812-.428 1.313-.575M9 1.5a5.625 5.625 0 0 1 5.625 5.625c0 1.926-1.05 3.492-2.137 4.605A12.3 12.3 0 0 1 11.098 12.94c-.446.335-1.464.962-1.464.962a1.283 1.283 0 0 1-1.268 0s-1.018-.627-1.464-.962a12.217 12.217 0 0 1-1.39-1.21C4.425 10.617 3.375 9.051 3.375 7.125A5.625 5.625 0 0 1 9 1.5m0 4.125a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3",
      }),
    ]),
  ]);
}

function createUpdatesIcon() {
  return createSvgIcon(
    {
      stroke: "currentColor",
      fill: "currentColor",
      height: "24",
      width: "24",
      viewBox: "0 0 24 24",
    },
    [
      createSvgNode("path", {
        d: "M21,10.12H14.22L16.96,7.3C14.23,4.6 9.81,4.5 7.08,7.2C4.35,9.91 4.35,14.28 7.08,17C9.81,19.7 14.23,19.7 16.96,17C18.32,15.65 19,14.08 19,12.1H21C21,14.08 20.12,16.65 18.36,18.39C14.85,21.87 9.15,21.87 5.64,18.39C2.14,14.92 2.11,9.28 5.62,5.81C9.13,2.34 14.76,2.34 18.27,5.81L21,3V10.12M12.5,8V12.25L16,14.33L15.28,15.54L11,13V8H12.5Z",
      }),
    ],
  );
}

function createGithubIcon() {
  return createSvgIcon(
    {
      width: "20",
      height: "20",
      viewBox: "0 0 24 24",
      fill: "currentColor",
    },
    [
      createSvgNode("path", {
        d: "M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z",
      }),
    ],
  );
}

function createPrivacyIcon() {
  return createSvgIcon(
    {
      width: "24",
      height: "24",
      viewBox: "0 0 24 24",
      fill: "none",
    },
    [
      createSvgNode("path", {
        d: "M20.25 5C17.5866 5 14.992 4.05652 12.45 2.15C12.1833 1.95 11.8167 1.95 11.55 2.15C9.00797 4.05652 6.41341 5 3.75 5C3.33579 5 3 5.33579 3 5.75V11C3 16.0012 5.95756 19.6757 11.7251 21.9478C11.9018 22.0174 12.0982 22.0174 12.2749 21.9478C18.0424 19.6757 21 16.0012 21 11V5.75C21 5.33579 20.6642 5 20.25 5ZM16.7568 9.30287L10.7568 14.8029C10.4608 15.0742 10.0036 15.0643 9.71967 14.7803L7.21967 12.2803C6.92678 11.9874 6.92678 11.5126 7.21967 11.2197C7.51256 10.9268 7.98744 10.9268 8.28033 11.2197L10.2726 13.2119L15.7432 8.19714C16.0485 7.91724 16.523 7.93787 16.8029 8.24321C17.0828 8.54855 17.0621 9.02297 16.7568 9.30287Z",
        fill: "currentColor",
      }),
    ],
  );
}

function createResetIcon() {
  return createSvgIcon(
    {
      width: "16",
      height: "16",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    [
      createSvgNode("path", {
        d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",
      }),
      createSvgNode("path", { d: "M3 3v5h5" }),
    ],
  );
}

function createEditIcon() {
  return createSvgIcon(
    {
      width: "16",
      height: "16",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    [
      createSvgNode("path", {
        d: "M4 20h4L19.5 8.5a2.121 2.121 0 0 0-3-3L4 17v3Z",
      }),
      createSvgNode("path", { d: "m14.5 5.5 4 4" }),
    ],
  );
}

function createDeleteIcon() {
  return createSvgIcon(
    {
      width: "16",
      height: "16",
      viewBox: "0 0 24 24",
      fill: "none",
    },
    [
      createSvgNode("path", {
        d: "M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9",
        fill: "#EF4444",
      }),
      createSvgNode("path", {
        d: "M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9H20Z",
        stroke: "#EF4444",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
      createSvgNode("path", {
        d: "M21 6H15.375M3 6H8.625M8.625 6V4C8.625 2.89543 9.52043 2 10.625 2H13.375C14.4796 2 15.375 2.89543 15.375 4V6M8.625 6H15.375",
        stroke: "#EF4444",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ],
  );
}

function createNewsCheckmark() {
  return createSvgIcon(
    {
      class: "fs-news-choice-check",
      viewBox: "0 0 20 20",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      createSvgNode("path", {
        class: "fs-news-choice-check-mark",
        d: "M3.5 10.5 8 15 16.5 5.5",
      }),
    ],
  );
}

const FULL_NORMAL_THEME_ORDER = Object.freeze([
  "default-light",
  "theme-3",
  "theme-5",
  "theme-4",
  "theme-8",
  "default-dark",
  "theme-1",
  "theme-2",
  "theme-6",
  "theme-7",
]);

const FULL_GRADIENT_THEME_ORDER = Object.freeze([
  "electric-sky",
  "cotton-candy",
  "glacier",
  "bio-lime",
  "dawn-bloom",
  "grey",
  "royal",
  "deep-space",
  "ember",
  "forest",
]);

const DARK_THEME_ID = "default-dark";
const DARK_THEME_BUTTON_SELECTOR =
  `.theme-preset-button[data-theme-preset-id="${DARK_THEME_ID}"]` +
  '[data-theme-preset-kind="normal"]';
const DARK_SIGNAL_HINT_DELAY = 500;
const DARK_SIGNAL_HINT_DURATION = 7000;
const DARK_SIGNAL_HINT_MAX_COUNT = 3;

// Dark theme gesture
class DarkSignalThemeGesture {
  constructor() {
    this.hintDelayTimer = null;
    this.notice = null;
    this.noticeTimer = null;

    this.onClick = (event) => this.handleClick(event);
    this.onDoubleClick = (event) => this.handleDoubleClick(event);
    document.addEventListener("click", this.onClick);
    document.addEventListener("dblclick", this.onDoubleClick);
  }

  getDarkThemeButton(event) {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    return target.closest(DARK_THEME_BUTTON_SELECTOR);
  }

  handleClick(event) {
    if (!this.getDarkThemeButton(event)) return;
    if (state.get("darkSignalBackgroundEverActivated") === true) return;

    this.cancelHintDelay();
    this.hintDelayTimer = window.setTimeout(() => {
      this.hintDelayTimer = null;
      this.showHint();
    }, DARK_SIGNAL_HINT_DELAY);
  }

  handleDoubleClick(event) {
    if (!this.getDarkThemeButton(event)) return;

    this.cancelHintDelay();

    window.setTimeout(() => this.activateSignalBackground(), 0);
  }

  canActivateSignalBackground() {
    return Boolean(
      state.get("normalThemeId") === DARK_THEME_ID &&
        state.get("gradientModeActive") !== true &&
        !document.body.classList.contains("has-custom-bg") &&
        !document.body.classList.contains("gradient-mode-active"),
    );
  }

  activateSignalBackground() {
    window.__settingsManagerInstance?.refreshAppearance?.();
    if (!this.canActivateSignalBackground()) return;
    if (!state.set("darkSignalBackgroundActive", true)) return;

    state.set("darkSignalBackgroundEverActivated", true);
    this.cancelHintDelay();
    this.hideHint();
  }

  cancelHintDelay() {
    if (this.hintDelayTimer === null) return;
    window.clearTimeout(this.hintDelayTimer);
    this.hintDelayTimer = null;
  }

  showHint() {
    if (state.get("darkSignalBackgroundEverActivated") === true) return;

    const shownCount = Math.max(
      0,
      Number(state.get("darkSignalBackgroundHintCount")) || 0,
    );
    if (shownCount >= DARK_SIGNAL_HINT_MAX_COUNT) return;
    if (!state.set("darkSignalBackgroundHintCount", shownCount + 1)) return;

    this.hideHint();

    const notice = document.createElement("div");
    notice.className = "mini-settings-hint dark-signal-background-hint";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    notice.textContent =
      "Double-click the Dark theme to turn on its dynamic signal background.";

    const timerBar = document.createElement("div");
    timerBar.className = "zen-notice-timer";
    timerBar.setAttribute("aria-hidden", "true");
    notice.style.setProperty(
      "--zen-notice-duration",
      `${DARK_SIGNAL_HINT_DURATION}ms`,
    );
    notice.appendChild(timerBar);
    document.body.appendChild(notice);
    this.notice = notice;

    playNotificationSound();
    window.requestAnimationFrame(() => notice.classList.add("visible"));
    this.noticeTimer = createHoverPauseTimer(
      notice,
      DARK_SIGNAL_HINT_DURATION,
      () => this.expireHint(notice),
      ".zen-notice-timer",
    );
  }

  expireHint(notice) {
    if (this.notice === notice) {
      this.notice = null;
      this.noticeTimer = null;
    }
    notice.classList.remove("visible");
    window.setTimeout(() => notice.remove(), 300);
  }

  hideHint() {
    this.noticeTimer?.cancel?.();
    this.noticeTimer = null;

    const notice = this.notice;
    this.notice = null;
    if (!notice) return;

    notice.classList.remove("visible");
    window.setTimeout(() => notice.remove(), 300);
  }
}

export { DarkSignalThemeGesture };

// Full settings modal
export class FullSettingsModal {
  constructor() {
    this.overlay = null;
    this.modal = null;
    this.isOpen = false;

    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.modalStartX = 0;
    this.modalStartY = 0;
    this.offsetX = 0;
    this.offsetY = 0;

    this.els = {};
    this._activeKeyCleanup = null;
    this._childDialog = null;
    this._locationRequestId = 0;
    this._locationController = null;
    this._generateThemeCooldown = false;
    this._searchSuggestionProxyDirty = false;
    this._searchSuggestionRelayValidationPending = false;
    this._searchSuggestionValidationId = 0;
    this._newsDraftDirty = false;
    this._newsDisplayDraftDirty = false;
    this._newsRefreshBusy = false;
    window.__fullSettingsModalInstance = this;

    this._onMouseMove = this._handleDragMove.bind(this);
    this._onMouseUp = this._handleDragEnd.bind(this);

    this.build();
    this.bindCoreEvents();
    this.subscribeState();
  }

  // DOM helpers
  _el(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);
    // Firefox then keeps no value of these with the tab (#27).
    if (["input", "select", "textarea"].includes(tag)) {
      el.setAttribute("autocomplete", "off");
    }
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === "className") el.className = v;
      else if (k === "textContent") el.textContent = v;
      else if (k.startsWith("on")) {
        el.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === "style" && typeof v === "object") {
        Object.assign(el.style, v);
      } else el.setAttribute(k, v);
    });
    children.forEach((c) => {
      if (typeof c === "string") el.appendChild(document.createTextNode(c));
      else if (c) el.appendChild(c);
    });
    return el;
  }

  _newSticker(className = "fs-new-sticker") {
    return this._el("span", { className }, [createFeatureBadge("new")]);
  }

  _dismissNewsBadge() {
    if (state.get("newsBadgeDismissed") !== true) {
      state.set("newsBadgeDismissed", true);
    }
    this.els.fsNewsNewSticker?.setAttribute("hidden", "");
  }

  _row(label, desc, control) {
    const row = this._el("div", { className: "setting-row" });
    const labelDiv = this._el("div", { className: "label" });
    labelDiv.appendChild(
      typeof label === "string"
        ? this._el("span", { textContent: label })
        : label,
    );
    if (desc) labelDiv.appendChild(this._el("small", { textContent: desc }));
    const labelledControl = control?.id
      ? control
      : control?.querySelector?.("[id]");
    const controlId = labelledControl?.id;
    if (controlId) {
      labelDiv.id = `${controlId}-label`;
      labelledControl.setAttribute("aria-labelledby", labelDiv.id);
    }
    row.appendChild(labelDiv);
    if (control) row.appendChild(control);
    return row;
  }

  _toggle(id, className = "ydd-switch") {
    const label = this._el("label", { className });
    const input = this._el("input", { type: "checkbox", id });
    const slider = this._el("span", { className: "slider" });
    label.appendChild(input);
    label.appendChild(slider);
    return { wrapper: label, input };
  }

  _section(title, children = []) {
    const sec = this._el("div", { className: "fs-section" });
    const heading = this._el("h3", { className: "fs-section-title" });
    if (typeof title === "string") heading.textContent = title;
    else if (title) heading.appendChild(title);
    sec.appendChild(heading);
    children.forEach((c) => {
      if (c) sec.appendChild(c);
    });
    return sec;
  }

  _divider() {
    return this._el("div", { className: "settings-divider" });
  }

  _dropdown(id, options) {
    const sel = this._el("select", { id, className: "ydd-select" });
    options.forEach(([val, text]) => {
      sel.appendChild(this._el("option", { value: val, textContent: text }));
    });
    return sel;
  }

  // Modal structure
  build() {
    this.overlay = this._el("div", {
      id: "full-settings-overlay",
      className: "hidden",
      "aria-hidden": "true",
      role: "presentation",
    });

    this.modal = this._el("div", {
      id: "full-settings-modal",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "full-settings-title",
      tabindex: "-1",
    });

    const titlebar = this._el("div", { className: "fs-titlebar" });
    const miniBtn = this._el("button", {
      id: "open-mini-settings-btn",
      className: "fs-nav-btn",
      title: "Switch to Mini Settings",
    }, [createMiniSettingsIcon()]);
    this.els.miniBtn = miniBtn;

    const titleH2 = this._el("h2", { id: "full-settings-title" }, [
      this._el("span", { className: "fs-title-icon", textContent: "⚙" }),
      document.createTextNode("Full Settings"),
    ]);
    const closeBtn = this._el("button", {
      className: "fs-close-btn",
      textContent: "×",
      title: "Close",
    });
    this.els.closeBtn = closeBtn;
    titlebar.append(miniBtn, titleH2, closeBtn);
    this.els.titlebar = titlebar;

    const tabs = this._el("div", {
      className: "fs-tabs",
      role: "tablist",
      "aria-label": "Settings sections",
    });
    const tabDefs = [
      { id: "fs-tab-general", label: "General" },
      { id: "fs-tab-appearance", label: "Appearance" },
      { id: "fs-tab-news", label: "News" },
      { id: "fs-tab-shortcuts", label: "Shortcuts" },
      { id: "fs-tab-data", label: "Extras" },
    ];
    this.els.tabBtns = [];
    tabDefs.forEach((def, i) => {
      const btn = this._el("button", {
        className: `fs-tab-btn ${i === 0 ? "active" : ""}`,
        textContent: def.label,
        id: `${def.id}-button`,
        "data-tab": def.id,
        role: "tab",
        "aria-selected": i === 0 ? "true" : "false",
        "aria-controls": def.id,
      });
      this.els.tabBtns.push(btn);
      tabs.appendChild(btn);
    });

    const content = this._el("div", { className: "fs-content" });
    this.els.panes = [];

    const generalPane = this.buildGeneralPane();
    const newsPane = this.buildNewsPane();
    const appearancePane = this.buildAppearancePane();
    const shortcutsPane = this.buildShortcutsPane();
    const dataPane = this.buildDataPane();

    [generalPane, appearancePane, newsPane, shortcutsPane, dataPane].forEach(
      (pane, i) => {
        pane.id = tabDefs[i].id;
        pane.classList.add("fs-pane");
        pane.setAttribute("role", "tabpanel");
        pane.setAttribute("aria-labelledby", `${tabDefs[i].id}-button`);
        if (i === 0) pane.classList.add("active");
        this.els.panes.push(pane);
        content.appendChild(pane);
      },
    );

    const yearSpan = this._el("span", {
      className: "fs-copyright-year",
      textContent: "2025",
    });
    const footer = this._el("div", { className: "fs-footer" }, [
      this._el("p", {}, [
        document.createTextNode("© Ditom Baroi Antu "),
        yearSpan,
      ]),
      this._el("p", {}, [
        this._el("strong", { textContent: "YourDynamicDashboard" }),
        document.createTextNode(" V3.0.0"),
      ]),
    ]);
    const year = new Date().getFullYear();
    if (year > 2025) yearSpan.textContent = `2025 - ${year}`;
    this.els.footer = footer;

    this.modal.append(titlebar, tabs, content, footer);
    this.overlay.appendChild(this.modal);
    document.body.appendChild(this.overlay);
    this.overlay.inert = true;
  }

  // General settings
  buildGeneralPane() {
    const pane = this._el("div");

    const clockChoice = createSegmented("fs-clock-type", [
      ["digital", "Digital"],
      ["analog", "Analog"],
    ]);
    const formatChoice = createSegmented("fs-clock-format", [
      ["12", "12-hour"],
      ["24", "24-hour"],
    ]);
    const secondsToggle = this._toggle("fs-hide-seconds-toggle");
    const dateToggle = this._toggle("fs-date-toggle");
    const greetToggle = this._toggle("fs-hide-greetings-toggle");
    const editableToggle = this._toggle("fs-editable-text-toggle");
    const disableAnimationsToggle = this._toggle("fs-disable-animations-toggle");

    this.els.fsClockType = clockChoice;
    this.els.fsClockFormat = formatChoice;
    this.els.fsHideSeconds = secondsToggle.input;
    this.els.fsDateToggle = dateToggle.input;
    this.els.fsHideGreetings = greetToggle.input;
    this.els.fsEditableText = editableToggle.input;
    this.els.fsDisableAnimations = disableAnimationsToggle.input;

    const widgetSelect = this._dropdown("fs-widget-control", [
      ["all", "All Visible"],
      ["search-only", "Search Only"],
      ["weather-only", "Weather Only"],
      ["quote-only", "Quote Only"],
      ["search-weather", "Search & Weather"],
      ["search-quote", "Search & Quote"],
      ["weather-quote", "Weather & Quote"],
      ["nothing", "Nothing"],
    ]);
    this.els.fsWidgetControl = widgetSelect;

    const formatRow = this._row(
      "Clock Format",
      "Hours shown by the clock.",
      formatChoice,
    );
    this.els.fsClockFormatRow = formatRow;

    const disableAnimationsRow = this._row(
      "Reduce Motion",
      "Reduces motion and respects your system preference.",
      disableAnimationsToggle.wrapper,
    );
    const disableAnimationsLabel = disableAnimationsRow.querySelector(
      ".label > span",
    );
    if (disableAnimationsLabel) {
      disableAnimationsLabel.classList.add("fs-disable-animations-label");
      if ((Number(state.get("disableAnimationsToggleCount")) || 0) < 1) {
        const newSticker = this._el("span", { className: "fs-new-sticker" }, [
          createFeatureBadge("new"),
        ]);
        disableAnimationsLabel.appendChild(newSticker);
        this.els.fsDisableAnimationsNewSticker = newSticker;
      }
    }

    const clocksButton = this._el("button", {
      type: "button",
      className: "ydd-button fs-manage-button fs-manage-clocks",
      "aria-haspopup": "dialog",
      textContent: "Manage Clocks",
    });
    this.els.fsManageClocks = clocksButton;
    const clocksRow = this._row("World Clocks", " ", clocksButton);
    this.els.fsClockCount = clocksRow.querySelector("small");

    pane.appendChild(
      this._section("Clock & Display", [
        this._row("Clock Style", "Digital or analog clock.", clockChoice),
        formatRow,
        this._row(
          "Hide Seconds",
          "Hide the seconds on the clock.",
          secondsToggle.wrapper,
        ),
        this._row(
          "Day & Date",
          "Display the day and date.",
          dateToggle.wrapper,
        ),
        clocksRow,
        this._row(
          "Hide Greetings",
          "Hide the greeting message.",
          greetToggle.wrapper,
        ),
        this._row(
          "Hide Editable Text",
          "Hide custom text under greeting.",
          editableToggle.wrapper,
        ),
        disableAnimationsRow,
        this._row("Widget Control", "Control widget visibility.", widgetSelect),
      ]),
    );

    const locInput = this._el("input", {
      type: "text",
      id: "fs-location-input",
      className: "ydd-field",
      placeholder: "Enter city name...",
      "aria-label": "Weather location",
    });
    const locSave = this._el("button", {
      type: "button",
      className: "ydd-button fs-location-save",
      textContent: "Save",
    });
    const locGps = this._el("button", {
      type: "button",
      className: "ydd-button",
      title: "Detect My Location",
      "aria-label": "Detect My Location",
    }, [createLocationIcon()]);

    this.els.fsLocInput = locInput;
    this.els.fsLocSave = locSave;
    this.els.fsLocGps = locGps;

    const locRow = this._el("div", { className: "api-key-section" });
    const weatherLocationLabel = this._el("span", {
      className: "fs-weather-location-label",
    }, [this._el("span", { textContent: "Weather Location" })]);
    this.els.fsWeatherLocationUpdatedSticker = null;
    if ((Number(state.get("weatherLocationSaveCount")) || 0) < 1) {
      const updatedSticker = this._el(
        "span",
        { className: "fs-updated-sticker" },
        [createFeatureBadge("updated")],
      );
      weatherLocationLabel.appendChild(updatedSticker);
      this.els.fsWeatherLocationUpdatedSticker = updatedSticker;
    }
    locRow.appendChild(
      this._el("div", { className: "label" }, [weatherLocationLabel]),
    );
    const locWrapper = this._el("div", { className: "ydd-field-group" });
    locWrapper.append(locInput, locSave, locGps);
    locRow.appendChild(locWrapper);

    const tempUnit = createSegmented("fs-temp-unit", [
      ["metric", "\u00b0C"],
      ["imperial", "\u00b0F"],
    ]);
    const tempDisplay = createSegmented("fs-temp-display", [
      ["true", "Min\u2013Max"],
      ["false", "Feels like"],
    ]);
    this.els.fsTempUnit = tempUnit;
    this.els.fsTempDisplay = tempDisplay;

    const tempUnitRow = this._row(
      "Temperature Unit",
      "Unit for temperatures.",
      tempUnit,
    );
    const tempDisplayRow = this._row(
      "Temperature Display",
      "Shown under the temperature.",
      tempDisplay,
    );
    this.els.fsTempUnitRow = tempUnitRow;
    this.els.fsTempDisplayRow = tempDisplayRow;

    pane.appendChild(
      this._section("Weather", [
        locRow,
        tempUnitRow,
        tempDisplayRow,
      ]),
    );

    const suggestionModeSelect = this._dropdown("fs-search-suggestion-mode", [
      ["history-only", "History Only"],
      ["history-online", "History + Online"],
      ["history-custom", "History + Custom"],
    ]);
    this.els.fsSearchSuggestionMode = suggestionModeSelect;
    suggestionModeSelect.addEventListener(
      "focus",
      () => syncSuggestionModeSelect(suggestionModeSelect, true),
    );
    suggestionModeSelect.addEventListener(
      "blur",
      () => syncSuggestionModeSelect(suggestionModeSelect),
    );
    const searchLabel = this._el("span", {
      textContent: "Dynamic Search Suggestions",
    });
    const searchSectionTitle = this._el("span", {
      className: "fs-search-section-title",
    });
    const searchSectionBadge = this._newSticker();
    searchSectionBadge.hidden =
      state.get("searchSuggestionBadgeDismissed") === true;
    this.els.fsSearchSuggestionNewSticker = searchSectionBadge;
    searchSectionTitle.append(
      this._el("span", { textContent: "Search Suggestions" }),
      searchSectionBadge,
    );
    const proxyInput = this._el("input", {
      // Firefox refills a form field by its id when it restores a tab, and an
      // old address put back here would be saved over the current one.
      id: "fs-suggestion-relay-url",
      autocomplete: "off",
      className: "ydd-field",
      type: "url",
      placeholder:
        "https://ydd-search-suggestions.yddbyxtditom.workers.dev/suggest",
    });
    const proxyControl = this._el("div", {
      className: "fs-suggestion-proxy-control",
    });
    proxyControl.append(proxyInput);
    this.els.fsSearchSuggestionProxy = proxyInput;
    const proxyRow = this._row(
      "Custom Suggestion Relay",
      "Optional HTTPS endpoint accepting ?q= and returning a suggestions array.",
      proxyControl,
    );
    this.els.fsSearchSuggestionProxyRow = proxyRow;
    pane.appendChild(this._section(searchSectionTitle, [
      this._row(
        searchLabel,
        "Choose local history only or add online autocomplete.",
        suggestionModeSelect,
      ),
      proxyRow,
    ]));

    pane.appendChild(this._buildQuotesSection());

    return pane;
  }

  // Quote settings
  _buildQuotesSection() {
    const sourceChoice = createSegmented("fs-quote-source", [
      ["builtin", "Built-in"],
      ["mine", "Mine"],
      ["both", "Both"],
    ]);
    this.els.fsQuoteSource = sourceChoice;
    const manageButton = this._el("button", {
      type: "button",
      className: "ydd-button fs-manage-button fs-manage-quotes",
      "aria-haspopup": "dialog",
      textContent: "Manage Quotes",
    });
    this.els.fsManageQuotes = manageButton;
    const countRow = this._row("My Quotes", " ", manageButton);
    this.els.fsQuoteCount = countRow.querySelector("small");
    const fallbackNote = this._el("div", {
      className: "settings-note",
      role: "status",
      textContent: "You have no quotes yet, so the built-in ones are shown.",
    });
    this.els.fsQuoteFallback = fallbackNote;
    return this._section("Quotes", [
      this._row(
        "Quote Source",
        "Choose which quotes the card shows.",
        sourceChoice,
      ),
      countRow,
      fallbackNote,
    ]);
  }

  _syncQuoteSettings() {
    const source = state.get("quoteSource");
    const count = state.get("customQuotes").length;
    this.els.fsQuoteSource.value = source;
    this.els.fsQuoteCount.textContent = `${count} of ${QUOTE_LIST.max} saved`;
    this.els.fsQuoteFallback.hidden = source !== "mine" || count > 0;
  }

  _syncWorldClockSettings() {
    const count = state.get("worldClocks").length;
    this.els.fsClockCount.textContent =
      `${count} of ${WORLD_CLOCK_LIST.max} added`;
  }

  // A dialog over the full settings. These stay as they are behind it, so
  // closing it returns to the same place in them, on the button that opened it.
  _openListManager(list, button) {
    if (this._childDialog) return;
    this.overlay.inert = true;
    this._childDialog = openListModal({
      ...list,
      editIcon: createEditIcon,
      deleteIcon: createDeleteIcon,
      onClose: () => {
        this._childDialog = null;
        if (!this.isOpen) return;
        this.overlay.inert = false;
        button.focus({ preventScroll: true });
      },
    });
  }

  // Appearance settings
  buildAppearancePane() {
    const pane = this._el("div");

    const darkToggle = this._toggle("fs-dark-mode-toggle");
    const autoToggle = this._toggle("fs-auto-theme-toggle");
    const glowToggle = this._toggle("fs-glow-toggle");
    const glassToggle = this._toggle("fs-glassmorphism-toggle");
    this.els.fsDark = darkToggle.input;
    this.els.fsAutoTheme = autoToggle.input;
    this.els.fsGlow = glowToggle.input;
    this.els.fsGlass = glassToggle.input;

    const darkRow = this._row(
      "Dark Mode",
      "Toggle this theme's dark or light appearance.",
      darkToggle.wrapper,
    );
    const darkModeLabel = darkRow.querySelector(".label > span");
    this.els.fsDarkUpdatedSticker = null;
    if (darkModeLabel) {
      darkModeLabel.classList.add("fs-dark-mode-label");
      if ((Number(state.get("darkModeToggleUseCount")) || 0) < 1) {
        const updatedSticker = this._el(
          "span",
          { className: "fs-updated-sticker" },
          [createFeatureBadge("updated")],
        );
        darkModeLabel.appendChild(updatedSticker);
        this.els.fsDarkUpdatedSticker = updatedSticker;
      }
    }
    this.els.fsDarkRow = darkRow;

    const autoThemeRow = this._row(
      "Auto Theme",
      "Randomize theme on every new tab.",
      autoToggle.wrapper,
    );
    const glowRow = this._row(
      "Glow Effect",
      "Toggle clock glow & pulsing.",
      glowToggle.wrapper,
    );
    const glassSticker = this._newSticker();
    glassSticker.hidden =
      (Number(state.get("glassmorphismUseCount")) || 0) >= 1;
    this.els.fsGlassNewSticker = glassSticker;
    const glassLabel = this._el("span", { className: "fs-feature-label" }, [
      this._el("span", { textContent: "Glassmorphism effect" }),
      glassSticker,
    ]);
    const glassRow = this._row(
      glassLabel,
      "Add a transparent glass effect to dashboard surfaces.",
      glassToggle.wrapper,
    );
    const fontSelect = this._dropdown(
      "fs-font-family-select",
      FONT_OPTIONS.map((font) => [font.id, font.label]),
    );
    fontSelect.setAttribute("aria-label", "Choose dashboard font");
    this.els.fsFontFamily = fontSelect;
    const fontSticker = this._newSticker();
    fontSticker.hidden = (Number(state.get("fontFamilyUseCount")) || 0) >= 1;
    this.els.fsFontFamilyNewSticker = fontSticker;
    const fontLabel = this._el("span", { className: "fs-feature-label" }, [
      this._el("span", { textContent: "Font Style" }),
      fontSticker,
    ]);
    const fontRow = this._row(
      fontLabel,
      "Choose the dashboard font.",
      fontSelect,
    );
    this.els.fsFontFamilyRow = fontRow;
    this.els.fsAutoThemeRow = autoThemeRow;
    this.els.fsGlowRow = glowRow;
    this.els.fsGlassRow = glassRow;

    pane.appendChild(
      this._section("Theme", [
        darkRow,
        autoThemeRow,
        glowRow,
        glassRow,
        fontRow,
      ]),
    );

    const uploadBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
      id: "fs-upload-bg",
      textContent: "Upload",
    });
    const bgFileInput = this._el("input", {
      type: "file",
      accept: "image/*",
      className: "hidden",
      id: "fs-bg-file-input",
    });
    const removeBtn = this._el("button", {
      type: "button",
      className: "ydd-button ydd-button--danger-hover hidden",
      id: "fs-remove-bg",
      textContent: "Remove",
    });
    this.els.fsUploadBg = uploadBtn;
    this.els.fsBgInput = bgFileInput;
    this.els.fsRemoveBg = removeBtn;

    const bgControls = this._el("div", { className: "background-controls" });
    // Upload keeps its place when Remove appears.
    bgControls.append(removeBtn, bgFileInput, uploadBtn);

    // Shown only while an uploaded wallpaper is kept off the screen.
    const useKeptBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
      id: "fs-use-kept-bg",
      textContent: "Use my wallpaper",
    });
    const deleteKeptBtn = this._el("button", {
      type: "button",
      className: "ydd-button ydd-button--danger",
      id: "fs-delete-kept-bg",
      textContent: "Delete",
      title: "Delete your saved wallpaper for good",
    });
    deleteKeptBtn.setAttribute(
      "aria-label",
      "Delete your saved wallpaper for good",
    );
    this.els.fsUseKeptBg = useKeptBtn;
    this.els.fsDeleteKeptBg = deleteKeptBtn;
    const keptControls = this._el("div", { className: "background-controls" });
    keptControls.append(deleteKeptBtn, useKeptBtn);
    const keptRow = this._row(
      "Saved Wallpaper",
      "Your wallpaper is saved but not shown.",
      keptControls,
    );
    keptRow.classList.add("hidden");
    this.els.fsKeptRow = keptRow;

    const freezeBtn = this._el("button", {
      type: "button",
      className: "ydd-button hidden",
      id: "fs-freeze-btn",
      textContent: "Freeze",
    });
    const rndBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
      id: "fs-rnd-btn",
      textContent: "New wallpaper",
    });
    const randomBgLabel = this._el("span", {
      className: "fs-random-bg-label",
    }, [this._el("span", { textContent: "Random Wallpaper" })]);
    this.els.fsRandomBgUpdatedSticker = null;
    if (state.get("randomBgScheduleBadgeDismissed") !== true) {
      const updatedSticker = this._el(
        "span",
        { className: "fs-updated-sticker" },
        [createFeatureBadge("updated")],
      );
      randomBgLabel.appendChild(updatedSticker);
      this.els.fsRandomBgUpdatedSticker = updatedSticker;
    }
    const scheduleSelect = this._dropdown("fs-random-bg-schedule-select", [
      ["refresh", "Every refresh"],
      ["30s", "Every 30 seconds"],
      ["1m", "Every minute"],
      ["1h", "Every hour"],
      ["6h", "Every 6 hours"],
      ["day", "Every day"],
    ]);
    scheduleSelect.classList.add("hidden");
    scheduleSelect.setAttribute("aria-label", "Random wallpaper schedule");
    scheduleSelect.title = "Choose when the wallpaper changes";
    this.els.fsFreezeBtn = freezeBtn;
    this.els.fsRndBtn = rndBtn;
    this.els.fsRandomBgSchedule = scheduleSelect;
    const rndControls = this._el("div", {
      className: "background-controls fs-random-controls",
    });
    rndControls.append(freezeBtn, rndBtn, scheduleSelect);

    const blurSelect = this._dropdown("fs-blur-select", [
      ["0", "Off"],
      ["10", "10%"],
      ["20", "20%"],
      ["30", "30%"],
      ["40", "40%"],
      ["50", "50%"],
    ]);
    this.els.fsBlurSelect = blurSelect;
    const blurRow = this._row(
      "Blur Intensity",
      "Blur the wallpaper.",
      blurSelect,
    );
    this.els.fsBlurRow = blurRow;

    const dimSelect = this._dropdown("fs-dim-select", [
      ["auto", "Automatic"],
      ["0", "Off"],
      ["25", "25%"],
      ["40", "40%"],
      ["55", "55%"],
      ["70", "70%"],
    ]);
    this.els.fsDimSelect = dimSelect;
    const dimRow = this._row(
      "Dim",
      "Darken the wallpaper.",
      dimSelect,
    );
    this.els.fsDimRow = dimRow;

    pane.appendChild(
      this._section("Wallpaper", [
        this._row("Your Wallpaper", "Upload your own image.", bgControls),
        keptRow,
        this._row(randomBgLabel, "Images from Lorem Picsum.", rndControls),
        blurRow,
        dimRow,
      ]),
    );

    const normalGrid = this._el("div", { className: "fs-themes-grid" });
    this.els.fsNormalThemes = normalGrid;
    pane.appendChild(this._section("Theme Presets", [normalGrid]));

    const gradientGrid = this._el("div", { className: "fs-themes-grid" });
    this.els.fsGradientThemes = gradientGrid;
    pane.appendChild(this._section("Gradient Theme Presets", [gradientGrid]));

    const saveBtn = this._el("button", {
      type: "button",
      className: "ydd-button fs-save-theme",
      textContent: "Save Current Theme",
    });
    this.els.fsSaveThemeBtn = saveBtn;
    const savedGrid = this._el("div", { className: "fs-saved-grid" });
    this.els.fsSavedThemes = savedGrid;
    pane.appendChild(
      this._section("Saved Presets", [
        this._el("div", { className: "setting-row fs-save-theme-row" }, [
          saveBtn,
        ]),
        savedGrid,
      ]),
    );

    const generateThemeBtn = this._el("button", {
      type: "button",
      className: "ydd-button fs-generate-theme-btn",
      textContent: "Generate a Theme",
    });
    this.els.fsThemeGeneratorNewSticker = null;
    if ((Number(state.get("themeGeneratorUseCount")) || 0) < 1) {
      const newSticker = this._newSticker("fs-generate-new-sticker");
      generateThemeBtn.appendChild(newSticker);
      this.els.fsThemeGeneratorNewSticker = newSticker;
    }
    this.els.fsGenerateThemeBtn = generateThemeBtn;

    const colorNote = this._el("p", {
      className: "settings-note hidden",
      id: "fs-color-warning",
      textContent:
        "Advanced options are unavailable while a wallpaper is applied.",
      style: {
        color: "var(--text-secondary)",
        fontWeight: "bold",
        marginBottom: "10px",
      },
    });
    this.els.fsColorWarning = colorNote;

    const colorGrid = this._el("div", {
      className: "fs-color-grid",
      id: "fs-advanced-colors",
    });
    this.els.fsColorControls = colorGrid;

    // Never give a picker an id that v3.0.0 used (fs-...-picker): Firefox finds
    // saved values by id, and tabs saved by that version hold black ones (#27).
    const colorDefs = [
      { id: "fs-color-bg-primary", label: "Primary Background" },
      { id: "fs-color-bg-secondary", label: "Widgets Background" },
      { id: "fs-color-bg-tertiary", label: "Popups Background" },
      { id: "fs-color-accent", label: "Accent Color" },
      { id: "fs-color-text-primary", label: "Primary Text" },
      { id: "fs-color-text-secondary", label: "Secondary Text" },
      { id: "fs-color-text-placeholder", label: "SearchBox Text" },
      { id: "fs-color-glow", label: "Glow Color" },
    ];
    colorDefs.forEach((def) => {
      const picker = this._el("input", {
        type: "color",
        id: def.id,
        className: "color-picker",
      });
      const row = this._row(def.label, null, picker);
      row.classList.add("fs-normal-color-row");
      colorGrid.appendChild(row);
    });

    const gradientColorDefs = [
      { id: "fs-color-gradient-1", label: "Gradient Color 1" },
      { id: "fs-color-gradient-2", label: "Gradient Color 2" },
    ];
    gradientColorDefs.forEach((def) => {
      const picker = this._el("input", {
        type: "color",
        id: def.id,
        className: "color-picker fs-gradient-color-picker",
      });
      const row = this._row(def.label, null, picker);
      row.classList.add("fs-gradient-color-row");
      colorGrid.appendChild(row);
    });

    pane.appendChild(
      this._section("Advanced Options", [
        generateThemeBtn,
        colorNote,
        colorGrid,
      ]),
    );

    return pane;
  }

  // Shortcut settings
  buildShortcutsPane() {
    const pane = this._el("div");

    const displayModeSelect = this._dropdown("fs-shortcuts-display-mode", [
      ["shortcuts", "Manual Shortcuts"],
      ["most-visited", "Most Visited Sites"],
      ["both", "Both"],
    ]);
    this.els.fsShortcutsDisplayMode = displayModeSelect;
    pane.appendChild(
      this._section("Shortcut Display", [
        this._row(
          "Display Mode",
          "Choose manual shortcuts, most visited sites, or both.",
          displayModeSelect,
        ),
      ]),
    );

    const posSelect = this._dropdown("fs-sc-position", [
      ["bottom", "Bottom"],
      ["top", "Top"],
      ["left", "Left"],
      ["right", "Right"],
      ["hide", "Hide"],
    ]);
    this.els.fsScPosition = posSelect;

    pane.appendChild(
      this._section("Position", [
        this._row(
          "Shortcuts Position",
          "Position or hide the shortcuts bar.",
          posSelect,
        ),
      ]),
    );

    const listContainer = this._el("div", {
      className: "fs-shortcuts-list",
      id: "fs-shortcuts-editor-list",
    });
    this.els.fsShortcutList = listContainer;
    pane.appendChild(
      this._section(`Your Shortcuts (up to ${MAX_SHORTCUTS})`, [listContainer]),
    );

    const form = this._el("form", { id: "fs-add-shortcut-form" });
    form.appendChild(
      this._el("h3", {
        className: "settings-header",
        textContent: "Add New Shortcut",
      }),
    );
    const inputsDiv = this._el("div", { className: "add-shortcut-inputs" });
    const nameInput = this._el("input", {
      type: "text",
      className: "ydd-field ydd-field--compact",
      "aria-label": "New shortcut name",
      placeholder: "Name (e.g., Google)",
      maxlength: "35",
      required: "",
    });
    const urlInput = this._el("input", {
      type: "text",
      className: "ydd-field ydd-field--compact",
      "aria-label": "New shortcut URL",
      placeholder: "URL (e.g., https://google.com)",
      maxlength: "2048",
      required: "",
    });
    inputsDiv.append(nameInput, urlInput);
    form.appendChild(inputsDiv);
    form.appendChild(
      this._el("button", {
        type: "submit",
        className: "ydd-button fs-shortcut-add",
        textContent: "Add Shortcut",
      }),
    );
    this.els.fsShortcutForm = form;
    this.els.fsScNameInput = nameInput;
    this.els.fsScUrlInput = urlInput;

    pane.appendChild(form);

    return pane;
  }

  // Data settings
  buildDataPane() {
    const pane = this._el("div");

    const backupBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
      textContent: "Backup",
    });
    const restoreBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
      textContent: "Restore",
    });
    const restoreInput = this._el("input", {
      type: "file",
      accept: ".json",
      className: "hidden",
    });
    const resetBtn = this._el("button", {
      type: "button",
      className: "ydd-button ydd-button--danger",
      textContent: "Reset All",
    });
    this.els.fsBackup = backupBtn;
    this.els.fsRestore = restoreBtn;
    this.els.fsRestoreInput = restoreInput;
    this.els.fsReset = resetBtn;

    const backupControls = this._el("div", { className: "fs-backup-controls" });
    backupControls.append(backupBtn, restoreBtn, restoreInput, resetBtn);

    // Shown only while recovered data exists.
    const recoveryLabel = this._el("span");
    const recoveryDownload = this._el("button", {
      type: "button",
      className: "ydd-button",
      textContent: "Download",
    });
    const recoveryDelete = this._el("button", {
      type: "button",
      className: "ydd-button ydd-button--danger-hover",
      textContent: "Delete",
    });
    const recoveryControls = this._el("div", {
      className: "fs-backup-controls",
    });
    recoveryControls.append(recoveryDownload, recoveryDelete);
    const recoveryRow = this._row(
      recoveryLabel,
      "Originals kept because they could not be used as they were.",
      recoveryControls,
    );
    recoveryRow.classList.add("hidden");
    this.els.fsRecoveryRow = recoveryRow;
    this.els.fsRecoveryLabel = recoveryLabel;
    this.els.fsRecoveryDownload = recoveryDownload;
    this.els.fsRecoveryDelete = recoveryDelete;

    pane.appendChild(
      this._section("Backup & Restore", [backupControls, recoveryRow]),
    );

    const todoToggle = this._toggle("fs-todo-toggle");
    const appsToggle = this._toggle("fs-apps-toggle");
    const aiToggle = this._toggle("fs-ai-toggle");
    const voiceToggle = this._toggle("fs-hide-voice-toggle");
    this.els.fsTodoToggle = todoToggle.input;
    this.els.fsAppsToggle = appsToggle.input;
    this.els.fsAiToggle = aiToggle.input;
    this.els.fsHideVoice = voiceToggle.input;

    pane.appendChild(
      this._section("Visibility", [
        this._row(
          "Hide To-Do List",
          "Hide the To-Do List button.",
          todoToggle.wrapper,
        ),
        this._row(
          "Hide Google Apps",
          "Hide the Google Apps button.",
          appsToggle.wrapper,
        ),
        this._row(
          "Hide AI Tools & Socials",
          "Hide the AI Tools & Socials button.",
          aiToggle.wrapper,
        ),
        this._row(
          "Hide Voice Search",
          "Hide the microphone button.",
          voiceToggle.wrapper,
        ),
      ]),
    );

    const linkDirContainer = this._el("div", { className: "fs-key-grid" });
    this.els.fsLinkDirList = linkDirContainer;
    pane.appendChild(this._section("Link Direction", [linkDirContainer]));

    const keyContainer = this._el("div", { className: "fs-key-grid" });
    const keyNoteContainer = this._el("div");
    // Keeps its space, so nothing moves when there is something to reset.
    const resetKeys = this._el("button", {
      type: "button",
      id: "fs-reset-keys",
      className: "ydd-button ydd-button--danger is-invisible",
      textContent: "Reset Keyboard Shortcuts",
    });
    this.els.fsKeyList = keyContainer;
    this.els.fsKeyNoteContainer = keyNoteContainer;
    this.els.fsResetKeys = resetKeys;
    pane.appendChild(
      this._section("Keyboard Shortcuts", [
        keyContainer,
        keyNoteContainer,
        resetKeys,
      ]),
    );

    const updateBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
    }, [
      createUpdatesIcon(),
      this._el("span", { textContent: "Check for Updates" }),
    ]);
    const ghBtn = this._el("button", {
      type: "button",
      className: "ydd-button",
    }, [
      createGithubIcon(),
      this._el("span", { textContent: "GitHub" }),
    ]);
    const ppLink = this._el("a", {
      href: "privacy-policy.html",
      className: "ydd-button",
      rel: "noopener noreferrer",
    }, [
      createPrivacyIcon(),
      this._el("span", { textContent: "Privacy Policy" }),
    ]);

    this.els.fsUpdateBtn = updateBtn;
    this.els.fsGhBtn = ghBtn;

    const aboutRow1 = this._el("div", { className: "fs-about-row" });
    aboutRow1.append(updateBtn);
    const aboutRow2 = this._el("div", { className: "fs-about-row" });
    aboutRow2.append(ghBtn, ppLink);
    pane.appendChild(this._section("About", [aboutRow1, aboutRow2]));

    return pane;
  }

  // Core events
  bindCoreEvents() {
    this.els.closeBtn.addEventListener("click", () => this.close());
    this.overlay.addEventListener("click", (e) => {
      if (e.target === this.overlay) this.close();
    });

    if (this.els.miniBtn) {
      this.els.miniBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.close();
        this.isOpen = false;
        state.set("lastSettingsView", "mini");
        const sm = this._sm();
        if (sm && sm.els.popup) {
          sm.els.popup.classList.add("visible");
          sm.els.popup.setAttribute("aria-hidden", "false");
          sm.els.btn?.setAttribute("aria-expanded", "true");
          // The pressed button has just been hidden with its dialog.
          sm.els.btn?.focus();
        }
      });
    }

    this.els.tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = this.els.tabBtns.indexOf(btn);
        this.els.tabBtns.forEach((b) => b.classList.remove("active"));
        this.els.tabBtns.forEach((b) =>
          b.setAttribute("aria-selected", "false")
        );
        this.els.panes.forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        btn.setAttribute("aria-selected", "true");
        if (this.els.panes[idx]) this.els.panes[idx].classList.add("active");
      });
    });
    bindTabKeys(this.els.tabBtns);

    this.els.titlebar.addEventListener(
      "mousedown",
      (e) => this._handleDragStart(e),
    );
    this.els.footer.addEventListener("mousedown", (e) => {
      if (e.target.closest("a")) return;
      this._handleDragStart(e);
    });

    const openBtn = document.getElementById("open-full-settings-btn");
    if (openBtn) openBtn.addEventListener("click", () => this.open());

    this._bindChoice(this.els.fsClockType, "clockType");
    this._bindChoice(this.els.fsClockFormat, "clockFormat");
    this._bindToggle(this.els.fsHideSeconds, "hideSeconds");
    this._bindToggle(this.els.fsDateToggle, "showDate");
    this._bindToggle(this.els.fsHideGreetings, "hideGreetings");
    this._bindHideToggle(this.els.fsEditableText, "showEditableText");
    this.els.fsDisableAnimations.addEventListener("change", () => {
      state.set("disableAnimations", this.els.fsDisableAnimations.checked);
      this._recordDisableAnimationsToggle();
    });
    this._bindChoice(this.els.fsTempUnit, "tempUnit");
    this._bindChoice(
      this.els.fsTempDisplay,
      "tempDisplayMode",
      (value) => value === "true",
    );

    this.els.fsWidgetControl.addEventListener(
      "change",
      (e) => state.set("widgetControl", e.target.value),
    );
    this.els.fsManageQuotes.addEventListener(
      "click",
      () => this._openListManager(QUOTE_LIST, this.els.fsManageQuotes),
    );
    this.els.fsManageClocks.addEventListener(
      "click",
      () => this._openListManager(WORLD_CLOCK_LIST, this.els.fsManageClocks),
    );
    this.els.fsQuoteSource.addEventListener("change", () => {
      state.set("quoteSource", this.els.fsQuoteSource.value);
      this._syncQuoteSettings();
    });
    this.els.fsSearchSuggestionMode.addEventListener(
      "change",
      async (event) => {
        const previousMode = state.get("searchSuggestionMode") ||
          "history-only";
        const requestedMode = event.target.value;
        this._saveSearchSuggestionProxy();

        if (requestedMode === "history-custom") {
          const relay = state.get("searchSuggestionProxyUrl");
          if (
            !(await requestSearchSuggestionConsent(
              relay || "your custom relay",
            ))
          ) {
            state.set("searchSuggestionMode", previousMode);
            event.target.value = previousMode;
            syncSuggestionModeSelect(event.target);
            this._updateSearchSuggestionRelayAvailability();
            return;
          }
        } else if (
          requestedMode === "history-online" &&
          !(await requestSearchSuggestionConsent())
        ) {
          event.target.value = state.get("searchSuggestionMode") ||
            "history-only";
          syncSuggestionModeSelect(event.target);
          return;
        }
        state.set("searchSuggestionMode", requestedMode);
        dismissSearchSuggestionBadge();
        syncSuggestionModeSelect(event.target);
        this._searchSuggestionRelayValidationPending =
          requestedMode === "history-custom";
        this._updateSearchSuggestionRelayAvailability();
      },
    );
    this.els.fsSearchSuggestionProxy.addEventListener("input", (event) => {
      // Only what the user types is saved, never what the browser fills in.
      if (document.activeElement !== event.target) return;
      this._searchSuggestionProxyDirty = true;
      this._searchSuggestionRelayValidationPending = true;
    });
    this.els.fsShortcutsDisplayMode.addEventListener("change", async (e) => {
      const shortcuts = window.__shortcutsInstance;
      const accepted = shortcuts?.setDisplayMode
        ? await shortcuts.setDisplayMode(e.target.value)
        : state.set("shortcutsDisplayMode", e.target.value);
      if (!accepted) {
        e.target.value = state.get("shortcutsDisplayMode") || "shortcuts";
      }
    });

    this.els.fsLocSave.addEventListener("click", () => {
      this._sm()?.recordWeatherLocationSaveUse?.();
      this._searchLocation();
    });
    this.els.fsLocInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this._searchLocation();
    });
    this.els.fsLocGps.addEventListener("click", () => {
      const sm = this._sm();
      if (sm) sm.detectLocation();
    });

    this.els.fsDark.addEventListener("change", () => {
      if (this.els.fsDark.disabled) return;
      const sm = this._sm();
      if (sm) {
        const applied = sm.applyDarkModePreference?.(this.els.fsDark.checked);
        if (applied !== false) sm.recordDarkModeToggleUse?.();
      }
    });

    this.els.fsAutoTheme.addEventListener("change", () => {
      if (this.els.fsAutoTheme.checked) {
        state.set("autoTheme", true);
      } else {
        state.set("autoTheme", false);
      }
    });

    this.els.fsGlow.addEventListener("change", () => {
      state.set("glowEffect", this.els.fsGlow.checked);
      document.body.classList.toggle("no-glow", !this.els.fsGlow.checked);
    });
    this.els.fsGlass.addEventListener("change", () => {
      if (this.els.fsGlass.disabled) return;
      if (state.set("transparencyActive", this.els.fsGlass.checked)) {
        this._sm()?.recordFeatureBadgeUse?.("glassmorphismUseCount");
      }
    });
    this.els.fsFontFamily.addEventListener("change", () => {
      const previousFont = state.get("fontFamily") || "outfit";
      if (!state.set("fontFamily", this.els.fsFontFamily.value)) {
        syncFontSelect(this.els.fsFontFamily, previousFont);
        return;
      }
      this._sm()?.recordFeatureBadgeUse?.("fontFamilyUseCount");
    });

    this.els.fsUploadBg.addEventListener("click", () => {
      this.els.fsBgInput.value = "";
      this.els.fsBgInput.click();
    });
    this.els.fsBgInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const sm = this._sm();
      if (sm && typeof sm.handleBgUpload === "function") {
        await sm.handleBgUpload(file);
      }
      this._updateBgState();
      this.els.fsBgInput.value = "";
    });
    this.els.fsRemoveBg.addEventListener("click", async () => {
      const sm = this._sm();
      if (sm && typeof sm.removeCustomBg === "function") {
        await sm.removeCustomBg();
      }
      this._updateBgState();
    });

    this.els.fsUseKeptBg.addEventListener("click", async () => {
      await this._sm()?.useKeptWallpaper?.();
      this._updateBgState();
    });
    this.els.fsDeleteKeptBg.addEventListener("click", async () => {
      await this._sm()?.deleteKeptWallpaper?.();
      this._updateBgState();
      // The buttons are gone; keep the keyboard place in the section.
      if (this.els.fsKeptRow.classList.contains("hidden")) {
        this.els.fsUploadBg.focus({ preventScroll: true });
      }
    });

    this.els.fsRndBtn.addEventListener("click", async () => {
      const sm = this._sm();
      if (sm) {
        await sm.fetchRandomBackground("user", this.els.fsRndBtn);
        this._updateBgState();
      }
    });
    this.els.fsRandomBgSchedule.addEventListener("change", async (event) => {
      const sm = this._sm();
      if (!sm || typeof sm.setRandomBackgroundSchedule !== "function") return;

      const previous = sm.getRandomBackgroundSchedule?.() || "1m";
      const accepted = await sm.setRandomBackgroundSchedule(event.target.value);
      if (!accepted) event.target.value = previous;
      this._updateBgState();
    });
    this.els.fsFreezeBtn.addEventListener("click", async () => {
      const sm = this._sm();
      if (sm && typeof sm.freezeRandomBackground === "function") {
        sm.dismissRandomBackgroundScheduleBadge?.();
        await sm.freezeRandomBackground();
        this._updateBgState();
      }
    });

    this.els.fsBlurSelect.addEventListener("change", (e) => {
      state.set("bgBlurIntensity", e.target.value);
      const blurMap = { 0: 0, 10: 2, 20: 4, 30: 6, 40: 8, 50: 10 };
      document.documentElement.style.setProperty(
        "--bg-blur",
        (blurMap[e.target.value] || 0) + "px",
      );
      if (e.target.value !== "0") {
        document.documentElement.classList.add("high-bg-blur");
      } else document.documentElement.classList.remove("high-bg-blur");
    });

    this.els.fsDimSelect.addEventListener("change", (e) => {
      state.set("bgDim", e.target.value);
      void this._sm()?.updateWallpaperDim();
    });

    if (this.els.fsColorControls) {
      this.els.fsColorControls.addEventListener("input", (e) => {
        if (!e.target.classList.contains("color-picker")) return;
        // Not the user's choice: show the real colours again (#27).
        if (!isUserPickerInput(this.isOpen)) {
          this._syncColorPickers();
          return;
        }
        const hasBg = this.hasCustomBackground();
        const isGradient =
          document.body.classList.contains("gradient-mode-active") ||
          state.get("gradientModeActive") === true;
        if (hasBg) return;

        if (isGradient) {
          const gradientIndex = e.target.id === "fs-color-gradient-1"
            ? 0
            : e.target.id === "fs-color-gradient-2"
            ? 1
            : -1;
          if (gradientIndex >= 0) {
            this._sm()?.updateGradientColor?.(gradientIndex, e.target.value);
          }
          return;
        }

        // Read first: leaving a recovery view re-fills every picker.
        const value = e.target.value;
        if (!useDefaultTheme()) {
          this._syncColorPickers();
          return;
        }
        e.target.value = value;

        const sm = this._sm();
        if (sm) sm.disableAutoTheme();

        const mapping = {
          "fs-color-bg-primary": "--bg-primary",
          "fs-color-bg-secondary": "--bg-secondary",
          "fs-color-bg-tertiary": "--bg-tertiary",
          "fs-color-accent": "--accent-color",
          "fs-color-text-primary": "--text-primary",
          "fs-color-text-secondary": "--text-secondary",
          "fs-color-text-placeholder": "--text-placeholder",
          "fs-color-glow": "--glow-color",
        };
        const cssVar = mapping[e.target.id];
        if (cssVar) {
          document.body.style.setProperty(cssVar, value);
          state.set(`custom-${cssVar}`, value);
          if (cssVar === "--bg-tertiary") {
            sm?.updateIconInversion(value);
          }
        }
        state.set("normalThemeId", "custom");
        sm?.applyCustomThemeUI?.();
        this._updateColorControlsState();
      });
    }

    this.els.fsGenerateThemeBtn.addEventListener("click", () => {
      this.generateTheme();
    });

    this.els.fsSaveThemeBtn.addEventListener("click", () => {
      const sm = this._sm();
      if (sm) {
        sm.saveCurrentTheme();
        this._renderSavedThemes();
      }
    });

    this.els.fsScPosition.addEventListener(
      "change",
      (e) => state.set("shortcutsPosition", e.target.value),
    );

    this.els.fsShortcutForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = this.els.fsScNameInput.value;
      const url = this.els.fsScUrlInput.value;
      if (!name.trim() || !url.trim()) return;
      const sm = this._sm();
      if (sm) {
        if (await sm.addShortcut(name, url)) {
          this.els.fsScNameInput.value = "";
          this.els.fsScUrlInput.value = "";
          this._renderShortcutEditor();
        }
      }
    });

    this.els.fsResetKeys.addEventListener("click", async () => {
      if (
        await showCustomModal(
          "Reset keyboard shortcuts to default?",
          true,
          true,
        )
      ) {
        state.set("keyMap", structuredClone(DEFAULT_KEY_MAP));
        this._renderKeyEditor();
      }
    });
    this._bindHideToggle(this.els.fsTodoToggle, "showTodo");
    this._bindHideToggle(this.els.fsAppsToggle, "showApps");
    this._bindHideToggle(this.els.fsAiToggle, "showAiTools");
    this.els.fsHideVoice.addEventListener("change", () => {
      state.set("hideVoiceSearch", this.els.fsHideVoice.checked);
    });

    this.els.fsBackup.addEventListener("click", () => {
      const sm = this._sm();
      if (sm) sm.backup();
    });
    this.els.fsRestore.addEventListener(
      "click",
      () => this.els.fsRestoreInput.click(),
    );
    this.els.fsRestoreInput.addEventListener("change", (e) => {
      const sm = this._sm();
      if (sm) sm.restore(e);
    });
    this.els.fsRecoveryDownload.addEventListener(
      "click",
      () => downloadRecovery(),
    );
    this.els.fsRecoveryDelete.addEventListener("click", async () => {
      if (
        await showCustomModal(
          "Delete all recovered data? This cannot be undone, so download it " +
            "first if you may need it.",
          true,
          true,
        )
      ) {
        deleteRecoveryData();
        this._renderRecoveryRow();
      }
    });
    this.els.fsReset.addEventListener("click", async () => {
      const sm = this._sm();
      if (sm && typeof sm.resetAll === "function") {
        await sm.resetAll();
      }
    });

    this.els.fsUpdateBtn.addEventListener("click", () => {
      window.open(
        "https://github.com/xtditom/YourDynamicDashboard/releases/latest",
        "_blank",
      );
    });
    this.els.fsGhBtn.addEventListener("click", () => {
      window.open("https://github.com/xtditom/YourDynamicDashboard", "_blank");
    });
  }

  // Stored values as the choices show them; anything else shows the default.
  _showChoice(key, value) {
    const shown = {
      clockType: [this.els.fsClockType, value === "analog" ? value : "digital"],
      clockFormat: [this.els.fsClockFormat, value === "24" ? value : "12"],
      tempUnit: [
        this.els.fsTempUnit,
        value === "imperial" ? value : "metric",
      ],
      tempDisplayMode: [this.els.fsTempDisplay, String(value === true)],
    }[key];
    if (shown) shown[0].value = shown[1];
    // The analog clock has no hour format to choose.
    if (key === "clockType" && this.els.fsClockFormatRow) {
      const analog = value === "analog";
      this.els.fsClockFormatRow.classList.toggle("disabled", analog);
      this.els.fsClockFormat.disabled = analog;
    }
  }

  _bindChoice(group, key, stored = (value) => value) {
    group.addEventListener("change", () => {
      state.set(key, stored(group.value));
    });
  }

  _bindToggle(input, key) {
    input.addEventListener("change", () => state.set(key, input.checked));
  }

  _bindHideToggle(input, key) {
    input.checked = state.get(key) === false;
    input.addEventListener("change", () => {
      state.set(key, !input.checked);
    });
  }

  _recordDisableAnimationsToggle() {
    if ((Number(state.get("disableAnimationsToggleCount")) || 0) >= 1) return;
    if (state.set("disableAnimationsToggleCount", 1)) {
      this.els.fsDisableAnimationsNewSticker?.remove();
      this.els.fsDisableAnimationsNewSticker = null;
    }
  }

  updateDarkModeUpdatedBadge(hidden = null) {
    const shouldHide = hidden === null
      ? (Number(state.get("darkModeToggleUseCount")) || 0) >= 1
      : hidden;
    if (this.els.fsDarkUpdatedSticker) {
      this.els.fsDarkUpdatedSticker.hidden = shouldHide;
    }
  }

  updateWeatherLocationBadge(hidden = null) {
    const shouldHide = hidden === null
      ? (Number(state.get("weatherLocationSaveCount")) || 0) >= 1
      : hidden;
    if (this.els.fsWeatherLocationUpdatedSticker) {
      this.els.fsWeatherLocationUpdatedSticker.hidden = shouldHide;
    }
  }

  updateThemeBadges() {
    const lavenderHidden =
      (Number(state.get("lavenderMistThemeUseCount")) || 0) >= 1;
    const dawnHidden = (Number(state.get("dawnBloomThemeUseCount")) || 0) >= 1;
    this.els.fsNormalThemes
      ?.querySelector('[data-theme-feature-badge="lavenderMist"]')
      ?.toggleAttribute("hidden", lavenderHidden);
    this.els.fsGradientThemes
      ?.querySelector('[data-theme-feature-badge="dawnBloom"]')
      ?.toggleAttribute("hidden", dawnHidden);
  }

  updateThemeGeneratorBadge(hidden = null) {
    const shouldHide = hidden === null
      ? (Number(state.get("themeGeneratorUseCount")) || 0) >= 1
      : hidden;
    if (this.els.fsThemeGeneratorNewSticker) {
      this.els.fsThemeGeneratorNewSticker.hidden = shouldHide;
    }
  }

  generateTheme() {
    if (this._generateThemeCooldown) return false;
    if (
      this.hasCustomBackground() ||
      document.body.classList.contains("gradient-mode-active") ||
      state.get("gradientModeActive") === true
    ) {
      this._updateColorControlsState();
      return false;
    }
    const sm = this._sm();
    if (!sm?.generateCuratedTheme) return false;

    this._generateThemeCooldown = true;
    this._updateColorControlsState();
    let generated = false;
    try {
      generated = sm.generateCuratedTheme() === true;
      if (generated) {
        sm.recordThemeGeneratorUse?.();
        sm.showThemeGenerationHint?.();
      }
      this._syncColorPickers();
    } catch (error) {
      console.error("Theme generation failed:", error);
    } finally {
      window.setTimeout(() => {
        this._generateThemeCooldown = false;
        this._updateColorControlsState();
      }, 1000);
    }
    return generated;
  }

  updateRandomBackgroundBadge(hidden = null) {
    if (!this.els.fsRandomBgUpdatedSticker) return;
    this.els.fsRandomBgUpdatedSticker.hidden = hidden === null
      ? state.get("randomBgScheduleBadgeDismissed") === true
      : hidden;
  }

  // State synchronization
  subscribeState() {
    state.subscribe((key, value, meta) => {
      if (key === "newsEnabled" && value === true && !meta?.remote) {
        this._dismissNewsBadge();
      }
      if (key === "newsBadgeDismissed" && this.els.fsNewsNewSticker) {
        this.els.fsNewsNewSticker.hidden = value === true;
      }
      if (
        key === "searchSuggestionBadgeDismissed" &&
        this.els.fsSearchSuggestionNewSticker
      ) {
        this.els.fsSearchSuggestionNewSticker.hidden = value === true;
      }
      if (key === "glassmorphismUseCount" || key === "fontFamilyUseCount") {
        this.updateFeatureBadge(key);
      }
      if (key === "disableAnimationsToggleCount") {
        if (this.els.fsDisableAnimationsNewSticker) {
          this.els.fsDisableAnimationsNewSticker.hidden =
            (Number(value) || 0) >= 1;
        }
      }
      if (key === "darkModeToggleUseCount") {
        this.updateDarkModeUpdatedBadge();
      }
      if (key === "weatherLocationSaveCount") {
        this.updateWeatherLocationBadge();
      }
      if (!this.isOpen) return;
      this._renderRecoveryRow();
      const typing = meta?.remote && key === "yd_city" &&
        document.activeElement === this.els.fsLocInput;
      if (!typing) this._syncToggle(key, value);
      if (meta?.remote) this._showRemoteValue(key, value);
      if (key === "keyMap") {
        this._renderKeyEditor();
      }
      if (key === "quoteSource" || key === "customQuotes") {
        this._syncQuoteSettings();
      }
      if (key === "worldClocks") this._syncWorldClockSettings();
      if (
        key === "settingsShortcutUseCount" ||
        key === "miniSettingsShortcutUseCount"
      ) {
        this._renderKeyEditor();
      }
      if (key === "shortcutsDisplayMode" && this.els.fsShortcutsDisplayMode) {
        this.els.fsShortcutsDisplayMode.value = value || "shortcuts";
      }
      if (key === "searchSuggestionMode" && this.els.fsSearchSuggestionMode) {
        this.els.fsSearchSuggestionMode.value = value || "history-only";
        syncSuggestionModeSelect(this.els.fsSearchSuggestionMode);
        this._updateSearchSuggestionRelayAvailability();
      }
      if (key === "userSavedThemes") {
        this._renderSavedThemes();
      }
      if (
        [
          "newsEnabled",
          "newsProviderIds",
          "newsCategoryIds",
          "newsShowHeadlines",
          "newsHeadlineOpacity",
          "newsTotalCards",
          "newsRefreshIntervalMinutes",
          "newsPosition",
          "newsCache",
          "shortcutsPosition",
          "clockFormat",
        ].includes(key)
      ) {
        this._populateNewsSettings();
      }
      if (
        key === "gradientModeActive" ||
        key === "backgroundImage" ||
        key === "randomBgMode" ||
        key === "randomBgScheduleBadgeDismissed" ||
        key === "randomBgSchedule" ||
        key === "normalThemeId" ||
        key === "gradientThemeId" ||
        key === "gradientColor1" ||
        key === "gradientColor2" ||
        key === "autoTheme" ||
        key === "darkMode" ||
        key === "widgetControl" ||
        key === "yd_city" ||
        key === "yd_lat" ||
        key === "yd_lon" ||
        key === "glowEffect" ||
        key === "transparencyActive"
      ) {
        this._syncColorPickers();
        this._updateColorControlsState();
        this._updateBgState();
      }
    });
  }

  // Controls that otherwise change only when this tab changes the value. A
  // field the user is typing in is left alone.
  _showRemoteValue(key, value) {
    if (key === "userShortcuts") {
      redrawWhenUnused(
        this.els.fsShortcutList,
        () => this._renderShortcutEditor(),
      );
    }
    if (key === "customQuotes" || key === "worldClocks") {
      this._childDialog?.refresh();
    }
    if (key === "linkTargets") this._renderLinkDirectionEditor();
    if (key === "bgBlurIntensity" && this.els.fsBlurSelect) {
      this.els.fsBlurSelect.value = value || "0";
    }
    if (key === "bgDim" && this.els.fsDimSelect) {
      this.els.fsDimSelect.value = dimChoice(value);
    }
    if (key === "randomBgSchedule" && this.els.fsRandomBgSchedule) {
      this.els.fsRandomBgSchedule.value = value || "1m";
    }
    const relay = this.els.fsSearchSuggestionProxy;
    if (
      key === "searchSuggestionProxyUrl" && relay &&
      !this._searchSuggestionProxyDirty && document.activeElement !== relay
    ) {
      relay.value = value || "";
    }
  }

  // The colour controls read what is shown, which has just changed.
  refreshColorControls() {
    if (!this.isOpen) return;
    this._syncColorPickers();
    this._updateColorControlsState();
    this._updateBgState();
  }

  _syncToggle(key, value) {
    this._showChoice(key, value);
    const map = {
      hideSeconds: { el: this.els.fsHideSeconds, check: value === true },
      showDate: { el: this.els.fsDateToggle, check: value === true },
      hideGreetings: { el: this.els.fsHideGreetings, check: value === true },
      showEditableText: { el: this.els.fsEditableText, check: value === false },
      disableAnimations: {
        el: this.els.fsDisableAnimations,
        check: value === true,
      },
      darkMode: {
        el: this.els.fsDark,
        check: this.isDefaultThemeModeAvailable() && value === true,
      },
      autoTheme: { el: this.els.fsAutoTheme, check: value === true },
      glowEffect: { el: this.els.fsGlow, check: value === true },
      transparencyActive: { el: this.els.fsGlass, check: value === true },
      showTodo: { el: this.els.fsTodoToggle, check: value === false },
      showApps: { el: this.els.fsAppsToggle, check: value === false },
      showAiTools: { el: this.els.fsAiToggle, check: value === false },
      hideVoiceSearch: { el: this.els.fsHideVoice, check: value === true },
    };

    if (map[key]) {
      map[key].el.checked = map[key].check;
    }
    if (key === "fontFamily" && this.els.fsFontFamily) {
      syncFontSelect(this.els.fsFontFamily, value);
    }

    if (key === "widgetControl") {
      this.els.fsWidgetControl.value = value || "all";
    }
    if (key === "shortcutsPosition") {
      this.els.fsScPosition.value = value || "bottom";
    }
    if (key === "yd_city" && this.els.fsLocInput) {
      this.els.fsLocInput.value = value || "";
    }
  }

  // Modal population
  populateAll() {
    ["clockFormat", "clockType", "tempUnit", "tempDisplayMode"].forEach(
      (key) => this._showChoice(key, state.get(key)),
    );
    this.els.fsHideSeconds.checked = state.get("hideSeconds") === true;
    this.els.fsDateToggle.checked = state.get("showDate") === true;
    this.els.fsHideGreetings.checked = state.get("hideGreetings") === true;
    this.els.fsEditableText.checked = state.get("showEditableText") === false;
    this.els.fsDisableAnimations.checked =
      state.get("disableAnimations") === true;
    this.els.fsDark.checked = state.get("darkMode") === true;
    this.els.fsAutoTheme.checked = state.get("autoTheme") === true;
    this.els.fsGlow.checked = state.get("glowEffect") === true;
    this.els.fsGlass.checked = state.get("transparencyActive") === true;
    syncFontSelect(this.els.fsFontFamily, state.get("fontFamily") || "outfit");
    this.els.fsTodoToggle.checked = state.get("showTodo") === false;
    this.els.fsAppsToggle.checked = state.get("showApps") === false;
    this.els.fsAiToggle.checked = state.get("showAiTools") === false;
    this.els.fsHideVoice.checked = state.get("hideVoiceSearch") === true;

    this.els.fsWidgetControl.value = state.get("widgetControl") || "all";
    this.els.fsShortcutsDisplayMode.value = state.get("shortcutsDisplayMode") ||
      "shortcuts";
    this.els.fsSearchSuggestionMode.value = state.get("searchSuggestionMode") ||
      "history-only";
    syncSuggestionModeSelect(this.els.fsSearchSuggestionMode);
    this.els.fsSearchSuggestionProxy.value =
      state.get("searchSuggestionProxyUrl") || "";
    this._searchSuggestionProxyDirty = false;
    this._searchSuggestionRelayValidationPending =
      state.get("searchSuggestionMode") === "history-custom";
    this._updateSearchSuggestionRelayAvailability();
    this.els.fsScPosition.value = state.get("shortcutsPosition") || "bottom";
    this.els.fsLocInput.value = state.get("yd_city") || "";
    this.els.fsBlurSelect.value = state.get("bgBlurIntensity") || "0";
    this.els.fsRandomBgSchedule.value = state.get("randomBgSchedule") || "1m";
    this.els.fsDimSelect.value = dimChoice(state.get("bgDim"));

    this._syncColorPickers();

    this._renderThemes();
    this._renderSavedThemes();
    this._renderShortcutEditor();
    this._syncQuoteSettings();
    this._syncWorldClockSettings();
    this._renderKeyEditor();
    this._renderLinkDirectionEditor();
    this._populateNewsSettings();
    this._updateBgState();
    this._updateColorControlsState();
    this._updateControlAvailability();
    this._renderRecoveryRow();
  }

  _renderRecoveryRow() {
    if (!this.els.fsRecoveryRow) return;
    const count = countRecoveryCopies();
    this.els.fsRecoveryRow.classList.toggle("hidden", count === 0);
    this.els.fsRecoveryLabel.textContent = `Recovered data (${count})`;
  }

  // Modal lifecycle
  open() {
    if (this.isOpen) return;
    window.__settingsManagerInstance?.refreshAppearance?.();
    this._searchSuggestionValidationId += 1;
    state.set("fullSettingsEverOpened", true);

    const miniPopup = document.getElementById("settings-popup");
    if (miniPopup) {
      miniPopup.classList.remove("visible");
      miniPopup.setAttribute("aria-hidden", "true");
      document.getElementById("settings-toggle-button")?.setAttribute(
        "aria-expanded",
        "false",
      );
    }

    this._releaseLayer = openModalLayer(this.modal, {
      // Escape ends a key that is being captured before it closes the settings.
      dismiss: () => {
        if (this._activeKeyCleanup) this._activeKeyCleanup();
        else this.close();
      },
      shortcuts: ["settings", "miniSettings", "palette"],
    });

    this.populateAll();
    this.overlay.classList.remove("hidden");
    this.overlay.inert = false;
    this.overlay.setAttribute("aria-hidden", "false");
    this.isOpen = true;
    this.modal.focus({ preventScroll: true });
    state.set("lastSettingsView", "full");

    this.modal.style.transform = "";
    this.offsetX = 0;
    this.offsetY = 0;
  }

  close() {
    if (!this.isOpen) return;
    this._childDialog?.close();
    this._saveSearchSuggestionProxy();
    const validationId = ++this._searchSuggestionValidationId;
    const shouldValidateRelay =
      state.get("searchSuggestionMode") === "history-custom" &&
      this._searchSuggestionRelayValidationPending === true;
    const relayToValidate = state.get("searchSuggestionProxyUrl");
    if (this._activeKeyCleanup) this._activeKeyCleanup();
    this._handleDragEnd();
    this.modal.style.transform = "";
    this.overlay.classList.add("hidden");
    this.overlay.inert = true;
    this.overlay.setAttribute("aria-hidden", "true");
    this.isOpen = false;
    this._releaseLayer?.();
    state.set("lastSettingsView", "full");

    if (shouldValidateRelay) {
      void this._validateCustomSuggestionRelayAfterClose(
        relayToValidate,
        validationId,
      );
    }
  }

  openTab(tabId) {
    this.open();
    const index = this.els.tabBtns.findIndex((button) =>
      button.dataset.tab === tabId
    );
    if (index < 0) return;
    this.els.tabBtns.forEach((button, buttonIndex) => {
      const active = buttonIndex === index;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      this.els.panes[buttonIndex]?.classList.toggle("active", active);
    });
    syncTabStops(this.els.tabBtns);
  }

  // News settings
  buildNewsPane() {
    const pane = this._el("div", { className: "fs-news-pane" });
    if (state.get("newsEnabled") === true) this._dismissNewsBadge();
    const enabledToggle = this._toggle("fs-news-enabled-toggle");
    this.els.fsNewsEnabled = enabledToggle.input;
    const refreshButton = this._el("button", {
      className: "ydd-button fs-news-refresh-button",
      textContent: "Refresh",
      type: "button",
    });
    refreshButton.disabled = true;
    refreshButton.setAttribute("aria-label", "Refresh News");
    this.els.fsNewsRefresh = refreshButton;
    this.els.fsNewsStatus = this._el("span", {
      className: "fs-news-header-status",
      role: "status",
    });
    const refreshRow = this._row(
      "Refresh News",
      "Only usable if provider or news type is modified.",
      refreshButton,
    );
    refreshRow.classList.add("fs-news-refresh-row");
    const newsSection = this._section("News Feeds", [
      this._row(
        "Enable News Feeds",
        "Off by default. Connects only to publishers you select.",
        enabledToggle.wrapper,
      ),
      refreshRow,
    ]);
    const newsSectionTitle = newsSection.querySelector(".fs-section-title");
    newsSectionTitle.classList.add("fs-news-section-title");
    newsSectionTitle.textContent = "";
    const newsTitleLabel = this._el("span", {
      className: "fs-news-title-label",
    });
    const newsBadge = this._newSticker();
    newsBadge.hidden = state.get("newsBadgeDismissed") === true;
    this.els.fsNewsNewSticker = newsBadge;
    newsTitleLabel.append(
      this._el("span", { textContent: "News Feeds" }),
      newsBadge,
    );
    newsSectionTitle.append(newsTitleLabel, this.els.fsNewsStatus);
    pane.appendChild(newsSection);

    const providerGrid = this._el("div", { className: "fs-news-choice-grid" });
    this.els.fsNewsProviders = NEWS_PROVIDERS.map((provider) => {
      const input = this._el("input", { type: "checkbox", value: provider.id });
      const label = this._el("label", { className: "fs-news-choice" }, [
        input,
        createNewsCheckmark(),
      ]);
      label.appendChild(this._el("span", { textContent: provider.name }));
      providerGrid.appendChild(label);
      return input;
    });
    const providersSection = this._section("Providers", [
      this._el("p", {
        className: "fs-news-help",
        textContent:
          "Choose providers before enabling News. Your browser requests access only to these publisher hosts.",
      }),
      providerGrid,
    ]);
    providersSection.classList.add("fs-news-provider-section");
    pane.appendChild(providersSection);

    const categoryGrid = this._el("div", { className: "fs-news-choice-grid" });
    this.els.fsNewsCategories = NEWS_CATEGORIES.map((category) => {
      const input = this._el("input", { type: "checkbox", value: category.id });
      const label = this._el("label", { className: "fs-news-choice" }, [
        input,
        createNewsCheckmark(),
      ]);
      label.appendChild(this._el("span", { textContent: category.label }));
      categoryGrid.appendChild(label);
      return input;
    });
    const categoriesSection = this._section("News Types", [
      this._el("p", {
        className: "fs-news-help",
        textContent:
          "Only news types supported by at least one selected provider can be selected.",
      }),
      categoryGrid,
    ]);
    categoriesSection.classList.add("fs-news-types-section");
    pane.appendChild(categoriesSection);

    const showHeadlinesToggle = this._toggle("fs-news-show-headlines-toggle");
    const headlineOpacity = this._dropdown(
      "fs-news-headline-opacity",
      NEWS_HEADLINE_OPACITIES.map((
        opacity,
      ) => [String(opacity), `${opacity}%`]),
    );
    const totalCards = this._dropdown(
      "fs-news-total-cards",
      NEWS_CARD_COUNTS.map((count) => [String(count), `${count} cards`]),
    );
    this.els.fsNewsShowHeadlines = showHeadlinesToggle.input;
    this.els.fsNewsHeadlineOpacity = headlineOpacity;
    this.els.fsNewsTotalCards = totalCards;
    const headlineOpacityRow = this._row(
      "Headline Opacity",
      "Opacity before hovering over a card.",
      headlineOpacity,
    );
    headlineOpacityRow.classList.add("fs-news-headline-opacity-row");
    this.els.fsNewsHeadlineOpacityRow = headlineOpacityRow;
    const displaySection = this._section("Card Display", [
      this._row(
        "Show Headlines",
        "Show story headlines over the news images.",
        showHeadlinesToggle.wrapper,
      ),
      headlineOpacityRow,
      this._row(
        "Total Cards",
        "Choose how many stories appear on the dashboard.",
        totalCards,
      ),
    ]);
    displaySection.classList.add("fs-news-display-section");
    pane.appendChild(displaySection);

    const interval = this._dropdown(
      "fs-news-refresh-interval",
      NEWS_REFRESH_INTERVALS.map((
        minutes,
      ) => [String(minutes), `${minutes} minutes`]),
    );
    const position = createSegmented("fs-news-position", [
      ["top", "Top"],
      ["bottom", "Bottom"],
    ]);
    this.els.fsNewsInterval = interval;
    this.els.fsNewsPosition = position;
    this.els.fsNewsPositionHelp = this._el("small", {
      className: "fs-news-position-help",
    });
    const positionControl = this._el("div", {
      className: "fs-news-position-control",
    }, [position, this.els.fsNewsPositionHelp]);
    const updatesSection = this._section("Updates & Position", [
      this._row(
        "Automatic Update",
        "Choose how often news is automatically refreshed.",
        interval,
      ),
      this._row(
        "News Feed Position",
        "Used when shortcuts are left, right, or hidden.",
        positionControl,
      ),
    ]);
    updatesSection.classList.add("fs-news-updates-section");
    pane.appendChild(updatesSection);

    pane.appendChild(this._el("p", {
      className: "fs-news-privacy fs-news-footer",
      textContent:
        "Publisher access is optional and browser-controlled. YDD requests only selected hosts, removes access when a provider is deselected or News is disabled, and stores only feed metadata locally. No relay, account, or tracking profile is used.",
    }));

    const applyNewsDraft = async (
      refreshReason = "configuration",
      forceRefresh = false,
      refreshOnChange = true,
    ) => {
      const manager = window.__newsFeedInstance;
      return manager?.applyConfiguration({
        enabled: enabledToggle.input.checked,
        providerIds: this.els.fsNewsProviders.filter((input) => input.checked)
          .map((input) => input.value),
        categoryIds: this.els.fsNewsCategories.filter((input) => input.checked)
          .map((input) => input.value),
        showHeadlines: this.els.fsNewsShowHeadlines.checked,
        headlineOpacity: Number(this.els.fsNewsHeadlineOpacity.value),
        totalCards: Number(this.els.fsNewsTotalCards.value),
        intervalMinutes: Number(interval.value),
        position: position.value,
        refreshReason,
        forceRefresh,
        refreshOnChange,
      });
    };
    const applyLiveNewsDraft = async () => {
      await applyNewsDraft("configuration", false, false);
      this._populateNewsSettings();
    };
    const applyLiveNewsDraftFromChange = (event) => {
      this._updateNewsCategoryAvailability(
        this.els.fsNewsProviders.includes(event?.target),
      );
      void applyLiveNewsDraft();
    };
    this.els.fsNewsProviders.forEach((input) =>
      input.addEventListener("change", applyLiveNewsDraftFromChange)
    );
    this.els.fsNewsCategories.forEach((input) =>
      input.addEventListener("change", applyLiveNewsDraftFromChange)
    );
    this.els.fsNewsShowHeadlines.addEventListener(
      "change",
      applyLiveNewsDraftFromChange,
    );
    this.els.fsNewsHeadlineOpacity.addEventListener(
      "change",
      applyLiveNewsDraftFromChange,
    );
    this.els.fsNewsTotalCards.addEventListener(
      "change",
      applyLiveNewsDraftFromChange,
    );
    interval.addEventListener("change", applyLiveNewsDraftFromChange);
    position.addEventListener("change", applyLiveNewsDraftFromChange);
    const markNewsDisplayDraftDirty = () => {
      this._newsDisplayDraftDirty = true;
    };
    this.els.fsNewsShowHeadlines.addEventListener(
      "change",
      markNewsDisplayDraftDirty,
    );
    this.els.fsNewsHeadlineOpacity.addEventListener(
      "change",
      markNewsDisplayDraftDirty,
    );
    enabledToggle.input.addEventListener("change", async () => {
      enabledToggle.input.disabled = true;
      const success = await applyNewsDraft();
      enabledToggle.input.disabled = false;
      if (!success) {
        enabledToggle.input.checked = state.get("newsEnabled") === true;
      }
      this._populateNewsSettings(success ? "News settings saved." : "");
    });
    refreshButton.addEventListener("click", async () => {
      if (this._newsRefreshBusy) return;
      this._newsRefreshBusy = true;
      refreshButton.disabled = true;
      try {
        const success = await applyNewsDraft("manual", true, true);
        if (success) {
          this._populateNewsSettings(
            "News refreshed with the selected providers and types.",
          );
        } else this._populateNewsSettings();
      } finally {
        this._newsRefreshBusy = false;
        this._updateNewsRefreshAvailability();
      }
    });
    window.addEventListener("ydd-news-status", (event) => {
      if (this.isOpen) this._populateNewsSettings(event.detail?.message || "");
    });
    return pane;
  }

  _newsSelectionKey(providerInputs, categoryInputs) {
    return JSON.stringify({
      providers: providerInputs.filter((input) => input.checked).map((input) =>
        input.value
      ).sort(),
      categories: categoryInputs.filter((input) => input.checked).map((input) =>
        input.value
      ).sort(),
    });
  }

  _updateNewsCategoryAvailability(providerChanged = false) {
    if (!this.els.fsNewsProviders || !this.els.fsNewsCategories) return;
    const selectedProviderIds = new Set(
      this.els.fsNewsProviders
        .filter((input) => input.checked)
        .map((input) => input.value),
    );
    const supportedCategoryIds = new Set(
      NEWS_CATEGORIES
        .filter((category) =>
          NEWS_PROVIDERS.some(
            (provider) =>
              selectedProviderIds.has(provider.id) &&
              provider.feeds[category.id],
          )
        )
        .map((category) => category.id),
    );
    const hadSelectedCategory = this.els.fsNewsCategories.some((input) =>
      input.checked
    );

    this.els.fsNewsCategories.forEach((input) => {
      const supported = supportedCategoryIds.has(input.value);
      if (!supported) input.checked = false;
      input.disabled = !supported;
      input.closest(".fs-news-choice")?.classList.toggle(
        "is-unavailable",
        !supported,
      );
    });

    if (
      providerChanged && hadSelectedCategory &&
      !this.els.fsNewsCategories.some((input) => input.checked)
    ) {
      const firstSupported = this.els.fsNewsCategories.find((input) =>
        supportedCategoryIds.has(input.value)
      );
      if (firstSupported) firstSupported.checked = true;
    }
  }

  _updateNewsRefreshAvailability() {
    if (
      !this.els.fsNewsRefresh || !this.els.fsNewsProviders ||
      !this.els.fsNewsCategories
    ) return;
    const cache = state.get("newsCache") || CONFIG.defaults.newsCache;
    const draftKey = this._newsSelectionKey(
      this.els.fsNewsProviders,
      this.els.fsNewsCategories,
    );
    this._newsDraftDirty = draftKey !== (cache.selectionKey || "");
    const enabled = state.get("newsEnabled") === true;
    this.els.fsNewsEnabled.closest(".fs-news-pane")?.classList.toggle(
      "is-disabled",
      !enabled,
    );
    this.els.fsNewsRefresh.disabled = !enabled || !this._newsDraftDirty ||
      this._newsRefreshBusy;
    this.els.fsNewsRefresh.title = !enabled
      ? "Enable News Feeds first"
      : !this._newsDraftDirty
      ? "Modify a provider or news type first"
      : "Refresh News";
    this.els.fsNewsRefresh.setAttribute("aria-label", "Refresh News");
  }

  _formatNewsTimestamp(timestamp) {
    if (!timestamp) return "Never";
    const date = new Date(timestamp);
    const datePart = [
      String(date.getDate()).padStart(2, "0"),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getFullYear()).slice(-2),
    ].join("/");
    const timePart = new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: state.get("clockFormat") === "12",
    }).format(date);
    return `${datePart} | ${timePart}`;
  }

  _populateNewsSettings(message = "") {
    if (!this.els.fsNewsEnabled) return;
    this.els.fsNewsEnabled.checked = state.get("newsEnabled") === true;
    const providerIds = state.get("newsProviderIds") || [];
    const categoryIds = state.get("newsCategoryIds") || [];
    const savedShowHeadlines = state.get("newsShowHeadlines") !== false;
    const savedHeadlineOpacity = Number(state.get("newsHeadlineOpacity") ?? 50);
    const savedTotalCards =
      NEWS_CARD_COUNTS.includes(Number(state.get("newsTotalCards")))
        ? Number(state.get("newsTotalCards"))
        : CONFIG.defaults.newsTotalCards;
    const enabled = state.get("newsEnabled") === true;
    this.els.fsNewsProviders.forEach((input) => {
      input.checked = providerIds.includes(input.value);
    });
    this.els.fsNewsCategories.forEach((input) => {
      input.checked = categoryIds.includes(input.value);
    });
    [
      this.els.fsNewsShowHeadlines,
      this.els.fsNewsHeadlineOpacity,
      this.els.fsNewsTotalCards,
      this.els.fsNewsInterval,
    ].forEach((control) => {
      control.disabled = !enabled;
    });
    this._updateNewsCategoryAvailability();
    const displayDraftMatchesState =
      this.els.fsNewsShowHeadlines.checked === savedShowHeadlines &&
      Number(this.els.fsNewsHeadlineOpacity.value) === savedHeadlineOpacity;
    if (!this._newsDisplayDraftDirty || displayDraftMatchesState) {
      this.els.fsNewsShowHeadlines.checked = savedShowHeadlines;
      this.els.fsNewsHeadlineOpacity.value = String(savedHeadlineOpacity);
      this._newsDisplayDraftDirty = false;
    }
    const showHeadlines = this.els.fsNewsShowHeadlines.checked;
    this.els.fsNewsHeadlineOpacity.disabled = !enabled || !showHeadlines;
    this.els.fsNewsHeadlineOpacityRow?.classList.toggle(
      "is-disabled",
      enabled && !showHeadlines,
    );
    this.els.fsNewsInterval.value = String(
      state.get("newsRefreshIntervalMinutes") || 2,
    );
    this.els.fsNewsTotalCards.value = String(savedTotalCards);
    this.els.fsNewsPosition.value = state.get("newsPosition") || "bottom";
    const shortcutsPosition = state.get("shortcutsPosition") || "bottom";
    const forced = shortcutsPosition === "top" ||
      shortcutsPosition === "bottom";
    this.els.fsNewsPosition.disabled = !enabled || forced;
    this.els.fsNewsPositionHelp.textContent = forced
      ? `Currently placed ${
        shortcutsPosition === "top" ? "at the bottom" : "at the top"
      } to stay opposite shortcuts.`
      : "Choose the top or bottom edge.";
    const cache = state.get("newsCache") || CONFIG.defaults.newsCache;
    this._updateNewsRefreshAvailability();
    this.els.fsNewsStatus.textContent = enabled
      ? `Last updated: ${this._formatNewsTimestamp(cache.fetchedAt)}`
      : "";
    this.els.fsNewsStatus.title = enabled
      ? message || this.els.fsNewsStatus.textContent
      : "";
  }

  _saveSearchSuggestionProxy() {
    if (
      !this._searchSuggestionProxyDirty || !this.els.fsSearchSuggestionProxy
    ) return;
    const value = this.els.fsSearchSuggestionProxy.value.trim();
    try {
      const saved = state.set("searchSuggestionProxyUrl", value);
      if (!saved) {
        state.set("searchSuggestionProxyUrl", "");
        this.els.fsSearchSuggestionProxy.value = "";
      }
      window.YD_Search?.suggestions?.clearCache?.();
      this._searchSuggestionProxyDirty = false;
    } catch {
      this.els.fsSearchSuggestionProxy.value =
        state.get("searchSuggestionProxyUrl") || "";
    }
  }

  async _validateCustomSuggestionRelayAfterClose(relay, validationId) {
    const isValid = Boolean(relay) &&
      await validateCustomSuggestionRelay(relay);
    if (
      validationId !== this._searchSuggestionValidationId ||
      state.get("searchSuggestionMode") !== "history-custom" ||
      state.get("searchSuggestionProxyUrl") !== relay
    ) return;
    if (isValid) {
      this._searchSuggestionRelayValidationPending = false;
      return;
    }

    state.set("searchSuggestionMode", "history-only");
    this._searchSuggestionRelayValidationPending = false;
    this._updateSearchSuggestionRelayAvailability();
    await showCustomModal(
      "Error: This custom relay is not working properly. History Only has been restored.",
    );
  }

  _handleDragStart(e) {
    if (e.target.closest(".fs-close-btn")) return;
    this.isDragging = true;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.modalStartX = this.offsetX;
    this.modalStartY = this.offsetY;
    this.modal.classList.add("is-dragging");
    document.addEventListener("mousemove", this._onMouseMove);
    document.addEventListener("mouseup", this._onMouseUp);
  }

  _handleDragMove(e) {
    if (!this.isDragging) return;
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    this.offsetX = this.modalStartX + dx;
    this.offsetY = this.modalStartY + dy;
    this.modal.style.transform =
      `translate(${this.offsetX}px, ${this.offsetY}px)`;
  }

  _handleDragEnd() {
    this.isDragging = false;
    this.modal.classList.remove("is-dragging");
    document.removeEventListener("mousemove", this._onMouseMove);
    document.removeEventListener("mouseup", this._onMouseUp);
  }

  _sm() {
    return window.__settingsManagerInstance || null;
  }

  hasCustomBackground() {
    return Boolean(
      document.body.classList.contains("has-custom-bg") ||
        state.get("backgroundImage") ||
        state.get("randomBgMode") ||
        localStorage.getItem("has_idb_bg") === "true",
    );
  }

  async _searchLocation() {
    // One search at a time.
    if (this.els.fsLocInput.readOnly) return;
    const city = this.els.fsLocInput.value.trim();
    if (!city) return;
    this._sm()?.recordWeatherLocationSaveUse?.();
    const requestId = ++this._locationRequestId;
    this._locationController?.abort();
    const controller = new AbortController();
    this._locationController = controller;
    setBusy(this.els.fsLocInput, true);
    setBusy(this.els.fsLocSave, true);
    this.els.fsLocSave.textContent = "...";
    try {
      const results = getGeocodingResults(
        await fetchJson(
          `https://geocoding-api.open-meteo.com/v1/search?name=${
            encodeURIComponent(city)
          }&count=5&language=en&format=json`,
          { signal: controller.signal, timeoutMs: GEOCODING_TIMEOUT_MS },
        ),
      );
      if (requestId !== this._locationRequestId) return;
      if (results.length === 0) {
        showCustomModal(
          `Could not find any city with name "${city}". Try another name.`,
        );
        return;
      }
      const loc = await chooseGeocodingResult(results, city);
      if (requestId !== this._locationRequestId || !loc) return;
      {
        state.set("yd_city", loc.name);
        state.set("yd_lat", Number(loc.latitude));
        state.set("yd_lon", Number(loc.longitude));
        state.set("locationUpdate", Date.now());
        this.els.fsLocInput.value = loc.name;
        this.els.fsLocSave.textContent = "Saved";
        setTimeout(() => {
          if (requestId === this._locationRequestId) {
            this.els.fsLocSave.textContent = "Save";
          }
        }, 2000);
      }
    } catch (error) {
      if (
        error?.name !== "AbortError" && requestId === this._locationRequestId
      ) {
        console.error("Geocoding Error:", error);
        showCustomModal(
          "Could not look up that location. Check your connection and try again.",
        );
      }
    } finally {
      if (requestId === this._locationRequestId) {
        setBusy(this.els.fsLocInput, false);
        setBusy(this.els.fsLocSave, false);
        if (this.els.fsLocSave && this.els.fsLocSave.textContent === "...") {
          this.els.fsLocSave.textContent = "Save";
        }
      }
    }
  }

  // Theme rendering
  _renderThemes() {
    const sm = this._sm();
    if (!sm) return;

    const orderThemes = (themes, order) => {
      const byId = new Map(themes.map((theme) => [theme.id, theme]));
      const ordered = order.map((id) => byId.get(id)).filter(Boolean);
      const listed = new Set(order);
      return [...ordered, ...themes.filter((theme) => !listed.has(theme.id))];
    };

    const renderGrid = (container, themes, isGradient) => {
      container.replaceChildren();
      themes.forEach((theme) => {
        const btn = document.createElement("button");
        btn.className = `theme-preset-button ${isGradient ? "gradient" : ""}`;
        btn.dataset.themePresetId = theme.id;
        btn.dataset.themePresetKind = isGradient ? "gradient" : "normal";
        btn.textContent = theme.name;
        const badgeKey = theme.id === "theme-8"
          ? "lavenderMist"
          : theme.id === "dawn-bloom"
          ? "dawnBloom"
          : null;
        const badgeCountKey = badgeKey === "lavenderMist"
          ? "lavenderMistThemeUseCount"
          : badgeKey === "dawnBloom"
          ? "dawnBloomThemeUseCount"
          : null;
        if (badgeKey && (Number(state.get(badgeCountKey)) || 0) < 1) {
          const newSticker = this._newSticker("fs-theme-new-sticker");
          newSticker.dataset.themeFeatureBadge = badgeKey;
          btn.appendChild(newSticker);
        }
        if (isGradient) {
          btn.style.background = `linear-gradient(135deg, ${theme.colors[0]}, ${
            theme.colors[1]
          })`;
          btn.style.color = "#ffffff";
          btn.style.textShadow =
            "0 1px 3px rgba(0, 0, 0, 0.8), 0 0 2px rgba(0, 0, 0, 0.9)";
        } else {
          const rightColor = window.__getThemeRightColor
            ? window.__getThemeRightColor(theme)
            : theme.id === "theme-3"
            ? "#006EFF"
            : theme.id === "theme-7"
            ? "#91AA5B"
            : theme.colors["--accent-color"];
          btn.style.background = `linear-gradient(135deg, ${
            theme.colors["--bg-primary"]
          } 50%, ${rightColor} 50%)`;
          btn.style.color = "#ffffff";
          btn.style.textShadow =
            "0 1px 3px rgba(0, 0, 0, 0.8), 0 0 2px rgba(0, 0, 0, 0.9)";
          btn.style.borderColor = "var(--border-color)";
        }
        btn.addEventListener("click", async () => {
          if (
            await sm.applySelectedTheme(theme, isGradient)
          ) {
            sm.recordThemePresetUse?.(theme.id);

            setTimeout(() => {
              this._syncColorPickers();
              this._updateColorControlsState();
            }, 50);
          }
        });
        container.appendChild(btn);
      });
    };

    if (window.__YDD_THEMES) {
      renderGrid(
        this.els.fsNormalThemes,
        orderThemes(window.__YDD_THEMES.normal, FULL_NORMAL_THEME_ORDER),
        false,
      );
      renderGrid(
        this.els.fsGradientThemes,
        orderThemes(window.__YDD_THEMES.gradient, FULL_GRADIENT_THEME_ORDER),
        true,
      );
    }
  }

  updateFeatureBadge(key, hidden = null) {
    const elements = {
      glassmorphismUseCount: this.els.fsGlassNewSticker,
      fontFamilyUseCount: this.els.fsFontFamilyNewSticker,
    };
    const badge = elements[key];
    const shouldHide = hidden === null
      ? (Number(state.get(key)) || 0) >= 1
      : hidden;
    if (badge) badge.hidden = shouldHide;
  }

  _renderSavedThemes() {
    const container = this.els.fsSavedThemes;
    if (!container) return;
    container.replaceChildren();
    const sm = this._sm();
    const savedThemes = state.get("userSavedThemes") || [];

    for (let i = 0; i < 5; i++) {
      const theme = savedThemes[i];
      const btn = document.createElement("div");
      btn.className = "saved-preset-button";
      if (theme) {
        const rightColor = window.__getThemeRightColor
          ? window.__getThemeRightColor(theme)
          : theme.colors["--accent-color"];
        btn.classList.add("filled");
        btn.textContent = theme.name;
        btn.style.background = `linear-gradient(135deg, ${
          theme.colors["--bg-primary"]
        } 50%, ${rightColor} 50%)`;
        btn.style.color = "#ffffff";
        btn.style.textShadow =
          "0 1px 3px rgba(0, 0, 0, 0.8), 0 0 2px rgba(0, 0, 0, 0.9)";
        btn.style.borderColor = "var(--border-color)";
        const applySavedTheme = async () => {
          if (sm) {
            if (await sm.applySelectedTheme(theme)) {
              setTimeout(() => {
                this._syncColorPickers();
                this._updateColorControlsState();
              }, 50);
            }
          }
        };
        btn.addEventListener("click", applySavedTheme);
        makeKeyboardInteractive(btn, applySavedTheme, `Apply ${theme.name}`);
        const del = document.createElement("button");
        del.className = "delete-preset";
        del.textContent = "×";
        del.setAttribute("aria-label", `Delete ${theme.name}`);
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          state.update(
            "userSavedThemes",
            (themes = []) => withoutSavedTheme(themes, theme.id),
          );
          this._renderSavedThemes();
          if (sm) sm.renderSavedThemes();
        });
        btn.appendChild(del);
      } else {
        btn.textContent = "Empty";
      }
      container.appendChild(btn);
    }
  }

  _syncColorPickers() {
    const mapping = {
      "--bg-primary": "fs-color-bg-primary",
      "--bg-secondary": "fs-color-bg-secondary",
      "--bg-tertiary": "fs-color-bg-tertiary",
      "--accent-color": "fs-color-accent",
      "--text-primary": "fs-color-text-primary",
      "--text-secondary": "fs-color-text-secondary",
      "--text-placeholder": "fs-color-text-placeholder",
      "--glow-color": "fs-color-glow",
    };
    Object.entries(mapping).forEach(([cssVar, pickerId]) => {
      const el = document.getElementById(pickerId);
      if (el) {
        const val = toPickerColor(
          pendingThemeColor(cssVar) || state.get(`custom-${cssVar}`) ||
            getComputedStyle(document.body).getPropertyValue(cssVar).trim(),
        );
        if (val) el.value = val;
      }
    });
    const gradientValues = [
      state.get("gradientColor1") ||
      getComputedStyle(document.body).getPropertyValue("--gradient-color-1")
        .trim(),
      state.get("gradientColor2") ||
      getComputedStyle(document.body).getPropertyValue("--gradient-color-2")
        .trim(),
    ].map(toPickerColor);
    ["fs-color-gradient-1", "fs-color-gradient-2"].forEach(
      (id, index) => {
        const picker = document.getElementById(id);
        if (picker && gradientValues[index]) {
          picker.value = gradientValues[index];
        }
      },
    );
  }

  _updateColorControlsState() {
    const hasBg = this.hasCustomBackground();
    const isGradient =
      document.body.classList.contains("gradient-mode-active") ||
      state.get("gradientModeActive") === true;
    const disabled = hasBg || isGradient;

    if (this.els.fsGenerateThemeBtn) {
      const generatorDisabled = disabled || this._generateThemeCooldown;
      this.els.fsGenerateThemeBtn.disabled = generatorDisabled;
      this.els.fsGenerateThemeBtn.setAttribute(
        "aria-disabled",
        String(generatorDisabled),
      );
    }

    if (this.els.fsColorControls) {
      this.els.fsColorControls.style.opacity = hasBg ? "0.4" : "1";
      this.els.fsColorControls.style.pointerEvents = hasBg ? "none" : "auto";
      this.els.fsColorControls.querySelectorAll(".fs-normal-color-row").forEach(
        (row) => {
          const active = !isGradient && !hasBg;
          row.classList.toggle("hidden", !active);
          row.querySelectorAll("input").forEach((
            input,
          ) => (input.disabled = !active));
        },
      );
      this.els.fsColorControls.querySelectorAll(".fs-gradient-color-row")
        .forEach((row) => {
          const active = isGradient && !hasBg;
          row.classList.toggle("hidden", !active);
          row.querySelectorAll("input").forEach((
            input,
          ) => (input.disabled = !active));
        });
    }
    if (this.els.fsColorWarning) {
      this.els.fsColorWarning.textContent = hasBg
        ? "Advanced options are unavailable while a wallpaper is applied."
        : "";
      this.els.fsColorWarning.classList.toggle("hidden", !hasBg);
    }
    this._updateControlAvailability();
  }

  _updateControlAvailability() {
    const hasBg = this.hasCustomBackground();
    const isGradient =
      document.body.classList.contains("gradient-mode-active") ||
      state.get("gradientModeActive") === true;
    const autoThemeDisabled = hasBg;
    const glowDisabled = hasBg || isGradient;
    const glassDisabled = hasBg || isGradient;

    const setDisabled = (input, row, disabled) => {
      if (input) input.disabled = disabled;
      if (row) row.classList.toggle("disabled", disabled);
    };
    setDisabled(
      this.els.fsAutoTheme,
      this.els.fsAutoThemeRow,
      autoThemeDisabled,
    );
    setDisabled(this.els.fsGlow, this.els.fsGlowRow, glowDisabled);
    setDisabled(this.els.fsGlass, this.els.fsGlassRow, glassDisabled);

    const darkModeAvailable = this.isDefaultThemeModeAvailable();
    setDisabled(this.els.fsDark, this.els.fsDarkRow, !darkModeAvailable);
    if (this.els.fsDark) {
      this.els.fsDark.checked = darkModeAvailable &&
        state.get("darkMode") === true;
    }

    const widgetControl = state.get("widgetControl") || "all";
    const weatherVisible = [
      "all",
      "weather-only",
      "search-weather",
      "weather-quote",
    ].includes(widgetControl);
    const latitude = state.get("yd_lat");
    const longitude = state.get("yd_lon");
    const hasLocation = latitude !== null &&
      latitude !== undefined &&
      latitude !== "" &&
      longitude !== null &&
      longitude !== undefined &&
      longitude !== "" &&
      Number.isFinite(Number(latitude)) &&
      Number.isFinite(Number(longitude)) &&
      Number(latitude) >= -90 &&
      Number(latitude) <= 90 &&
      Number(longitude) >= -180 &&
      Number(longitude) <= 180;
    const temperatureDisabled = !weatherVisible || !hasLocation;
    setDisabled(
      this.els.fsTempUnit,
      this.els.fsTempUnitRow,
      temperatureDisabled,
    );
    setDisabled(
      this.els.fsTempDisplay,
      this.els.fsTempDisplayRow,
      temperatureDisabled,
    );

    this._updateSearchSuggestionRelayAvailability();
  }

  _updateSearchSuggestionRelayAvailability() {
    const customMode = state.get("searchSuggestionMode") === "history-custom";
    const row = this.els.fsSearchSuggestionProxyRow;
    const input = this.els.fsSearchSuggestionProxy;

    if (row) {
      row.classList.toggle("disabled", !customMode);
      row.setAttribute("aria-disabled", String(!customMode));
    }
    if (input) {
      input.disabled = !customMode;
      input.setAttribute("aria-disabled", String(!customMode));
    }
  }

  isDarkModeAvailable() {
    const sm = this._sm();
    return sm?.isDarkModeAvailable?.() === true;
  }

  isDefaultThemeModeAvailable() {
    return this.isDarkModeAvailable();
  }

  // Background controls
  _updateBgState() {
    const hasBg = this.hasCustomBackground();
    const mode = state.get("randomBgMode");
    const schedule = state.get("randomBgSchedule") || "1m";

    if (this.els.fsRandomBgSchedule) {
      this.els.fsRandomBgSchedule.value = schedule;
      this.els.fsRandomBgSchedule.classList.toggle("hidden", mode !== "random");
    }
    this.updateRandomBackgroundBadge();
    if (this.els.fsRndBtn) {
      this.els.fsRndBtn.classList.toggle("hidden", mode === "random");
    }

    if (this.els.fsRemoveBg) {
      this.els.fsRemoveBg.classList.toggle("hidden", !hasBg);
    }
    if (this.els.fsFreezeBtn) {
      const frozen = mode === "freeze";
      this.els.fsFreezeBtn.textContent = frozen ? "Unfreeze" : "Freeze";
      this.els.fsFreezeBtn.classList.toggle("is-selected", frozen);
      this.els.fsFreezeBtn.classList.toggle(
        "hidden",
        !frozen && mode !== "random",
      );
    }
    if (this.els.fsBlurRow) {
      this.els.fsBlurRow.classList.toggle("hidden", !hasBg);
    }
    if (this.els.fsDimRow) {
      this.els.fsDimRow.classList.toggle("hidden", !hasBg);
    }
    this.els.fsKeptRow?.classList.toggle(
      "hidden",
      localStorage.getItem("has_kept_bg") !== "true",
    );

    this._updateColorControlsState();
  }

  // Shortcut editor
  _renderShortcutEditor() {
    const list = this.els.fsShortcutList;
    if (!list) return;
    list.replaceChildren();
    const shortcuts = state.get("userShortcuts") || [];

    shortcuts.forEach((s, index) => {
      const { id } = s;
      const div = this._el("div", {
        className: "shortcut-editor-item",
        draggable: "true",
      });
      div.dataset.index = index;

      const handle = this._el("div", {
        className: "drag-handle",
        title: "Drag to reorder",
        textContent: "☰",
      });

      const iconContainer = this._el("div", {
        className: "icon-container",
        style: { position: "relative", cursor: "pointer" },
        title: "Click to upload custom icon",
      });
      const img = this._el("img", {
        className: "icon",
        alt: `${s.name} icon`,
      });
      const fileInput = this._el("input", {
        type: "file",
        accept: "image/*",
        style: { display: "none" },
      });
      iconContainer.append(img, fileInput);
      let letter = null;
      loadShortcutIcon(img, s, () => {
        img.style.display = "none";
        letter = createLetterIcon(s.name, "icon ydd-letter-icon");
        iconContainer.appendChild(letter);
      });
      const chooseIcon = () => fileInput.click();
      iconContainer.addEventListener("click", chooseIcon);
      makeKeyboardInteractive(
        iconContainer,
        chooseIcon,
        `Change ${s.name} icon`,
      );

      const inputsDiv = this._el("div", { className: "inputs" });
      const nameInput = this._el("input", {
        type: "text",
        className: "ydd-field ydd-field--compact name-input",
        value: s.name,
        placeholder: "Name",
        maxlength: "35",
        "aria-label": `${s.name} shortcut name`,
      });
      const urlInput = this._el("input", {
        type: "text",
        className: "ydd-field ydd-field--compact url-input",
        value: s.url,
        placeholder: "URL",
        maxlength: "2048",
        "aria-label": `${s.name} shortcut URL`,
      });
      const unsupportedNote = this._el("small", {
        className: "shortcut-unsupported-note",
        textContent: UNSUPPORTED_LINK_NOTE,
      });
      unsupportedNote.hidden = isNavigableUrl(s.url);
      inputsDiv.append(nameInput, urlInput, unsupportedNote);

      const nameTyped = trackUserInput(nameInput);
      const urlTyped = trackUserInput(urlInput);
      // A field the user did not type in is left as stored.
      const typed = () => [
        nameTyped.edited ? nameInput.value : undefined,
        urlTyped.edited ? urlInput.value : undefined,
      ];
      const triggerSave = () => {
        const sm = this._sm();
        if (!sm) return;
        const accepted = sm.updateShortcut(id, ...typed());
        nameTyped.reset();
        urlTyped.reset();
        const saved = itemByRef(state.get("userShortcuts") || [], id);
        if (!saved) {
          this._renderShortcutEditor();
          return;
        }
        if (!accepted) {
          nameInput.value = saved.name;
          urlInput.value = saved.url;
        }
        unsupportedNote.hidden = isNavigableUrl(saved.url);
      };
      nameInput.addEventListener("blur", triggerSave);
      urlInput.addEventListener("blur", triggerSave);

      const actionsDiv = this._el("div", { className: "actions" });
      const resetIconBtn = this._createResetIconButton(
        "Reset Custom Icon",
        () => {
          const sm = this._sm();
          if (!sm) return;
          sm.updateShortcut(id, ...typed(), null, true);
          this._renderShortcutEditor();
        },
      );
      resetIconBtn.setAttribute("aria-label", `Reset ${s.name} custom icon`);
      // It discards an uploaded picture, unlike the other reset arrows.
      resetIconBtn.classList.add("ydd-button--danger-hover");
      // Keeps its space, so Delete stays where it is.
      resetIconBtn.classList.toggle("is-invisible", !s.customIcon);
      const delBtn = this._el("button", {
        type: "button",
        className:
          "ydd-button ydd-button--icon ydd-button--compact ydd-button--danger-hover action-btn delete",
        title: "Delete",
        "aria-label": `Delete ${s.name} shortcut`,
      });
      delBtn.appendChild(createDeleteIcon());
      delBtn.addEventListener("click", () => {
        const sm = this._sm();
        if (sm) {
          sm.deleteShortcut(id);
          this._renderShortcutEditor();
        }
      });

      fileInput.addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          await validateImageBlob(file, {
            maxBytes: 2 * 1024 * 1024,
            maxWidth: 4096,
            maxHeight: 4096,
            maxPixels: 16_000_000,
          });
        } catch (error) {
          await showCustomModal(error.message);
          fileInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
          const tempImg = new Image();
          tempImg.onload = () => {
            const dataUrl = encodeShortcutIcon(tempImg);
            const sm = this._sm();
            if (sm?.updateShortcut(id, ...typed(), dataUrl)) {
              img.onload = img.onerror = null;
              letter?.remove();
              img.style.display = img.style.visibility = "";
              img.src = dataUrl;
              resetIconBtn.classList.remove("is-invisible");
            }
          };
          tempImg.onerror = () =>
            showCustomModal("The icon could not be decoded.");
          tempImg.src = ev.target.result;
        };
        reader.readAsDataURL(file);
        fileInput.value = "";
      });

      actionsDiv.append(resetIconBtn, delBtn);
      div.append(handle, iconContainer, inputsDiv, actionsDiv);

      div.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", id);
        div.classList.add("dragging");
        list.classList.add("is-reordering");
      });
      div.addEventListener("dragend", () => {
        div.classList.remove("dragging");
        list.classList.remove("is-reordering");
      });
      div.addEventListener("dragover", (e) => e.preventDefault());
      div.addEventListener("drop", (e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData("text/plain");
        const sm = this._sm();
        if (sm) {
          sm.reorderShortcuts(from, id);
          this._renderShortcutEditor();
        }
      });

      list.appendChild(div);
    });
  }

  _createResetIconButton(title, onClick) {
    const button = this._el("button", {
      type: "button",
      className:
        "ydd-button ydd-button--icon ydd-button--compact action-btn reset",
      title,
    }, [createResetIcon()]);
    button.addEventListener("click", onClick);
    return button;
  }

  // The key and link lists are drawn again after every change. The control that
  // had the keyboard gets it back; a reset button that has just gone hands it
  // to its row.
  _holdFocus(container) {
    const active = document.activeElement;
    const id = active && container.contains(active) ? active.id : "";
    const visible = Boolean(id) && active.matches(":focus-visible");
    return () => {
      if (!id) return;
      let target = document.getElementById(id);
      if (target?.classList.contains("is-invisible")) {
        target = target.closest(".key-row")
          ?.querySelector("input:checked, input[type=checkbox]");
      }
      target?.focus({ preventScroll: true, focusVisible: visible });
    };
  }

  async _resetKeyBinding(action) {
    const defaults = DEFAULT_KEY_MAP[action];
    if (!defaults) return;

    const currentMap = state.get("keyMap") || {};
    const defaultKey = defaults.key;
    const getEntry = (entry) =>
      typeof entry === "string" ? { key: entry, enabled: true } : entry || {};
    const conflictAction = Object.keys(currentMap).find((key) => {
      if (key === action) return false;
      const entry = getEntry(currentMap[key]);
      return entry.enabled !== false && entry.key === defaultKey;
    });

    if (conflictAction) {
      const conflictLabel = KEY_LABELS[conflictAction] || conflictAction;
      const decision = await showCustomModal(
        `The default key “${defaultKey.toUpperCase()}” is already assigned to ${conflictLabel}. Swap the two keys so both shortcuts remain available?`,
        true,
        false,
        [
          {
            text: "Swap keys",
            value: "swap",
            width: "120px",
            variant: "primary",
          },
          {
            text: "Cancel",
            value: "cancel",
            width: "120px",
          },
        ],
      );
      if (decision !== "swap") return;

      const displaced = getEntry(currentMap[action]);
      const displacedKey = displaced.key;
      const displacedOwner = Object.keys(currentMap).find((key) => {
        if (key === action || key === conflictAction) return false;
        const entry = getEntry(currentMap[key]);
        return entry.enabled !== false && entry.key === displacedKey;
      });
      if (!displacedKey || displacedKey === defaultKey || displacedOwner) {
        await showCustomModal(
          "These shortcuts already contain another key conflict. Change the conflicting shortcut first, then try resetting this one again.",
        );
        return;
      }

      state.update("keyMap", (map) => ({
        ...map,
        [action]: structuredClone(defaults),
        [conflictAction]: {
          ...getEntry(map?.[conflictAction]),
          key: displaced.key || defaults.key,
        },
      }));
      this._renderKeyEditor();
      return;
    }

    state.update(
      "keyMap",
      (map) => ({ ...map, [action]: structuredClone(defaults) }),
    );
    this._renderKeyEditor();
  }

  // Key editor
  _renderKeyEditor() {
    const container = this.els.fsKeyList;
    if (!container) return;
    const restoreFocus = this._holdFocus(container);
    container.replaceChildren();
    if (this.els.fsKeyNoteContainer) {
      this.els.fsKeyNoteContainer.replaceChildren();
    }

    if (this._activeKeyCleanup) {
      this._activeKeyCleanup();
    }

    const map = state.get("keyMap");
    const labels = KEY_LABELS;

    const hasChanges = Object.keys(labels).some((action) => {
      const current = map[action] || DEFAULT_KEY_MAP[action];
      const baseline = DEFAULT_KEY_MAP[action];
      return (
        !baseline ||
        current.key !== baseline.key ||
        current.enabled !== baseline.enabled
      );
    });
    this.els.fsResetKeys?.classList.toggle("is-invisible", !hasChanges);

    Object.entries(labels).forEach(([action, labelText]) => {
      let data = map[action];
      if (!data || typeof data !== "object") {
        data = DEFAULT_KEY_MAP[action] || { key: "?", enabled: false };
      }

      const row = this._el("div", { className: "key-row" });
      const label = this._el("span", {
        className: "shortcut-key-label",
        textContent: labelText,
      });
      const usageCountKey = action === "settings"
        ? "settingsShortcutUseCount"
        : action === "miniSettings"
        ? "miniSettingsShortcutUseCount"
        : null;
      if (usageCountKey && (Number(state.get(usageCountKey)) || 0) < 1) {
        const updatedSticker = this._el(
          "span",
          { className: "fs-shortcut-updated-sticker" },
          [createFeatureBadge("updated")],
        );
        label.appendChild(updatedSticker);
      }
      row.appendChild(label);

      const controls = this._el("div", { className: "key-controls" });
      const baseline = DEFAULT_KEY_MAP[action];
      const changed = !baseline ||
        data.key !== baseline.key ||
        data.enabled !== baseline.enabled;
      const resetButton = this._createResetIconButton(
        `Reset ${labelText}`,
        () => this._resetKeyBinding(action),
      );
      resetButton.id = `fs-key-reset-${action}`;
      resetButton.classList.toggle("is-invisible", !changed);

      if (data.fixed) {
        const status = this._el("span", {
          className: `key-fixed-status ${data.enabled ? "active" : "inactive"}`,
          textContent: data.enabled ? "ACTIVE" : "INACTIVE",
          style: {
            fontWeight: "bold",
            padding: "0.4rem 1rem",
            minWidth: "60px",
            textAlign: "center",
            fontSize: "0.85rem",
            color: data.enabled
              ? "var(--accent-color)"
              : "var(--text-secondary)",
          },
        });
        controls.appendChild(status);
      } else {
        const btn = this._el("button", {
          // The list is drawn again after a change; the id finds it again.
          id: `fs-key-button-${action}`,
          className: `key-btn ${!data.enabled ? "disabled" : ""}`,
          textContent: (data.key || "?").toUpperCase(),
        });
        btn.disabled = !data.enabled;

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this._activeKeyCleanup) this._activeKeyCleanup();

          const originalText = btn.textContent;
          btn.textContent = "...";
          btn.classList.add("listening");
          btn.style.borderColor = "var(--accent-color)";

          const handler = (event) => {
            event.preventDefault();
            event.stopPropagation();
            document.removeEventListener("keydown", handler, true);
            this._activeKeyCleanup = null;
            btn.classList.remove("listening");
            btn.style.borderColor = "";

            const pressedKey = getBindableKey(event);
            if (!pressedKey) {
              btn.textContent = "Invalid!";
              btn.style.borderColor = "#e53e3e";
              setTimeout(() => {
                btn.textContent = originalText;
                btn.style.borderColor = "";
              }, 1000);
              return;
            }
            if (
              (pressedKey >= "1" && pressedKey <= "9") ||
              pressedKey === "z" ||
              pressedKey === "v"
            ) {
              btn.textContent = "Reserved!";
              btn.style.borderColor = "#e53e3e";
              setTimeout(() => {
                btn.textContent = originalText;
                btn.style.borderColor = "";
              }, 1000);
              return;
            }
            const currentMap = state.get("keyMap");
            const existingAction = Object.keys(currentMap).find((k) => {
              const item = currentMap[k];
              const itemKey = typeof item === "object" ? item.key : item;
              return itemKey === pressedKey && k !== action && item.enabled;
            });

            if (existingAction) {
              btn.textContent = "Taken!";
              btn.style.borderColor = "#e53e3e";
              setTimeout(() => {
                btn.textContent = originalText;
                btn.style.borderColor = "";
              }, 1000);
              return;
            }
            state.update(
              "keyMap",
              (map) => ({
                ...map,
                [action]: { key: pressedKey, enabled: true },
              }),
            );
            this._renderKeyEditor();
          };

          this._activeKeyCleanup = () => {
            document.removeEventListener("keydown", handler, true);
            btn.textContent = originalText;
            btn.classList.remove("listening");
            btn.style.borderColor = "";
            this._activeKeyCleanup = null;
          };
          document.addEventListener("keydown", handler, { capture: true });
        });

        controls.appendChild(btn);
      }

      const { wrapper: toggleLabel, input: checkbox } = this._toggle(
        `fs-key-${action}`,
        "ydd-switch ydd-switch--mini",
      );
      checkbox.setAttribute("aria-label", `${labelText} shortcut`);
      checkbox.checked = data.enabled;
      checkbox.addEventListener("change", () => {
        state.update("keyMap", (map) => ({
          ...map,
          [action]: { ...(map?.[action] || data), enabled: checkbox.checked },
        }));
        this._renderKeyEditor();
      });
      controls.appendChild(toggleLabel);
      controls.appendChild(resetButton);

      row.appendChild(controls);
      container.appendChild(row);
    });

    const note = this._el("div", {
      className: "settings-note",
      style: { marginTop: "1rem" },
    });
    note.appendChild(
      this._el("p", {}, [
        document.createTextNode("Keys "),
        this._el("strong", { textContent: "1-9" }),
        document.createTextNode(" are reserved for "),
        this._el("strong", { textContent: "Shortcuts" }),
        this._el("br"),
        document.createTextNode("Press "),
        this._el("strong", { textContent: "Z" }),
        document.createTextNode(" for "),
        this._el("strong", { textContent: "Zen Mode" }),
        document.createTextNode(", "),
        this._el("strong", { textContent: "V" }),
        document.createTextNode(" for "),
        this._el("strong", { textContent: "Voice Search" }),
      ]),
    );
    if (this.els.fsKeyNoteContainer) {
      this.els.fsKeyNoteContainer.appendChild(note);
    } else container.appendChild(note);
    restoreFocus();
  }

  // Link target editor
  //
  // The rows are built once and then only set, so the control in use stays.
  _renderLinkDirectionEditor() {
    const container = this.els.fsLinkDirList;
    if (!container) return;

    let targets = state.get("linkTargets");
    if (!targets) {
      targets = { ...CONFIG.defaults.linkTargets };
      state.set("linkTargets", targets);
    }
    this._linkRows ||= this._buildLinkDirectionRows(container);

    const restoreFocus = this._holdFocus(container);
    const defaults = CONFIG.defaults.linkTargets;
    Object.entries(this._linkRows).forEach(
      ([key, { choice, resetButton }]) => {
        choice.value = (targets[key] || "_blank") === "_blank"
          ? "_blank"
          : "_self";
        resetButton.classList.toggle(
          "is-invisible",
          targets[key] === defaults[key],
        );
      },
    );
    restoreFocus();
  }

  _buildLinkDirectionRows(container) {
    const labels = {
      ai: "AI Tools & Socials",
      apps: "Google Apps",
      shortcuts: "Shortcuts",
      searchOpen: "Search Open Button",
      news: "News Stories",
    };

    container.replaceChildren();
    return Object.fromEntries(
      Object.entries(labels).map(([key, labelText]) => {
        const resetButton = this._createResetIconButton(
          `Reset ${labelText}`,
          () => {
            state.update("linkTargets", (stored) => ({
              ...stored,
              [key]: CONFIG.defaults.linkTargets[key],
            }));
            this._renderLinkDirectionEditor();
          },
        );
        resetButton.id = `fs-link-reset-${key}`;
        const row = this._el("div", { className: "key-row" });
        const name = this._el("span", {
          id: `fs-link-${key}-label`,
          textContent: labelText,
        });
        row.appendChild(name);

        const choice = createSegmented(`fs-link-${key}`, [
          ["_blank", "New tab"],
          ["_self", "Same tab"],
        ]);
        choice.classList.add("ydd-segmented--compact");
        choice.setAttribute("aria-labelledby", name.id);
        choice.addEventListener("change", () => {
          state.update("linkTargets", (stored) => ({
            ...stored,
            [key]: choice.value,
          }));
          this._renderLinkDirectionEditor();
        });

        const controls = this._el("div", { className: "key-controls" });
        controls.append(choice, resetButton);
        row.appendChild(controls);
        container.appendChild(row);
        return [key, { choice, resetButton }];
      }),
    );
  }
}
// [src/modules/settingsModal.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
