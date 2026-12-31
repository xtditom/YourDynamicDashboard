// The notice that YDD was updated: when there is one to show, and where it is
// kept until it is closed. background.js notes the update and
// modules/whatsNew.js shows it. It has a database of its own, which a
// background script can reach and which leaves the user's pictures alone.
const DB_NAME = "YDD_Notices";
const STORE = "notices";
const KEY = "update";

// Above zero if `version` is the later of the two, as dot-separated numbers.
function compareVersions(version, other) {
  const a = version.split(".").map(Number);
  const b = other.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return difference;
  }
  return 0;
}

// The version to announce, or null. Only a newer version installed over an
// older one from an install package counts: not a first install or a reload,
// not a downgrade, not the browser's own update, not a development copy.
export function versionToAnnounce(details, version, installType) {
  const { reason, previousVersion, temporary } = details || {};
  if (reason !== "update" || temporary || installType !== "normal") return null;
  if (!previousVersion) return null;
  return compareVersions(version, previousVersion) > 0 ? version : null;
}

export function releaseNotesUrl(version) {
  return "https://github.com/xtditom/YourDynamicDashboard/releases/tag/v" +
    encodeURIComponent(version);
}

function withStore(mode, action) {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        database.close();
        resolve(request.result);
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error);
      };
    };
  });
}

const read = () => withStore("readonly", (store) => store.get(KEY));
const write = (notice) =>
  withStore("readwrite", (store) => store.put(notice, KEY));

// Whether the notice of this version is still to be shown.
export async function isNoticePending(version) {
  const notice = await read();
  return notice?.version === version && !notice.dismissed;
}

// A notice that was already closed stays closed.
export async function noteUpdate(version) {
  if ((await read())?.version !== version) await write({ version });
}

export function dismissNotice(version) {
  return write({ version, dismissed: true });
}
// [src/updateNotice.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
