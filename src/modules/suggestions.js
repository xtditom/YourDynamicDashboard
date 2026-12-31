import { state } from "../state.js";
import { isAllowed, onConsentChange } from "../consent.js";
import { ensureConsent } from "./consentPrompt.js";

// Suggestion service configuration
const ONLINE_SUGGESTION_ENDPOINT =
  "https://ydd-search-suggestions.yddbyxtditom.workers.dev/suggest";
const ONLINE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ONLINE_REQUEST_TIMEOUT_MS = 8 * 1000;
const MAX_QUERY_LENGTH = 256;
const MAX_ONLINE_RESULTS = 10;
const CACHE_STORAGE_KEY = "ydd_search_suggestion_cache_v2";
const LEGACY_CACHE_STORAGE_KEYS = ["ydd_search_suggestion_cache_v1"];
const onlineCache = new Map();
let cacheCleanupTimer = null;

// Suggestion cache
function scheduleCacheCleanup() {
  if (cacheCleanupTimer !== null) clearTimeout(cacheCleanupTimer);
  const now = Date.now();
  for (const [key, entry] of onlineCache) {
    if (Number(entry.expiresAtMs) <= now) onlineCache.delete(key);
  }
  persistCache();
  const expirations = [...onlineCache.values()].map((entry) =>
    Number(entry.expiresAtMs)
  );
  if (!expirations.length) {
    cacheCleanupTimer = null;
    return;
  }
  cacheCleanupTimer = setTimeout(
    scheduleCacheCleanup,
    Math.max(0, Math.min(...expirations) - now),
  );
}

function loadCache() {
  try {
    LEGACY_CACHE_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    const saved = JSON.parse(localStorage.getItem(CACHE_STORAGE_KEY) || "{}");
    const now = Date.now();
    Object.entries(saved).forEach(([key, entry]) => {
      if (
        entry && Number(entry.expiresAtMs) > now && Array.isArray(entry.items)
      ) {
        onlineCache.set(key, entry);
      }
    });
    scheduleCacheCleanup();
  } catch {
    localStorage.removeItem(CACHE_STORAGE_KEY);
  }
}

function persistCache() {
  try {
    localStorage.setItem(
      CACHE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(onlineCache)),
    );
  } catch {
  }
}

export function clearSuggestionCache() {
  onlineCache.clear();
  if (cacheCleanupTimer !== null) clearTimeout(cacheCleanupTimer);
  cacheCleanupTimer = null;
  try {
    localStorage.removeItem(CACHE_STORAGE_KEY);
    LEGACY_CACHE_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
  }
}

function getEndpoint() {
  const mode = state.get("searchSuggestionMode");
  const relay = state.get("searchSuggestionProxyUrl");
  if (mode === "history-custom" && relay) return relay;
  return ONLINE_SUGGESTION_ENDPOINT;
}

// Suggestion consent. Call it straight from the event that chose an online
// mode: Firefox shows its prompt only then.
export function requestSearchSuggestionConsent(endpointOverride = "") {
  const endpoint = endpointOverride || getEndpoint();
  // YDD's own service is described in the question: only another is named.
  return ensureConsent("suggestions", {
    extra: endpoint === ONLINE_SUGGESTION_ENDPOINT
      ? ""
      : `Your relay: ${endpoint}`,
  });
}

loadCache();

// Withdrawn: nothing more is sent, and what was typed and cached is deleted.
onConsentChange((changed) => {
  if (!changed.has("suggestions")) return;
  if (!isAllowed("suggestions")) clearSuggestionCache();
  for (
    const id of [
      "search-suggestion-mode-select",
      "fs-search-suggestion-mode",
    ]
  ) syncSuggestionModeSelect(document.getElementById(id));
});

export function isOnlineSuggestionMode(mode) {
  if (mode === "history-custom") {
    return Boolean(state.get("searchSuggestionProxyUrl"));
  }
  return mode === "history-online" || mode === "history-local-online";
}

export function hasCustomSuggestionRelay() {
  return Boolean(state.get("searchSuggestionProxyUrl"));
}

export function syncSuggestionModeSelect(select, forMenu = false) {
  if (!select) return;
  const onlineOption = select.querySelector('option[value="history-online"]');
  const customOption = select.querySelector('option[value="history-custom"]');
  const mode = state.get("searchSuggestionMode");
  // A chosen online mode that is not allowed to send says so.
  const chosen = select.id === "search-suggestion-mode-select" &&
      mode === "history-custom"
    ? "history-online"
    : mode;
  const note = (value) =>
    chosen === value && !isAllowed("suggestions") ? " (off)" : "";
  if (onlineOption) {
    onlineOption.textContent = `History + Online${note("history-online")}`;
  }
  if (customOption) {
    customOption.textContent = `History + Custom${note("history-custom")}`;
  }
  if (select.id === "search-suggestion-mode-select") {
    select.value = chosen || "history-only";
  }
}

// Relay validation
export async function validateCustomSuggestionRelay(rawEndpoint) {
  let endpoint;
  try {
    endpoint = new URL(String(rawEndpoint || "").trim());
    if (endpoint.protocol !== "https:") return false;
  } catch {
    return false;
  }

  for (const testQuery of ["test", "hello", "today"]) {
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      ONLINE_REQUEST_TIMEOUT_MS,
    );
    try {
      const url = new URL(endpoint.href);
      url.searchParams.set("q", testQuery);
      const response = await fetch(url, {
        method: "GET",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) continue;
      const payload = await response.json();
      if (
        Array.isArray(payload?.suggestions) &&
        payload.suggestions.every((item) => typeof item === "string")
      ) return true;
    } catch {
    } finally {
      clearTimeout(timeoutId);
    }
  }
  return false;
}

function uniqueQueries(values, typedQuery = "") {
  const typed = typedQuery.trim().toLocaleLowerCase();
  const seen = new Set();
  return values.filter((value) => {
    if (typeof value !== "string") return false;
    const query = value.trim();
    const key = query.toLocaleLowerCase();
    if (!query || key === typed || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Suggestion engine
export class SuggestionEngine {
  async fetchOnlineSuggestions(rawQuery, signal) {
    const query = String(rawQuery || "").trim().slice(0, MAX_QUERY_LENGTH);
    const endpoint = getEndpoint();
    const cacheKey = `${endpoint}\n${query.toLocaleLowerCase()}`;
    if (query.length < 2 || !isAllowed("suggestions")) {
      return [];
    }

    const cached = onlineCache.get(cacheKey);
    if (cached?.expiresAtMs > Date.now()) {
      return cached.items.map((item) => ({ ...item }));
    }
    if (cached) onlineCache.delete(cacheKey);

    const requestController = new AbortController();
    const abortRequest = () => requestController.abort();
    signal?.addEventListener("abort", abortRequest, { once: true });
    const timeoutId = setTimeout(abortRequest, ONLINE_REQUEST_TIMEOUT_MS);

    try {
      const url = new URL(endpoint);
      url.searchParams.set("q", query);
      const response = await fetch(url, {
        method: "GET",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: requestController.signal,
      });
      if (!response.ok) return [];

      const payload = await response.json();
      if (!Array.isArray(payload?.suggestions)) return [];
      const values = uniqueQueries(payload.suggestions, query)
        .map((value) => value.slice(0, MAX_QUERY_LENGTH))
        .slice(0, MAX_ONLINE_RESULTS);
      const items = values.map((suggestedQuery) => ({
        query: suggestedQuery,
        source: "online",
        section: "online",
        icon: "🌐",
        timestamp: 0,
      }));

      const cachedAtMs = Date.now();
      onlineCache.set(cacheKey, {
        cachedAt: new Date(cachedAtMs).toISOString(),
        expiresAt: new Date(cachedAtMs + ONLINE_CACHE_TTL_MS).toISOString(),
        expiresAtMs: cachedAtMs + ONLINE_CACHE_TTL_MS,
        items,
      });
      persistCache();
      scheduleCacheCleanup();
      return items.map((item) => ({ ...item }));
    } catch {
      return [];
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", abortRequest);
    }
  }

  clearCache() {
    clearSuggestionCache();
  }
}

export {
  MAX_QUERY_LENGTH,
  ONLINE_CACHE_TTL_MS,
  ONLINE_REQUEST_TIMEOUT_MS,
  ONLINE_SUGGESTION_ENDPOINT,
};
// [src/modules/suggestions.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
