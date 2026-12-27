// Recovery copies: stored originals kept before anything would alter or drop
// their content. They live in `ydd_recovery:<key>` and are never applied
// automatically.

export const RECOVERY_PREFIX = "ydd_recovery:";
export const MAX_RECOVERY_COPIES = 3;
export const SEEN_NOTICE_KEY = "ydd_unusable_notice";

// Caches and search history are not copied, so deleted history does not linger.
const UNPROTECTED_KEYS = new Set([
  "lowResBg",
  "newsCache",
  "randomBgCurrentPreview",
  "randomBgNextPreview",
  "randomBgNextUrl",
  "searchHistory",
]);

const KEY_LABELS = Object.freeze({
  customAiTools: "custom AI tools",
  customApps: "custom apps",
  customQuotes: "custom quotes",
  customSearchEngines: "custom search engines",
  customSocialLinks: "custom social links",
  googleAppOverrides: "Google app edits",
  hiddenApps: "hidden apps",
  keyMap: "keyboard shortcuts",
  todos: "tasks",
  userSavedThemes: "saved themes",
  userShortcuts: "shortcuts",
  worldClocks: "world clocks",
});

export function isRecoverable(key) {
  return !UNPROTECTED_KEYS.has(key);
}

export function describeKeys(keys) {
  const labels = [...keys].map((key) => {
    if (key.startsWith("custom---")) return "custom theme colors";
    return KEY_LABELS[key] || `the "${key}" setting`;
  });
  return [...new Set(labels)].join(", ");
}

// Copy handling
export function createRecoveryCopy(value, version) {
  const copy = { savedAt: new Date().toISOString(), value };
  if (version) copy.version = version;
  return copy;
}

export function parseRecoveryCopies(raw) {
  if (typeof raw !== "string") return [];
  try {
    const copies = JSON.parse(raw);
    if (
      Array.isArray(copies) &&
      copies.every((copy) => typeof copy?.value === "string")
    ) return copies;
  } catch {
  }
  // An unreadable entry is kept as a copy of itself rather than overwritten.
  return [{ savedAt: null, value: raw }];
}

export function uniqueRecoveryCopies(copies) {
  const seen = new Set();
  return copies.filter((copy) => {
    const identity = JSON.stringify([copy.value, copy.version || null]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

// Stored copies
function recoveryStorageKeys() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(RECOVERY_PREFIX)) keys.push(key);
  }
  return keys;
}

export function readRecoveryCopies(key) {
  return parseRecoveryCopies(localStorage.getItem(RECOVERY_PREFIX + key));
}

// Returns false if this value is already kept. Throws if it cannot be saved.
// Nothing is ever pushed out: at the limit, the new copy is refused until the
// user has downloaded and deleted the recovered data.
export function addRecoveryCopy(key, copy) {
  const copies = readRecoveryCopies(key);
  const next = uniqueRecoveryCopies([...copies, copy]);
  if (!next.includes(copy)) return false;
  if (copies.length >= MAX_RECOVERY_COPIES) {
    throw new RangeError(`The recovered data for ${key} is at its limit.`);
  }
  localStorage.setItem(RECOVERY_PREFIX + key, JSON.stringify([...copies, copy]));
  return true;
}

export function getRecoveryData() {
  return Object.fromEntries(
    recoveryStorageKeys().map((storageKey) => {
      const key = storageKey.slice(RECOVERY_PREFIX.length);
      return [key, readRecoveryCopies(key)];
    }),
  );
}

export function countRecoveryCopies() {
  return Object.values(getRecoveryData()).reduce(
    (total, copies) => total + copies.length,
    0,
  );
}

export function deleteRecoveryData() {
  recoveryStorageKeys().forEach((key) => localStorage.removeItem(key));
}

// Downloads
export function downloadJson(filename, data, indent) {
  const blob = new Blob([JSON.stringify(data, null, indent)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

// A readable form: each original is shown as data where it can still be read.
export function buildRecoveryFile(recovery) {
  const readable = ({ value, ...details }) => {
    try {
      return { ...details, data: JSON.parse(value) };
    } catch {
      return { ...details, text: value };
    }
  };
  return {
    format: "YourDynamicDashboardRecovery",
    createdAt: new Date().toISOString(),
    recovery: Object.fromEntries(
      Object.entries(recovery).map((
        [key, copies],
      ) => [key, copies.map(readable)]),
    ),
  };
}

export function downloadRecovery(recovery = getRecoveryData()) {
  downloadJson("ydd-recovered-data.json", buildRecoveryFile(recovery), 2);
}

// Notices
function offerDownload(message, download) {
  return import("./utils.js")
    .then(({ showCustomModal }) =>
      showCustomModal(message, false, false, [
        {
          text: "Download",
          value: download,
          width: "120px",
          variant: "primary",
          focus: true,
        },
        { text: "Close", value: null, width: "120px" },
      ])
    )
    .catch((error) => console.error("Recovery notice failed:", error));
}

let pendingNoticeKeys = null;

// Copies made together are reported in one notice.
export function showRecoveryNotice(key) {
  if (pendingNoticeKeys) {
    pendingNoticeKeys.add(key);
    return;
  }
  pendingNoticeKeys = new Set([key]);
  queueMicrotask(() => {
    const keys = pendingNoticeKeys;
    pendingNoticeKeys = null;
    void offerDownload(
      "Some stored data could not be used exactly as it was, so a copy of " +
        `the original was kept: ${describeKeys(keys)}.\n\nYou can download ` +
        "it now, or later under Backup & Restore in the full settings.",
      () => downloadRecovery(),
    );
  });
}

let failureNoticeOpen = false;

// Needs no storage, so the original can be saved even when storage is full.
export function showRecoveryFailureNotice(key, copy, error) {
  if (failureNoticeOpen) return;
  failureNoticeOpen = true;
  const reason = error?.name === "RangeError"
    ? `${MAX_RECOVERY_COPIES} earlier originals are already kept and none is ` +
      "removed without you. Download the data, delete it under Backup & " +
      "Restore in the full settings, then try again."
    : "The stored original could not be copied to recovered data first, " +
      "probably because browser storage is full. Download it to keep a copy.";
  void offerDownload(
    `Your change to ${describeKeys([key])} was not saved. ${reason}\n\n` +
      "The original is unchanged.",
    () => {
      const kept = getRecoveryData();
      downloadRecovery({ ...kept, [key]: [...(kept[key] || []), copy] });
    },
  ).finally(() => {
    failureNoticeOpen = false;
  });
}

// Notice for stored values that cannot be used, so that defaults are shown.
// Loading writes nothing: only dismissing the notice records that it was seen.
function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function seenNotices() {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN_NOTICE_KEY));
    return Array.isArray(seen) ? seen : [];
  } catch {
    return [];
  }
}

const unusable = new Map();
let notice = null;

function renderUnusableNotice() {
  if (!notice) {
    const element = document.createElement("div");
    element.className = "mini-settings-hint ydd-data-notice";
    element.setAttribute("role", "status");
    const text = document.createElement("p");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ydd-button ydd-button--compact";
    button.textContent = "Got it";
    button.addEventListener("click", () => {
      try {
        localStorage.setItem(
          SEEN_NOTICE_KEY,
          JSON.stringify(
            [...new Set([...seenNotices(), ...unusable.values()])].slice(-50),
          ),
        );
      } catch (error) {
        console.warn("Could not remember the dismissed notice:", error);
      }
      element.remove();
      notice = null;
      unusable.clear();
    });
    element.appendChild(text);
    element.appendChild(button);
    document.body.appendChild(element);
    window.requestAnimationFrame(() => element.classList.add("visible"));
    notice = { element, text };
  }
  notice.text.textContent =
    "Some saved data could not be read, or is from a newer version, so " +
    `defaults are shown for: ${describeKeys(unusable.keys())}. Your original ` +
    "data is still saved.";
}

export function showUnusableNotice(key, raw, version) {
  if (!isRecoverable(key)) return;
  const signature = `${key}:${version || ""}:${fingerprint(raw)}`;
  if (seenNotices().includes(signature)) return;
  unusable.set(key, signature);
  queueMicrotask(() => {
    if (unusable.size) renderUnusableNotice();
  });
}
// [src/recovery.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
