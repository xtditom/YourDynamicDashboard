// Issue #27 in a real browser: loads YDD into headless Firefox as a temporary
// add-on, with a throwaway profile, then closes, reloads and restores tabs and
// checks that the saved theme is untouched. Your own profiles are not used.
//
//   node tests/run-restore.js                  the working copy
//   node tests/run-restore.js --ref=v3.0.0     a tag or commit, as a control
//   node tests/run-restore.js --upgrade=v3.0.0 tabs saved by that build,
//                                              restored into the working copy
//   options: --runs=20 --only=full,colour --shots=<directory>
//            --relay      with --upgrade: the custom suggestion relay field only
//            --stale      with --upgrade: every other setting, changed after the
//                         old tab was saved, must survive its restore
//            --late-load  hold back the page's load event, see below
//            --early-open with --upgrade: open the full settings before the
//                         restored page has finished loading
//
// Firefox restores form values around the load event, and YDD builds the panel
// with the pickers at about the same moment, so a replay reaches them only in
// some runs. --late-load adds a slow local image to the extension copy, which
// makes the panel exist first every time: the worst case, on purpose.
//
// Firefox is driven through Marionette with chrome access, which reaches Reopen
// Closed Tab (SessionStore) and sends trusted clicks. Set FIREFOX_PATH if
// Firefox is installed elsewhere. Not covered: a browser restart (a temporary
// add-on does not survive one), headed windows and the system colour dialog.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { blackThemeStorage } from "./fixtures/black-theme.js";
import { allowAll } from "./helpers/consent.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flags = Object.fromEntries(
  process.argv.slice(2).map((arg) => arg.replace(/^--/, "").split("=")),
);
const runs = Number(flags.runs || 20);
const only = flags.only?.split(",");
const firefox = process.env.FIREFOX_PATH ||
  "C:\\Program Files\\Mozilla Firefox\\firefox.exe";
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

// The extension copy. probe.js only counts the input events that reach a colour
// picker, so a run shows whether Firefox actually replayed anything.
async function buildExtension(directory, ref) {
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const items = ["index.html", "privacy-policy.html", "src", "css", "assets"];
  if (ref) {
    execFileSync("git", [
      "archive",
      "-o",
      join(directory, "source.tar"),
      ref,
      ...items,
      "firefox-manifest.json",
    ], { cwd: root });
    execFileSync("tar", ["-xf", "source.tar"], { cwd: directory });
    await rm(join(directory, "source.tar"));
  } else {
    for (const item of [...items, "firefox-manifest.json"]) {
      await cp(join(root, item), join(directory, item), { recursive: true });
    }
  }
  const manifest = JSON.parse(
    await readFile(join(directory, "firefox-manifest.json"), "utf8"),
  );
  if (flags.consent !== "off") await allowAll(directory, manifest);
  await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest));
  let html = await readFile(join(directory, "index.html"), "utf8");
  html = html.replace("<head>", '<head><script src="probe.js"></script>');
  if (slowImage) {
    html = html.replace("</body>", `<img hidden src="${slowImage}"></body>`);
  }
  await writeFile(join(directory, "index.html"), html);
  await writeFile(
    join(directory, "probe.js"),
    "window.__replayed = 0;\n" +
      'document.addEventListener("input", (event) => {\n' +
      '  if (event.target.classList?.contains("color-picker")) window.__replayed++;\n' +
      "}, true);\n",
  );
}

let slowImage = null;

// Answers after a delay, so the load event of a page that shows it waits.
async function serveSlowImage() {
  const image = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  const server = createServer((request, response) => {
    setTimeout(() => {
      response.writeHead(200, {
        "content-type": "image/gif",
        "cache-control": "no-store",
      });
      response.end(image);
      // With --early-open the settings are clicked open in this time.
    }, "early-open" in flags ? 5000 : 700);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  slowImage = `http://127.0.0.1:${server.address().port}/slow.gif`;
  return server;
}

// Marionette: length-prefixed JSON over TCP.
async function marionette(port) {
  const socket = connect(port, "127.0.0.1");
  const pending = new Map();
  let buffer = Buffer.alloc(0);
  let lastId = 0;
  let greeted;
  const ready = new Promise((resolve) => (greeted = resolve));
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(":");
      const length = Number(buffer.subarray(0, colon));
      if (colon < 0 || buffer.length < colon + 1 + length) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length));
      buffer = buffer.subarray(colon + 1 + length);
      if (!Array.isArray(message)) {
        greeted();
        continue;
      }
      const [, id, error, result] = message;
      const request = pending.get(id);
      pending.delete(id);
      if (error) {
        request.reject(new Error(`${request.name}: ${error.message}`));
      } else request.resolve(result);
    }
  });
  await ready;
  socket.on("error", (error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });
  const send = (name, params = {}) =>
    new Promise((resolve, reject) => {
      if (process.env.YDD_TRACE) console.error(name, JSON.stringify(params).slice(0, 150));
      const id = ++lastId;
      pending.set(id, { name, resolve, reject });
      const text = JSON.stringify([0, id, name, params]);
      socket.write(`${Buffer.byteLength(text)}:${text}`);
    });
  return { send, close: () => socket.destroy() };
}

// Browser operations
function driver(client, base) {
  let context = "content";
  const use = async (value) => {
    if (context === value) return;
    await client.send("Marionette:SetContext", { value });
    context = value;
  };
  const execute = async (where, script, args) => {
    await use(where);
    const reply = await client.send("WebDriver:ExecuteScript", {
      script,
      args,
      scriptTimeout: 30000,
    });
    return reply.value;
  };
  const chrome = (body, ...args) =>
    execute(
      "chrome",
      `const win = Services.wm.getMostRecentWindow("navigator:browser");
       const { SessionStore, gBrowser } = win;
       const flush = async (tab) => {
         const { TabStateFlusher } = ChromeUtils.importESModule(
           "moz-src:///browser/components/sessionstore/TabStateFlusher.sys.mjs");
         await TabStateFlusher.flush(tab.linkedBrowser);
       };
       const restored = (tab) => new Promise((resolve, reject) => {
         tab.addEventListener("SSTabRestored", () => resolve(), { once: true });
         win.setTimeout(() => reject(new Error("Tab was not restored")), 20000);
       });
       const handleOf = (tab) => ChromeUtils.importESModule(
         "chrome://remote/content/shared/NavigableManager.sys.mjs",
       ).NavigableManager.getIdForBrowser(tab.linkedBrowser);
       const load = (url) => gBrowser.addTab(url, {
         triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
       });
       return (async () => { ${body} })();`,
      args,
    );
  const content = (script, ...args) => execute("content", script, args);

  const select = async (handle) => {
    await client.send("WebDriver:SwitchToWindow", { handle, focus: true });
  };
  const waitFor = async (what, script) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      try {
        if (await content(script)) return;
      } catch {
      }
      await sleep(50);
    }
    throw new Error(`Timed out waiting for ${what}.`);
  };
  // The full settings panel is built last, after weather.
  const ready = async () => {
    await waitFor(
      "YDD to start",
      `return location.pathname.endsWith("index.html") &&
         document.readyState === "complete" &&
         !!document.getElementById("full-settings-modal");`,
    );
    await sleep(600);
  };
  const find = async (selector) => {
    await use("content");
    const reply = await client.send("WebDriver:FindElement", {
      using: "css selector",
      value: selector,
    });
    return reply.value[ELEMENT];
  };

  return {
    chrome,
    content,
    ready,
    waitFor,
    select,
    async open(path = "index.html") {
      const handle = await chrome(
        `const tab = load(arguments[0]); gBrowser.selectedTab = tab;
         return handleOf(tab);`,
        base + path,
      );
      await select(handle);
      if (path === "index.html") await ready();
      else {
        await waitFor(
          path,
          `return location.pathname.endsWith("${path}") &&
             document.readyState === "complete";`,
        );
      }
      return handle;
    },
    async click(selector) {
      const id = await find(selector);
      await client.send("WebDriver:ElementClick", { id });
      await sleep(250);
    },
    async screenshot(file) {
      await use("content");
      const reply = await client.send("WebDriver:TakeScreenshot", {
        full: false,
      });
      await writeFile(file, Buffer.from(reply.value, "base64"));
    },
    // Closes every YDD tab, leaving the browser's own first tab.
    async closeAll() {
      await chrome(
        `gBrowser.selectedTab = gBrowser.tabs[0];
         while (gBrowser.tabs.length > 1) {
           gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
         }`,
      );
    },
  };
}

const THEME_KEY =
  /^(custom---|normalThemeId$|darkMode$|gradientModeActive$|gradientColor|gradientThemeId$|autoTheme$)/;

async function readTheme(browser) {
  const entries = await browser.content(
    "return Object.entries(window.localStorage);",
  );
  return Object.fromEntries(
    entries.filter(([key]) => THEME_KEY.test(key)).sort(),
  );
}

function isBlack(theme) {
  const colors = Object.entries(theme).filter(([key]) =>
    key.startsWith("custom---")
  );
  if (theme.gradientModeActive === "true") {
    return theme.gradientColor1 === '"#000000"' &&
      theme.gradientColor2 === '"#000000"';
  }
  return theme.normalThemeId === '"custom"' &&
    colors.every(([, value]) => value === '"#000000"');
}

async function setStorage(browser, entries) {
  await browser.closeAll();
  await browser.open("privacy-policy.html");
  await browser.content(
    `const storage = window.localStorage;
     storage.clear();
     for (const [key, value] of arguments[0]) storage.setItem(key, value);`,
    Object.entries({ "welcomeShown_v3.0.0": "true", ...entries }),
  );
  await browser.closeAll();
}

async function openFullSettings(browser) {
  // Not clickable for a moment after the page appears.
  for (let attempt = 0;; attempt += 1) {
    try {
      await browser.click("#settings-toggle-button");
      break;
    } catch (error) {
      if (attempt === 10) throw error;
      await sleep(150);
    }
  }
  for (let attempt = 0;; attempt += 1) {
    await sleep(300);
    try {
      return await browser.click("#open-full-settings-btn");
    } catch (error) {
      if (attempt === 5) throw error;
    }
  }
}

const SCENARIOS = {
  never: { title: "settings never opened", storage: v300Storage() },
  mini: {
    title: "mini settings open at close",
    storage: v300Storage(),
    prepare: (browser) => browser.click("#settings-toggle-button"),
  },
  full: {
    title: "full settings open at close",
    storage: v300Storage(),
    prepare: openFullSettings,
  },
  default: {
    title: "full settings open, default theme",
    storage: {},
    prepare: openFullSettings,
  },
  colour: {
    title: "after a real colour change",
    storage: v300Storage(),
    prepare: async (browser) => {
      await openFullSettings(browser);
      await browser.click('.fs-tab-btn[data-tab="fs-tab-appearance"]');
      // The system colour dialog cannot be driven, so the value is set and
      // `input` fired by script, after the real clicks above.
      await browser.content(
        `const picker = document.getElementById("fs-color-bg-primary") ||
           document.getElementById("fs-bg-primary-picker");
         picker.value = "#112233";
         picker.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      const theme = await readTheme(browser);
      if (theme["custom---bg-primary"] !== '"#112233"') {
        throw new Error("The colour chosen in the picker was not saved.");
      }
    },
  },
  gradient: {
    title: "gradient mode",
    storage: v300Storage({
      gradientModeActive: true,
      gradientThemeId: "deep-space",
      gradientColorThemeId: "deep-space",
      gradientColor1: "#123456",
      gradientColor2: "#654321",
    }),
    prepare: openFullSettings,
  },
  gradientNever: {
    title: "gradient mode, settings never opened",
    storage: v300Storage({
      gradientModeActive: true,
      gradientThemeId: "deep-space",
      gradientColorThemeId: "deep-space",
      gradientColor1: "#123456",
      gradientColor2: "#654321",
    }),
    only: "upgrade",
  },
  sakura: {
    title: "Sakura",
    storage: v300Storage({ normalThemeId: "theme-5" }),
    prepare: openFullSettings,
  },
};

// How the tab comes back. Each returns once Firefox has restored it.
const RESTORES = {
  async "reopen closed tab"(browser) {
    await browser.chrome(
      `const tab = gBrowser.selectedTab; await flush(tab);
       gBrowser.removeTab(tab);`,
    );
    const handle = await browser.chrome(
      `const tab = SessionStore.undoCloseTab(win, 0);
       const done = restored(tab); gBrowser.selectedTab = tab; await done;
       return handleOf(tab);`,
    );
    await browser.select(handle);
  },
  async "session state"(browser) {
    const state = await browser.chrome(
      `const tab = gBrowser.selectedTab; await flush(tab);
       const state = SessionStore.getTabState(tab);
       gBrowser.removeTab(tab); return state;`,
    );
    await restoreState(browser, state);
  },
  async reload(browser) {
    await browser.content("window.__replayed = -1;");
    await browser.chrome(
      `await flush(gBrowser.selectedTab); gBrowser.reloadTab(gBrowser.selectedTab);`,
    );
    await browser.waitFor(
      "the reload",
      "return window.__replayed >= 0;",
    );
  },
  async "back/forward"(browser) {
    await browser.content(
      "window.location.href = 'privacy-policy.html';",
    );
    await browser.waitFor(
      "the other page",
      `return location.pathname.endsWith("privacy-policy.html") &&
         document.readyState === "complete";`,
    );
    await browser.chrome("await flush(gBrowser.selectedTab); gBrowser.goBack();");
    await browser.waitFor(
      "the page to return",
      `return location.pathname.endsWith("index.html");`,
    );
  },
};

async function restoreState(browser, state) {
  const handle = await browser.chrome(
    `const tab = load("about:blank"); const done = restored(tab);
     SessionStore.setTabState(tab, arguments[0]);
     gBrowser.selectedTab = tab; await done;
     return handleOf(tab);`,
    state,
  );
  await browser.select(handle);
}

// Picker values Firefox has stored with the current tab.
async function savedPickers(browser) {
  return await browser.chrome(
    `const tab = gBrowser.selectedTab; await flush(tab);
     const data = JSON.parse(SessionStore.getTabState(tab)).formdata || {};
     return Object.keys({ ...data.id, ...data.xpath })
       .filter((name) => /picker|fs-color-/.test(name)).length;`,
  );
}

async function inspect(browser, before) {
  await browser.ready();
  const after = await readTheme(browser);
  const page = await browser.content(
    `return {
       replayed: window.__replayed,
       active: window.navigator.userActivation.hasBeenActive,
     };`,
  );
  return {
    changed: JSON.stringify(after) !== JSON.stringify(before),
    black: isBlack(after) && !isBlack(before),
    ...page,
  };
}

function summarise(label, results) {
  const count = (test) => results.filter(test).length;
  const total = (key) => results.reduce((sum, item) => sum + item[key], 0);
  console.log(
    `  ${label.padEnd(52)} ${String(results.length).padStart(3)} runs, ` +
      `theme changed ${count((item) => item.changed)}, ` +
      `went black ${count((item) => item.black)}, ` +
      `picker values saved by Firefox ${total("saved")}, ` +
      `replayed into page ${total("replayed")}`,
  );
  return count((item) => item.changed);
}

async function runScenario(browser, name, scenario, method) {
  const results = [];
  for (let run = 0; run < runs; run += 1) {
    await setStorage(browser, scenario.storage);
    await browser.open();
    await scenario.prepare?.(browser);
    const before = await readTheme(browser);
    const saved = await savedPickers(browser);
    await RESTORES[method](browser);
    results.push({ saved, ...await inspect(browser, before) });
  }
  return summarise(`${scenario.title}, ${method}`, results);
}

// The user opens the settings while the restored page is still loading, so the
// panel is open and the page has been clicked when Firefox restores the values.
async function restoreAndOpenEarly(browser, state) {
  const handle = await browser.chrome(
    `const tab = load("about:blank");
     SessionStore.setTabState(tab, arguments[0]);
     gBrowser.selectedTab = tab; return handleOf(tab);`,
    state,
  );
  await browser.select(handle);
  await browser.waitFor(
    "the panel to be built",
    `return location.pathname.endsWith("index.html") &&
       !!document.getElementById("full-settings-modal") &&
       document.body.classList.contains("loaded");`,
  );
  await openFullSettings(browser);
  return await browser.content(
    `return document.readyState !== "complete" &&
       !document.getElementById("full-settings-overlay")
         .classList.contains("hidden");`,
  );
}

// Tabs saved by an older build, restored after the files were replaced. This is
// the only case in which new code is handed picker values.
async function runUpgrade(browser, extension, addons) {
  const states = {};
  const early = "early-open" in flags;
  // Opened early: tabs whose pickers held black, and one whose held colours.
  const names = early
    ? ["never", "gradientNever", "default"]
    : ["never", "mini", "full", "default"];
  for (const name of names) {
    const scenario = SCENARIOS[name];
    await setStorage(browser, scenario.storage);
    await browser.open();
    await scenario.prepare?.(browser);
    const saved = await savedPickers(browser);
    states[name] = {
      saved,
      state: await browser.chrome(
        "return SessionStore.getTabState(gBrowser.selectedTab);",
      ),
    };
  }
  await browser.closeAll();
  await buildExtension(extension, undefined);
  await addons.install();

  let changed = 0;
  for (const [name, { saved, state }] of Object.entries(states)) {
    const results = [];
    for (let run = 0; run < runs; run += 1) {
      await setStorage(browser, SCENARIOS[name].storage);
      await browser.open();
      const before = await readTheme(browser);
      await browser.closeAll();
      if (early) {
        if (!await restoreAndOpenEarly(browser, state)) {
          throw new Error("The settings were not open before the page loaded.");
        }
      } else await restoreState(browser, state);
      results.push({ saved, ...await inspect(browser, before) });
    }
    changed += summarise(`${SCENARIOS[name].title}, saved by old build`, results);
  }
  return changed;
}

// A tab saved by an older build with the old custom relay address in its field,
// restored after another tab has saved a new address. Closing the settings must
// not bring the old one back. Use with --upgrade and --early-open.
async function runRelay(browser, extension, addons) {
  const relay = (address) =>
    v300Storage({
      searchSuggestionMode: "history-custom",
      searchSuggestionProxyUrl: address,
    });
  const oldAddress = "https://old-relay.invalid/suggest";
  const newAddress = "https://new-relay.invalid/suggest";
  const stored = async () =>
    JSON.parse(
      await browser.content(
        `return window.localStorage.getItem("searchSuggestionProxyUrl");`,
      ),
    );
  const field = () =>
    browser.content(
      `return [...document.querySelectorAll(".fs-suggestion-proxy-control input")]
         .map((input) => input.value)[0] ?? null;`,
    );

  await setStorage(browser, relay(oldAddress));
  await browser.open();
  await openFullSettings(browser);
  const saved = await browser.chrome(
    `const tab = gBrowser.selectedTab; await flush(tab);
     return SessionStore.getTabState(tab);`,
  );
  const inState = saved.includes("old-relay");
  await browser.closeAll();
  await buildExtension(extension, undefined);
  await addons.install();

  let refilled = 0;
  let overwritten = 0;
  for (let run = 0; run < runs; run += 1) {
    await setStorage(browser, relay(newAddress));
    if ("early-open" in flags) {
      await restoreAndOpenEarly(browser, saved);
    } else {
      await restoreState(browser, saved);
    }
    await browser.ready();
    if (!("early-open" in flags)) await openFullSettings(browser);
    await sleep(500);
    if (await field() === oldAddress) refilled += 1;
    await browser.click(".fs-close-btn");
    await sleep(500);
    if (await stored() !== newAddress) overwritten += 1;
  }
  console.log(
    `  custom relay: old address saved with the tab: ${inState ? "yes" : "no"}; ` +
      `${runs} restores, field refilled with it ${refilled}, ` +
      `stored address overwritten ${overwritten}`,
  );
  return overwritten;
}

// A tab saved by an older build, restored after the settings were changed. The
// values the old tab kept must not come back, neither on load nor when the full
// settings are closed. Use with --upgrade.
async function runStale(browser, extension, addons) {
  const later = v300Storage({
    clockType: "analog",
    clockFormat: "24",
    tempUnit: "imperial",
    tempDisplayMode: true,
    showTodo: false,
    showApps: false,
    showAiTools: false,
    showDate: true,
    hideGreetings: true,
    showEditableText: false,
    disableAnimations: true,
    transparencyActive: true,
    hideVoiceSearch: true,
    shortcutsPosition: "left",
    widgetControl: "weather-quote",
    fontFamily: "manrope",
    searchSuggestionMode: "history-online",
    bgBlurIntensity: "20",
    newsEnabled: false,
    newsPosition: "top",
    linkTargets: {
      ai: "_self",
      apps: "_self",
      shortcuts: "_self",
      searchOpen: "_self",
      news: "_self",
    },
    hideSeconds: true,
    quoteSource: "mine",
    customQuotes: [{ id: "q1", text: "Added later" }],
    worldClocks: [{ id: "c1", label: "Added later", timeZone: "Asia/Tokyo" }],
    yd_city: "Dhaka",
    yd_lat: 23.81,
    yd_lon: 90.41,
  });
  await setStorage(
    browser,
    v300Storage({ yd_city: "Oslo", yd_lat: 59.91, yd_lon: 10.75 }),
  );
  await browser.open();
  await openFullSettings(browser);
  const saved = await browser.chrome(
    `const tab = gBrowser.selectedTab; await flush(tab);
     return SessionStore.getTabState(tab);`,
  );
  const fields = Object.keys(JSON.parse(saved).formdata?.id || {}).length;
  await browser.closeAll();
  await buildExtension(extension, flags.into);
  await addons.install();

  const read = async () =>
    Object.fromEntries(
      await browser.content("return Object.entries(window.localStorage);"),
    );
  const changed = new Set();
  let count = 0;
  let replayed = 0;
  let stale = 0;
  for (let run = 0; run < runs; run += 1) {
    await setStorage(browser, later);
    await browser.open();
    const before = await read();
    await browser.closeAll();
    if ("early-open" in flags) await restoreAndOpenEarly(browser, saved);
    else await restoreState(browser, saved);
    await browser.ready();
    if (!("early-open" in flags)) {
      // Not filled by YDD until the panel opens: only the restore can.
      replayed += await browser.content(
        `return document.getElementById("fs-location-input")?.value === "Oslo";`,
      ) ? 1 : 0;
      await openFullSettings(browser);
      // Radio buttons come back with the tab. Mini Settings, opened on the way
      // to the full settings, must show the stored choices all the same.
      stale += await browser.content(
        `return [["mini-clock-type", "clockType"],
           ["mini-clock-format", "clockFormat"],
           ["mini-temp-display", "tempDisplayMode"]].some(([id, key]) =>
             document.getElementById(id) &&
             document.querySelector("#" + id + " input:checked")?.value !==
               String(JSON.parse(window.localStorage.getItem(key))));`,
      ) ? 1 : 0;
    }
    await sleep(500);
    await browser.click(".fs-close-btn");
    await sleep(500);
    const after = await read();
    const keys = Object.keys(later).filter((key) => after[key] !== before[key]);
    keys.forEach((key) => changed.add(key));
    if (keys.length) count += 1;
  }
  console.log(
    `  settings changed after the tab was saved: ${fields} fields saved with ` +
      `the tab; ${runs} restores, old values put back into the page in ` +
      `${"early-open" in flags ? "(not counted)" : replayed}, ` +
      `settings altered in ${count}` +
      (count ? `: ${[...changed].join(", ")}` : "") +
      `, old choices shown in Mini Settings in ` +
      `${"early-open" in flags ? "(not counted)" : stale}`,
  );
  return count + stale;
}

// Every colour picker of this build saves its own colour.
async function runPickers(browser) {
  const problems = [];
  const set = async (entries, pickers) => {
    await setStorage(browser, entries);
    await browser.open();
    await openFullSettings(browser);
    await browser.click('.fs-tab-btn[data-tab="fs-tab-appearance"]');
    for (const [index, [id, key]] of pickers.entries()) {
      await browser.content(
        `const picker = document.getElementById(arguments[0]);
         picker.value = arguments[1];
         picker.dispatchEvent(new Event("input", { bubbles: true }));`,
        id,
        `#20304${index}`,
      );
      await sleep(100);
      if ((await readTheme(browser))[key] !== `"#20304${index}"`) {
        problems.push(id);
      }
    }
  };
  await set(v300Storage(), [
    ["fs-color-bg-primary", "custom---bg-primary"],
    ["fs-color-bg-secondary", "custom---bg-secondary"],
    ["fs-color-bg-tertiary", "custom---bg-tertiary"],
    ["fs-color-accent", "custom---accent-color"],
    ["fs-color-text-primary", "custom---text-primary"],
    ["fs-color-text-secondary", "custom---text-secondary"],
    ["fs-color-text-placeholder", "custom---text-placeholder"],
    ["fs-color-glow", "custom---glow-color"],
  ]);
  await set(SCENARIOS.gradient.storage, [
    ["fs-color-gradient-1", "gradientColor1"],
    ["fs-color-gradient-2", "gradientColor2"],
  ]);
  console.log(
    `  all ten colour pickers save their colour: ${
      problems.length ? `FAILED: ${problems.join(", ")}` : "yes"
    }`,
  );
  return problems.length;
}

// The offer for a theme already saved all black, with trusted clicks.
async function runOffer(browser) {
  const problems = [];
  const check = (what, ok) => {
    if (!ok) problems.push(what);
  };
  const look = () =>
    browser.content(
      `const storage = window.localStorage;
       return {
         notice: document.querySelector(".ydd-theme-notice")?.textContent || null,
         background: getComputedStyle(document.body).backgroundColor,
         text: getComputedStyle(document.body).color,
         copies: Object.keys(storage).filter((k) => k.startsWith("ydd_recovery:")).length,
         kept: storage.getItem("ydd_black_theme_kept"),
         buttons: [...document.querySelectorAll(".ydd-theme-notice .settings-button")]
           .map((button) => button.textContent),
         noticeColours: [".ydd-theme-notice", ".ydd-theme-notice .settings-button"]
           .map((selector) => document.querySelector(selector))
           .map((element) => element && [
             getComputedStyle(element).color,
             getComputedStyle(element).backgroundColor,
           ].join(" on ")),
       };`,
    );
  const start = async () => {
    await setStorage(browser, blackThemeStorage());
    await browser.open();
  };

  await start();
  const before = await readTheme(browser);
  let page = await look();
  check("notice shown", page.notice);
  check("default dark background shown", page.background === "rgb(10, 10, 10)");
  check("nothing written", isBlack(await readTheme(browser)) && !page.copies);
  if (flags.shots) {
    await browser.screenshot(join(flags.shots, "black-theme-notice.png"));
  }
  await openFullSettings(browser);
  if (flags.shots) {
    await browser.screenshot(join(flags.shots, "black-theme-settings.png"));
  }

  await start();
  await browser.click(".ydd-notice-close");
  page = await look();
  check(
    "Close changes nothing",
    !page.notice &&
      JSON.stringify(await readTheme(browser)) === JSON.stringify(before),
  );
  await browser.closeAll();
  await browser.open();
  check("offered again after Close", (await look()).notice);

  await start();
  await browser.click(".ydd-theme-notice .settings-button:nth-child(1)");
  let theme = await readTheme(browser);
  page = await look();
  check("Use default theme saves it", theme.normalThemeId === '"default-dark"');
  check("originals copied", page.copies === 9 && !page.notice);
  await browser.closeAll();
  await browser.open();
  page = await look();
  check(
    "default theme stays after a new tab",
    !page.notice && page.background === "rgb(10, 10, 10)",
  );

  const keep = ".ydd-theme-notice .settings-button:nth-child(2)";
  const useDefault = ".ydd-theme-notice .settings-button:nth-child(1)";
  await start();
  await browser.click(keep);
  theme = await readTheme(browser);
  page = await look();
  check("Keep black keeps the colours", isBlack(theme) && page.kept === "true");
  check("Keep black shows black", page.background === "rgb(0, 0, 0)");
  check("way back shown at once", page.buttons.join() === "Use default theme");
  await browser.click(".ydd-notice-close");
  await browser.closeAll();
  await browser.open();
  page = await look();
  check("still black in a new tab", page.background === "rgb(0, 0, 0)");
  check("way back offered again", page.buttons.join() === "Use default theme");
  check(
    "notice keeps its own colours over black",
    page.noticeColours[0] === "rgb(245, 245, 245) on rgb(38, 38, 38)" &&
      page.noticeColours[1] === "rgb(17, 17, 17) on rgb(245, 245, 245)",
  );
  if (flags.shots) {
    await browser.screenshot(join(flags.shots, "black-theme-kept.png"));
  }
  await browser.click(useDefault);
  theme = await readTheme(browser);
  page = await look();
  check(
    "way back saves the default theme",
    theme.normalThemeId === '"default-dark"' && !page.notice &&
      page.copies === 9 && page.background === "rgb(10, 10, 10)",
  );

  // Really full storage. The copies exist already, so only the theme write is
  // left to fail.
  const black = blackThemeStorage();
  const copies = Object.fromEntries(
    Object.entries(black)
      .filter(([key]) => key === "normalThemeId" || key.startsWith("custom---"))
      .map(([key, value]) => [
        `ydd_recovery:${key}`,
        JSON.stringify([{ savedAt: null, value, version: "1" }]),
      ]),
  );
  await setStorage(browser, { ...black, ...copies });
  await browser.open();
  const full = await browser.content(
    `let size = 1 << 20, index = 0;
     while (size) {
       try {
         window.localStorage.setItem("filler" + index++, "x".repeat(size));
       } catch {
         size >>= 1;
       }
       if (index > 500) return false;
     }
     // What is left is still enough for a few characters. Take those as well.
     let last = "x";
     for (;;) {
       try {
         window.localStorage.setItem("filler0", window.localStorage.filler0 + last);
       } catch {
         return true;
       }
     }`,
  );
  const whole = await readTheme(browser);
  await browser.click(useDefault);
  await sleep(500);
  check("storage could be filled", full);
  check(
    "full storage leaves the theme as it was",
    JSON.stringify(await readTheme(browser)) === JSON.stringify(whole),
  );
  check(
    "the failure is reported",
    await browser.content(
      `return /could not be saved/.test(
         document.querySelector(".ydd-custom-modal-overlay")?.textContent || "");`,
    ),
  );

  await setStorage(
    browser,
    v300Storage({
      gradientModeActive: true,
      gradientColor1: "#000000",
      gradientColor2: "#000000",
    }),
  );
  await browser.open();
  check("black gradient not offered", !(await look()).notice);

  console.log(
    `  offer for a saved black theme: ${
      problems.length ? `FAILED: ${problems.join("; ")}` : "all checks passed"
    }`,
  );
  return problems.length;
}

async function main() {
  const work = await mkdtemp(join(tmpdir(), "ydd-restore-"));
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  let child = null;
  let server = null;
  try {
    if ("late-load" in flags || "early-open" in flags) {
      server = await serveSlowImage();
    }
    await buildExtension(extension, flags.upgrade || flags.ref);
    const manifest = JSON.parse(
      await readFile(join(extension, "manifest.json"), "utf8"),
    );
    const uuid = randomUUID();
    const preferences = {
      "marionette.port": 0,
      "extensions.webextensions.uuids": JSON.stringify({
        [manifest.browser_specific_settings.gecko.id]: uuid,
      }),
      "browser.shell.checkDefaultBrowser": false,
      "browser.startup.homepage_override.mstone": "ignore",
      "datareporting.policy.dataSubmissionEnabled": false,
      "toolkit.telemetry.reportingpolicy.firstRun": false,
    };
    await mkdir(profile);
    await writeFile(
      join(profile, "user.js"),
      Object.entries(preferences).map(([name, value]) =>
        `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`
      ).join("\n"),
    );
    child = spawn(firefox, [
      "--headless",
      "--no-remote",
      "--wait-for-browser",
      "--marionette",
      "--window-size=1600,1000",
      "--profile",
      profile,
    ], {
      stdio: "ignore",
      // Lets Marionette run browser code, in this throwaway profile only.
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
    });

    const portFile = join(profile, "MarionetteActivePort");
    for (let attempt = 0; !existsSync(portFile); attempt += 1) {
      if (attempt > 120) throw new Error("Marionette did not start.");
      await sleep(500);
    }
    await sleep(500);
    const client = await marionette(
      Number(await readFile(portFile, "utf8")),
    );
    const session = await client.send("WebDriver:NewSession");
    const addons = {
      install: () =>
        client.send("Addon:Install", { path: extension, temporary: true }),
    };
    await addons.install();
    const browser = driver(client, `moz-extension://${uuid}/`);

    const build = flags.upgrade
      ? `tabs saved by ${flags.upgrade}, restored into the working copy`
      : flags.ref || "working copy";
    if (server) console.log("Load event held back (--late-load).");
    console.log(
      `\nFirefox ${session.capabilities.browserVersion}: ${build}`,
    );
    let failures = 0;
    if (flags.upgrade && "stale" in flags) {
      failures += await runStale(browser, extension, addons);
    } else if (flags.upgrade && "relay" in flags) {
      failures += await runRelay(browser, extension, addons);
    } else if (flags.upgrade) {
      failures += await runUpgrade(browser, extension, addons);
    } else {
      for (const [name, scenario] of Object.entries(SCENARIOS)) {
        if (scenario.only || only && !only.includes(name)) continue;
        for (const method of ["reopen closed tab", "session state"]) {
          failures += await runScenario(browser, name, scenario, method);
        }
      }
      for (const method of ["reload", "back/forward"]) {
        if (only && !only.includes(method)) continue;
        failures += await runScenario(browser, "full", SCENARIOS.full, method);
      }
      if (!flags.ref && (!only || only.includes("pickers"))) {
        failures += await runPickers(browser);
      }
      if (!flags.ref && (!only || only.includes("offer"))) {
        failures += await runOffer(browser);
      }
    }
    await client.send("Marionette:Quit").catch(() => {});
    client.close();
    process.exitCode = failures ? 1 : 0;
  } finally {
    server?.close();
    server?.closeAllConnections();
    await sleep(2000);
    // Only the process tree this script started.
    if (child && child.exitCode === null) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
      } else child.kill();
    }
    await rm(work, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 500,
    }).catch((error) =>
      console.log(`Could not delete ${work}: ${error.message}`)
    );
  }
}

await main();
// [tests/run-restore.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
