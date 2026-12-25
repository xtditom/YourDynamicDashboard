// Validation limits
export const MAX_SHORTCUTS = 60;
export const MIN_SHORTCUTS = 5;
export const MAX_SHORTCUT_NAME_LENGTH = 35;
export const MAX_SHORTCUT_URL_LENGTH = 2048;
export const MAX_CUSTOM_TOOLS = 8;
export const MAX_CUSTOM_TOOL_NAME_LENGTH = 20;
export const MAX_CUSTOM_TOOL_URL_LENGTH = 500;
export const MAX_CUSTOM_TOOL_ICON_LENGTH = 1_000_000;
export const MAX_CUSTOM_SEARCH_ENGINES = 6;
export const MAX_CUSTOM_SEARCH_NAME_LENGTH = 35;
export const MAX_CUSTOM_SEARCH_URL_LENGTH = 2048;
export const MAX_CUSTOM_SEARCH_QUERY_PARAMS = 8;
export const MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH = 64;
export const MAX_CUSTOM_APPS = 20;
export const MAX_CUSTOM_APP_NAME_LENGTH = 35;
export const MAX_CUSTOM_APP_URL_LENGTH = 2048;
// What getIconUrl() returns when an address has no favicon.
export const FALLBACK_ICON_PATH = "assets/icons/icon32.png";
export const MAX_CUSTOM_QUOTES = 100;
export const MAX_QUOTE_LENGTH = 150;
export const MAX_QUOTE_AUTHOR_LENGTH = 60;
export const QUOTE_SOURCES = Object.freeze(["builtin", "mine", "both"]);
export const MAX_WORLD_CLOCKS = 4;
export const MAX_CLOCK_LABEL_LENGTH = 40;

// Theme value validation
export const THEME_COLOR_KEYS = Object.freeze([
  "--bg-primary",
  "--bg-secondary",
  "--bg-tertiary",
  "--accent-color",
  "--text-primary",
  "--text-secondary",
  "--text-placeholder",
  "--glow-color",
]);

const MAX_STORED_BACKGROUND_URL_LENGTH = MAX_SHORTCUT_URL_LENGTH;
const MAX_STORED_PREVIEW_LENGTH = 2_000_000;
const MAX_SAVED_THEME_NAME_LENGTH = 35;
const IMAGE_DATA_URL_PATTERN =
  /^data:image\/(?:avif|gif|jpe?g|png|webp);base64,[a-z\d+/]+={0,2}$/i;
const COLOR_NUMBER = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?";
const COLOR_ALPHA = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?";
const COLOR_HUE = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:deg|grad|rad|turn)?";
const RGB_COLOR_PATTERN = new RegExp(
  "^rgba?\\(\\s*" +
    COLOR_NUMBER +
    "\\s*,\\s*" +
    COLOR_NUMBER +
    "\\s*,\\s*" +
    COLOR_NUMBER +
    "(?:\\s*,\\s*" +
    COLOR_ALPHA +
    ")?\\s*\\)$",
  "i",
);
const HSL_COLOR_PATTERN = new RegExp(
  "^hsla?\\(\\s*" +
    COLOR_HUE +
    "\\s*,\\s*" +
    COLOR_NUMBER +
    "\\s*,\\s*" +
    COLOR_NUMBER +
    "(?:\\s*,\\s*" +
    COLOR_ALPHA +
    ")?\\s*\\)$",
  "i",
);

// Primitive value validation
export function normalizeHttpUrl(value, maxLength = MAX_SHORTCUT_URL_LENGTH) {
  let input = String(value || "").trim();
  if (!input) throw new TypeError("Enter a URL.");
  if (input.length > maxLength) {
    throw new TypeError("The URL is too long.");
  }
  if (!/^[a-z][a-z\d+.-]*:/i.test(input)) input = `https://${input}`;

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new TypeError("Enter a valid website URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    throw new TypeError("Only HTTP and HTTPS website URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new TypeError("URLs containing login credentials are not supported.");
  }
  if (parsed.href.length > maxLength) {
    throw new TypeError("The URL is too long.");
  }
  return parsed.href;
}

// The one check for whether a stored link may be put in an href or opened.
export function isNavigableUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) &&
      Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

// Names that only mean something on the user's own machine or network. An IP
// address or a name without a dot counts as local too.
const LOCAL_DOMAINS = [
  "local",
  "localhost",
  "lan",
  "home",
  "home.arpa",
  "internal",
  "intranet",
  "corp",
];

// Judged by the name alone, so nothing is looked up to decide: a server inside a
// network with a public-looking name counts as public.
export function isLocalAddress(value) {
  let host;
  try {
    host = new URL(value).hostname.replace(/\.+$/, "");
  } catch {
    return true;
  }
  // The URL parser writes every form of an IPv4 address as four numbers, and an
  // IPv6 address in brackets.
  if (!host.includes(".") || /^\[|^(\d+\.){3}\d+$/.test(host)) return true;
  return LOCAL_DOMAINS.some((domain) =>
    host === domain || host.endsWith(`.${domain}`)
  );
}

// Whether an icon may be asked for over the network for this address.
export function canRequestIcon(value) {
  return isNavigableUrl(value) && !isLocalAddress(value);
}

function canonicalHttpUrl(value) {
  try {
    return normalizeHttpUrl(value);
  } catch {
    return null;
  }
}

// True if nothing in `original` is lost or changed in `normalized`. Trimming,
// canonical URL spelling and added properties do not count.
export function isContentPreserved(original, normalized) {
  if (Object.is(original, normalized)) return true;
  if (typeof original === "string") {
    return typeof normalized === "string" &&
      (original.trim() === normalized ||
        canonicalHttpUrl(original) === normalized);
  }
  if (
    !original || typeof original !== "object" ||
    !normalized || typeof normalized !== "object" ||
    Array.isArray(original) !== Array.isArray(normalized) ||
    (Array.isArray(original) && original.length !== normalized.length)
  ) return false;
  return Object.keys(original).every((key) =>
    Object.prototype.hasOwnProperty.call(normalized, key) &&
    isContentPreserved(original[key], normalized[key])
  );
}

export function isValidImageDataUrl(
  value,
  maxLength = MAX_CUSTOM_TOOL_ICON_LENGTH,
) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    IMAGE_DATA_URL_PATTERN.test(value)
  );
}

export function isValidThemeColor(value) {
  if (typeof value !== "string") return false;
  const color = value.trim();
  return (
    color.length > 0 &&
    color.length <= 128 &&
    (color === "transparent" ||
      /^#[\da-f]{3,4}$/i.test(color) ||
      /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ||
      RGB_COLOR_PATTERN.test(color) ||
      HSL_COLOR_PATTERN.test(color))
  );
}

export function normalizeThemeColor(value) {
  const color = typeof value === "string" ? value.trim() : "";
  if (!isValidThemeColor(color)) {
    throw new TypeError("Invalid theme color.");
  }
  return color;
}

// Stored value validation
export function normalizeStoredBackgroundUrl(value) {
  if (value === null || value === "") return value;
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) {
    throw new TypeError("Stored background URL must use HTTP or HTTPS.");
  }
  return normalizeHttpUrl(value, MAX_STORED_BACKGROUND_URL_LENGTH);
}

export function normalizeStoredImageDataUrl(
  value,
  maxLength = MAX_STORED_PREVIEW_LENGTH,
) {
  if (value === null || value === "") return value;
  if (!isValidImageDataUrl(value, maxLength)) {
    throw new TypeError("Invalid stored image data.");
  }
  return value;
}

export function normalizeStoredThemeColor(key, value) {
  const cssVariable = key.startsWith("custom-")
    ? key.slice("custom-".length)
    : "";
  if (!THEME_COLOR_KEYS.includes(cssVariable)) {
    throw new TypeError("Invalid custom theme property.");
  }
  return normalizeThemeColor(value);
}

export function isValidStoredIcon(
  value,
  maxDataLength = MAX_CUSTOM_TOOL_ICON_LENGTH,
) {
  if (typeof value !== "string") return false;
  if (value.startsWith("data:image/")) {
    return isValidImageDataUrl(value, maxDataLength);
  }
  if (value.length > MAX_SHORTCUT_URL_LENGTH) return false;

  try {
    const parsed = new URL(value);
    const keys = [...parsed.searchParams.keys()];
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "www.google.com" &&
      parsed.pathname === "/s2/favicons" &&
      parsed.searchParams.get("sz") === "64" &&
      Boolean(parsed.searchParams.get("domain")) &&
      keys.length === 2 &&
      keys.includes("sz") &&
      keys.includes("domain")
    );
  } catch {
    return false;
  }
}

// Custom item sanitizers
export function sanitizeCustomTools(value, type) {
  if (!Array.isArray(value)) return [];
  const expectedPrefix = type === "social" ? "custom-social-" : "custom-ai-";
  const seenIds = new Set();
  const sanitized = [];

  for (const item of value) {
    if (sanitized.length >= MAX_CUSTOM_TOOLS) break;
    if (!item) continue;
    const id = String(item.id || "").trim();
    if (
      !id.startsWith(expectedPrefix) ||
      id.length > 160 ||
      !/^[a-z0-9-]+$/i.test(id) ||
      seenIds.has(id)
    ) continue;

    const name = String(item.name || "").trim();
    if (!name || name.length > MAX_CUSTOM_TOOL_NAME_LENGTH) continue;

    let url;
    try {
      url = normalizeHttpUrl(item.url, MAX_CUSTOM_TOOL_URL_LENGTH);
    } catch {
      continue;
    }

    if (!isValidStoredIcon(item.icon)) continue;

    seenIds.add(id);
    sanitized.push({ id, name, url, icon: item.icon });
  }

  return sanitized;
}

export function sanitizeCustomSearchEngines(value) {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set();
  const sanitized = [];
  const queryParamPattern = /^[a-z][a-z\d._-]*$/i;

  for (const item of value) {
    if (sanitized.length >= MAX_CUSTOM_SEARCH_ENGINES) break;
    if (!item) continue;

    const id = String(item.id || "").trim();
    if (
      !id.startsWith("custom-search-") ||
      id.length > 160 ||
      !/^[a-z0-9-]+$/i.test(id) ||
      seenIds.has(id)
    ) continue;

    const name = String(item.name || "").trim();
    if (!name || name.length > MAX_CUSTOM_SEARCH_NAME_LENGTH) continue;

    let url;
    try {
      url = normalizeHttpUrl(item.url, MAX_CUSTOM_SEARCH_URL_LENGTH);
    } catch {
      continue;
    }

    const rawParams = Array.isArray(item.queryParams)
      ? item.queryParams
      : [item.queryParam];
    const queryParams = [
      ...new Set(
        rawParams
          .map((param) => String(param || "").trim())
          .filter(
            (param) =>
              param.length <= MAX_CUSTOM_SEARCH_QUERY_PARAM_LENGTH &&
              queryParamPattern.test(param),
          ),
      ),
    ].slice(0, MAX_CUSTOM_SEARCH_QUERY_PARAMS);
    if (!queryParams.length) continue;

    if (!isValidStoredIcon(item.icon)) continue;

    seenIds.add(id);
    sanitized.push({
      id,
      name,
      url,
      icon: item.icon,
      queryParams,
      queryParam: queryParams[0],
    });
  }

  return sanitized;
}

export function sanitizeCustomApps(value) {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set();
  const sanitized = [];

  for (const item of value) {
    if (sanitized.length >= MAX_CUSTOM_APPS) break;
    if (!item) continue;

    const id = String(item.id || "").trim();
    if (
      !id.startsWith("custom-app-") ||
      id.length > 160 ||
      !/^[a-z0-9-]+$/i.test(id) ||
      seenIds.has(id)
    ) continue;

    const name = String(item.name || "").trim();
    if (!name || name.length > MAX_CUSTOM_APP_NAME_LENGTH) continue;

    let url;
    try {
      url = normalizeHttpUrl(item.url, MAX_CUSTOM_APP_URL_LENGTH);
      const hostname = new URL(url).hostname;
      if (
        !hostname.includes(".") && hostname !== "localhost" &&
        !hostname.includes(":")
      ) {
        continue;
      }
    } catch {
      continue;
    }

    if (!isValidStoredIcon(item.icon)) continue;

    seenIds.add(id);
    sanitized.push({ id, name, url, icon: item.icon });
  }

  return sanitized;
}

export function sanitizeGoogleAppOverrides(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const sanitized = {};

  Object.entries(value).forEach(([id, override]) => {
    if (
      !/^app-default-[a-z0-9-]+$/i.test(id) || !override ||
      typeof override !== "object"
    ) {
      return;
    }
    const next = {};
    const name = String(override.name || "").trim();
    if (name && name.length <= MAX_CUSTOM_APP_NAME_LENGTH) next.name = name;
    if (isValidImageDataUrl(override.icon)) {
      next.icon = override.icon;
    }
    if (Object.keys(next).length) sanitized[id] = next;
  });

  return sanitized;
}

export function sanitizeHiddenApps(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const sanitized = {};
  Object.entries(value).forEach(([id, hidden]) => {
    if (
      hidden === true &&
      /^(?:app-default-|custom-app-)[a-z0-9-]+$/i.test(id)
    ) {
      sanitized[id] = true;
    }
  });
  return sanitized;
}

export function sanitizeSavedThemes(value) {
  if (!Array.isArray(value)) return [];
  const sanitized = [];
  const seenIds = new Set();
  const allowedTypes = new Set([
    "dark",
    "light",
    "default-dark",
    "default-light",
  ]);

  for (const item of value) {
    if (sanitized.length >= 5) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;

    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (
      !id ||
      id.length > 160 ||
      !/^[a-z0-9][a-z0-9_-]*$/i.test(id) ||
      seenIds.has(id) ||
      !name ||
      name.length > MAX_SAVED_THEME_NAME_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(name) ||
      !item.colors ||
      typeof item.colors !== "object" ||
      Array.isArray(item.colors)
    ) continue;

    if (!THEME_COLOR_KEYS.every((key) => isValidThemeColor(item.colors[key]))) {
      continue;
    }

    const colors = Object.fromEntries(
      THEME_COLOR_KEYS.map((key) => [key, item.colors[key].trim()]),
    );
    const theme = { id, name, colors };
    if (allowedTypes.has(item.type)) theme.type = item.type;
    sanitized.push(theme);
    seenIds.add(id);
  }

  return sanitized;
}

// Every stored entry stays, however many there are and wherever it points; the
// limit of MAX_SHORTCUTS applies only to adding. A link that cannot be opened
// keeps its stored address and is checked with isNavigableUrl() where it is used.
export function sanitizeShortcuts(value) {
  if (!Array.isArray(value)) return [];
  const sanitized = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name || "").trim().slice(
      0,
      MAX_SHORTCUT_NAME_LENGTH,
    );
    const storedUrl = typeof item.url === "string" ? item.url : "";
    if (!name && !storedUrl) continue;
    const shortcut = { name, url: canonicalHttpUrl(storedUrl) ?? storedUrl };
    if (typeof item.id === "string" && /^[\w-]{1,64}$/.test(item.id)) {
      shortcut.id = item.id;
    }
    if (item.icon === FALLBACK_ICON_PATH || isValidStoredIcon(item.icon)) {
      shortcut.icon = item.icon;
    }
    if (isValidImageDataUrl(item.customIcon, 3_000_000)) {
      shortcut.customIcon = item.customIcon;
    }
    sanitized.push(shortcut);
  }
  return sanitized;
}

// Every quote with a text stays, however many there are and however long: the
// limits apply only to adding and changing. An entry without one is left out,
// and state keeps a copy of the original before anything is written over it.
export function sanitizeCustomQuotes(value) {
  if (!Array.isArray(value)) throw new TypeError("Invalid quotes.");
  const sanitized = [];
  for (const item of value) {
    const text = typeof item?.text === "string" ? item.text.trim() : "";
    if (!text) continue;
    const author = typeof item.author === "string" ? item.author.trim() : "";
    const quote = { text, author };
    if (typeof item.id === "string" && /^[\w-]{1,64}$/.test(item.id)) {
      quote.id = item.id;
    }
    sanitized.push(quote);
  }
  return sanitized;
}

// As for quotes, the limits apply only to adding and changing. A time zone this
// browser does not know is kept; only the text is checked here.
export function sanitizeWorldClocks(value) {
  if (!Array.isArray(value)) throw new TypeError("Invalid world clocks.");
  const sanitized = [];
  for (const item of value) {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    const timeZone = typeof item?.timeZone === "string"
      ? item.timeZone.trim()
      : "";
    if (!label || !timeZone) continue;
    const clock = { label, timeZone };
    if (typeof item.id === "string" && /^[\w-]{1,64}$/.test(item.id)) {
      clock.id = item.id;
    }
    sanitized.push(clock);
  }
  return sanitized;
}

// Keyboard validation
export function getBindableKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = String(event.key || "").toLowerCase();
  if (key.length !== 1 || /^\s$/.test(key)) return null;
  return key;
}

// Image validation
export async function validateImageBlob(
  blob,
  {
    maxBytes = 15 * 1024 * 1024,
    maxWidth = 16_384,
    maxHeight = 16_384,
    maxPixels = 40_000_000,
  } = {},
) {
  const allowedTypes = new Set([
    "image/avif",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/webp",
  ]);
  if (!(blob instanceof Blob) || !allowedTypes.has(blob.type)) {
    throw new TypeError("Choose a PNG, JPEG, WebP, GIF, or AVIF image.");
  }
  if (blob.size <= 0 || blob.size > maxBytes) {
    throw new TypeError(
      `The image must be smaller than ${Math.round(maxBytes / 1048576)} MB.`,
    );
  }

  let width;
  let height;
  if (typeof createImageBitmap === "function") {
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
      width = bitmap.width;
      height = bitmap.height;
    } catch {
      throw new TypeError("The image could not be decoded.");
    } finally {
      bitmap?.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const dimensions = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () =>
          resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () =>
          reject(new TypeError("The image could not be decoded."));
        image.src = objectUrl;
      });
      width = dimensions.width;
      height = dimensions.height;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
  if (
    !width ||
    !height ||
    width > maxWidth ||
    height > maxHeight ||
    width * height > maxPixels
  ) {
    throw new TypeError("The image dimensions are too large.");
  }
  return { width, height };
}
// [src/validators.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
