// Drives the real restore(), backup() and resetAll() with a stand-in for the
// IndexedDB image store, in which any call can be made to fail.

import { openTab, setupBrowser } from "./env.js";
import { FakeElement } from "./dom.js";

export const PNG = "data:image/png;base64,iVBORw0KGgo=";
export const OTHER_PNG = "data:image/png;base64,iVBORw0KGgoAAAA=";

export const toBlob = async (dataUrl) => (await fetch(dataUrl)).blob();

export async function toDataUrl(blob) {
  const bytes = Buffer.from(await blob.arrayBuffer());
  return `data:${blob.type};base64,${bytes.toString("base64")}`;
}

// `fail` names the calls that throw, for example ["save:1", "get:1", "delete:1"]:
// the first save, the first read, the first delete.
export async function openSettings(
  storage = {},
  { image = null, kept = null, fail = [] } = {},
) {
  const browser = setupBrowser(storage);
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const { secondStorage } = await tab.load("secondStorage.js");
  const store = {
    image: image && await toBlob(image),
    kept: kept && await toBlob(kept),
    calls: [],
  };
  const counts = {};
  const call = (name) => {
    counts[name] = (counts[name] || 0) + 1;
    store.calls.push(name);
    if (fail.includes(`${name}:${counts[name]}`)) {
      throw new DOMException(`${name} failed`, "UnknownError");
    }
  };
  Object.assign(secondStorage, {
    getImage: async () => {
      call("get");
      return store.image ?? undefined;
    },
    getUploads: async () => {
      call("get");
      return {
        current: store.image ?? undefined,
        kept: store.kept ?? undefined,
      };
    },
    setUploads: async ({ current, kept } = {}) => {
      call(current || kept ? "save" : "delete");
      store.image = current || null;
      store.kept = current ? null : kept || null;
    },
    deleteUploads: async () => {
      call("delete");
      store.image = null;
      store.kept = null;
    },
    deleteRandomBackgroundQueue: async () => call("queue"),
    deleteRandomBackgroundCurrent: async () => call("current"),
  });
  const manager = Object.create(SettingsManager.prototype);
  // Importing the settings module tidies a cache key; count writes from here on.
  browser.storage.writes.length = 0;

  const restore = async (backup) => {
    const input = new FakeElement("input");
    const text = typeof backup === "string" ? backup : JSON.stringify(backup);
    input.files = [{ text: async () => text }];
    await manager.restore({ target: input });
  };
  const storedImage = async () => store.image && await toDataUrl(store.image);
  const storedKept = async () => store.kept && await toDataUrl(store.kept);
  const reloaded = () => browser.log.some(([type]) => type === "reload");

  return {
    ...browser,
    tab,
    manager,
    store,
    restore,
    storedImage,
    storedKept,
    reloaded,
  };
}
// [tests/helpers/restore.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
