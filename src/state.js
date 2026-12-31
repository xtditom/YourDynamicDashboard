import {
  BROWSER_SEARCH_ID,
  CONFIG,
  DEFAULT_KEY_MAP,
  FONT_OPTIONS,
  IS_WEB_PAGE,
  NEWS_CARD_COUNTS,
  NEWS_CATEGORIES,
  NEWS_HEADLINE_OPACITIES,
  NEWS_PROVIDERS,
  NEWS_REFRESH_INTERVALS,
  SEARCH_PROVIDERS,
  SEARCH_SUGGESTION_MODES,
} from "./config.js";
import {
  addRecoveryCopy,
  createRecoveryCopy,
  isRecoverable,
  showRecoveryFailureNotice,
  showRecoveryNotice,
  showUnusableNotice,
} from "./recovery.js";
import {
  isRawStorageKey,
  DATA_EPOCH_KEY,
  isYddStorageKey,
  STATE_SCHEMA_VERSION,
  STATE_VERSION_PREFIX,
} from "./storageKeys.js";
import { assignItemIds } from "./items.js";
import {
  isContentPreserved,
  normalizeStoredBackgroundUrl,
  normalizeStoredImageDataUrl,
  normalizeStoredThemeColor,
  QUOTE_SOURCES,
  sanitizeCustomApps,
  sanitizeCustomQuotes,
  sanitizeCustomSearchEngines,
  sanitizeCustomTools,
  sanitizeGoogleAppOverrides,
  sanitizeHiddenApps,
  sanitizeSavedThemes,
  sanitizeShortcuts,
  sanitizeWorldClocks,
} from "./validators.js";

// State manager
class StateManager {
  constructor() {
    this.cache = {};
    this.listeners = [];
    this.storageWarningPending = false;
    this.readOnly = 0;
    this.stale = false;
    this.epoch = this.readEpoch();
    globalThis.window?.addEventListener?.(
      "storage",
      (event) => this.handleStorage(event),
    );
  }

  // Other tabs
  //
  // Another tab's change drops this tab's cached copy and tells subscribers,
  // with { remote: true }. Nothing they do while being told is saved: the other
  // tab has already saved what the user chose.
  handleStorage(event) {
    if (event.storageArea && event.storageArea !== localStorage) return;
    if (this.expired()) return;
    const { key } = event;
    if (key === null) {
      this.clearAllCache();
      return;
    }
    if (!isYddStorageKey(key)) return;
    const cached = this.cache[key];
    delete this.cache[key];
    if (!this.listeners.length) return;
    this.withoutSaving(() => {
      const value = isRawStorageKey(key) ? event.newValue : this.get(key);
      if (cached !== undefined && this.areEqual(cached, value)) return;
      this.notify(key, value, { remote: true });
    });
  }

  // Runs `task` with every save turned into nothing. Synchronous tasks only.
  withoutSaving(task) {
    this.readOnly += 1;
    try {
      return task();
    } finally {
      this.readOnly -= 1;
    }
  }

  // A restore or reset in another tab replaced all data. What this tab shows and
  // holds is from before it, so it saves nothing more and reloads.
  readEpoch() {
    try {
      return localStorage.getItem(DATA_EPOCH_KEY);
    } catch {
      return null;
    }
  }

  expired() {
    if (!this.stale && this.readEpoch() !== this.epoch) {
      this.stale = true;
      globalThis.window?.location?.reload?.();
    }
    return this.stale;
  }

  // For the tab that restored or reset, right after it replaced the data.
  startNewEpoch() {
    const epoch = `${Date.now().toString(36)}-${
      Math.random().toString(36).slice(2, 8)
    }`;
    try {
      localStorage.setItem(DATA_EPOCH_KEY, epoch);
    } catch (error) {
      console.error("Other tabs could not be told to reload:", error);
    }
    this.epoch = this.readEpoch();
    this.stale = false;
  }

  versionKey(key) {
    return `${STATE_VERSION_PREFIX}${key}`;
  }

  areEqual(left, right) {
    if (Object.is(left, right)) return true;
    if (
      left === null ||
      right === null ||
      typeof left !== "object" ||
      typeof right !== "object"
    ) return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        this.areEqual(left[key], right[key]),
    );
  }

  // State validation
  normalizeValue(key, value) {
    if (key === "fontFamily") {
      const savedFontId = String(value || "");
      const legacyFontAliases = {
        poppins: "manrope",
        "dm-sans": "outfit",
        montserrat: "outfit",
      };
      const fontId = legacyFontAliases[savedFontId] || savedFontId;
      if (!FONT_OPTIONS.some((font) => font.id === fontId)) {
        throw new TypeError("Invalid font family");
      }
      return fontId;
    }
    if (key === "newsProviderIds") {
      if (!Array.isArray(value)) throw new TypeError("Invalid news providers");
      const allowed = new Set(NEWS_PROVIDERS.map((provider) => provider.id));
      const normalized = [
        ...new Set(
          value.filter((id) => typeof id === "string" && allowed.has(id)),
        ),
      ];
      const legacyDefault = ["bbc", "guardian", "voa", "npr"];
      if (
        value.length === legacyDefault.length &&
        legacyDefault.every((id) => value.includes(id))
      ) {
        return [...CONFIG.defaults.newsProviderIds];
      }
      return normalized;
    }
    if (key === "newsCategoryIds") {
      if (!Array.isArray(value)) throw new TypeError("Invalid news categories");
      const allowed = new Set(NEWS_CATEGORIES.map((category) => category.id));
      return [
        ...new Set(
          value.filter((id) => typeof id === "string" && allowed.has(id)),
        ),
      ];
    }
    if (key === "newsShowHeadlines" && typeof value !== "boolean") {
      throw new TypeError("Invalid news headline visibility");
    }
    if (key === "newsHeadlineOpacity") {
      const opacity = Number(value);
      if (opacity === 80) return 70;
      if (!NEWS_HEADLINE_OPACITIES.includes(opacity)) {
        throw new TypeError("Invalid news headline opacity");
      }
      return opacity;
    }
    if (key === "newsTotalCards" && !NEWS_CARD_COUNTS.includes(Number(value))) {
      throw new TypeError("Invalid news card count");
    }
    if (
      key === "newsRefreshIntervalMinutes" &&
      !NEWS_REFRESH_INTERVALS.includes(Number(value))
    ) {
      throw new TypeError("Invalid news refresh interval");
    }
    if (key === "newsPosition" && !["top", "bottom"].includes(value)) {
      throw new TypeError("Invalid news position");
    }
    if (key === "newsCache") {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypeError("Invalid news cache");
      }
      const safeUrl = (candidate) => {
        try {
          const url = new URL(candidate);
          return ["http:", "https:"].includes(url.protocol)
            ? url.toString()
            : "";
        } catch {
          return "";
        }
      };
      const safeImageUrl = (candidate) => {
        const url = safeUrl(candidate);
        try {
          return url &&
              !/\.(?:avi|m4v|m3u8|mkv|mov|mp4|mpeg|mpg|webm|wmv)$/i.test(
                new URL(url).pathname,
              )
            ? url
            : "";
        } catch {
          return "";
        }
      };
      const items = Array.isArray(value.items)
        ? value.items.slice(0, 30).map((item) => {
          const imageCandidates = [
            ...new Set(
              [
                item?.imageUrl,
                ...(Array.isArray(item?.imageCandidates)
                  ? item.imageCandidates
                  : []),
              ].map(safeImageUrl).filter(Boolean),
            ),
          ].slice(0, 8);
          return {
            id: String(item?.id || "").slice(0, 500),
            title: String(item?.title || "").trim().slice(0, 300),
            url: safeUrl(item?.url),
            imageUrl: imageCandidates[0] || "",
            imageCandidates,
            providerId: String(item?.providerId || "").slice(0, 40),
            providerName: String(item?.providerName || "").slice(0, 80),
            publishedAt: Number.isFinite(Number(item?.publishedAt))
              ? Number(item.publishedAt)
              : 0,
          };
        }).filter((item) => item.title && item.url)
        : [];
      return {
        version: 2,
        imageParserVersion: Math.max(0, Number(value.imageParserVersion) || 0),
        ageMinutes: Math.max(0, Number(value.ageMinutes) || 0),
        selectionKey: String(value.selectionKey || "").slice(0, 1000),
        lastAttemptAt: Math.max(0, Number(value.lastAttemptAt) || 0),
        fetchedAt: Math.max(0, Number(value.fetchedAt) || 0),
        items,
        failures: Array.isArray(value.failures)
          ? value.failures.slice(0, 20).map((failure) =>
            String(failure).slice(0, 200)
          )
          : [],
      };
    }
    if (key === "searchSuggestionMode") {
      if (value === "history-local-online") {
        return SEARCH_SUGGESTION_MODES.HISTORY_ONLINE;
      }
      if (value === "history-local") {
        return SEARCH_SUGGESTION_MODES.HISTORY_ONLY;
      }
    }
    if (key === "searchSuggestionProxyUrl") {
      if (value === "") return value;
      const url = new URL(value);
      if (url.protocol !== "https:") {
        throw new TypeError("Suggestion proxy must use HTTPS");
      }
      return url.toString();
    }
    if (["backgroundImage", "savedBgUrl", "randomBgNextUrl"].includes(key)) {
      return normalizeStoredBackgroundUrl(value);
    }
    if (["randomBgCurrentPreview", "randomBgNextPreview"].includes(key)) {
      return normalizeStoredImageDataUrl(value);
    }
    if (key === "userSavedThemes") return sanitizeSavedThemes(value);
    if (key.startsWith("custom---")) {
      return normalizeStoredThemeColor(key, value);
    }
    if (key === "userShortcuts") {
      return assignItemIds(
        sanitizeShortcuts(value),
        "s",
        (shortcut) => `${shortcut.name}\n${shortcut.url}`,
      );
    }
    if (key === "todos") {
      if (!Array.isArray(value)) throw new TypeError("Invalid tasks");
      return assignItemIds(value, "t", (task) => String(task.text || ""));
    }
    if (key === "customQuotes") {
      return assignItemIds(
        sanitizeCustomQuotes(value),
        "q",
        (quote) => `${quote.text}\n${quote.author}`,
      );
    }
    if (key === "worldClocks") {
      return assignItemIds(
        sanitizeWorldClocks(value),
        "w",
        (clock) => `${clock.label}\n${clock.timeZone}`,
      );
    }
    if (key === "quoteSource" && !QUOTE_SOURCES.includes(value)) {
      throw new TypeError("Invalid quote source");
    }
    if (key === "customAiTools") return sanitizeCustomTools(value, "ai");
    if (key === "customApps") return sanitizeCustomApps(value);
    if (key === "googleAppOverrides") return sanitizeGoogleAppOverrides(value);
    if (key === "hiddenApps") return sanitizeHiddenApps(value);
    if (key === "customSearchEngines") {
      return sanitizeCustomSearchEngines(value);
    }
    if (key === "customSocialLinks") {
      return sanitizeCustomTools(value, "social");
    }
    if (key === "searchHistory") {
      if (!Array.isArray(value)) throw new TypeError("Invalid search history");
      return value.filter(
        (item) =>
          item &&
          typeof item.query === "string" &&
          typeof item.engineId === "string" &&
          Number.isFinite(item.timestamp),
      );
    }
    if (key === "searchProvider") {
      // A backup from the extension may name Browser Default, which the web
      // demo does not have.
      if (IS_WEB_PAGE && value?.id === BROWSER_SEARCH_ID) {
        return { ...CONFIG.defaults.searchProvider };
      }
      const providers = SEARCH_PROVIDERS[value?.type];
      const isCustomSearchEngine = value?.type === "engines" &&
        typeof value?.id === "string" &&
        value.id.startsWith("custom-search-");
      if (
        !value ||
        (!isCustomSearchEngine &&
          (!Array.isArray(providers) ||
            !providers.some((provider) => provider.id === value.id))) ||
        (isCustomSearchEngine && !/^custom-search-[a-z0-9-]+$/i.test(value.id))
      ) throw new TypeError("Invalid search provider");
    }
    if (
      key === "shortcutsDisplayMode" &&
      !["shortcuts", "most-visited", "both"].includes(value)
    ) {
      throw new TypeError("Invalid shortcut display mode");
    }
    if (
      key === "searchSuggestionMode" &&
      !Object.values(SEARCH_SUGGESTION_MODES).includes(value)
    ) {
      throw new TypeError("Invalid search suggestion mode");
    }
    if (key === "keyMap") {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypeError("Invalid key map");
      }
      const migrated = { ...DEFAULT_KEY_MAP };
      Object.keys(value).forEach((action) => {
        const saved = value[action];
        if (typeof saved === "string") {
          migrated[action] = { key: saved, enabled: true };
        } else if (saved && typeof saved === "object") {
          migrated[action] = { ...migrated[action], ...saved };
        }
      });
      return migrated;
    }
    const fallback = CONFIG.defaults[key];
    if (fallback !== undefined && !this.isCompatible(fallback, value)) {
      throw new TypeError(`Invalid value for ${key}`);
    }
    return value;
  }

  // State persistence
  writeValue(key, value) {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      throw new TypeError(`The value for ${key} is not serializable.`);
    }
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, serialized);
    try {
      localStorage.setItem(this.versionKey(key), String(STATE_SCHEMA_VERSION));
    } catch (error) {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
      throw error;
    }
  }

  defaultValue(key) {
    return this.clone(
      key === "keyMap" ? DEFAULT_KEY_MAP : CONFIG.defaults[key],
    );
  }

  // Interprets a stored value. Never writes.
  readStored(key, raw) {
    try {
      const parsed = JSON.parse(raw);
      const storedVersion = Number(
        localStorage.getItem(this.versionKey(key)) || 0,
      );
      if (
        !Number.isFinite(storedVersion) ||
        storedVersion > STATE_SCHEMA_VERSION
      ) {
        throw new TypeError(`Unsupported state version for ${key}`);
      }
      return { parsed, value: this.normalizeValue(key, parsed) };
    } catch (error) {
      return { error };
    }
  }

  // True if overwriting this stored value would lose none of its content.
  isPreserved(key, raw) {
    if (isRawStorageKey(key)) return true;
    const stored = this.readStored(key, raw);
    return !stored.error && isContentPreserved(stored.parsed, stored.value);
  }

  // True if something is stored but cannot be used, so the default is shown.
  // Code that saves on its own, without a user action, must not replace it.
  holdsUnusableValue(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null && Boolean(this.readStored(key, raw).error);
    } catch {
      return true;
    }
  }

  // The value as it is stored now, whatever this tab has cached. `stored` is
  // false if there is nothing to cache: nothing saved, or storage unreadable.
  // `unusable` is true if something is saved but the default stands in for it.
  load(key) {
    let fromDisk = null;
    try {
      fromDisk = localStorage.getItem(key);
    } catch (error) {
      console.error(`Could not read ${key} from localStorage:`, error);
      this.showStorageWarning();
      return { value: this.defaultValue(key), stored: false };
    }
    if (fromDisk === null) {
      return { value: this.defaultValue(key), stored: false };
    }

    const result = this.readStored(key, fromDisk);
    if (result.error) {
      console.warn(
        `Stored ${key} cannot be used. It was left unchanged.`,
        result.error,
      );
      showUnusableNotice(
        key,
        fromDisk,
        localStorage.getItem(this.versionKey(key)),
      );
      return { value: this.defaultValue(key), stored: true, unusable: true };
    }
    return { value: result.value, stored: true };
  }

  // Loading returns a safe view; the stored original is left as it is.
  get(key) {
    if (this.cache[key] !== undefined) {
      return this.clone(this.cache[key]);
    }
    const { value, stored } = this.load(key);
    if (!stored) return value;
    this.cache[key] = value;
    return this.clone(value);
  }

  // Changes what this tab shows without saving it.
  showWithoutSaving(key, value) {
    this.cache[key] = this.clone(value);
  }

  // Copies a stored value that is about to be overwritten and would lose content.
  // Reads storage, not the cache. Returns false if the copy could not be made.
  keepOriginal(key) {
    if (!isRecoverable(key)) return true;
    const raw = localStorage.getItem(key);
    if (raw === null || this.isPreserved(key, raw)) return true;
    const copy = createRecoveryCopy(
      raw,
      localStorage.getItem(this.versionKey(key)),
    );
    try {
      if (addRecoveryCopy(key, copy)) showRecoveryNotice(key);
    } catch (error) {
      console.error(`Could not keep a recovery copy of ${key}:`, error);
      showRecoveryFailureNotice(key, copy, error);
      return false;
    }
    return true;
  }

  set(key, value) {
    if (this.readOnly) return true;
    if (this.expired()) return false;
    if (value !== undefined) {
      try {
        value = this.normalizeValue(key, value);
      } catch (error) {
        console.warn(`Rejected invalid state for ${key}.`, error);
        return false;
      }
    }
    // Compared with storage: another tab may have changed what this one cached.
    const { value: previous, unusable } = this.load(key);
    if (!this.areEqual(previous, value)) return this.commit(key, value);
    if (!unusable) this.catchUp(key, previous);
    return true;
  }

  // Changes a stored value in one step: reads it as stored now, applies
  // `mutator` and writes, with no await, so no other YDD page (they all share
  // this thread) can write in between. Every change to a list goes through here.
  // `mutator` gets its own copy and returns the new value, or undefined to
  // change nothing. It must be synchronous and have no side effects on storage.
  // Returns false only if the change could not be saved.
  update(key, mutator) {
    if (this.readOnly) return true;
    if (this.expired()) return false;
    const { value: stored, unusable } = this.load(key);
    // An unusable value is left alone until the user changes something; the
    // change then applies to what this tab has been showing in its place.
    const current = unusable && this.cache[key] !== undefined
      ? this.clone(this.cache[key])
      : stored;
    let next = mutator(this.clone(current));
    if (typeof next?.then === "function") {
      throw new TypeError(`The update of ${key} must be synchronous.`);
    }
    if (next !== undefined) {
      try {
        next = this.normalizeValue(key, next);
      } catch (error) {
        console.warn(`Rejected invalid state for ${key}.`, error);
        return false;
      }
      if (!this.areEqual(current, next)) return this.commit(key, next);
    }
    if (!unusable) this.catchUp(key, current);
    return true;
  }

  // Nothing needed saving, but this tab may have been showing something older.
  catchUp(key, current) {
    const cached = this.cache[key];
    if (cached === undefined || this.areEqual(cached, current)) return;
    this.cache[key] = this.clone(current);
    this.notify(key, this.cache[key]);
  }

  commit(key, value) {
    try {
      if (!this.keepOriginal(key)) return false;
      if (value === undefined) {
        localStorage.removeItem(key);
        localStorage.removeItem(this.versionKey(key));
      } else {
        this.writeValue(key, value);
      }
    } catch (err) {
      console.error(`Failed to save ${key} to localStorage:`, err);
      this.showStorageWarning();
      return false;
    }

    this.cache[key] = this.clone(value);
    this.notify(key, this.cache[key]);
    return true;
  }

  // What is stored now under the keys a change would write.
  snapshot(keys) {
    return keys.flatMap((key) => [key, this.versionKey(key)])
      .map((key) => [key, localStorage.getItem(key)]);
  }

  // Whether setAll would have room now. Nothing stays written and nothing is
  // announced. For a step that cannot be undone and comes before setAll.
  fits(values) {
    if (this.readOnly) return true;
    if (this.expired()) return false;
    let previous = [];
    try {
      previous = this.snapshot(Object.keys(values));
      Object.entries(values).forEach(([key, value]) =>
        this.writeValue(key, value)
      );
      return true;
    } catch (error) {
      console.error("These values could not be saved:", error);
      this.showStorageWarning();
      return false;
    } finally {
      this.putBack(previous);
    }
  }

  // Saves several values as one: if a write fails, every one is put back as it
  // was and false is returned. Like set, it writes only what differs from
  // storage.
  setAll(values) {
    if (this.readOnly) return true;
    if (this.expired()) return false;
    let entries = [];
    try {
      entries = Object.entries(values)
        .map(([key, value]) => [key, this.normalizeValue(key, value)])
        .filter(([key, value]) => {
          const { value: stored, unusable } = this.load(key);
          if (!this.areEqual(stored, value)) return true;
          if (!unusable) this.catchUp(key, stored);
          return false;
        });
    } catch (error) {
      console.warn("Rejected invalid state.", error);
      return false;
    }
    let previous = [];
    try {
      previous = this.snapshot(entries.map(([key]) => key));
      if (!entries.every(([key]) => this.keepOriginal(key))) return false;
      entries.forEach(([key, value]) => this.writeValue(key, value));
    } catch (error) {
      console.error("Failed to save values together:", error);
      this.putBack(previous);
      this.showStorageWarning();
      return false;
    }
    entries.forEach(([key, value]) => (this.cache[key] = this.clone(value)));
    entries.forEach(([key]) => this.notify(key, this.cache[key]));
    return true;
  }

  putBack(previous) {
    try {
      const changed = previous.filter(([key, raw]) =>
        localStorage.getItem(key) !== raw
      );
      // All are removed first, so that the old values fit again.
      changed.forEach(([key]) => localStorage.removeItem(key));
      changed.forEach(([key, raw]) => {
        if (raw !== null) localStorage.setItem(key, raw);
      });
    } catch (error) {
      console.error("Could not put earlier values back:", error);
    }
  }

  // Subscriptions and cache
  subscribe(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((listener) =>
        listener !== callback
      );
    };
  }

  clearCache(key) {
    delete this.cache[key];
  }

  clearAllCache() {
    this.cache = {};
  }

  notify(key, value, meta) {
    this.listeners.forEach((callback) => {
      try {
        callback(key, this.clone(value), meta);
      } catch (error) {
        console.error(`State subscriber failed while handling ${key}:`, error);
      }
    });
  }

  isCompatible(fallback, value) {
    if (fallback === null) return value === null;
    if (Array.isArray(fallback)) return Array.isArray(value);
    if (fallback && typeof fallback === "object") {
      return value !== null && typeof value === "object" &&
        !Array.isArray(value);
    }
    return typeof value === typeof fallback;
  }

  clone(value) {
    if (value === undefined || value === null || typeof value !== "object") {
      return value;
    }
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  // Storage warnings
  showStorageWarning() {
    if (this.storageWarningPending) return;
    this.storageWarningPending = true;
    import("./utils.js")
      .then(({ showCustomModal }) =>
        showCustomModal(
          "Your change could not be saved. Browser storage may be full or unavailable. No in-memory setting was changed.",
        )
      )
      .catch(() => {})
      .finally(() => {
        this.storageWarningPending = false;
      });
  }
}

export const state = new StateManager();
// [src/state.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
