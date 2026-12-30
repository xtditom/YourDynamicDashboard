import { CONFIG } from "./config.js";
import {
  isRecoverable,
  parseRecoveryCopies,
  RECOVERY_PREFIX,
  SEEN_NOTICE_KEY,
  uniqueRecoveryCopies,
  createRecoveryCopy,
} from "./recovery.js";
import {
  isContentPreserved,
  normalizeStoredBackgroundUrl,
  normalizeStoredImageDataUrl,
  normalizeStoredThemeColor,
  sanitizeCustomApps,
  sanitizeCustomQuotes,
  sanitizeCustomSearchEngines,
  sanitizeCustomTools,
  sanitizeGoogleAppOverrides,
  sanitizeSavedThemes,
  sanitizeShortcuts,
  sanitizeWorldClocks,
} from "./validators.js";
import { WALLPAPER_DIM_KEY } from "./wallpaperDim.js";

// Changed by every restore and reset, so that other tabs know to reload. Not one
// of the owned entries: nothing backs it up, restores it or clears it.
export const DATA_EPOCH_KEY = "ydd_data_epoch";

// What the user has allowed to be sent (consent.js). Internal: a reset clears
// it, and no backup holds it, so a restore can never give consent.
export const CONSENT_KEY = "dataConsent";

export const STATE_SCHEMA_VERSION = 1;
export const STATE_VERSION_PREFIX = "ydd_state_version:";

// Storage key registry
// hideGpsConsent is no longer read (consent.js); it stays so that backups and
// Reset still cover what earlier versions stored.
const EXTRA_STORAGE_KEYS = [
  "activeToolTab",
  "aiToolsOrder",
  "customAiTools",
  "customApps",
  "customSearchEngines",
  "customSocialLinks",
  "backgroundImage",
  "bgBlurIntensity",
  "bgSavedDate",
  "completedDefaultTaskIds",
  "defaultTasksPinned",
  "glowEffect",
  "googleAppsOrder",
  "gradientModeActive",
  "gradientThemeId",
  "has_idb_bg",
  "has_kept_bg",
  "hideGpsConsent",
  "hideGreetings",
  "hideVoiceSearch",
  "keyMap",
  "lastSettingsView",
  "locationUpdate",
  "lowResBg",
  "randomBgMode",
  "randomBgCurrentPreview",
  "randomBgLastChangedAt",
  "randomBgLastChangedDate",
  "randomBgNextPreview",
  "randomBgNextUrl",
  "randomBgScheduleBadgeDismissed",
  "randomBgRefreshWarningDismissed",
  "randomBgSchedule",
  "randomBgTime",
  "savedBgUrl",
  "showDate",
  "showEditableText",
  "showShortcuts",
  "socialToolsOrder",
  "tempDisplayMode",
  "transparencyActive",
  "userName",
  "userSavedThemes",
  "userShortcuts",
  "welcomeRewardShown",
  "yd_city",
  "yd_lat",
  "yd_lon",
];

// Set when the user keeps an all-black theme, so it is not offered again. Restore
// and reset clear it.
export const BLACK_THEME_KEPT_KEY = "ydd_black_theme_kept";

// The last forecast, with the coordinates it was fetched for. A cache: not
// backed up, and restore and reset clear it.
export const WEATHER_CACHE_KEY = "ydd_weather_cache";

// Written when a user starts a wallpaper change and again when it is saved, so
// that a change already loading in any tab gives way. Never backed up.
export const WALLPAPER_ACTION_KEY = "ydd_wallpaper_action";

const YDD_STORAGE_KEYS = new Set([
  ...Object.keys(CONFIG.defaults),
  ...EXTRA_STORAGE_KEYS,
]);

// Storage key categories
const RAW_STORAGE_KEYS = new Set([
  "activeToolTab",
  "has_idb_bg",
  "has_kept_bg",
  "hideGpsConsent",
  "lowResBg",
]);

const INTERNAL_STORAGE_KEYS = new Set([
  "ydd_daily_greeting",
  "ydd_news_fetch_lock",
  SEEN_NOTICE_KEY,
  BLACK_THEME_KEPT_KEY,
  WEATHER_CACHE_KEY,
  WALLPAPER_DIM_KEY,
  WALLPAPER_ACTION_KEY,
  CONSENT_KEY,
]);
const BACKGROUND_URL_KEYS = new Set([
  "backgroundImage",
  "savedBgUrl",
  "randomBgNextUrl",
]);
const BACKGROUND_PREVIEW_KEYS = new Set([
  "randomBgCurrentPreview",
  "randomBgNextPreview",
]);
// Import validation
const IMPORT_VALUE_NORMALIZERS = new Map([
  [
    "userShortcuts",
    (value) => requireArray(value, "shortcuts") && sanitizeShortcuts(value),
  ],
  ["customQuotes", sanitizeCustomQuotes],
  ["worldClocks", sanitizeWorldClocks],
  [
    "customAiTools",
    (value) =>
      requireArray(value, "custom AI tools") &&
      sanitizeCustomTools(value, "ai"),
  ],
  [
    "customSocialLinks",
    (value) =>
      requireArray(value, "custom social links") &&
      sanitizeCustomTools(value, "social"),
  ],
  [
    "customApps",
    (value) => requireArray(value, "custom apps") && sanitizeCustomApps(value),
  ],
  [
    "customSearchEngines",
    (value) =>
      requireArray(value, "custom search engines") &&
      sanitizeCustomSearchEngines(value),
  ],
  [
    "googleAppOverrides",
    (value) =>
      requireObject(value, "Google app overrides") &&
      sanitizeGoogleAppOverrides(value),
  ],
  [
    "userSavedThemes",
    (value) =>
      requireArray(value, "saved themes") && sanitizeSavedThemes(value),
  ],
]);

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new TypeError("Invalid " + label + ".");
  return true;
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Invalid " + label + ".");
  }
  return true;
}

// Imported value normalization
function normalizeImportedJsonValue(key, value) {
  if (BACKGROUND_URL_KEYS.has(key)) return normalizeStoredBackgroundUrl(value);
  if (BACKGROUND_PREVIEW_KEYS.has(key)) {
    return normalizeStoredImageDataUrl(value);
  }
  if (key.startsWith("custom---")) return normalizeStoredThemeColor(key, value);
  return IMPORT_VALUE_NORMALIZERS.get(key)?.(value) ?? value;
}

function shouldNormalizeImportedValue(key) {
  return (
    BACKGROUND_URL_KEYS.has(key) ||
    BACKGROUND_PREVIEW_KEYS.has(key) ||
    key.startsWith("custom---") ||
    IMPORT_VALUE_NORMALIZERS.has(key)
  );
}

// Storage key API
export function isYddStorageKey(key) {
  return (
    YDD_STORAGE_KEYS.has(key) ||
    key.startsWith("custom---") ||
    key.startsWith("welcomeShown_")
  );
}

export function isRawStorageKey(key) {
  return RAW_STORAGE_KEYS.has(key);
}

function collectStorageEntries(include) {
  const entries = {};
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && include(key)) entries[key] = localStorage.getItem(key);
  }
  return entries;
}

// Settings only.
export function getYddStorageEntries() {
  return collectStorageEntries(isYddStorageKey);
}

// Everything YDD owns: settings, state versions, recovery copies and internals.
export function getYddOwnedEntries() {
  return collectStorageEntries((key) =>
    isYddStorageKey(key) ||
    INTERNAL_STORAGE_KEYS.has(key) ||
    key.startsWith(STATE_VERSION_PREFIX) ||
    key.startsWith(RECOVERY_PREFIX)
  );
}

// Storage cleanup
export function clearYddLocalStorage() {
  Object.keys(getYddOwnedEntries()).forEach((key) =>
    localStorage.removeItem(key)
  );
}

// Replaces everything YDD owns, with no await. Every entry is attempted, so a
// rollback puts back as much as it can. Throws if any write failed.
export function replaceYddStorage(entries) {
  clearYddLocalStorage();
  let failure = null;
  Object.entries(entries).forEach(([key, value]) => {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      failure ??= error;
    }
  });
  if (failure) throw failure;
}

// Backup validation

// The usable form of one backed-up value, and whether it still holds everything
// the original did. Throws if the stored JSON is damaged.
function classifyEntry(key, rawValue) {
  const rejected = { value: null, preserved: false };
  if (key === "activeToolTab" && !["ai", "social"].includes(rawValue)) {
    return rejected;
  }
  if (
    ["has_idb_bg", "has_kept_bg", "hideGpsConsent"].includes(key) &&
    !["true", "false"].includes(rawValue)
  ) return rejected;
  if (!RAW_STORAGE_KEYS.has(key) && !key.startsWith("welcomeShown_")) {
    const parsed = JSON.parse(rawValue);
    if (shouldNormalizeImportedValue(key)) {
      let normalized;
      try {
        normalized = normalizeImportedJsonValue(key, parsed);
      } catch {
        return rejected;
      }
      return {
        value: JSON.stringify(normalized),
        preserved: isContentPreserved(parsed, normalized),
      };
    }
  }
  return { value: rawValue, preserved: true };
}

// Returns the settings to restore. Originals that cannot be restored as they are
// are added to `rejected` as [key, rawValue]; a damaged file throws.
export function validateYddStorageEntries(entries, rejected = []) {
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
    throw new TypeError("Backup settings must be an object.");
  }

  const filtered = {};
  Object.entries(entries).forEach(([key, rawValue]) => {
    if (!isYddStorageKey(key)) return;
    if (typeof rawValue !== "string") {
      throw new TypeError(`Invalid stored value for ${key}.`);
    }
    const { value, preserved } = classifyEntry(key, rawValue);
    if (value !== null) filtered[key] = value;
    if (!preserved && isRecoverable(key)) rejected.push([key, rawValue]);
  });

  if (Object.keys(filtered).length === 0) {
    throw new TypeError("Backup contains no YourDynamicDashboard settings.");
  }

  return filtered;
}

export function validateRecoveryData(recovery) {
  if (recovery === undefined) return {};
  requireObject(recovery, "recovered data");
  const result = {};
  Object.entries(recovery).forEach(([key, copies]) => {
    if (!isYddStorageKey(key)) return;
    requireArray(copies, "recovered data");
    result[key] = copies.map((copy) => {
      if (typeof copy?.value !== "string") {
        throw new TypeError("Invalid recovered data.");
      }
      const { value, version, savedAt } = copy;
      return { savedAt, value, ...(version ? { version } : {}) };
    });
  });
  return result;
}

// Splits owned entries into a backup's settings and recovered data. A value that
// cannot be restored as it is goes into `recovery`, so that both this version and
// v3.0.0 accept the file. Only reads.
export function buildBackupEntries(owned) {
  const settings = {};
  const recovery = {};
  Object.entries(owned).forEach(([key, raw]) => {
    if (key.startsWith(RECOVERY_PREFIX)) {
      recovery[key.slice(RECOVERY_PREFIX.length)] = parseRecoveryCopies(raw);
    }
  });

  Object.entries(owned).forEach(([key, rawValue]) => {
    if (!isYddStorageKey(key)) return;
    const version = owned[STATE_VERSION_PREFIX + key];
    let entry = { value: null, preserved: false };
    if (Number(version || 0) <= STATE_SCHEMA_VERSION) {
      try {
        entry = classifyEntry(key, rawValue);
      } catch {
      }
    }
    if (entry.preserved) {
      settings[key] = rawValue;
      return;
    }
    if (entry.value !== null) settings[key] = entry.value;
    if (isRecoverable(key)) {
      recovery[key] = uniqueRecoveryCopies([
        ...(recovery[key] || []),
        createRecoveryCopy(rawValue, version),
      ]);
    }
  });

  return { localStorage: settings, recovery };
}
// [src/storageKeys.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
