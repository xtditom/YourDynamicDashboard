// The uploaded wallpaper is never lost by accident: New BG and themes keep it,
// only a newer upload, Remove, Delete, Restore and Reset delete it, a scheduled
// change never overrides what the user did, and there is never a second one.
//
// These run the real settings manager and image store over a fake IndexedDB.
// tests/run-wallpaper.js checks the same in real browsers.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { openTab, settle, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { modals, waitForModal } from "./helpers/modals.js";
import {
  OTHER_PNG,
  PNG,
  toBlob,
  toDataUrl,
} from "./helpers/restore.js";

const json = JSON.stringify;
const PICTURE = (id) => `https://picsum.photos/id/${id}/1920/1080.jpg`;

// A new tab: its own modules and settings manager, sharing storage and images.
async function newTab(browser, { ready = true } = {}) {
  const tab = openTab();
  const { SettingsManager, THEMES } = await tab.load("modules/settings.js");
  // The constructor sets up the manager's own fields, and stops before building
  // the panels when the settings button is missing.
  const getElementById = browser.document.getElementById;
  browser.document.getElementById = (id) =>
    id === "settings-toggle-button" ? null : getElementById(id);
  const manager = new SettingsManager();
  browser.document.getElementById = getElementById;
  manager.els = lazyElements({
    tabs: [],
    panes: [],
    fontFamily: null,
    // No loading spinner: the fake buttons have no child nodes.
    randomBgRnd: null,
  });
  manager.loadInitialState();
  let pictures = 100;
  const fetches = [];
  // Stands for the wallpaper service. `gate` holds answers back.
  const net = { gate: null, fails: false };
  manager._fetchRandomWallpaper = async () => {
    const url = PICTURE(pictures++);
    fetches.push(url);
    await net.gate;
    if (net.fails) throw new Error("The service is down.");
    return { url, blob: await toBlob(OTHER_PNG), preview: null };
  };
  if (ready) await manager.whenBackgroundReady();
  await settle();
  return {
    manager,
    THEMES,
    net,
    fetches,
    state: await tab.state(),
    secondStorage: (await tab.load("secondStorage.js")).secondStorage,
    normal: (id) => THEMES.normal.find((theme) => theme.id === id),
  };
}

// A browser whose longer timers, such as the next scheduled change, do not keep
// the test process running.
function newBrowser(entries) {
  const browser = setupBrowser(entries);
  browser.window.setTimeout = (callback, delay) => {
    const timer = setTimeout(callback, delay);
    if (delay >= 1000) timer.unref();
    return timer;
  };
  return browser;
}

async function start(entries = {}, images = {}, options) {
  const browser = newBrowser(entries);
  for (const [key, value] of Object.entries(images)) {
    browser.idb.write(key, await toBlob(value));
  }
  return { browser, ...await newTab(browser, options) };
}

const dataUrl = async (blob) => (blob ? toDataUrl(blob) : null);
const current = (browser) => dataUrl(browser.idb.read("current_bg"));
const kept = (browser) => dataUrl(browser.idb.read("kept_bg"));
const mode = (browser) =>
  JSON.parse(browser.storage.getItem("randomBgMode") ?? "null");
const flags = (browser) => [
  browser.storage.getItem("has_idb_bg"),
  browser.storage.getItem("has_kept_bg"),
];
const upload = async (app, image = PNG) =>
  app.manager.handleBgUpload(await toBlob(image));
// The stored upload, wherever it is.
const stored = async (browser) =>
  (await current(browser)) ?? (await kept(browser));

// Answers the message that a failed action shows.
async function acknowledged(browser, action, pattern) {
  (await waitForModal(browser.document, pattern)).click("OK");
  return action;
}

function hold() {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return { gate, release };
}

const isOnScreen = async (browser, image = PNG) => {
  assert.equal(await current(browser), image);
  assert.equal(await kept(browser), null);
  assert.deepEqual(flags(browser), ["true", null]);
  assert.equal(mode(browser), null);
};

const isKept = async (browser, image = PNG) => {
  assert.equal(await current(browser), null);
  assert.equal(await kept(browser), image);
  assert.deepEqual(flags(browser), [null, "true"]);
};

test("New BG keeps the upload, and Use my wallpaper brings it back", async () => {
  const app = await start();
  const { browser, manager } = app;
  assert.equal(await upload(app), true);
  await isOnScreen(browser);

  assert.equal(await manager.fetchRandomBackground(), true);
  await isKept(browser);
  assert.equal(mode(browser), "random");
  // Another New BG leaves the kept one alone.
  assert.equal(await manager.fetchRandomBackground(), true);
  await isKept(browser);

  assert.equal(await manager.useKeptWallpaper(), true);
  await isOnScreen(browser);
  assert.equal(modals(browser.document).length, 0);
});

test("a theme keeps the upload without asking", async () => {
  const app = await start();
  await upload(app);
  assert.equal(await app.manager.applySelectedTheme(app.normal("theme-3")), true);
  await isKept(app.browser);
  assert.equal(modals(app.browser.document).length, 0);

  // With the theme still shown, another theme leaves the kept one alone.
  assert.equal(await app.manager.applySelectedTheme(app.normal("theme-2")), true);
  await isKept(app.browser);

  assert.equal(await app.manager.useKeptWallpaper(), true);
  await isOnScreen(app.browser);
});

test("a random background still asks before a theme takes it", async () => {
  const app = await start();
  await upload(app);
  await app.manager.fetchRandomBackground();

  const applying = app.manager.applySelectedTheme(app.normal("theme-3"));
  (await waitForModal(app.browser.document, /remove your random wallpaper/))
    .click("No");
  assert.equal(await applying, false);
  assert.equal(mode(app.browser), "random");

  const again = app.manager.applySelectedTheme(app.normal("theme-3"));
  (await waitForModal(app.browser.document, /remove your random wallpaper/))
    .click("OK");
  assert.equal(await again, true);
  assert.equal(mode(app.browser), null);
  await isKept(app.browser);
});

test("Remove deletes the upload on screen, but never a kept one", async () => {
  const app = await start();
  await upload(app);
  assert.equal(await app.manager.removeCustomBg(), true);
  assert.equal(await stored(app.browser), null);
  assert.deepEqual(flags(app.browser), [null, null]);

  await upload(app);
  await app.manager.fetchRandomBackground();
  assert.equal(await app.manager.removeCustomBg(), true);
  assert.equal(mode(app.browser), null);
  await isKept(app.browser);
});

test("another upload replaces the old one, shown or kept", async () => {
  const app = await start();
  await upload(app);
  await upload(app, OTHER_PNG);
  await isOnScreen(app.browser, OTHER_PNG);

  await app.manager.fetchRandomBackground();
  await upload(app);
  await isOnScreen(app.browser);
});

test("an upload that a newer action replaces says so, once", async () => {
  const app = await start();
  const notices = [];
  app.manager._showNotice = (text) => notices.push(text);

  // New wallpaper is pressed while a second image is still being read.
  await upload(app);
  const slow = app.manager.handleBgUpload(await toBlob(OTHER_PNG));
  assert.equal(await app.manager.fetchRandomBackground(), true);
  assert.equal(await slow, false);
  await isKept(app.browser);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /image wasn't applied/);
  assert.equal(modals(app.browser.document).length, 0);

  // A newer upload wins quietly.
  notices.length = 0;
  const images = [await toBlob(PNG), await toBlob(OTHER_PNG)];
  const [first, second] = images.map((image) =>
    app.manager.handleBgUpload(image)
  );
  assert.deepEqual([await first, await second], [false, true]);
  await isOnScreen(app.browser, OTHER_PNG);
  assert.deepEqual(notices, []);
});

test("Delete removes only the kept image, and says if it cannot", async () => {
  const app = await start();
  const { browser, manager } = app;
  await upload(app);
  await manager.fetchRandomBackground();

  browser.idb.fail = (operation, key) =>
    operation === "delete" && key === "kept_bg";
  assert.equal(
    await acknowledged(
      browser,
      manager.deleteKeptWallpaper(),
      /could not be deleted/,
    ),
    false,
  );
  await isKept(browser);

  browser.idb.fail = null;
  assert.equal(await manager.deleteKeptWallpaper(), true);
  assert.equal(await stored(browser), null);
  assert.deepEqual(flags(browser), [null, null]);
  assert.equal(mode(browser), "random");
});

test("a New BG that fails leaves the upload where it was", async () => {
  const failures = {
    "the download": ({ net }) => (net.fails = true),
    "the move": ({ browser }) =>
      (browser.idb.fail = (operation, key) =>
        operation === "put" && key === "kept_bg"),
    "full storage": ({ browser }) => {
      const set = browser.storage.setItem;
      browser.storage.setItem = (key, value) => {
        if (key === "has_kept_bg") {
          throw new DOMException("Storage is full.", "QuotaExceededError");
        }
        set(key, value);
      };
    },
  };
  for (const [name, fail] of Object.entries(failures)) {
    const app = await start();
    await upload(app);
    fail(app);
    const pressed = app.manager.fetchRandomBackground();
    assert.equal(
      await acknowledged(
        app.browser,
        pressed,
        /current wallpaper was kept/,
      ),
      false,
      name,
    );
    await isOnScreen(app.browser);
  }
});

test("a failed upload or Use my wallpaper changes nothing", async () => {
  const app = await start();
  const { browser, manager } = app;
  await upload(app);
  await manager.fetchRandomBackground();

  browser.idb.fail = (operation) => operation === "put";
  assert.equal(
    await acknowledged(
      browser,
      upload(app, OTHER_PNG),
      /wallpaper could not be saved. Nothing was changed/,
    ),
    false,
  );
  await isKept(browser);
  assert.equal(mode(browser), "random");
  assert.equal(
    await acknowledged(
      browser,
      manager.useKeptWallpaper(),
      /could not be shown/,
    ),
    false,
  );
  await isKept(browser);
  assert.equal(mode(browser), "random");
});

// Scheduled changes

const due = {
  randomBgMode: json("random"),
  randomBgSchedule: json("30s"),
  randomBgLastChangedAt: json(Date.now() - 60000),
  savedBgUrl: json(PICTURE(1)),
  backgroundImage: json(PICTURE(1)),
};

test("a scheduled change never overrides an upload made in another tab", async () => {
  const app = await start(due);
  const other = await newTab(app.browser);
  // Nothing queued, so the change waits for its download.
  await settle();
  await app.secondStorage.saveRandomBackgroundQueue([]);
  const waiting = hold();
  app.net.gate = waiting.gate;
  const changing = app.manager._advanceRandomBackground("schedule");
  await settle();

  assert.equal(await upload(other), true);
  waiting.release();
  await changing;
  await settle();
  await isOnScreen(app.browser);
});

test("a scheduled change does not stop an upload that is being saved", async () => {
  const app = await start();
  app.state.set("randomBgMode", "random");
  // Both called in one turn, the upload first.
  const image = await toBlob(PNG);
  const uploading = app.manager.handleBgUpload(image);
  const changing = app.manager._advanceRandomBackground("schedule");
  assert.equal(await uploading, true);
  await changing;
  await settle();
  await isOnScreen(app.browser);
});

test("a change that starts while New BG is under way does not lose the upload", async () => {
  const app = await start();
  await upload(app);
  const decoding = hold();
  app.manager._waitForImageDecode = () => decoding.gate;
  const pressed = app.manager.fetchRandomBackground();
  await settle();
  void app.manager._advanceRandomBackground("schedule");
  await settle();
  decoding.release();
  await pressed;
  await settle();
  assert.equal(await stored(app.browser), PNG);
});

test("two tabs due at once change the wallpaper once", async () => {
  const app = await start(due);
  const other = await newTab(app.browser);
  // Each tab's start has changed it once; make it due again.
  app.state.set("randomBgLastChangedAt", Date.now() - 60000);
  await settle();
  const changed = await Promise.all([
    app.manager._advanceRandomBackground("schedule"),
    other.manager._advanceRandomBackground("schedule"),
  ]);
  assert.deepEqual(changed.sort(), [false, true]);
});

test("a hidden tab downloads no scheduled wallpaper until it is shown", async () => {
  const app = await start(due);
  const { browser, manager, fetches } = app;
  // The tab's own start has changed it once; make it due again.
  app.state.set("randomBgLastChangedAt", Date.now() - 60000);
  await browser.idb.write("random_bg_queue", []);
  const before = fetches.length;

  browser.document.hidden = true;
  const changing = manager._changeDueRandomBackground();
  await settle();
  assert.equal(fetches.length, before);

  browser.document.hidden = false;
  browser.document.fire("visibilitychange");
  await changing;
  await settle();
  assert.ok(fetches.length > before);
});

test("a tab opened hidden downloads nothing until it is shown", async () => {
  const browser = newBrowser({ randomBgMode: json("random") });
  browser.document.hidden = true;
  const app = await newTab(browser, { ready: false });
  await settle();
  assert.deepEqual(app.fetches, []);

  browser.document.hidden = false;
  browser.document.fire("visibilitychange");
  await app.manager.whenBackgroundReady();
  await settle();
  assert.ok(app.fetches.length > 0);
});

// Startup

test("a start puts the two places right", async () => {
  const cases = [
    {
      name: "v3.0.0 stored an image while one was kept",
      entries: { has_idb_bg: "true", has_kept_bg: "true" },
      images: { current_bg: PNG, kept_bg: OTHER_PNG },
      check: isOnScreen,
    },
    {
      name: "an upload left behind a random background",
      entries: { has_idb_bg: "true", randomBgMode: json("random") },
      images: { current_bg: PNG },
      check: isKept,
    },
    {
      name: "an upload left behind a frozen background",
      entries: {
        randomBgMode: json("freeze"),
        randomBgTime: "-1",
        savedBgUrl: json(PICTURE(1)),
      },
      images: { current_bg: PNG },
      check: isKept,
    },
    {
      name: "closed between moving it and saving what replaced it",
      entries: { has_idb_bg: "true", has_kept_bg: "true" },
      images: { kept_bg: PNG },
      check: isOnScreen,
    },
    {
      name: "marked, but nothing stored",
      entries: { has_idb_bg: "true", has_kept_bg: "true" },
      images: {},
      check: async (browser) =>
        assert.deepEqual(flags(browser), [null, null]),
    },
    {
      name: "stored, but not marked on screen",
      entries: {},
      images: { current_bg: PNG },
      check: isKept,
    },
  ];
  for (const { name, entries, images, check } of cases) {
    const app = await start(entries, images);
    await settle();
    try {
      await check(app.browser);
    } catch (error) {
      error.message = `${name}: ${error.message}`;
      throw error;
    }
  }
});

// Backup, restore and reset

async function backup(app) {
  const count = app.browser.downloads.length;
  await app.manager.backup();
  assert.equal(app.browser.downloads.length, count + 1);
  return JSON.parse(await app.browser.downloads.at(-1).blob.text());
}

async function restoreInto(app, data) {
  const input = new FakeElement("input");
  input.files = [{ text: async () => json(data) }];
  await app.manager.restore({ target: input });
}

test("a backup returns the one upload to the place it had", async () => {
  for (const place of ["on screen", "kept"]) {
    const source = await start();
    await upload(source);
    if (place === "kept") await source.manager.fetchRandomBackground();
    const data = await backup(source);

    // v3.0.0 reads backgroundImage only, and skips the marker it does not know.
    assert.equal(data.version, 2);
    assert.equal(data.backgroundImage, place === "kept" ? null : PNG);
    assert.equal(data.keptBackgroundImage, place === "kept" ? PNG : undefined);

    const target = await start();
    await upload(target, OTHER_PNG);
    await restoreInto(target, data);
    if (place === "kept") await isKept(target.browser);
    else await isOnScreen(target.browser);
  }
});

test("a file with both images uses the one on screen", async () => {
  const source = await start();
  await upload(source);
  const data = { ...await backup(source), keptBackgroundImage: OTHER_PNG };
  const target = await start();
  await restoreInto(target, data);
  await isOnScreen(target.browser);
});

test("an old backup, which holds no image, leaves a kept one", async () => {
  const app = await start();
  await upload(app);
  await app.manager.fetchRandomBackground();
  await restoreInto(app, { userName: json("Alex") });
  assert.equal(await kept(app.browser), PNG);
  assert.equal(app.browser.storage.getItem("has_kept_bg"), "true");
});

test("Reset deletes the upload from both places", async () => {
  for (const shown of [true, false]) {
    const app = await start();
    await upload(app);
    if (!shown) await app.manager.fetchRandomBackground();
    const reset = app.manager.resetAll();
    (await waitForModal(app.browser.document, /Resetting all/)).click("Yes");
    await reset;
    assert.equal(await stored(app.browser), null);
    assert.equal(app.browser.storage.getItem("has_kept_bg"), null);
  }
});

// The first frame

const SCRIPT = readFileSync(
  new URL("../src/theme-init.js", import.meta.url),
  "utf8",
);

// Runs theme-init.js, and returns the style rules it added and the image
// records it read.
async function firstFrame(entries, images = {}) {
  const storage = setupBrowser(entries).storage;
  const head = new FakeElement("head");
  const reads = [];
  const later = (request, result) =>
    queueMicrotask(() => request.onsuccess?.({ target: { result } }));
  const database = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction: () => ({
      objectStore: () => ({
        get: (key) => {
          reads.push(key);
          const request = {};
          later(request, images[key]);
          return request;
        },
      }),
    }),
  };
  runInContext(
    SCRIPT,
    createContext({
      localStorage: storage,
      indexedDB: {
        open: () => {
          const request = {};
          later(request, database);
          return request;
        },
      },
      document: {
        documentElement: new FakeElement("html"),
        head,
        body: new FakeElement("body"),
        baseURI: "https://ydd.test/",
        createElement: (name) => new FakeElement(name),
        getElementById: () => null,
        addEventListener() {},
      },
      window: { addEventListener() {} },
      URL,
      Blob,
      console: { log() {}, warn() {}, error() {} },
    }),
  );
  await settle();
  const style = (id) => head.children.find((child) => child.id === id);
  return { style, reads };
}

test("a wallpaper saved forever is painted before the first frame", async () => {
  const frame = await firstFrame({
    randomBgMode: json("freeze"),
    randomBgTime: "-1",
    savedBgUrl: json(PICTURE(7)),
  });
  assert.ok(
    frame.style("ydd-remote-background")?.textContent.includes(PICTURE(7)),
    "the frozen wallpaper was not painted",
  );
});

test("a kept upload is never painted, in theme, random or frozen mode", async () => {
  const images = { kept_bg: await toBlob(PNG) };
  const frozen = {
    randomBgMode: json("freeze"),
    randomBgTime: json(Date.now()),
    savedBgUrl: json(PICTURE(1)),
  };
  for (const entries of [{}, due, frozen]) {
    const frame = await firstFrame({ ...entries, has_kept_bg: "true" }, images);
    assert.equal(frame.style("ydd-idb-background"), undefined);
    assert.ok(!frame.reads.includes("kept_bg"));
  }
  // An upload stranded by an older version is not flashed over a frozen one.
  const stranded = await firstFrame(
    { ...frozen, has_idb_bg: "true" },
    { current_bg: await toBlob(PNG) },
  );
  assert.equal(stranded.style("ydd-idb-background"), undefined);
});
// [tests/wallpaper.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
