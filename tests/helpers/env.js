// Loads YDD's real source modules in Node, one isolated module graph per "tab".
//
// Each tab gets its own copy of every module under src/, so each has its own
// `state` singleton and in-memory cache, while all tabs share one localStorage.
// That is the situation of several new-tab pages open at once. `storage` events
// reach the other tabs in a later task, as they do in a browser.

import { registerHooks } from "node:module";
import { createDocument, FakeElement } from "./dom.js";
import { createIndexedDB } from "./idb.js";
import { MemoryStorage } from "./storage.js";

const SRC = new URL("../../src/", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    const tab = context.parentURL &&
      new URL(context.parentURL).searchParams.get("tab");
    if (tab && result.url.startsWith(SRC)) {
      const url = new URL(result.url);
      url.searchParams.set("tab", tab);
      return { ...result, url: url.href };
    }
    return result;
  },
});

function define(name, value) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

// The number of the tab whose source code is running, from the module URLs on
// the stack. Undefined for a call made by the test itself.
function callingTab() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 60;
  const stack = new Error().stack;
  Error.stackTraceLimit = limit;
  return /\?tab=(\d+)/.exec(stack)?.[1];
}

// As in a browser, a change to localStorage raises a `storage` event, in a later
// task, in every tab that listens except the one that made it.
function deliverStorageEvents(storage, window) {
  const listeners = [];
  const addEventListener = window.addEventListener.bind(window);
  window.addEventListener = (type, listener, ...rest) => {
    if (type === "storage") listeners.push({ tab: callingTab(), listener });
    else addEventListener(type, listener, ...rest);
  };

  const announce = (key, oldValue, newValue) => {
    const writer = callingTab();
    setTimeout(() => {
      if (globalThis.localStorage !== storage) return;
      for (const { tab, listener } of listeners) {
        if (tab !== writer) {
          listener({ key, oldValue, newValue, storageArea: storage });
        }
      }
    }, 0);
  };

  for (const method of ["setItem", "removeItem", "clear"]) {
    const change = storage[method].bind(storage);
    storage[method] = (key, value) => {
      const before = key === undefined ? null : storage.getItem(key);
      change(key, value);
      const after = key === undefined ? null : storage.getItem(key);
      if (method === "clear") announce(null, null, null);
      else if (before !== after) announce(String(key), before, after);
    };
  }
}

// Web Locks, shared by every tab as in a browser.
function createLocks() {
  const held = new Map();
  return {
    request(name, task) {
      const run = (held.get(name) || Promise.resolve()).then(() =>
        task({ name })
      );
      held.set(name, run.catch(() => {}));
      return run;
    },
  };
}

// The answers of a user who allowed everything (src/consent.js), for tests of
// what happens after that.
export const CONSENTED = Object.freeze({
  dataConsent: JSON.stringify({
    location: true,
    icons: true,
    suggestions: true,
    voice: true,
  }),
});

// Fresh storage and browser globals. Call at the start of every test.
export function setupBrowser(initialStorage = {}) {
  const storage = new MemoryStorage(initialStorage);
  const document = createDocument();
  const window = new FakeElement("#window");
  const log = [];

  Object.assign(window, {
    setTimeout,
    clearTimeout,
    open: () => null,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    location: { reload: () => log.push(["reload"]) },
  });

  deliverStorageEvents(storage, window);
  define("localStorage", storage);
  define("document", document);
  define("window", window);
  define("location", window.location);
  define("navigator", {
    userActivation: { hasBeenActive: false, isActive: false },
    locks: createLocks(),
  });
  const idb = createIndexedDB();
  define("indexedDB", idb);
  define("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  define("DOMParser", class {
    parseFromString() {
      return { documentElement: new FakeElement("svg") };
    }
  });

  // What backup, restore and downloads need that Node lacks.
  define("createImageBitmap", async () => ({ width: 1, height: 1, close() {} }));
  define("FileReader", class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buffer) => {
        const data = Buffer.from(buffer).toString("base64");
        this.result = `data:${blob.type};base64,${data}`;
        this.onload?.();
      });
    }
  });
  const downloads = [];
  let pendingDownload = null;
  URL.createObjectURL = (blob) => {
    pendingDownload = blob;
    return "blob:test";
  };
  URL.revokeObjectURL = () => {};
  const createElement = document.createElement;
  document.createElement = (tag) => {
    const element = createElement(tag);
    if (tag === "a") {
      element.addEventListener("click", () => {
        if (element.download) {
          downloads.push({ name: element.download, blob: pendingDownload });
        }
      });
    }
    return element;
  };

  // The source logs warnings on the paths under test; keep test output readable.
  for (const level of ["log", "info", "warn", "error"]) {
    console[level] = (...args) => log.push([level, ...args]);
  }

  return { storage, document, window, log, downloads, idb };
}

let tabCount = 0;

export function openTab() {
  const id = ++tabCount;
  const load = (path) => import(`${SRC}${path}?tab=${id}`);
  return {
    load,
    async state() {
      return (await load("state.js")).state;
    },
  };
}

// Lets promise chains started by the code under test finish.
export function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}
// [tests/helpers/env.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
