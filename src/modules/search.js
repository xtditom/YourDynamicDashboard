import { moveItem } from "../items.js";
import { setBusy } from "../controls.js";
import { openModalLayer } from "../modalLayers.js";
import { state } from "../state.js";
import { onMotionChange, prefersReducedMotion } from "../motion.js";
import { widgetVisibility } from "../widgetVisibility.js";
import { isAllowed, onConsentChange, voiceNoticeAccepted } from "../consent.js";
import { confirmVoiceNotice } from "./consentPrompt.js";
import {
  BROWSER_SEARCH_ID,
  CONFIG,
  SEARCH_PROVIDERS,
  SEARCH_SUGGESTION_MODES,
  SEARCH_SUGGESTIONS,
} from "../config.js";
import {
  completeDefaultTask,
  createHoverPauseTimer,
  createLetterIcon,
  getIconUrl,
  getItemIcon,
  makeKeyboardInteractive,
  openLink,
  playNotificationSound,
  searchWithBrowser,
  showCustomModal,
} from "../utils.js";
import { BANG_MAP } from "./palette.js";
import {
  isOnlineSuggestionMode,
  MAX_QUERY_LENGTH,
  SuggestionEngine,
} from "./suggestions.js";
import {
  MAX_CUSTOM_SEARCH_ENGINES,
  MAX_CUSTOM_SEARCH_NAME_LENGTH,
  MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH,
  MAX_CUSTOM_SEARCH_QUERY_PARAMS,
  MAX_CUSTOM_SEARCH_URL_LENGTH,
  MAX_CUSTOM_TOOL_ICON_LENGTH,
  normalizeHttpUrl,
  validateImageBlob,
} from "../validators.js";
import {
  isLikelySearchProviderUrl,
  SEARCH_QUERY_PARAMETER_CANDIDATES,
} from "../keywords.js";

// Search configuration
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const CUSTOM_SEARCH_ICON_SIZE = 128;
const CUSTOM_SEARCH_ICON_MAX_BYTES = 5 * 1024 * 1024;
const CUSTOM_SEARCH_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
]);
const GOOGLE_PROVIDER_ID = "google";
const GOOGLE_AI_ICON = "google-ai.png";
const GOOGLE_AI_QUERY_PARAMETER = "udm";
const GOOGLE_AI_QUERY_VALUE = "50";
// Google's documented way into AI Mode, for Open.
const GOOGLE_AI_MODE_URL = "https://www.google.com/ai";
const GOOGLE_AI_HINT_DURATION_MS = 8 * 1000;
const GOOGLE_AI_HINT_MAX_SHOWS = 5;

// Search module
export class Search {
  constructor() {
    this.els = {
      form: document.getElementById("search-form"),
      input: document.getElementById("search-input"),
      searchBtn: document.getElementById("search-button"),
      openBtn: document.getElementById("open-site-button"),
      providerBtn: document.getElementById("search-provider-button"),
      providerIcon: document.getElementById("current-provider-icon"),
      voiceBtn: document.getElementById("voice-search-btn"),
      dropdown: document.getElementById("search-dropdown"),
      engineList: document.getElementById("dropdown-engines"),
      customEngineSection: document.getElementById("dropdown-custom-section"),
      customEngineList: document.getElementById("dropdown-custom-engines"),
      customEngineAction: document.getElementById(
        "custom-search-engine-action",
      ),
      platformList: document.getElementById("dropdown-platforms"),
    };

    if (!this.els.form) return;

    this._dropdownHomeParent = this.els.dropdown?.parentNode || this.els.form;
    this._dropdownHomeNextSibling = this.els.dropdown?.nextSibling || null;
    // Google was the default before Browser Default, and a default is not
    // stored: with its AI badge on, Google had been chosen.
    if (
      state.get("googleAiSearchActive") === true &&
      !state.load("searchProvider").stored
    ) {
      state.set("searchProvider", { id: GOOGLE_PROVIDER_ID, type: "engines" });
    }
    this.current = this.getValidProvider(state.get("searchProvider"));
    this.customSearchEditMode = false;
    this._customSearchDragSourceId = null;
    this._customSearchDragOccurred = false;
    this.customSearchModal = null;
    this._customSearchConfirmOpen = false;
    this._historyDropdownEl = null;
    this._blurTimer = null;
    this._dropdownCloseTimer = null;
    this._quoteRestoreTimer = null;
    this._historyExpiryTimer = null;
    this._googleAiHintTimer = null;
    this._googleAiHintElement = null;
    this._historyModalClose = null;
    this.recognition = null;
    this.isListening = false;
    this._voiceStartPending = false;
    this._voiceStartId = 0;
    this._voiceNoticeOpen = false;
    this._voicePlaceholderBeforeStart = null;
    this._typewriterTimer = null;
    this._typewriterInterval = null;
    this._typewriterRunId = 0;
    // The suggestion the placeholder is typing or showing.
    this._suggestion = "";
    this._resizeHandler = () => {
      if (this._historyDropdownEl) this.renderSuggestionsForCurrentInput();
      if (this.els.dropdown?.classList.contains("search-dropdown-overlay")) {
        this._positionProviderDropdownOverlay();
      }
    };
    this.currentFilteredHistory = [];
    this.suggestions = new SuggestionEngine();
    this._suggestionDebounceTimer = null;
    this._suggestionController = null;
    this._suggestionRequestId = 0;
    this._onlineSuggestions = [];
    this._onlineSuggestionQuery = "";
    this._onlineRequestCompletedQuery = "";
    this._suggestionItems = [];
    this._activeSuggestionIndex = -1;
    this._quoteHiddenBySearch = false;
    this.init();
    window.YD_Search = this;
  }

  // Provider management
  getCustomSearchEngines() {
    return (state.get("customSearchEngines") || []).map((provider) => ({
      ...provider,
      providerType: "engines",
      isCustom: true,
    }));
  }

  getProviders(type) {
    return type === "engines"
      ? [...SEARCH_PROVIDERS.engines, ...this.getCustomSearchEngines()]
      : [...(SEARCH_PROVIDERS[type] || [])];
  }

  getProvider(id, type) {
    return this.getProviders(type).find((provider) => provider.id === id) ||
      null;
  }

  getValidProvider(value) {
    const providers = this.getProviders(value?.type);
    if (
      Array.isArray(providers) &&
      providers.some((provider) => provider.id === value.id)
    ) {
      return { id: value.id, type: value.type };
    }

    const fallback = { ...CONFIG.defaults.searchProvider };
    state.set("searchProvider", fallback);
    return fallback;
  }

  // Event wiring
  init() {
    this.els.input.setAttribute("role", "combobox");
    this.els.input.setAttribute("aria-autocomplete", "list");
    this.els.input.setAttribute("aria-controls", "sh-quick-dropdown");
    this.els.input.setAttribute("aria-expanded", "false");
    this.renderProviderDropdown();
    this.updateUI();
    this.updateButtons();
    this.els.customEngineAction?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!this.getCustomSearchEngines().length) {
        this.openCustomSearchEngineModal();
        return;
      }
      this.customSearchEditMode = !this.customSearchEditMode;
      this.renderProviderDropdown();
    });
    this.startTypewriterEffect();
    window.addEventListener("resize", this._resizeHandler);

    state.subscribe((key, value, meta) => {
      if (meta?.remote) this.showRemoteChange(key, value);
      if (key === "linkTargets") this.updateButtons();
      if (key === "hideVoiceSearch") this.updateVoiceButton();
      if (key === "googleAiSearchActive") {
        this.updateUI();
        this.updateButtons();
        this.updateGoogleAiBadge();
      }
      if (key === "widgetControl") this.syncTypewriterVisibility();
      if (key === "searchHistory" || key === "searchAutoDeleteDays") {
        this.pruneExpiredHistory();
      }
      if (key === "searchSuggestionMode" && this._historyDropdownEl) {
        this.renderSuggestionsForCurrentInput();
      }
      if (key === "customSearchEngines") {
        this.current = this.getValidProvider(this.current);
        this.renderProviderDropdown();
        this.updateUI();
        this.updateButtons();
      }
    });
    onMotionChange((reduced) => this.applyTypewriterMotion(reduced));
    onConsentChange((changed) => {
      if (changed.has("icons")) {
        this.renderProviderDropdown();
        this.updateUI();
      }
      if (changed.has("suggestions")) {
        this._cancelOnlineSuggestions();
        this._onlineSuggestions = [];
        this._onlineRequestCompletedQuery = "";
        if (this._historyDropdownEl) this.renderSuggestionsForCurrentInput();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pauseTypewriter();
      else this.resumeTypewriter();
    });
    this.pruneExpiredHistory();

    this.els.input.addEventListener("input", (e) => {
      this.updateButtons();
      const val = e.target.value;

      if (val.endsWith(" ") && (val.startsWith("!") || val.startsWith("/"))) {
        const bangKey = val.trim().substring(1).toLowerCase();
        const target = BANG_MAP[bangKey];
        if (target) {
          this.setProvider(target.id, target.type);
          this.els.input.value = "";
          this.updateButtons();
          this.renderSuggestionsForCurrentInput();
          return;
        }
      }

      this.renderSuggestionsForCurrentInput();
    });

    this.els.input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!this._suggestionItems.length) return;
        e.preventDefault();
        const direction = e.key === "ArrowDown" ? 1 : -1;
        const next = this._activeSuggestionIndex + direction;
        this._setActiveSuggestion(
          next < 0
            ? this._suggestionItems.length - 1
            : next >= this._suggestionItems.length
            ? 0
            : next,
        );
        return;
      }

      if (e.key === "Escape" && this._historyDropdownEl) {
        e.preventDefault();
        this._removeHistoryDropdown();
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        if (this._activeSuggestionIndex >= 0) {
          const item = this._suggestionItems[this._activeSuggestionIndex];
          if (item) {
            this._selectSuggestion(item);
            return;
          }
        }
        const val = this.els.input.value.trim();
        if (!val) return;

        this.handleSubmit(new Event("submit"));
      }
    });

    this.els.input.addEventListener("focus", () => {
      clearTimeout(this._blurTimer);
      this.renderSuggestionsForCurrentInput();
    });
    this.els.input.addEventListener("blur", () => {
      this._blurTimer = setTimeout(() => this._removeHistoryDropdown(), 150);
    });

    this.els.providerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleDropdown();
    });

    this.els.form.addEventListener("submit", (e) => this.handleSubmit(e));

    if (this.els.voiceBtn) {
      if (
        "webkitSpeechRecognition" in window ||
        "SpeechRecognition" in window
      ) {
        this.els.voiceBtn.addEventListener(
          "click",
          () => this.toggleVoiceSearch(),
        );
      }
      this.updateVoiceButton();
    }

    document.addEventListener("click", (e) => {
      if (this._customSearchConfirmOpen || this.customSearchModal) return;
      if (
        !this.els.dropdown.contains(e.target) &&
        !this.els.providerBtn.contains(e.target)
      ) {
        this.closeDropdown();
      }
    });
  }

  // Views that otherwise change only when this tab changes the value.
  showRemoteChange(key, value) {
    if (key === "searchProvider") {
      this.current = this.getValidProvider(value);
      this.updateUI();
      this.updateButtons();
      this.renderProviderDropdown();
    } else if (key === "searchHistory") {
      this.refreshOpenHistoryViews(state.get("searchHistory") || []);
    } else if (key === "searchHistoryPaused") {
      const pause = document.querySelector(".sh-ghost-toggle input");
      if (pause) pause.checked = Boolean(value);
    } else if (key === "searchAutoDeleteDays") {
      const days = document.querySelector(".sh-auto-delete-select");
      if (days) days.value = String(value);
    }
  }

  // Search history
  getHistoryMaxAge() {
    const configuredDays = Number(state.get("searchAutoDeleteDays"));
    const days = Number.isFinite(configuredDays) && configuredDays > 0
      ? configuredDays
      : CONFIG.defaults.searchAutoDeleteDays;
    return days * DAY_IN_MS;
  }

  isSearchVisible() {
    return widgetVisibility(state.get("widgetControl")).search;
  }

  syncTypewriterVisibility() {
    if (!this.isSearchVisible()) {
      this.stopTypewriterEffect();
    } else if (!this._typewriterTimer && !this._typewriterInterval) {
      this.startTypewriterEffect();
    }
  }

  scheduleHistoryExpiry(history) {
    clearTimeout(this._historyExpiryTimer);
    this._historyExpiryTimer = null;
    if (history.length === 0) return;

    const maxAge = this.getHistoryMaxAge();
    const nextExpiry = Math.min(
      ...history.map((item) => item.timestamp + maxAge),
    );
    const delay = Math.min(
      Math.max(0, nextExpiry - Date.now()) + 25,
      MAX_TIMEOUT_MS,
    );

    this._historyExpiryTimer = window.setTimeout(() => {
      this._historyExpiryTimer = null;
      this.pruneExpiredHistory();
    }, delay);
  }

  pruneExpiredHistory() {
    const cutoff = Date.now() - this.getHistoryMaxAge();
    let expired = false;
    const saved = state.update("searchHistory", (history) => {
      const retained = history.filter((item) => item.timestamp > cutoff);
      if (retained.length === history.length) return undefined;
      expired = true;
      return retained;
    });
    const history = state.get("searchHistory") || [];

    if (!saved) {
      clearTimeout(this._historyExpiryTimer);
      this._historyExpiryTimer = null;
    } else if (expired) {
      this.refreshOpenHistoryViews(history);
    } else {
      this.scheduleHistoryExpiry(history);
    }

    return history;
  }

  refreshOpenHistoryViews(history) {
    if (this._historyDropdownEl) {
      this.renderSuggestionsForCurrentInput();
    }

    const modalList = document.getElementById("sh-list-container");
    if (modalList) {
      const filter =
        document.getElementById("sh-filter-input")?.value.toLowerCase() || "";
      this._renderModalList(filter, modalList);
    }
  }

  saveSearch(query, engineId) {
    if (state.get("searchHistoryPaused")) return;

    const now = Date.now();
    const cutoff = now - this.getHistoryMaxAge();
    state.update("searchHistory", (history) =>
      [
        { query, engineId, timestamp: now },
        ...history.filter((item) => item.timestamp > cutoff),
      ].slice(0, 1000));
  }

  // Search suggestions
  getHistorySuggestions(rawQuery) {
    const typed = String(rawQuery || "").trim().toLocaleLowerCase();
    const history = state.get("searchHistory") || [];
    const seen = new Set();
    return history
      .filter((item) => {
        const query = item.query.toLocaleLowerCase();
        if (
          (typed && !query.startsWith(typed)) || query === typed ||
          seen.has(query)
        ) {
          return false;
        }
        seen.add(query);
        return true;
      })
      .slice(0, 2)
      .map((item) => ({
        query: item.query,
        source: "history",
        section: "history",
        icon: item.engineId || "history",
        timestamp: item.timestamp,
        engineId: item.engineId,
      }));
  }

  renderSuggestionsForCurrentInput() {
    const rawQuery = this.els.input.value || "";
    const mode = state.get("searchSuggestionMode") ||
      SEARCH_SUGGESTION_MODES.HISTORY_ONLY;
    const queryKey = rawQuery.trim().toLocaleLowerCase();
    const history = this.getHistorySuggestions(rawQuery);
    this.currentFilteredHistory = history;

    if (queryKey !== this._onlineSuggestionQuery) {
      this._onlineSuggestionQuery = queryKey;
      this._onlineRequestCompletedQuery = "";
      this._onlineSuggestions = [];
    }

    const onlineOn = isOnlineSuggestionMode(mode) && isAllowed("suggestions");
    const online = onlineOn ? this._onlineSuggestions : [];

    this._renderSuggestionSections(history, online);

    if (onlineOn) {
      this._scheduleOnlineSuggestions(rawQuery);
    } else {
      this._cancelOnlineSuggestions();
      this._onlineSuggestions = [];
      this._onlineRequestCompletedQuery = "";
    }
  }

  _scheduleOnlineSuggestions(rawQuery) {
    clearTimeout(this._suggestionDebounceTimer);
    this._suggestionDebounceTimer = null;
    if (this._suggestionController) {
      this._suggestionController.abort();
      this._suggestionController = null;
    }
    this._suggestionRequestId += 1;

    const query = String(rawQuery || "");
    const trimmed = query.trim();
    if (
      trimmed.length < 2 ||
      query.length > MAX_QUERY_LENGTH ||
      this._onlineRequestCompletedQuery === trimmed.toLocaleLowerCase()
    ) {
      return;
    }

    const requestId = this._suggestionRequestId;
    this._suggestionDebounceTimer = window.setTimeout(async () => {
      this._suggestionDebounceTimer = null;
      const controller = new AbortController();
      this._suggestionController = controller;
      const suggestions = await this.suggestions.fetchOnlineSuggestions(
        query,
        controller.signal,
      );
      if (
        requestId !== this._suggestionRequestId ||
        controller.signal.aborted ||
        this.els.input.value !== query
      ) {
        return;
      }
      this._suggestionController = null;
      this._onlineRequestCompletedQuery = trimmed.toLocaleLowerCase();
      this._onlineSuggestions = suggestions;
      this.renderSuggestionsForCurrentInput();
    }, 250);
  }

  _cancelOnlineSuggestions() {
    clearTimeout(this._suggestionDebounceTimer);
    this._suggestionDebounceTimer = null;
    if (this._suggestionController) {
      this._suggestionController.abort();
      this._suggestionController = null;
    }
    this._suggestionRequestId += 1;
  }

  _renderSuggestionSections(history, online) {
    const seen = new Set();
    const uniqueItems = (items, limit) =>
      items.filter((item) => {
        const key = item.query.trim().toLocaleLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, limit);
    const historyLimit = window.innerHeight < 900 ? 1 : 2;
    const visibleHistory = uniqueItems(history, historyLimit);
    const visibleOnline = uniqueItems(online, 10);
    const sections = [
      ["Recent searches", visibleHistory],
      ["Online suggestions", visibleOnline],
    ].filter(([, items]) => items.length > 0);

    this._suggestionItems = sections.flatMap(([, items]) => items);
    this._activeSuggestionIndex = -1;
    this.els.input.removeAttribute("aria-activedescendant");

    if (!this._suggestionItems.length) {
      this._removeHistoryDropdown();
      return;
    }

    let ul = this._historyDropdownEl;
    const isNew = !ul;
    if (isNew) {
      ul = document.createElement("ul");
      ul.id = "sh-quick-dropdown";
      ul.setAttribute("role", "listbox");
      ul.setAttribute("aria-label", "Search suggestions");
      document.body.appendChild(ul);
      this._historyDropdownEl = ul;
    } else {
      ul.classList.remove("closing");
      ul.innerHTML = "";
    }
    this.els.input.setAttribute("aria-expanded", "true");

    this._syncGlassSurface(ul, { hideQuote: isNew });

    let itemIndex = 0;
    sections.forEach(([title, items]) => {
      const heading = document.createElement("li");
      heading.className = "sh-suggestion-section";
      heading.setAttribute("role", "presentation");
      heading.textContent = title;
      ul.appendChild(heading);

      items.forEach((item) => {
        const index = itemIndex;
        const li = document.createElement("li");
        li.className = `sh-suggestion-row sh-suggestion-${item.source}`;
        li.dataset.suggestionIndex = String(index);
        li.id = `sh-suggestion-${index}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.setAttribute(
          "aria-label",
          `${
            item.source === "history" ? "Recent search" : "Search suggestion"
          }: ${item.query}`,
        );

        const text = document.createElement("span");
        text.className = "sh-qd-text";
        text.textContent = item.query;
        if (item.source === "history") {
          li.append(this._createSuggestionIcon(item));
        }
        li.append(text);

        if (item.source === "history") {
          const time = document.createElement("span");
          time.className = "sh-qd-time";
          time.textContent = this._formatTime(item.timestamp);
          li.appendChild(time);
        }

        li.addEventListener("mousedown", (event) => {
          event.preventDefault();
          clearTimeout(this._blurTimer);
          this._selectSuggestion(item);
        });
        li.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this._selectSuggestion(item);
          }
        });
        ul.appendChild(li);
        itemIndex += 1;
      });
    });

    if (visibleHistory.length) {
      // The last option, so the arrow keys reach it like any suggestion.
      const fullHistory = { source: "full-history" };
      this._suggestionItems.push(fullHistory);
      const footerLi = document.createElement("li");
      footerLi.id = "sh-full-history";
      footerLi.className = "ydd-button sh-full-history-btn";
      footerLi.setAttribute("role", "option");
      footerLi.setAttribute("aria-selected", "false");
      footerLi.setAttribute("aria-label", "Open full search history");
      footerLi.textContent = "Full Search History";
      footerLi.addEventListener("mousedown", (event) => {
        event.preventDefault();
        clearTimeout(this._blurTimer);
        this._selectSuggestion(fullHistory);
      });
      ul.appendChild(footerLi);
    }

    const inputRect = this.els.input.getBoundingClientRect();
    const dropdownWidth = Math.min(360, window.innerWidth - 32);
    const gap = 24; // the list's own top margin
    ul.style.top = this._fitList(ul, inputRect, gap) - gap + window.scrollY +
      "px";
    ul.style.left = Math.max(16, inputRect.left + window.scrollX) + "px";
    ul.style.width = dropdownWidth + "px";
  }

  _createSuggestionIcon(item) {
    return this._createHistoryIcon(item.engineId, "", 16);
  }

  _selectSuggestion(item) {
    this._removeHistoryDropdown();
    if (item.source === "full-history") {
      this.buildHistoryModal();
      return;
    }
    this._executeViaEngine(item.query, this.current.id);
  }

  _setActiveSuggestion(index) {
    if (index < 0 || index >= this._suggestionItems.length) return;
    this._activeSuggestionIndex = index;
    // In the same order as _suggestionItems.
    const rows =
      this._historyDropdownEl?.querySelectorAll('[role="option"]') || [];
    rows.forEach((row, position) => {
      const active = position === index;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-selected", String(active));
      if (active) {
        this.els.input.setAttribute("aria-activedescendant", row.id);
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  renderHistoryDropdown() {
    this.renderSuggestionsForCurrentInput();
  }

  _removeHistoryDropdown(immediate = false) {
    this._cancelOnlineSuggestions();
    this._suggestionItems = [];
    this._activeSuggestionIndex = -1;
    this.els.input?.setAttribute("aria-expanded", "false");
    this.els.input?.removeAttribute("aria-activedescendant");
    if (this._historyDropdownEl) {
      const el = this._historyDropdownEl;
      this._historyDropdownEl = null;

      if (immediate || prefersReducedMotion()) {
        el.remove();
        this._restoreQuotes();
      } else {
        el.classList.add("closing");
        setTimeout(() => {
          el.remove();
          this._restoreQuotes();
        }, 180);
      }
    }
  }

  _restoreQuotes() {
    if (!this._quoteHiddenBySearch) return;

    const mainHidden = this.els.dropdown.classList.contains("hidden") ||
      this.els.dropdown.classList.contains("closing");
    const historyHidden = !this._historyDropdownEl ||
      this._historyDropdownEl.classList.contains("closing");

    if (mainHidden && historyHidden) {
      this._quoteHiddenBySearch = false;
      const quoteWidget = document.getElementById("quote-widget");
      if (quoteWidget) {
        clearTimeout(this._quoteRestoreTimer);
        this._quoteRestoreTimer = null;
        quoteWidget.style.removeProperty("visibility");
        quoteWidget.classList.remove(
          "fade-up",
          "fade-down",
          "popup-scale-entry",
          "quote-dropdown-fade-in",
        );
        if (prefersReducedMotion()) {
          quoteWidget.style.opacity = "1";
        } else {
          quoteWidget.style.opacity = "0";
          void quoteWidget.offsetWidth;
          quoteWidget.classList.add("quote-dropdown-fade-in");
          this._quoteRestoreTimer = window.setTimeout(() => {
            quoteWidget.classList.remove("quote-dropdown-fade-in");
            quoteWidget.style.opacity = "1";
            this._quoteRestoreTimer = null;
          }, 280);
        }
      }
    }
  }

  _isSearchOverlayOpen() {
    const mainDropdownOpen = !this.els.dropdown.classList.contains("hidden");
    const historyDropdownOpen = Boolean(
      this._historyDropdownEl || document.getElementById("sh-quick-dropdown"),
    );
    return mainDropdownOpen || historyDropdownOpen;
  }

  _hasGlassSurface() {
    const body = document.body;
    return Boolean(
      body &&
        (body.classList.contains("has-custom-bg") ||
          body.classList.contains("gradient-mode-active") ||
          body.classList.contains("transparency-active")),
    );
  }

  _syncGlassSurface(element, { hideQuote = false } = {}) {
    if (!element) return;

    if (!this._hasGlassSurface()) {
      element.classList.remove("search-glass-surface");
      element.style.removeProperty("backdrop-filter");
      element.style.removeProperty("-webkit-backdrop-filter");
      element.style.removeProperty("background-color");
      element.style.removeProperty("color");
      return;
    }

    const blur = document.documentElement.classList.contains("high-bg-blur")
      ? "3px"
      : "40px";
    const isDark = document.body.getAttribute("data-theme") === "dark";
    element.classList.add("search-glass-surface");
    element.style.setProperty("backdrop-filter", `blur(${blur})`, "important");
    element.style.setProperty(
      "-webkit-backdrop-filter",
      `blur(${blur})`,
      "important",
    );
    element.style.setProperty(
      "background-color",
      "var(--widget-bg)",
      "important",
    );
    element.style.setProperty(
      "color",
      isDark ? "#ffffff" : "#000000",
      "important",
    );
    if (hideQuote) this._hideQuoteForOverlay();
  }

  _hideQuoteForOverlay() {
    const quoteWidget = document.getElementById("quote-widget");
    const hasOverlaySurface = this._hasGlassSurface();
    if (
      !quoteWidget ||
      quoteWidget.classList.contains("hidden") ||
      !hasOverlaySurface
    ) {
      return;
    }

    clearTimeout(this._quoteRestoreTimer);
    this._quoteRestoreTimer = null;
    this._quoteHiddenBySearch = true;
    quoteWidget.classList.remove(
      "fade-up",
      "fade-down",
      "popup-scale-entry",
      "quote-dropdown-fade-in",
    );
    quoteWidget.style.setProperty("visibility", "hidden", "important");
    quoteWidget.style.opacity = "0";
  }

  // History modal
  buildHistoryModal() {
    this.closeHistoryModal(true);

    const overlay = document.createElement("div");
    overlay.id = "sh-modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "sh-modal-title");
    overlay.style.zIndex = "9900";

    const modal = document.createElement("div");
    modal.className = "sh-modal";
    modal.style.maxWidth = "850px";
    modal.style.width = "90%";
    modal.addEventListener("click", (e) => e.stopPropagation());

    if (
      document.body.classList.contains("force-white-text") &&
      !document.body.classList.contains("has-custom-bg")
    ) {
      modal.style.color = "#000000";
      modal.style.setProperty("--text-primary", "#000000");
      modal.style.setProperty("--text-secondary", "rgba(0,0,0,0.7)");
    }

    const header = document.createElement("div");
    header.className = "sh-modal-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "sh-title-wrap";

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className =
      "ydd-button ydd-button--icon ydd-button--compact sh-info-btn";
    infoBtn.setAttribute("aria-label", "About search history");
    infoBtn.title = "About Search History";

    const svgString =
      `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;
    const parser = new DOMParser();
    const svgDoc = parser.parseFromString(svgString, "image/svg+xml");
    infoBtn.appendChild(svgDoc.documentElement);

    infoBtn.addEventListener("click", () => {
      import("../utils.js").then(({ showCustomModal: scm }) => {
        scm(
          "Your search history is saved only in this browser (up to 1,000 " +
            "searches). Old entries are removed after the time you choose, " +
            "and YDD never sends the saved list anywhere.\n\nWhen you search, " +
            "that search goes to your search engine so it can show results.",
        );
      });
    });

    const title = document.createElement("h3");
    title.id = "sh-modal-title";
    title.textContent = "Search History";

    titleWrap.appendChild(infoBtn);
    titleWrap.appendChild(title);

    const controls = document.createElement("div");
    controls.className = "sh-controls-row";

    const ghostLabel = document.createElement("label");
    ghostLabel.className = "sh-ghost-toggle";
    const ghostCheck = document.createElement("input");
    ghostCheck.type = "checkbox";
    ghostCheck.className = "ydd-check";
    ghostCheck.setAttribute("aria-label", "Pause saving search history");
    ghostCheck.checked = state.get("searchHistoryPaused") || false;
    const ghostSpan = document.createElement("span");
    ghostSpan.textContent = "Don't save searches";
    ghostLabel.appendChild(ghostCheck);
    ghostLabel.appendChild(ghostSpan);
    ghostCheck.addEventListener("change", () => {
      state.set("searchHistoryPaused", ghostCheck.checked);
    });

    const autoDeleteWrap = document.createElement("label");
    autoDeleteWrap.className = "sh-auto-delete-wrap";
    const autoDeleteLabel = document.createElement("span");
    autoDeleteLabel.textContent = "Auto Delete:";
    const autoDeleteSelect = document.createElement("select");
    autoDeleteSelect.className =
      "ydd-select ydd-select--compact sh-auto-delete-select";
    const savedDays = state.get("searchAutoDeleteDays") || 365;
    [30, 90, 180, 365].forEach((days) => {
      const opt = document.createElement("option");
      opt.value = String(days);
      opt.textContent = days === 365 ? "1 year" : `${days} days`;
      if (days === savedDays) opt.selected = true;
      autoDeleteSelect.appendChild(opt);
    });
    autoDeleteSelect.addEventListener("change", () => {
      const newDays = parseInt(autoDeleteSelect.value, 10);
      state.set("searchAutoDeleteDays", newDays);
      this._renderModalList(filterInput.value.toLowerCase(), listContainer);
    });
    autoDeleteWrap.appendChild(autoDeleteLabel);
    autoDeleteWrap.appendChild(autoDeleteSelect);

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className =
      "ydd-button ydd-button--compact ydd-button--danger-hover sh-clear-btn";
    clearBtn.textContent = "Clear All";
    clearBtn.addEventListener("click", () => {
      showCustomModal(
        "Clear all search history? This cannot be undone.",
        false,
        false,
        [
          { text: "Cancel", value: "cancel", width: "90px" },
          {
            text: "Clear All",
            value: "ok",
            width: "90px",
            variant: "danger-hover",
          },
        ],
      ).then((result) => {
        if (result === "ok") {
          state.set("searchHistory", []);
          this._renderModalList("", listContainer);
        }
      });
    });

    controls.appendChild(ghostLabel);
    controls.appendChild(autoDeleteWrap);
    controls.appendChild(clearBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className =
      "ydd-button ydd-button--icon ydd-button--compact sh-close-btn";
    closeBtn.textContent = "×";
    closeBtn.setAttribute("aria-label", "Close history");

    header.appendChild(titleWrap);
    header.appendChild(controls);
    header.appendChild(closeBtn);

    const filterRow = document.createElement("div");
    filterRow.className = "sh-filter-row";
    const filterInput = document.createElement("input");
    filterInput.type = "text";
    filterInput.id = "sh-filter-input";
    filterInput.className = "ydd-field";
    filterInput.autocomplete = "off";
    filterInput.setAttribute("aria-label", "Filter search history");
    filterInput.placeholder = "Filter history…";
    filterRow.appendChild(filterInput);

    const listContainer = document.createElement("div");
    listContainer.id = "sh-list-container";

    this._renderModalList("", listContainer);

    let filterTimer;
    filterInput.addEventListener("input", () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        this._renderModalList(filterInput.value.toLowerCase(), listContainer);
      }, 150);
    });

    modal.appendChild(header);
    modal.appendChild(filterRow);
    modal.appendChild(listContainer);
    overlay.appendChild(modal);
    const release = openModalLayer(modal, { dismiss: () => closeOverlay() });
    document.body.appendChild(overlay);
    let isClosing = false;
    window.requestAnimationFrame(() => {
      overlay.classList.add("is-open");
      if (!isClosing) filterInput.focus({ preventScroll: true });
    });

    let closeTimer = null;
    const closeOverlay = (immediate = false) => {
      if (isClosing && !immediate) return;
      isClosing = true;
      clearTimeout(filterTimer);
      release();
      overlay.classList.add("closing");
      const finishClose = () => {
        closeTimer = null;
        overlay.remove();
        if (this._historyModalClose === closeOverlay) {
          this._historyModalClose = null;
        }
      };
      if (immediate) {
        if (closeTimer !== null) window.clearTimeout(closeTimer);
        finishClose();
      } else {
        closeTimer = window.setTimeout(finishClose, 250);
      }
    };
    this._historyModalClose = closeOverlay;
    closeBtn.addEventListener("click", closeOverlay);
    overlay.addEventListener("click", closeOverlay);
  }

  closeHistoryModal(immediate = false) {
    if (this._historyModalClose) {
      this._historyModalClose(immediate);
      return;
    }
    document.getElementById("sh-modal-overlay")?.remove();
  }

  _renderModalList(filter, container) {
    container.innerHTML = "";

    let history = state.get("searchHistory") || [];

    if (filter) {
      history = history.filter((item) =>
        item.query.toLowerCase().includes(filter)
      );
    }

    if (history.length === 0) {
      const empty = document.createElement("p");
      empty.className = "sh-empty-msg";
      empty.textContent = filter
        ? "No results match your filter."
        : "No search history yet.";
      container.appendChild(empty);
      return;
    }

    const groups = new Map();
    history.forEach((item) => {
      const groupKey = this._getHistoryGroup(item.timestamp);
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(item);
    });

    groups.forEach((items, groupKey) => {
      const groupHeader = document.createElement("div");
      groupHeader.className = "sh-group-header";
      groupHeader.textContent = groupKey;
      container.appendChild(groupHeader);

      items.forEach((item) => {
        const row = document.createElement("div");
        row.className = "sh-row";

        const icon = this._createHistoryIcon(item.engineId, "sh-row-icon", 22);

        const queryEl = document.createElement("span");
        queryEl.className = "sh-row-query";
        queryEl.textContent = item.query;
        queryEl.title = "Search for this again";
        const repeatSearch = () => {
          this.closeHistoryModal();
          this._executeViaEngine(item.query, item.engineId);
        };
        makeKeyboardInteractive(
          queryEl,
          repeatSearch,
          `Search again for ${item.query}`,
        );
        queryEl.addEventListener("click", repeatSearch);

        const timeEl = document.createElement("span");
        timeEl.className = "sh-row-time";
        timeEl.textContent = this._formatTime(item.timestamp);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ydd-button ydd-button--icon ydd-button--compact " +
          "ydd-button--danger-hover sh-delete-btn";
        delBtn.textContent = "×";
        delBtn.title = "Remove this entry";
        delBtn.setAttribute("aria-label", `Remove search ${item.query}`);
        delBtn.addEventListener("click", () => {
          state.update("searchHistory", (saved) =>
            saved.filter((other) =>
              other.timestamp !== item.timestamp ||
              other.query !== item.query || other.engineId !== item.engineId
            ));
          this._renderModalList(filter, container);
        });

        row.appendChild(icon);
        row.appendChild(queryEl);
        row.appendChild(timeEl);
        row.appendChild(delBtn);
        container.appendChild(row);
      });
    });
  }

  _executeViaEngine(query, engineId) {
    let provider = null;
    for (const type of ["engines", "platforms"]) {
      provider = this.getProviders(type).find((p) => p.id === engineId);
      if (provider) break;
    }
    if (!provider) {
      provider = this.getProvider(this.current.id, this.current.type);
    }
    if (!provider) return;

    this._markGoogleAiSearchUsed(provider);
    this.saveSearch(query, engineId);
    this._runSearch(provider, query);
  }

  // Browser Default hands the query to the browser; the others have an address.
  _runSearch(provider, query) {
    if (provider.id !== BROWSER_SEARCH_ID) {
      window.location.href = this.buildProviderUrl(provider, query);
      return;
    }
    searchWithBrowser(query).catch((error) => {
      console.warn("Browser search failed:", error);
      // The browser's copy of the manifest is older than the files on disk: a
      // loaded extension gets a new permission only when it is reloaded.
      const granted = globalThis.chrome?.runtime?.getManifest?.()?.permissions;
      void showCustomModal(
        granted && !granted.includes("search")
          ? "YDD needs to be reloaded before it can use your browser's " +
            "search. Open your browser's Extensions page and choose Reload " +
            "for YourDynamicDashboard. Until then, you can choose another " +
            "engine from the list beside the search box."
          : "The browser could not run this search with its default engine. " +
            "Choose another engine from the list beside the search box.",
      );
    });
  }

  buildProviderUrl(provider, query) {
    if (provider.searchType === "path") {
      return `${provider.url}/${encodeURIComponent(query)}`;
    }

    try {
      const url = new URL(provider.url);
      const queryParams =
        Array.isArray(provider.queryParams) && provider.queryParams.length
          ? provider.queryParams
          : [provider.queryParam];
      const selectedParams = [...new Set(queryParams.filter(Boolean))];
      const preferredParam = selectedParams.includes(provider.queryParam)
        ? provider.queryParam
        : selectedParams[0];
      const preferredNormalized = preferredParam?.toLowerCase();
      const hasQAndQuery = selectedParams.some((param) =>
        param.toLowerCase() === "q"
      ) &&
        selectedParams.some((param) => param.toLowerCase() === "query");
      selectedParams.forEach((param) => {
        const normalizedParam = param.toLowerCase();
        if (
          hasQAndQuery &&
          (normalizedParam === "q" || normalizedParam === "query") &&
          normalizedParam !== preferredNormalized
        ) {
          url.searchParams.delete(param);
          return;
        }
        url.searchParams.set(param, query);
      });
      if (
        provider.id === GOOGLE_PROVIDER_ID &&
        state.get("googleAiSearchActive") === true
      ) {
        url.searchParams.set(GOOGLE_AI_QUERY_PARAMETER, GOOGLE_AI_QUERY_VALUE);
      }
      return url.href;
    } catch {
      const queryParam = provider.queryParam || provider.queryParams?.[0] ||
        "q";
      return `${provider.url}?${queryParam}=${encodeURIComponent(query)}`;
    }
  }

  _getHistoryGroup(timestamp) {
    const now = Date.now();
    const diff = now - timestamp;
    const THREE_HOURS = 3 * 60 * 60 * 1000;
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

    if (diff < THREE_HOURS) return "Recent";

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);

    const ts = new Date(timestamp);

    if (ts >= todayStart) return "Today";
    if (ts >= yesterdayStart) return "Yesterday";
    if (diff > THIRTY_DAYS) return "Older than 30 days";

    const days = [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ];
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return `${days[ts.getDay()]}, ${months[ts.getMonth()]} ${ts.getDate()}`;
  }

  _formatTime(timestamp) {
    const clockFormat = state.get("clockFormat") || "12";
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: clockFormat === "12",
    }).format(new Date(timestamp));
  }

  _createHistoryIcon(engineId, className = "", size = 16) {
    const engine = this._findHistoryEngine(engineId);
    if (!engine?.icon) {
      const globe = document.createElement("span");
      globe.className = `${className} sh-history-globe-icon`.trim();
      globe.setAttribute("role", "img");
      globe.setAttribute("aria-label", "Unknown search engine");
      globe.textContent = "🌏";
      globe.style.width = `${size}px`;
      globe.style.height = `${size}px`;
      globe.style.fontSize = `${Math.max(14, Math.round(size * 0.9))}px`;
      return globe;
    }

    const src = this._getProviderImage(engine);
    if (!src) {
      const letter = createLetterIcon(
        engine.name,
        `${className} ydd-letter-icon`.trim(),
      );
      letter.removeAttribute("aria-hidden");
      letter.setAttribute("role", "img");
      letter.setAttribute("aria-label", engine.name);
      letter.style.width = `${size}px`;
      letter.style.height = `${size}px`;
      letter.style.fontSize = `${Math.round(size * 0.75)}px`;
      return letter;
    }

    const icon = document.createElement("img");
    icon.className = [className, "ydd-asset-image"].filter(Boolean).join(" ");
    icon.src = src;
    icon.alt = engineId || "";
    icon.width = size;
    icon.height = size;
    icon.onerror = () => {
      icon.replaceWith(
        this._createHistoryIcon("__unknown_history_engine__", className, size),
      );
    };
    return icon;
  }

  _findHistoryEngine(engineId) {
    if (!engineId) return null;
    for (const type of ["engines", "platforms"]) {
      const found = this.getProviders(type).find((p) => p.id === engineId);
      if (found) return found;
    }
    return null;
  }

  _getProviderIconUrl(icon) {
    if (!icon) return `${CONFIG.paths.search}google.png`;
    return icon.includes("/") ? icon : `${CONFIG.paths.search}${icon}`;
  }

  // Null for a custom engine with no icon it may load.
  _getProviderImage(provider, asset = provider.icon) {
    return provider.isCustom
      ? getItemIcon(provider)
      : this._getProviderIconUrl(asset);
  }

  // The icon in the search box, or a letter in its place.
  _showCurrentProviderIcon(src, name) {
    this._providerLetter?.remove();
    this._providerLetter = null;
    this.els.providerIcon.classList.toggle("hidden", !src);
    if (src) {
      this.els.providerIcon.src = src;
      return;
    }
    this.els.providerIcon.removeAttribute("src");
    this._providerLetter = createLetterIcon(
      name,
      "ydd-letter-icon provider-letter",
    );
    this.els.providerBtn.prepend(this._providerLetter);
  }

  _isGoogleAiActive() {
    return state.get("googleAiSearchActive") === true;
  }

  // The AI badge is on and Google is the engine in the search box.
  _isGoogleAiSelected() {
    return this.current.id === GOOGLE_PROVIDER_ID &&
      this.current.type === "engines" &&
      this._isGoogleAiActive();
  }

  _markGoogleAiSearchUsed(provider = null) {
    const selectedProvider = provider ||
      this.getProvider(this.current.id, this.current.type);
    if (
      selectedProvider?.id !== GOOGLE_PROVIDER_ID ||
      !this._isGoogleAiActive() ||
      state.get("googleAiSearchUsed") === true
    ) {
      return;
    }
    state.set("googleAiSearchUsed", true);
  }

  _getProviderIconAsset(provider, type = "engines") {
    if (
      provider?.id === GOOGLE_PROVIDER_ID &&
      type === "engines" &&
      this._isGoogleAiActive()
    ) {
      return GOOGLE_AI_ICON;
    }
    return provider?.icon;
  }

  updateGoogleAiBadge() {
    const active = this._isGoogleAiActive();
    this.els.dropdown
      ?.querySelectorAll("[data-google-ai-badge]")
      .forEach((badge) => {
        badge.classList.toggle("is-active", active);
        badge.setAttribute("aria-pressed", String(active));
        badge.setAttribute(
          "aria-label",
          active ? "Disable Google AI Search" : "Enable Google AI Search",
        );
        badge.title = active
          ? "Google AI Search enabled"
          : "Enable Google AI Search";
      });
  }

  toggleGoogleAiSearch(event) {
    event?.preventDefault();
    event?.stopPropagation();

    const nextActive = !this._isGoogleAiActive();
    if (
      nextActive &&
      (this.current.id !== GOOGLE_PROVIDER_ID ||
        this.current.type !== "engines")
    ) {
      this.setProvider(GOOGLE_PROVIDER_ID, "engines");
    }
    state.set("googleAiSearchActive", nextActive);
  }

  // Voice search
  // While it runs, the placeholder is its own: nothing else types into it.
  _isVoiceActive() {
    return this.isListening || this._voiceStartPending;
  }

  // A failure message stays to be read, then is erased like a suggestion and
  // the typing goes on. With motion reduced it stays.
  _showVoiceMessage(message) {
    this._stopTypewriterTimers();
    this.els.input.placeholder = message;
    if (!prefersReducedMotion()) {
      this.startTypewriterEffect({ holding: message });
    }
  }

  updateVoiceButton() {
    if (!this.els.voiceBtn) return;
    const hide = state.get("hideVoiceSearch") === true;
    const shouldHide = hide || !this.isVoiceSearchSupported();
    this.els.voiceBtn.classList.toggle("hidden", shouldHide);
    this.els.voiceBtn.style.removeProperty("display");
    if (shouldHide && (this.isListening || this._voiceStartPending)) {
      this.stopVoiceSearch();
    }
  }

  isVoiceSearchSupported() {
    return Boolean(this.getSpeechRecognitionConstructor());
  }

  getSpeechRecognitionConstructor() {
    const SpeechRecognition = window.SpeechRecognition ||
      window.webkitSpeechRecognition;
    return typeof SpeechRecognition === "function" ? SpeechRecognition : null;
  }

  isVoiceButtonAvailable() {
    if (!this.els.voiceBtn || !this.isVoiceSearchSupported()) return false;
    const style = window.getComputedStyle(this.els.voiceBtn);
    return (
      state.get("hideVoiceSearch") !== true &&
      !this.els.voiceBtn.classList.contains("hidden") &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  }

  toggleVoiceSearch() {
    if (
      !this.isListening &&
      !this._voiceStartPending &&
      !this.isVoiceButtonAvailable()
    ) {
      return;
    }
    if (this.isListening || this._voiceStartPending) {
      this.stopVoiceSearch();
    } else {
      void this.startVoiceSearch();
    }
  }

  async requestMicrophoneAccess() {
    if (!navigator.mediaDevices?.getUserMedia) {
      const error = new Error("Microphone access is unavailable.");
      error.name = "NotSupportedError";
      throw error;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });

      if (stream.getAudioTracks().length === 0) {
        const error = new Error("No microphone audio track was provided.");
        error.name = "NotFoundError";
        throw error;
      }
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }
  }

  async startVoiceSearch() {
    if (this.isListening || this._voiceStartPending) return;
    const SpeechRecognition = this.getSpeechRecognitionConstructor();
    if (!SpeechRecognition || !this.isVoiceButtonAvailable()) return;

    // Before the first use: where the audio goes.
    if (!voiceNoticeAccepted()) {
      if (this._voiceNoticeOpen) return;
      this._voiceNoticeOpen = true;
      let accepted = false;
      try {
        accepted = await confirmVoiceNotice();
      } finally {
        this._voiceNoticeOpen = false;
      }
      if (
        !accepted || this.isListening || this._voiceStartPending ||
        !this.isVoiceButtonAvailable()
      ) return;
    }

    const startId = ++this._voiceStartId;
    this._voiceStartPending = true;
    this._voicePlaceholderBeforeStart = this.els.input.placeholder;
    this._stopTypewriterTimers();
    this.els.voiceBtn.classList.add("listening");
    this.els.voiceBtn.setAttribute("aria-label", "Cancel voice search");
    this.els.voiceBtn.setAttribute("aria-pressed", "true");
    this.els.voiceBtn.title = "Cancel Voice Search";
    this.els.input.placeholder = "Requesting microphone...";

    let recognition = null;
    try {
      await this.requestMicrophoneAccess();
      if (startId !== this._voiceStartId) return;

      recognition = new SpeechRecognition();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (
          startId !== this._voiceStartId ||
          this.recognition !== recognition
        ) {
          try {
            recognition.abort();
          } catch {
          }
          return;
        }

        this._voiceStartPending = false;
        this.isListening = true;
        this.els.voiceBtn.setAttribute("aria-label", "Stop voice search");
        this.els.voiceBtn.title = "Stop Voice Search";
        this.els.input.placeholder = "Listening...";
      };

      recognition.onresult = (event) => {
        if (this.recognition !== recognition) return;

        let transcript = "";
        const firstResult = Number.isInteger(event.resultIndex)
          ? event.resultIndex
          : 0;
        for (let i = firstResult; i < (event.results?.length || 0); i += 1) {
          transcript += event.results[i]?.[0]?.transcript || "";
        }
        transcript = transcript.trim();
        if (!transcript) return;
        this.els.input.value = transcript;
        this.updateButtons();

        window.setTimeout(() => {
          this.handleSubmit(new Event("submit"));
        }, 800);
      };

      recognition.onspeechend = () => {
        if (this.recognition !== recognition) return;
        this.els.input.placeholder = "Processing speech...";

        try {
          recognition.stop();
        } catch {
        }
      };

      // Left in the box when recognition ends.
      let failure = "";
      recognition.onnomatch = () => {
        if (this.recognition !== recognition) return;
        failure = "Could not understand. Try again.";
        this.els.input.placeholder = failure;
      };

      recognition.onerror = (event) => {
        if (this.recognition !== recognition) return;
        this.finishVoiceSearch(recognition, "Error. Try again.");
        void this.showVoiceError(event).catch((modalError) =>
          console.error(
            "Could not show the Voice Search error dialog.",
            modalError,
          )
        );
      };

      recognition.onend = () => {
        this.finishVoiceSearch(recognition, failure);
      };

      this.recognition = recognition;
      this.els.input.placeholder = "Starting voice search...";
      recognition.start();
    } catch (error) {
      if (startId !== this._voiceStartId) return;
      this._voiceStartPending = false;
      this.finishVoiceSearch(
        recognition,
        "Voice search unavailable. Try again.",
      );
      void this.showVoiceError(error).catch((modalError) =>
        console.error(
          "Could not show the Voice Search error dialog.",
          modalError,
        )
      );
    }
  }

  stopVoiceSearch() {
    this._voiceStartId += 1;
    this._voiceStartPending = false;
    const recognition = this.recognition;
    this.finishVoiceSearch(recognition);
    if (!recognition) return;
    try {
      recognition.stop();
    } catch (error) {
      console.warn("Voice Search could not stop cleanly.", error);
    }
  }

  finishVoiceSearch(recognition, failure = "") {
    if (recognition && this.recognition !== recognition) return;
    this.recognition = null;
    this._voiceStartPending = false;
    this.isListening = false;
    this.els.voiceBtn.classList.remove("listening");
    this.els.voiceBtn.setAttribute("aria-label", "Start voice search");
    this.els.voiceBtn.setAttribute("aria-pressed", "false");
    this.els.voiceBtn.title = "Voice Search";
    if (
      [
        "Listening...",
        "Requesting microphone...",
        "Starting voice search...",
        "Processing speech...",
      ].includes(
        this.els.input.placeholder,
      )
    ) {
      this.els.input.placeholder = this._voicePlaceholderBeforeStart || "";
    }
    this._voicePlaceholderBeforeStart = null;
    if (failure) this._showVoiceMessage(failure);
    else this.syncTypewriterVisibility();
  }

  async showVoiceError(error) {
    const code = error?.error || error?.name || "unknown";
    if (code === "aborted") return;
    if (code === "no-speech") {
      this._showVoiceMessage("No speech detected. Try again.");
      return;
    }

    const isBrave = await this.isBraveBrowser();
    let message;
    if (
      [
        "not-allowed",
        "NotAllowedError",
        "SecurityError",
      ].includes(code)
    ) {
      message =
        "Microphone access is blocked. Allow microphone access for this extension in your browser and operating-system privacy settings, then choose Try again.";
    } else if (["audio-capture", "NotFoundError"].includes(code)) {
      message =
        "No available microphone was found. Connect or enable a microphone, then choose Try again.";
    } else if (["NotReadableError", "AbortError"].includes(code)) {
      message =
        "The browser could not use the microphone. Another app may be using it, or operating-system privacy settings may be blocking it.";
    } else if (
      isBrave &&
      ["network", "service-not-allowed"].includes(code)
    ) {
      message =
        "Microphone access succeeded, but Brave's built-in speech-recognition service is unavailable in this browser version. Update Brave and try again, or use Voice Search in Chrome or Edge.";
    } else if (code === "service-not-allowed") {
      message =
        "Microphone access succeeded, but the browser's speech-recognition service is disabled or unavailable. Check the browser's speech settings, then try again.";
    } else if (code === "network") {
      message =
        "Microphone access succeeded, but the browser's speech-recognition service could not be reached. Check your connection and online speech-recognition settings, then try again.";
    } else if (
      ["language-not-supported", "language-unavailable"].includes(code)
    ) {
      message =
        "English speech recognition is unavailable in this browser. Install or enable the browser's English speech-recognition support, then try again.";
    } else if (code === "NotSupportedError") {
      message =
        "This browser cannot request microphone access from the extension page. Update the browser and try again.";
    } else {
      message =
        "Voice Search could not start. Check microphone access and try again.";
    }

    const result = await showCustomModal(message, false, false, [
      {
        text: "Hide",
        value: "hide",
        width: "120px",
      },
      {
        text: "Try again",
        value: "retry",
        focus: true,
        width: "120px",
        variant: "primary",
      },
    ]);

    if (result === "hide") {
      state.set("hideVoiceSearch", true);
    } else if (result === "retry") {
      // A fresh request: the browser decides again whether it has to ask.
      // Focus goes to the button that cancels it.
      this.els.voiceBtn.focus({ preventScroll: true });
      void this.startVoiceSearch();
    }
  }

  async isBraveBrowser() {
    if (!navigator.brave) return false;
    if (typeof navigator.brave.isBrave !== "function") return true;
    try {
      return Boolean(await navigator.brave.isBrave());
    } catch {
      return true;
    }
  }

  // UI animation
  // Types a suggestion into the placeholder, leaves it to be read, erases it
  // and types the next. With motion reduced, one suggestion stands still.
  // `holding` starts from a suggestion that is already shown whole.
  startTypewriterEffect({ holding = "" } = {}) {
    // Voice search starts the typing again when it ends.
    if (this._isVoiceActive()) return;
    if (holding) this._stopTypewriterTimers();
    else this.stopTypewriterEffect();
    if (!this.isSearchVisible()) return;
    // A hidden tab types nothing; what it shows is read when the tab is.
    if (document.hidden) {
      if (!holding) this.showSuggestion();
      return;
    }
    if (prefersReducedMotion()) {
      this.showSuggestion();
      return;
    }

    const typeSpeed = 50;
    const deleteSpeed = 25;
    const readDelay = 9500;
    const runId = ++this._typewriterRunId;

    const hold = (text) => {
      this._typingText = text;
      this._typewriterTimer = window.setTimeout(() => {
        this._typewriterTimer = null;
        let j = text.length;
        this._typewriterInterval = window.setInterval(() => {
          if (
            runId !== this._typewriterRunId ||
            !this.isSearchVisible()
          ) {
            this.stopTypewriterEffect();
            return;
          }

          this.els.input.placeholder = text.substring(0, j) + "|";
          j--;
          if (j < 0) {
            clearInterval(this._typewriterInterval);
            this._typewriterInterval = null;
            this.els.input.placeholder = "";
            loop(200);
          }
        }, deleteSpeed);
      }, readDelay);
    };

    const loop = (delay = 0) => {
      this._typewriterTimer = window.setTimeout(() => {
        this._typewriterTimer = null;
        if (
          runId !== this._typewriterRunId ||
          !this.isSearchVisible()
        ) return;

        const text = this.nextSuggestion();
        this._typingText = text;
        let i = 0;
        this._typewriterInterval = window.setInterval(() => {
          if (
            runId !== this._typewriterRunId ||
            !this.isSearchVisible()
          ) {
            this.stopTypewriterEffect();
            return;
          }

          this.els.input.placeholder = text.substring(0, i) + "|";
          i++;

          if (i > text.length) {
            clearInterval(this._typewriterInterval);
            this._typewriterInterval = null;
            this.els.input.placeholder = text;
            hold(text);
          }
        }, typeSpeed);
      }, delay);
    };

    if (holding) hold(holding);
    else loop();
  }

  // What was being typed or erased is shown whole, and stays until the tab is
  // seen again.
  pauseTypewriter() {
    if (!this._typewriterTimer && !this._typewriterInterval) return;
    this._stopTypewriterTimers();
    this.els.input.placeholder = this._typingText || "";
  }

  resumeTypewriter() {
    if (
      this._typewriterTimer || this._typewriterInterval ||
      prefersReducedMotion()
    ) return;
    this.startTypewriterEffect({ holding: this.els.input.placeholder });
  }

  nextSuggestion() {
    this._suggestion = SEARCH_SUGGESTIONS[
      Math.floor(Math.random() * SEARCH_SUGGESTIONS.length)
    ];
    return this._suggestion;
  }

  // The whole suggestion, unless voice search is using the placeholder.
  showSuggestion() {
    if (this._isVoiceActive()) return;
    this.els.input.placeholder = this._suggestion || this.nextSuggestion();
  }

  // Reducing motion completes the suggestion being typed. Motion returning
  // leaves it to be read, then types the next.
  applyTypewriterMotion(reduced) {
    if (reduced) {
      this._stopTypewriterTimers();
      if (this.isSearchVisible()) this.showSuggestion();
    } else {
      this.startTypewriterEffect({
        holding: this.els.input.placeholder === this._suggestion
          ? this._suggestion
          : "",
      });
    }
  }

  _stopTypewriterTimers() {
    this._typewriterRunId++;
    clearTimeout(this._typewriterTimer);
    clearInterval(this._typewriterInterval);
    this._typewriterTimer = null;
    this._typewriterInterval = null;
  }

  stopTypewriterEffect() {
    this._stopTypewriterTimers();
    if (this.els.input && !this.els.input.value && !this._isVoiceActive()) {
      this.els.input.placeholder = "";
    }
  }

  // Provider dropdown
  renderProviderDropdown() {
    const createItem = (p, type) => {
      const div = document.createElement("div");
      div.className = `dropdown-item ${
        p.id === this.current.id ? "active" : ""
      }`;
      const selectProvider = () => {
        if (this._customSearchDragOccurred) return;
        this.setProvider(p.id, type);
        this.closeDropdown();
      };
      makeKeyboardInteractive(div, selectProvider, `Use ${p.name}`);
      div.setAttribute("role", "option");
      div.setAttribute("aria-selected", String(p.id === this.current.id));

      const src = this._getProviderImage(p);
      let img;
      if (src) {
        img = document.createElement("img");
        img.className = "ydd-asset-image";
        img.src = src;
        img.alt = p.name;
      } else {
        img = createLetterIcon(p.name, "ydd-letter-icon dropdown-letter");
      }

      const span = document.createElement("span");
      span.className = "custom-search-provider-name";
      span.textContent = p.name;

      div.appendChild(img);
      div.appendChild(span);

      if (p.id === GOOGLE_PROVIDER_ID && type === "engines") {
        const aiBadge = document.createElement("button");
        aiBadge.type = "button";
        aiBadge.className = "google-ai-badge";
        aiBadge.dataset.googleAiBadge = "true";
        aiBadge.textContent = "AI";
        aiBadge.addEventListener(
          "click",
          (event) => this.toggleGoogleAiSearch(event),
        );
        aiBadge.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
          }
        });
        div.appendChild(aiBadge);
      }

      if (p.isCustom) {
        div.classList.add("custom-search-provider-item");
        if (this.customSearchEditMode) {
          div.classList.add("is-reordering");
          div.setAttribute("draggable", "true");
          div.addEventListener("dragstart", (event) => {
            if (event.target?.closest?.("button")) {
              event.preventDefault();
              return;
            }
            this._customSearchDragSourceId = p.id;
            this._customSearchDragOccurred = true;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", p.id);
            event.dataTransfer.setData(
              "application/x-ydd-custom-search-engine",
              "true",
            );
            div.classList.add("dragging");
          });
          div.addEventListener("dragend", () => {
            div.classList.remove("dragging");
            this.els.customEngineList
              ?.querySelectorAll(".custom-search-provider-item")
              .forEach((item) => item.classList.remove("drag-over"));
            this._customSearchDragSourceId = null;
            window.setTimeout(() => {
              this._customSearchDragOccurred = false;
            }, 180);
          });
          div.addEventListener("dragover", (event) => {
            if (
              !this._customSearchDragSourceId ||
              this._customSearchDragSourceId === p.id
            ) {
              return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            div.classList.add("drag-over");
          });
          div.addEventListener("dragleave", () => {
            div.classList.remove("drag-over");
          });
          div.addEventListener("drop", (event) => {
            event.preventDefault();
            event.stopPropagation();
            div.classList.remove("drag-over");
            const sourceId = event.dataTransfer.getData("text/plain");
            if (
              !sourceId ||
              sourceId === p.id ||
              sourceId !== this._customSearchDragSourceId
            ) {
              return;
            }
            this.reorderCustomSearchEngines(sourceId, p.id);
          });
        }
        const actionGroup = document.createElement("span");
        actionGroup.className = "custom-search-actions";

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "ydd-button ydd-button--icon custom-search-edit";
        editButton.classList.toggle("hidden", !this.customSearchEditMode);
        editButton.setAttribute("aria-label", `Edit ${p.name}`);
        editButton.title = `Edit ${p.name}`;
        editButton.innerHTML =
          '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20h4L19.5 8.5a2.121 2.121 0 0 0-3-3L4 17v3Z"/><path d="m14.5 5.5 4 4"/></svg>';
        editButton.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openCustomSearchEngineModal(p);
        });
        editButton.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
          }
        });

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className =
          "ydd-button ydd-button--icon ydd-button--danger-hover custom-search-delete";
        deleteButton.classList.toggle("hidden", !this.customSearchEditMode);
        deleteButton.setAttribute("aria-label", `Delete ${p.name}`);
        deleteButton.title = `Delete ${p.name}`;
        deleteButton.innerHTML =
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9" fill="#EF4444"/><path d="M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9H20Z" stroke="#EF4444" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 6H15.375M3 6H8.625M8.625 6V4C8.625 2.89543 9.52043 2 10.625 2H13.375C14.4796 2 15.375 2.89543 15.375 4V6M8.625 6H15.375" stroke="#EF4444" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        deleteButton.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();
          this._customSearchConfirmOpen = true;
          try {
            const confirmed = await showCustomModal(
              `Delete the custom search engine "${p.name}"?`,
              true,
              true,
            );
            if (confirmed) this.deleteCustomSearchEngine(p.id);
          } finally {
            this._customSearchConfirmOpen = false;
          }
        });
        deleteButton.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
          }
        });
        actionGroup.append(editButton, deleteButton);
        div.appendChild(actionGroup);
      }

      div.addEventListener("click", selectProvider);
      return div;
    };

    this.els.engineList.innerHTML = "";
    SEARCH_PROVIDERS.engines.forEach((p) =>
      this.els.engineList.appendChild(createItem(p, "engines"))
    );

    const customEngines = this.getCustomSearchEngines();
    this.els.dropdown.classList.toggle(
      "edit-mode",
      Boolean(customEngines.length && this.customSearchEditMode),
    );
    this.els.customEngineList.innerHTML = "";
    this.els.customEngineSection.classList.toggle(
      "hidden",
      !customEngines.length,
    );
    customEngines.forEach((provider) =>
      this.els.customEngineList.appendChild(createItem(provider, "engines"))
    );
    if (customEngines.length && this.customSearchEditMode) {
      const addItem = document.createElement("button");
      addItem.type = "button";
      addItem.className = "dropdown-add-custom-item";
      addItem.textContent = "ADD";
      addItem.setAttribute("aria-label", "Add another custom search engine");
      addItem.addEventListener("click", (event) => {
        event.stopPropagation();
        this.openCustomSearchEngineModal();
      });
      this.els.customEngineList.appendChild(addItem);
    }
    if (this.els.customEngineAction) {
      this.els.customEngineAction.textContent = customEngines.length
        ? this.customSearchEditMode ? "SAVE" : "EDIT"
        : "ADD";
      this.els.customEngineAction.setAttribute(
        "aria-label",
        customEngines.length
          ? this.customSearchEditMode
            ? "Save custom search engine changes"
            : "Edit custom search engines"
          : "Add a custom search engine",
      );
      this.els.customEngineAction.setAttribute(
        "aria-pressed",
        String(Boolean(customEngines.length && this.customSearchEditMode)),
      );
    }

    this.els.platformList.innerHTML = "";
    SEARCH_PROVIDERS.platforms.forEach((p) =>
      this.els.platformList.appendChild(createItem(p, "platforms"))
    );
    this.updateGoogleAiBadge();
    this._syncGlassSurface(this.els.dropdown);
  }

  // Custom search engines
  createCustomSearchEngineId() {
    const existing = new Set(
      this.getCustomSearchEngines().map((provider) => provider.id),
    );
    let id;
    do {
      const randomPart = globalThis.crypto?.randomUUID?.() ||
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      id = `custom-search-${randomPart}`;
    } while (existing.has(id));
    return id;
  }

  async createScaledSearchIconData(file) {
    const fileType = file?.type?.toLowerCase();
    if (!file || !CUSTOM_SEARCH_IMAGE_TYPES.has(fileType)) {
      throw new TypeError("Choose a PNG, JPEG, WebP, GIF, AVIF, or SVG icon.");
    }
    if (file.size <= 0 || file.size > CUSTOM_SEARCH_ICON_MAX_BYTES) {
      throw new TypeError("The icon must be smaller than 5 MB.");
    }
    if (fileType !== "image/svg+xml") {
      await validateImageBlob(file, {
        maxBytes: CUSTOM_SEARCH_ICON_MAX_BYTES,
        maxWidth: 8192,
        maxHeight: 8192,
        maxPixels: 40_000_000,
      });
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () =>
          reject(new TypeError("The icon could not be decoded."));
        element.src = objectUrl;
      });
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height || width * height > 40_000_000) {
        throw new TypeError("The icon dimensions are too large.");
      }

      const scale = Math.min(
        1,
        CUSTOM_SEARCH_ICON_SIZE / width,
        CUSTOM_SEARCH_ICON_SIZE / height,
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("The icon could not be processed.");
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/png");
      if (dataUrl.length > MAX_CUSTOM_TOOL_ICON_LENGTH) {
        throw new TypeError("The processed icon is too large.");
      }
      return dataUrl;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  getSearchQueryParamCandidates(rawUrl) {
    let normalizedUrl;
    try {
      normalizedUrl = normalizeHttpUrl(rawUrl, MAX_CUSTOM_SEARCH_URL_LENGTH);
    } catch {
      return SEARCH_QUERY_PARAMETER_CANDIDATES.slice(
        0,
        MAX_CUSTOM_SEARCH_QUERY_PARAMS,
      );
    }

    let existing = [];
    try {
      existing = [...new URL(normalizedUrl).searchParams.keys()];
    } catch {
    }
    return [
      ...new Set([
        ...existing,
        ...SEARCH_QUERY_PARAMETER_CANDIDATES,
      ]),
    ]
      .filter((param) => /^[a-z][a-z\d._-]*$/i.test(param))
      .filter((param) => param.length <= MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH)
      .slice(0, MAX_CUSTOM_SEARCH_QUERY_PARAMS);
  }

  deleteCustomSearchEngine(id) {
    let next = null;
    const saved = state.update("customSearchEngines", (current) => {
      const retained = current.filter((provider) => provider.id !== id);
      if (retained.length === current.length) return undefined;
      next = retained;
      return retained;
    });
    if (!saved || !next) return false;

    if (this.current.id === id) {
      this.current = this.getValidProvider(CONFIG.defaults.searchProvider);
      state.set("searchProvider", this.current);
      this.updateUI();
      this.updateButtons();
    }
    const wasLastCustomEngine = next.length === 0;
    if (wasLastCustomEngine) this.customSearchEditMode = false;
    this.renderProviderDropdown();
    if (wasLastCustomEngine) this.closeDropdown();
    return true;
  }

  reorderCustomSearchEngines(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return false;
    let moved = false;
    const saved = state.update("customSearchEngines", (current) => {
      const next = moveItem(current || [], sourceId, targetId);
      moved = Boolean(next);
      return next;
    });
    return saved && moved;
  }

  openCustomSearchEngineModal(editProvider = null) {
    if (this.customSearchModal) return;

    const isEditing = Boolean(editProvider?.id);
    const wasEditing = this.customSearchEditMode;

    const overlay = document.createElement("div");
    overlay.className = "ydd-add-tool-overlay";
    overlay.setAttribute("role", "presentation");

    const modal = document.createElement("section");
    modal.className = "ydd-add-tool-modal ydd-add-search-engine-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "ydd-add-search-engine-title");

    const title = document.createElement("h2");
    title.id = "ydd-add-search-engine-title";
    title.textContent = isEditing
      ? "Edit Search Engine"
      : "Add a new Search Engine";

    const subtitle = document.createElement("p");
    subtitle.className = "ydd-add-tool-subtitle";
    subtitle.textContent = isEditing
      ? "Update this custom search engine or searchable platform."
      : "Add a custom search engine or searchable platform.";

    const note = document.createElement("p");
    note.className = "ydd-search-engine-note";
    note.textContent =
      "NOTE: Be careful when adding a search engine. This is not like adding a shortcut, AI tool, or Google app. The URL and query parameter must be correct for searches to work.\n\nIf you do not know the correct query parameter, search online for that search engine's query parameter before adding it.";

    const form = document.createElement("form");
    form.noValidate = true;

    const iconLabel = document.createElement("label");
    iconLabel.className = "ydd-tool-icon-picker";
    iconLabel.tabIndex = 0;
    iconLabel.setAttribute(
      "aria-label",
      "Choose an optional icon image, or leave blank to use the website icon",
    );
    const iconPreview = document.createElement("span");
    iconPreview.className = "ydd-tool-icon-preview";
    iconPreview.textContent = "+";
    const iconHint = document.createElement("span");
    iconHint.className = "ydd-tool-icon-hint";
    iconHint.textContent = "Optional icon";
    const iconInput = document.createElement("input");
    iconInput.type = "file";
    iconInput.accept =
      "image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml";
    iconInput.className = "visually-hidden";
    iconInput.setAttribute(
      "aria-label",
      "Choose an optional icon image, or leave blank to use the website icon",
    );
    iconLabel.append(iconPreview, iconHint, iconInput);

    const createField = (labelText, inputType, placeholder, limit) => {
      const wrapper = document.createElement("label");
      wrapper.className = "ydd-add-tool-field";
      const labelRow = document.createElement("span");
      labelRow.className = "ydd-add-tool-label-row";
      const label = document.createElement("span");
      label.textContent = labelText;
      const count = document.createElement("span");
      count.className = "ydd-add-tool-count";
      count.textContent = `0/${limit}`;
      labelRow.append(label, count);
      const input = document.createElement("input");
      input.type = inputType;
      input.className = "ydd-field";
      input.placeholder = placeholder;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.maxLength = limit;
      input.dataset.limit = String(limit);
      input.setAttribute("aria-label", labelText);
      const error = document.createElement("span");
      error.className = "ydd-add-tool-error";
      error.setAttribute("aria-live", "polite");
      wrapper.append(labelRow, input, error);
      return { wrapper, input, count, error };
    };

    const nameField = createField(
      "Name",
      "text",
      "e.g. Startpage",
      MAX_CUSTOM_SEARCH_NAME_LENGTH,
    );
    const urlField = createField(
      "Search URL",
      "url",
      "https://example.com/search",
      MAX_CUSTOM_SEARCH_URL_LENGTH,
    );
    nameField.input.value = editProvider?.name || "";
    urlField.input.value = editProvider?.url || "";

    const queryFieldset = document.createElement("fieldset");
    queryFieldset.className = "ydd-search-query-fieldset";
    const queryLegend = document.createElement("legend");
    queryLegend.textContent = "Query parameter(s)";
    const queryHint = document.createElement("p");
    queryHint.className = "ydd-search-query-hint";
    queryHint.textContent =
      "Select one or more parameters. All selected parameters receive your search text; q and query are handled as one compatible pair.";
    const queryOptions = document.createElement("div");
    queryOptions.className = "ydd-search-query-options";
    const customParamRow = document.createElement("div");
    customParamRow.className =
      "ydd-search-custom-param-row ydd-field-group";
    const customParamInput = document.createElement("input");
    customParamInput.type = "text";
    customParamInput.className =
      "ydd-field ydd-field--compact ydd-search-query-custom-input";
    customParamInput.placeholder = "Custom parameter";
    customParamInput.maxLength = MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH;
    customParamInput.autocomplete = "off";
    customParamInput.spellcheck = false;
    customParamInput.setAttribute("aria-label", "Custom query parameter");
    const customParamAddButton = document.createElement("button");
    customParamAddButton.type = "button";
    customParamAddButton.className =
      "ydd-button ydd-button--compact ydd-search-query-add-button";
    customParamAddButton.textContent = "Add";
    customParamRow.append(customParamInput, customParamAddButton);
    const customParamError = document.createElement("span");
    customParamError.className =
      "ydd-add-tool-error ydd-search-custom-param-error";
    customParamError.setAttribute("aria-live", "polite");
    const queryError = document.createElement("span");
    queryError.className = "ydd-add-tool-error";
    queryError.setAttribute("aria-live", "polite");
    queryFieldset.append(
      queryLegend,
      queryHint,
      queryOptions,
      customParamRow,
      customParamError,
      queryError,
    );

    const formError = document.createElement("p");
    formError.className = "ydd-add-tool-form-error";
    formError.setAttribute("aria-live", "polite");
    const actions = document.createElement("div");
    actions.className = "ydd-add-tool-actions";
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "ydd-button ydd-add-tool-cancel";
    cancelButton.textContent = "Cancel";
    const addButton = document.createElement("button");
    addButton.type = "submit";
    addButton.className = "ydd-button ydd-button--primary";
    addButton.textContent = isEditing ? "Save" : "Add";
    actions.append(cancelButton, addButton);

    form.append(
      iconLabel,
      nameField.wrapper,
      urlField.wrapper,
      queryFieldset,
      formError,
      actions,
    );
    modal.append(title, subtitle, note, form);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    let iconData = editProvider?.icon || null;
    let iconChanged = false;
    let closing = false;
    let isSubmitting = false;
    const setFieldError = (field, message = "") => {
      field.input.classList.toggle("is-invalid", Boolean(message));
      field.input.setAttribute("aria-invalid", String(Boolean(message)));
      field.error.textContent = message;
    };
    const updateCount = (field) => {
      const length = field.input.value.length;
      field.count.textContent = `${length}/${field.input.dataset.limit}`;
      field.count.classList.toggle(
        "is-over-limit",
        length > Number(field.input.dataset.limit),
      );
    };
    const initialQueryParams = new Set(
      editProvider?.queryParams?.length
        ? editProvider.queryParams
        : [editProvider?.queryParam].filter(Boolean),
    );
    const customQueryParams = new Set(
      [...initialQueryParams].filter(
        (param) => !SEARCH_QUERY_PARAMETER_CANDIDATES.includes(param),
      ),
    );
    const renderQueryOptions = (preferUrlParams = false) => {
      const previous = new Set(
        [...queryOptions.querySelectorAll("input:checked")].map((input) =>
          input.value
        ),
      );
      const candidates = [
        ...new Set([
          ...customQueryParams,
          ...this.getSearchQueryParamCandidates(urlField.input.value),
        ]),
      ]
        .filter((param) => /^[a-z][a-z\d._-]*$/i.test(param))
        .filter((param) => param.length <= MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH)
        .slice(0, MAX_CUSTOM_SEARCH_QUERY_PARAMS);
      let urlParams = [];
      try {
        urlParams = [...new URL(
          normalizeHttpUrl(urlField.input.value, MAX_CUSTOM_SEARCH_URL_LENGTH),
        ).searchParams.keys()];
      } catch {
      }
      const selected = preferUrlParams && urlParams.length
        ? new Set([...urlParams, ...customQueryParams])
        : previous.size
        ? previous
        : initialQueryParams;
      queryOptions.replaceChildren();
      candidates.forEach((param, index) => {
        const label = document.createElement("label");
        label.className = "ydd-search-query-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "ydd-check";
        checkbox.value = param;
        checkbox.checked = selected.size ? selected.has(param) : index === 0;
        const text = document.createElement("span");
        text.textContent = param;
        label.append(checkbox, text);
        queryOptions.appendChild(label);
      });
    };
    const addCustomQueryParameter = () => {
      const parameter = customParamInput.value.trim();
      if (
        !parameter ||
        parameter.length > MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH ||
        !/^[a-z][a-z\d._-]*$/i.test(parameter)
      ) {
        customParamError.textContent =
          "Use a parameter name beginning with a letter; letters, numbers, ., _, and - are allowed.";
        customParamInput.setAttribute("aria-invalid", "true");
        return;
      }
      if (
        !customQueryParams.has(parameter) &&
        customQueryParams.size >= MAX_CUSTOM_SEARCH_QUERY_PARAMS
      ) {
        customParamError.textContent =
          `You can add up to ${MAX_CUSTOM_SEARCH_QUERY_PARAMS} query parameters.`;
        customParamInput.setAttribute("aria-invalid", "true");
        return;
      }
      customQueryParams.add(parameter);
      customParamInput.value = "";
      customParamInput.setAttribute("aria-invalid", "false");
      customParamError.textContent = "";
      renderQueryOptions();
      const checkbox = [...queryOptions.querySelectorAll("input")]
        .find((input) => input.value === parameter);
      if (checkbox) checkbox.checked = true;
    };
    const getSelectedQueryParams = () =>
      [...queryOptions.querySelectorAll("input:checked")].map((input) =>
        input.value
      );
    const validateFields = () => {
      let valid = true;
      updateCount(nameField);
      updateCount(urlField);
      const name = nameField.input.value.trim();
      const rawUrl = urlField.input.value.trim();
      const selectedParams = getSelectedQueryParams();

      if (!name) {
        setFieldError(nameField, "Enter a name.");
        valid = false;
      } else if (nameField.input.value.length > MAX_CUSTOM_SEARCH_NAME_LENGTH) {
        setFieldError(
          nameField,
          `Name must be ${MAX_CUSTOM_SEARCH_NAME_LENGTH} characters or fewer.`,
        );
        valid = false;
      } else {
        setFieldError(nameField);
      }
      if (!rawUrl) {
        setFieldError(urlField, "Enter a search URL.");
        valid = false;
      } else {
        try {
          normalizeHttpUrl(rawUrl, MAX_CUSTOM_SEARCH_URL_LENGTH);
          setFieldError(urlField);
        } catch (error) {
          setFieldError(urlField, error.message);
          valid = false;
        }
      }
      queryError.textContent = selectedParams.length
        ? ""
        : "Select at least one query parameter.";
      if (!selectedParams.length) valid = false;
      return valid;
    };
    const closeModal = (immediate = false) => {
      if (closing) return;
      closing = true;
      release();
      overlay.classList.remove("is-open");
      const remove = () => {
        if (overlay.isConnected) overlay.remove();
        if (this.customSearchModal?.overlay === overlay) {
          this.customSearchModal = null;
        }
      };
      if (immediate) remove();
      else window.setTimeout(remove, 220);
    };
    const release = openModalLayer(modal, { dismiss: () => closeModal() });

    this.customSearchModal = {
      overlay,
      close: (immediate = false) => closeModal(immediate),
    };
    if (iconData) {
      const currentIcon = getItemIcon(editProvider);
      if (currentIcon) {
        const preview = document.createElement("img");
        preview.src = currentIcon;
        preview.alt = "Current icon preview";
        iconPreview.replaceChildren(preview);
      } else {
        iconPreview.replaceChildren(createLetterIcon(editProvider.name));
      }
      iconHint.textContent = "Change icon";
    }
    renderQueryOptions();
    updateCount(nameField);
    updateCount(urlField);
    customParamAddButton.addEventListener("click", addCustomQueryParameter);
    customParamInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      addCustomQueryParameter();
    });
    customParamInput.addEventListener("input", () => {
      customParamInput.setAttribute("aria-invalid", "false");
      customParamError.textContent = "";
    });
    nameField.input.addEventListener("input", () => {
      updateCount(nameField);
      setFieldError(
        nameField,
        nameField.input.value.length > MAX_CUSTOM_SEARCH_NAME_LENGTH
          ? `Name must be ${MAX_CUSTOM_SEARCH_NAME_LENGTH} characters or fewer.`
          : "",
      );
    });
    urlField.input.addEventListener("input", () => {
      updateCount(urlField);
      setFieldError(
        urlField,
        urlField.input.value.length > MAX_CUSTOM_SEARCH_URL_LENGTH
          ? `Search URL must be ${MAX_CUSTOM_SEARCH_URL_LENGTH} characters or fewer.`
          : "",
      );
      renderQueryOptions(true);
    });
    iconInput.addEventListener("change", async () => {
      const file = iconInput.files?.[0];
      if (!file) return;
      iconInput.value = "";
      iconInput.disabled = true;
      try {
        iconData = await this.createScaledSearchIconData(file);
        iconChanged = true;
        const preview = document.createElement("img");
        preview.src = iconData;
        preview.alt = "Selected icon preview";
        iconPreview.replaceChildren(preview);
        iconHint.textContent = "Change icon";
        iconLabel.classList.remove("is-invalid");
        if (formError.textContent === "Choose an icon image.") {
          formError.textContent = "";
        }
      } catch (error) {
        iconData = null;
        iconPreview.textContent = "+";
        iconLabel.classList.add("is-invalid");
        formError.textContent = error.message ||
          "The icon could not be processed.";
      } finally {
        iconInput.disabled = false;
      }
    });
    iconLabel.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        iconInput.click();
      }
    });
    cancelButton.addEventListener("click", () => closeModal());
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeModal();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (isSubmitting || !validateFields()) return;
      isSubmitting = true;
      setBusy(addButton, true);
      try {
        const current = state.get("customSearchEngines") || [];
        if (!isEditing && current.length >= MAX_CUSTOM_SEARCH_ENGINES) {
          formError.textContent =
            `You can add up to ${MAX_CUSTOM_SEARCH_ENGINES} custom search engines.`;
          return;
        }
        const cleanUrl = normalizeHttpUrl(
          urlField.input.value,
          MAX_CUSTOM_SEARCH_URL_LENGTH,
        );
        const queryParams = getSelectedQueryParams();
        if (!isLikelySearchProviderUrl(cleanUrl)) {
          const previousOverlayZIndex = overlay.style.zIndex;
          overlay.style.zIndex = "11900";
          let confirmation;
          try {
            confirmation = await showCustomModal(
              "No known search-engine or searchable-platform keyword was found in this URL. This does not prove the URL is invalid, but verify its format and query parameter carefully before adding it.",
              false,
              false,
              [
                { text: "Add anyway", value: "add-anyway", width: "120px" },
                {
                  text: "Cancel",
                  value: "cancel",
                  width: "120px",
                },
              ],
            );
          } finally {
            overlay.style.zIndex = previousOverlayZIndex;
          }
          if (confirmation !== "add-anyway") return;
        }

        const providerIcon = iconChanged
          ? iconData
          : editProvider?.icon?.startsWith("data:image/")
          ? editProvider.icon
          : getIconUrl(cleanUrl);
        const provider = {
          id: isEditing ? editProvider.id : this.createCustomSearchEngineId(),
          name: nameField.input.value.trim(),
          url: cleanUrl,
          icon: providerIcon,
          queryParams,
          queryParam: queryParams[0],
        };
        // Applied to the list as stored now: it may have changed while the
        // dialog was open. An engine deleted meanwhile stays deleted.
        let full = false;
        const saved = state.update("customSearchEngines", (stored = []) => {
          if (isEditing) {
            return stored.map((item) =>
              item.id === editProvider.id ? provider : item
            );
          }
          full = stored.length >= MAX_CUSTOM_SEARCH_ENGINES;
          return full ? undefined : [...stored, provider];
        });
        if (full) {
          formError.textContent =
            `You can add up to ${MAX_CUSTOM_SEARCH_ENGINES} custom search engines.`;
          return;
        }
        if (!saved) {
          formError.textContent =
            "The search engine could not be saved. Check browser storage.";
          return;
        }
        if (!isEditing) {
          this.current = { id: provider.id, type: "engines" };
          state.set("searchProvider", this.current);
        }
        this.customSearchEditMode = isEditing || wasEditing;
        this.updateUI();
        this.updateButtons();
        this.renderProviderDropdown();
        closeModal();
      } catch (error) {
        formError.textContent = error.message ||
          "The search engine could not be saved.";
      } finally {
        isSubmitting = false;
        setBusy(addButton, false);
      }
    });

    window.requestAnimationFrame(() => {
      overlay.classList.add("is-open");
      if (!closing) nameField.input.focus({ preventScroll: true });
    });
  }

  setProvider(id, type) {
    this.current = { id, type };
    state.set("searchProvider", this.current);
    this.updateUI();
    this.updateButtons();
    this.renderProviderDropdown();
    completeDefaultTask("wt-engine");
  }

  updateUI() {
    const provider = this.getProvider(this.current.id, this.current.type);
    if (provider) {
      const googleAiActive = this._isGoogleAiSelected();
      this._showCurrentProviderIcon(
        this._getProviderImage(
          provider,
          this._getProviderIconAsset(provider, this.current.type),
        ),
        provider.name,
      );
      this.els.providerIcon.alt = googleAiActive
        ? `${provider.name} AI Search`
        : provider.name;
      this.els.providerBtn.classList.toggle(
        "google-ai-current",
        googleAiActive,
      );
      this.els.providerBtn.setAttribute(
        "data-google-ai-active",
        String(googleAiActive),
      );
    }
  }

  updateButtons() {
    const hasText = this.els.input.value.trim().length > 0;
    const provider = this.getProvider(this.current.id, this.current.type);

    // The browser's engine has no address to open, so the button stays Search.
    if (hasText || this.current.id === BROWSER_SEARCH_ID) {
      this.els.searchBtn.classList.remove("hidden");
      this.els.openBtn.classList.add("hidden");
    } else {
      this.els.searchBtn.classList.add("hidden");
      this.els.openBtn.classList.remove("hidden");

      if (provider) {
        const aiMode = this._isGoogleAiSelected();
        this.els.openBtn.textContent = "Open";
        // The button reads "Open"; its name says what that opens.
        const label = aiMode
          ? "Open Google AI Mode"
          : `Open ${provider.name}`;
        this.els.openBtn.title = label;
        this.els.openBtn.setAttribute("aria-label", label);
        this.els.openBtn.onclick = () => {
          const url = aiMode
            ? GOOGLE_AI_MODE_URL
            : new URL(provider.url).origin;
          const targets = state.get("linkTargets") ||
            CONFIG.defaults.linkTargets;
          openLink(url, targets.searchOpen);
        };
      }
    }
  }

  // Dropdown lifecycle
  toggleDropdown() {
    const isHiddenOrClosing = this.els.dropdown.classList.contains("hidden") ||
      this.els.dropdown.classList.contains("closing");
    if (isHiddenOrClosing) {
      this.openDropdown();
    } else {
      this.closeDropdown();
    }
  }

  _mountProviderDropdownOverlay() {
    const dropdown = this.els.dropdown;
    if (!dropdown) return;

    if (dropdown.parentNode !== document.body) {
      document.body.appendChild(dropdown);
    }
    dropdown.classList.add("search-dropdown-overlay");
    this._positionProviderDropdownOverlay();
  }

  _positionProviderDropdownOverlay() {
    const dropdown = this.els.dropdown;
    if (!dropdown?.classList.contains("search-dropdown-overlay")) return;

    const formRect = this.els.form.getBoundingClientRect();
    dropdown.style.top = `${Math.round(this._fitList(dropdown, formRect, 3))}px`;
    dropdown.style.left = `${Math.round(formRect.left + 15)}px`;
  }

  // Keeps a floating list inside the window: below its anchor, or above it where
  // there is more room, scrolling if it fits neither way. Returns its top.
  _fitList(list, anchor, gap) {
    list.style.maxHeight = "";
    list.style.overflowY = "";
    const height = list.offsetHeight;
    const below = window.innerHeight - anchor.bottom - gap - 8;
    const above = anchor.top - gap - 8;
    const flip = height > below && above > below;
    const room = Math.max(0, flip ? above : below);
    if (height > room) {
      list.style.maxHeight = `${room}px`;
      list.style.overflowY = "auto";
    }
    return flip ? anchor.top - gap - Math.min(height, room) : anchor.bottom + gap;
  }

  _unmountProviderDropdownOverlay() {
    const dropdown = this.els.dropdown;
    if (!dropdown?.classList.contains("search-dropdown-overlay")) return;

    dropdown.classList.remove("search-dropdown-overlay");
    dropdown.style.removeProperty("top");
    dropdown.style.removeProperty("left");
    dropdown.style.removeProperty("max-height");
    dropdown.style.removeProperty("overflow-y");

    const parent = this._dropdownHomeParent;
    const nextSibling = this._dropdownHomeNextSibling;
    if (!parent) return;
    if (nextSibling?.parentNode === parent) {
      parent.insertBefore(dropdown, nextSibling);
    } else {
      parent.appendChild(dropdown);
    }
  }

  openDropdown() {
    clearTimeout(this._dropdownCloseTimer);
    this._dropdownCloseTimer = null;
    this.renderProviderDropdown();
    this._mountProviderDropdownOverlay();
    this.els.dropdown.classList.remove("closing");
    this.els.dropdown.classList.remove("hidden");
    // Its height is known only now that it is shown.
    this._positionProviderDropdownOverlay();
    this.els.dropdown.setAttribute("aria-hidden", "false");
    this.els.providerBtn.classList.add("is-open");
    this.els.providerBtn.setAttribute("aria-expanded", "true");

    this._syncGlassSurface(this.els.dropdown, { hideQuote: true });

    this.showGoogleAiHint();

    import("../utils.js").then((utils) => {
      utils.completeDefaultTask("dt-4");
    });
  }

  showGoogleAiHint() {
    if (state.get("googleAiSearchUsed") === true) return;

    const shownCount = Math.max(
      0,
      Number(state.get("googleAiSearchHintShownCount")) || 0,
    );
    if (shownCount >= GOOGLE_AI_HINT_MAX_SHOWS) return;
    if (!state.set("googleAiSearchHintShownCount", shownCount + 1)) return;

    this.hideGoogleAiHint(true);

    const hint = document.createElement("div");
    hint.className = "apps-edit-hint google-ai-search-hint";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    hint.textContent = this._isGoogleAiActive()
      ? "Google AI Search is active. Click the AI badge to switch it off."
      : "Click the AI badge beside Google to search directly with Google AI.";

    const timer = document.createElement("div");
    timer.className = "apps-edit-hint-timer google-ai-search-hint-timer";
    timer.setAttribute("aria-hidden", "true");
    hint.style.setProperty(
      "--apps-hint-duration",
      `${GOOGLE_AI_HINT_DURATION_MS}ms`,
    );
    hint.appendChild(timer);
    document.body.appendChild(hint);
    this._googleAiHintElement = hint;

    playNotificationSound();
    window.requestAnimationFrame(() => hint.classList.add("is-visible"));
    this._googleAiHintTimer = createHoverPauseTimer(
      hint,
      GOOGLE_AI_HINT_DURATION_MS,
      () => {
        this._googleAiHintTimer = null;
        this.hideGoogleAiHint();
      },
      ".google-ai-search-hint-timer",
    );
  }

  hideGoogleAiHint(immediate = false) {
    this._googleAiHintTimer?.cancel();
    this._googleAiHintTimer = null;
    const hint = this._googleAiHintElement;
    if (!hint) return;

    this._googleAiHintElement = null;
    hint.classList.remove("is-visible");
    const remove = () => hint.remove();
    if (immediate) remove();
    else window.setTimeout(remove, 180);
  }

  closeDropdown() {
    this.hideGoogleAiHint(true);
    const wasEditing = this.customSearchEditMode;
    this.customSearchEditMode = false;
    if (wasEditing) this.renderProviderDropdown();
    if (
      this.els.dropdown.classList.contains("hidden") ||
      this.els.dropdown.classList.contains("closing")
    ) {
      return;
    }

    this.els.providerBtn.classList.remove("is-open");

    if (prefersReducedMotion()) {
      this.els.dropdown.classList.add("hidden");
      this.els.dropdown.setAttribute("aria-hidden", "true");
      this.els.providerBtn.setAttribute("aria-expanded", "false");
      this.els.dropdown.classList.remove("closing");
      this.els.dropdown.style.removeProperty("backdrop-filter");
      this.els.dropdown.style.removeProperty("-webkit-backdrop-filter");
      this.els.dropdown.style.removeProperty("background-color");
      this.els.dropdown.style.removeProperty("color");
      this._unmountProviderDropdownOverlay();
      this._restoreQuotes();
      return;
    }

    this.els.dropdown.classList.add("closing");

    this._dropdownCloseTimer = window.setTimeout(() => {
      this._dropdownCloseTimer = null;
      this.els.dropdown.classList.add("hidden");
      this.els.dropdown.setAttribute("aria-hidden", "true");
      this.els.dropdown.classList.remove("closing");
      this.els.providerBtn.setAttribute("aria-expanded", "false");

      this.els.dropdown.style.removeProperty("backdrop-filter");
      this.els.dropdown.style.removeProperty("-webkit-backdrop-filter");
      this.els.dropdown.style.removeProperty("background-color");
      this.els.dropdown.style.removeProperty("color");

      this._unmountProviderDropdownOverlay();
      this._restoreQuotes();
    }, 180);
  }

  // Search submission
  handleSubmit(e) {
    if (e.preventDefault) e.preventDefault();
    const query = this.els.input.value.trim();
    if (!query) {
      // Search stays on screen for Browser Default with nothing typed.
      if (this.current.id === BROWSER_SEARCH_ID) this.els.input.focus();
      return;
    }

    const provider = this.getProvider(this.current.id, this.current.type);
    if (!provider) return;

    this._markGoogleAiSearchUsed(provider);
    this.saveSearch(query, this.current.id);
    this._runSearch(provider, query);
  }
}
// [src/modules/search.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
