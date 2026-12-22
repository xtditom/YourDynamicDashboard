// Loads YDD's real source modules in Node, one isolated module graph per "tab".
//
// Each tab gets its own copy of every module under src/, so each has its own
// `state` singleton and in-memory cache, while all tabs share one localStorage.
// That is the situation of several new-tab pages open at once. No `storage`
// events are delivered between these tabs; the M3 work has to add that here.

import { registerHooks } from "node:module";
import { createDocument, FakeElement } from "./dom.js";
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

  define("localStorage", storage);
  define("document", document);
  define("window", window);
  define("location", window.location);
  define("navigator", { userActivation: { hasBeenActive: false, isActive: false } });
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
  for (const level of ["log", "warn", "error"]) {
    console[level] = (...args) => log.push([level, ...args]);
  }

  return { storage, document, window, log, downloads };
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
