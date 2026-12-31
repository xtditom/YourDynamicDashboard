// The storage gate: do several real YDD new tab pages keep every entry when
// they call the page's own state.update at the same time? Each browser loads a
// disposable copy of the extension into a throwaway profile; pages are opened as
// new tabs, so the real override is used. Your own profiles are not used.
//
//   node tests/run-gate.js [edge] [brave] [firefox]
//   options: --times (how long each run took)  --headed  --ops=500  --runs=5  --only="two tabs,discarded tab"
//            --features  instead of the gate, check live sync in two tabs
//            --check=<text>  only the --features checks whose name has the text
//
// Set EDGE_PATH, BRAVE_PATH or FIREFOX_PATH if a browser is installed elsewhere.
// Chrome is not covered.

import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { connect as connectTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTabs } from "./tabs-checks.js";
import { allowAll } from "./helpers/consent.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flags = Object.fromEntries(
  process.argv.slice(2).filter((arg) => arg.startsWith("--")).map((arg) =>
    arg.slice(2).split("=")
  ),
);
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const ops = Number(flags.ops || 500);
const runs = Number(flags.runs || 5);
const only = flags.only?.split(",");
const headed = "headed" in flags;
const MARKER = "kept";

async function waitFor(what, probe, seconds = 30) {
  const deadline = Date.now() + seconds * 1000;
  let failure = null;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      failure = error;
    }
    await sleep(200);
  }
  throw new Error(
    `Timed out waiting for ${what}.${failure ? ` ${failure.message}` : ""}`,
  );
}

// Stops only the process tree this script started.
function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
  } else {
    child.kill();
  }
}

async function exited(child) {
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt += 1) {
    await sleep(200);
  }
  if (child.exitCode === null) {
    throw new Error("The browser did not close by itself.");
  }
  await sleep(1500);
}

async function buildExtension(directory, manifestName) {
  for (const item of ["index.html", "src", "css", "assets"]) {
    await cp(join(root, item), join(directory, item), { recursive: true });
  }
  await cp(join(root, "tests", "gate-probe.js"), join(directory, "gate-probe.js"));
  const html = await readFile(join(directory, "index.html"), "utf8");
  await writeFile(
    join(directory, "index.html"),
    html.replace(
      "</body>",
      '<script type="module" src="gate-probe.js"></script></body>',
    ),
  );
  const manifest = JSON.parse(
    await readFile(join(root, manifestName), "utf8"),
  );
  // The live sync checks use the page, which a consent card would cover.
  if ("features" in flags) await allowAll(directory, manifest);
  return manifest;
}

const READ_INFO = "return document.documentElement.dataset.gateInfo || null;";
const READ_RESULT = "return document.documentElement.dataset.gateResult || null;";
const sendCommand = (command) =>
  `document.documentElement.dataset.gateCommand = ${
    JSON.stringify(JSON.stringify(command))
  };
   document.dispatchEvent(new Event("ydd-gate-command"));`;

// Chromium (Edge, Brave), driven over the DevTools protocol.
async function cdpConnect(url, onEvent) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Cannot connect to ${url}`));
  });
  const pending = new Map();
  let lastId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) onEvent(message.method, message.params);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) {
      request.reject(new Error(`${request.method}: ${message.error.message}`));
    } else {
      request.resolve(message.result);
    }
  };
  return {
    send(method, params = {}, sessionId) {
      const id = ++lastId;
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        setTimeout(() => reject(new Error(`${method} timed out`)), 30000)
          .unref();
      });
    },
    close: () => socket.close(),
  };
}

async function chromium(executable, work, settleSeconds = 0) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await buildExtension(extension, "manifest.json");
  // A generated key gives the copy the same ID before and after a restart.
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
    .export({ type: "spki", format: "der" });
  manifest.key = der.toString("base64");
  const extensionId = [
    ...createHash("sha256").update(der).digest("hex").slice(0, 32),
  ].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));

  let child = null;
  let cdp = null;
  let version = "";
  const sessions = new Map();
  const crashes = [];

  async function launch(extra) {
    const portFile = join(profile, "DevToolsActivePort");
    await rm(portFile, { force: true });
    child = spawn(executable, [
      ...(headed ? [] : ["--headless=new"]),
      `--user-data-dir=${profile}`,
      `--load-extension=${extension}`,
      `--disable-extensions-except=${extension}`,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      ...extra,
    ], { stdio: "ignore" });
    const [port, path] = await waitFor("the debugging port", async () => {
      if (!existsSync(portFile)) return null;
      const lines = (await readFile(portFile, "utf8")).trim().split("\n");
      return lines.length === 2 ? lines : null;
    });
    cdp = await cdpConnect(`ws://127.0.0.1:${port}${path}`, (method, params) => {
      if (method === "Target.targetCrashed") {
        crashes.push(`${params.status} ${params.errorCode}`);
      }
    });
    sessions.clear();
    await cdp.send("Target.setDiscoverTargets", { discover: true });
    version = (await cdp.send("Browser.getVersion")).product;
  }

  const targets = async () =>
    (await cdp.send("Target.getTargets")).targetInfos.filter((target) =>
      target.type === "page" && /\/\/newtab\/?$|\/index\.html$/.test(target.url)
    );

  async function execute(handle, body) {
    if (!sessions.has(handle)) {
      const { sessionId } = await cdp.send("Target.attachToTarget", {
        targetId: handle,
        flatten: true,
      });
      sessions.set(handle, sessionId);
    }
    const reply = await cdp.send("Runtime.evaluate", {
      expression: `(async () => { ${body} })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessions.get(handle));
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description);
    }
    return reply.result.value;
  }

  const info = async (handle) => {
    const raw = await execute(handle, READ_INFO);
    return raw && JSON.parse(raw);
  };

  await launch(["about:blank"]);
  // Edge turns an unpacked extension off on a later start unless developer mode
  // is on, which would leave the restored tabs as error pages.
  const manage = (await cdp.send("Target.createTarget", {
    url: "chrome://extensions/",
  })).targetId;
  await waitFor("developer mode", () =>
    execute(
      manage,
      `if (!chrome.developerPrivate) return false;
       await chrome.developerPrivate.updateProfileConfiguration(
         { inDeveloperMode: true },
       );
       return true;`,
    ));
  await cdp.send("Target.closeTarget", { targetId: manage });
  await sleep(settleSeconds * 1000);

  return {
    get version() {
      return version;
    },
    crashes,
    async open(kind) {
      const { targetId } = await cdp.send("Target.createTarget", {
        url: "chrome://newtab/",
        newWindow: kind === "window",
      });
      await waitFor("YDD in a new tab", async () => (await info(targetId))?.isYdd);
      return targetId;
    },
    info,
    execute,
    async closeAll() {
      for (const target of await targets()) {
        await cdp.send("Target.closeTarget", { targetId: target.targetId });
      }
      sessions.clear();
      await waitFor("the pages to close", async () => !(await targets()).length);
    },
    // Discards the tab from another page, then selects it, which reloads it.
    async discardAndReload(handle, other) {
      const tabId = await execute(
        handle,
        "return (await chrome.tabs.getCurrent()).id;",
      );
      const before = new Set((await targets()).map((t) => t.targetId));
      // The tab must not be the selected one.
      await cdp.send("Target.activateTarget", { targetId: other });
      await sleep(300);
      const newTabId = await execute(
        other,
        `const tab = await chrome.tabs.discard(${tabId});
         if (!tab?.discarded) throw new Error("The tab was not discarded.");
         await new Promise((resolve) => setTimeout(resolve, 1000));
         await chrome.tabs.update(tab.id, { active: true });
         return tab.id;`,
      );
      sessions.delete(handle);
      return await waitFor("the discarded tab to reload", async () => {
        for (const target of await targets()) {
          if (before.has(target.targetId) && target.targetId !== handle) {
            continue;
          }
          const page = await info(target.targetId);
          if (
            page?.wasDiscarded &&
            await execute(
              target.targetId,
              `return (await chrome.tabs.getCurrent()).id === ${newTabId};`,
            )
          ) return target.targetId;
        }
        return null;
      });
    },
    // Closes the browser and starts it again with the same profile.
    async restart(count) {
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
      await exited(child);
      await launch(["--restore-last-session"]);
      const found = await waitFor("the restored tabs", async () => {
        const list = await targets();
        return list.length >= count ? list : null;
      });
      const handles = [];
      for (const { targetId } of found) {
        // A background tab may be loaded only once it is selected.
        await cdp.send("Target.activateTarget", { targetId });
        await waitFor(
          "a restored tab to load YDD",
          async () => (await info(targetId))?.isYdd,
        );
        handles.push(targetId);
      }
      return handles;
    },
    async quit() {
      await cdp?.send("Browser.close").catch(() => {});
      cdp?.close();
      await sleep(1500);
      stop(child);
    },
    dispose: () => stop(child),
  };
}

// Firefox, driven through Marionette with chrome access.
async function marionette(port) {
  const socket = connectTcp(port, "127.0.0.1");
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
  socket.on("error", (error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });
  await ready;
  const send = (name, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { name, resolve, reject });
      const text = JSON.stringify([0, id, name, params]);
      socket.write(`${Buffer.byteLength(text)}:${text}`);
    });
  return { send, close: () => socket.destroy() };
}

async function firefox(executable, work) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await buildExtension(extension, "firefox-manifest.json");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  const uuid = randomUUID();
  const base = `moz-extension://${uuid}/`;
  const preferences = {
    "marionette.port": 0,
    "extensions.webextensions.uuids": JSON.stringify({
      [manifest.browser_specific_settings.gecko.id]: uuid,
    }),
    // Keep the address and data of the temporary add-on over a restart.
    "extensions.webextensions.keepUuidOnUninstall": true,
    "extensions.webextensions.keepStorageOnUninstall": true,
    "browser.startup.page": 3,
    "browser.sessionstore.resume_from_crash": true,
    "browser.warnOnQuit": false,
    "browser.tabs.warnOnClose": false,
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

  let child = null;
  let client = null;
  let version = "";
  let context = "content";
  let selected = null;

  const use = async (value) => {
    if (context === value) return;
    await client.send("Marionette:SetContext", { value });
    context = value;
  };
  async function script(where, body, args = []) {
    await use(where);
    const reply = await client.send("WebDriver:ExecuteScript", {
      script: body,
      args,
      scriptTimeout: 60000,
    });
    return reply.value;
  }
  // Browser code. `tabOf` finds a tab in any window by its handle.
  const chrome = (body, ...args) =>
    script(
      "chrome",
      `const { NavigableManager } = ChromeUtils.importESModule(
         "chrome://remote/content/shared/NavigableManager.sys.mjs");
       const windows = () =>
         [...Services.wm.getEnumerator("navigator:browser")];
       const handleOf = (tab) =>
         NavigableManager.getIdForBrowser(tab.linkedBrowser);
       const tabs = () => windows().flatMap((win) =>
         win.gBrowser.tabs.map((tab) => ({ win, tab })));
       const tabOf = (handle) => tabs().find((item) =>
         item.tab.linkedPanel && handleOf(item.tab) === handle);
       return (async () => { ${body} })();`,
      args,
    );
  async function execute(handle, body) {
    if (selected !== handle) {
      await use("content");
      await client.send("WebDriver:SwitchToWindow", { handle, focus: false });
      selected = handle;
    }
    return script("content", body);
  }
  const info = async (handle) => {
    const raw = await execute(handle, READ_INFO);
    return raw && JSON.parse(raw);
  };

  async function launch() {
    const portFile = join(profile, "MarionetteActivePort");
    await rm(portFile, { force: true });
    child = spawn(executable, [
      ...(headed ? [] : ["--headless"]),
      "--no-remote",
      "--wait-for-browser",
      "--marionette",
      "--profile",
      profile,
    ], {
      stdio: "ignore",
      // Lets Marionette run browser code, in this throwaway profile only.
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
    });
    await waitFor("Marionette", () => existsSync(portFile), 60);
    await sleep(500);
    client = await marionette(Number(await readFile(portFile, "utf8")));
    context = "content";
    selected = null;
    const session = await client.send("WebDriver:NewSession");
    version = `Firefox ${session.capabilities.browserVersion}`;
    await client.send("Addon:Install", { path: extension, temporary: true });
    await sleep(1000);
  }

  // Selects a tab by position, which also loads a lazily restored one.
  const selectAt = (windowIndex, tabIndex) =>
    chrome(
      `const win = windows()[arguments[0]];
       const tab = win.gBrowser.tabs[arguments[1]];
       const lazy = !tab.linkedPanel || tab.hasAttribute("pending");
       const restored = lazy && new Promise((resolve) => {
         tab.addEventListener("SSTabRestored", resolve, { once: true });
         win.setTimeout(resolve, 15000);
       });
       win.gBrowser.selectedTab = tab;
       await restored;
       return handleOf(tab);`,
      windowIndex,
      tabIndex,
    );

  await launch();

  return {
    get version() {
      return version;
    },
    // The same calls the New Tab and New Window commands use.
    async open(kind) {
      const handle = await chrome(
        `let win = windows()[0];
         if (arguments[0] === "window") {
           win = win.OpenBrowserWindow();
           await new Promise((resolve) => {
             const done = (subject) => {
               if (subject !== win) return;
               Services.obs.removeObserver(done, "browser-delayed-startup-finished");
               resolve();
             };
             Services.obs.addObserver(done, "browser-delayed-startup-finished");
           });
         }
         win.BrowserCommands.openTab();
         const tab = win.gBrowser.selectedTab;
         return handleOf(tab);`,
        kind,
      );
      await waitFor("YDD in a new tab", async () => (await info(handle))?.isYdd);
      return handle;
    },
    info,
    execute,
    async closeAll() {
      selected = null;
      // Closes the extra windows, then every YDD tab in the first one.
      await chrome(
        `const [first, ...others] = windows();
         for (const win of others) win.close();
         if (!first.gBrowser.tabs.some((tab) =>
           !tab.linkedBrowser.currentURI.spec.startsWith("moz-extension:"))) {
           first.gBrowser.addTab("about:blank", {
             triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
           });
         }
         for (const tab of [...first.gBrowser.tabs]) {
           const url = tab.linkedBrowser.currentURI.spec;
           if (url.startsWith("moz-extension:")) first.gBrowser.removeTab(tab);
         }`,
      );
      const handle = await chrome(
        `const win = windows()[0];
         win.gBrowser.selectedTab = win.gBrowser.tabs[0];
         return handleOf(win.gBrowser.tabs[0]);`,
      );
      await use("content");
      await client.send("WebDriver:SwitchToWindow", { handle, focus: false });
    },
    async discardAndReload(handle) {
      selected = null;
      await chrome(
        `const { win, tab } = tabOf(arguments[0]);
         if (win.gBrowser.selectedTab === tab) {
           win.gBrowser.selectedTab = win.gBrowser.tabs[0];
         }
         await new Promise((resolve) => win.setTimeout(resolve, 500));
         win.gBrowser.discardBrowser(tab, true);
         if (tab.linkedPanel) throw new Error("The tab was not discarded.");
         await new Promise((resolve) => win.setTimeout(resolve, 1000));
         const restored = new Promise((resolve) => {
           tab.addEventListener("SSTabRestored", resolve, { once: true });
           win.setTimeout(resolve, 15000);
         });
         win.gBrowser.selectedTab = tab;
         await restored;`,
        handle,
      );
      const reloaded = await chrome(
        "return handleOf(windows()[0].gBrowser.selectedTab);",
      );
      await waitFor("the discarded tab to reload", async () =>
        (await info(reloaded))?.isYdd);
      return reloaded;
    },
    async restart(count) {
      // Saved with a non-YDD tab selected, so that YDD tabs are restored only
      // after the temporary add-on has been installed again.
      await chrome(
        `for (const win of windows()) {
           const other = win.gBrowser.tabs.find((tab) =>
             !tab.linkedBrowser.currentURI.spec.startsWith("moz-extension:")) ||
             win.gBrowser.addTab("about:blank", {
               triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
             });
           win.gBrowser.selectedTab = other;
         }
         await new Promise((resolve) => windows()[0].setTimeout(resolve, 1000));`,
      );
      await use("content");
      await client.send("Marionette:Quit", { flags: ["eAttemptQuit"] })
        .catch(() => {});
      client.close();
      await exited(child);
      await launch();
      const positions = await waitFor("the restored tabs", async () => {
        const list = await chrome(
          `return windows().flatMap((win, windowIndex) =>
             win.gBrowser.tabs.map((tab, tabIndex) => ({
               windowIndex,
               tabIndex,
               url: win.SessionStore.getTabState
                 ? JSON.parse(win.SessionStore.getTabState(tab))
                   .entries?.at(-1)?.url
                 : "",
             })));`,
        );
        const restored = list.filter((item) => item.url?.startsWith(base));
        return restored.length >= count ? restored : null;
      });
      const handles = [];
      for (const { windowIndex, tabIndex } of positions) {
        const handle = await selectAt(windowIndex, tabIndex);
        selected = null;
        await waitFor(
          "a restored tab to load YDD",
          async () => (await info(handle))?.isYdd,
        );
        handles.push(handle);
      }
      return handles;
    },
    async quit() {
      await use("content").catch(() => {});
      await client?.send("Marionette:Quit").catch(() => {});
      client?.close();
      await sleep(1500);
      stop(child);
    },
    dispose: () => stop(child),
  };
}

// Each arrangement returns the pages taking part; the last one controls.
const ARRANGEMENTS = {
  async "two tabs"(browser) {
    return [await browser.open("tab"), await browser.open("tab")];
  },
  async "two windows"(browser) {
    return [await browser.open("window"), await browser.open("window")];
  },
  async "tab and window"(browser) {
    return [
      await browser.open("tab"),
      await browser.open("window"),
      await browser.open("tab"),
    ];
  },
  async "discarded tab"(browser) {
    const first = await browser.open("tab");
    const second = await browser.open("tab");
    const third = await browser.open("tab");
    await browser.execute(first, sendCommand({ type: "mark", value: MARKER }));
    const reloaded = await browser.discardAndReload(first, third);
    const page = await browser.info(reloaded);
    if (page.marker !== MARKER) {
      throw new Error("The reloaded page is not the discarded tab.");
    }
    return [reloaded, second, third];
  },
  async "restored alone"(browser) {
    return await restored(browser, ["tab", "tab", "window"]);
  },
  async "restored with a fresh tab"(browser) {
    const pages = await restored(browser, ["tab", "tab"]);
    return [...pages, await browser.open("tab")];
  },
};

async function restored(browser, kinds) {
  for (const kind of kinds) {
    const handle = await browser.open(kind);
    await browser.execute(handle, sendCommand({ type: "mark", value: MARKER }));
  }
  // Session state is written to disk a little after a page changes.
  await sleep(3000);
  const handles = await browser.restart(kinds.length);
  if (handles.length !== kinds.length) {
    throw new Error(`${handles.length} tabs came back, not ${kinds.length}.`);
  }
  for (const handle of handles) {
    if ((await browser.info(handle)).marker !== MARKER) {
      throw new Error("A page is not one of the restored tabs.");
    }
  }
  return handles;
}

async function runArrangement(browser, arrange) {
  const pages = await arrange(browser);
  const controller = pages.at(-1);
  for (const page of pages) {
    const details = await browser.info(page);
    if (!details.isYdd || !/^(chrome|moz)-extension:/.test(details.href)) {
      throw new Error(`Not YDD's extension page: ${details.href}`);
    }
  }
  const { pageId } = await browser.info(controller);
  await browser.execute(
    controller,
    sendCommand({ type: "run", ops, runs, peers: pages.length - 1 }),
  );
  const progress = () =>
    browser.execute(
      controller,
      "return document.documentElement.dataset.gateProgress || null;",
    );
  // With --times, each finished run is printed while the others are still going.
  let printed = 0;
  const report = async () => {
    const done = ((await progress()) || "").split("; ").filter(Boolean);
    for (const line of done.slice(printed)) console.log(`    ${line}`);
    printed = done.length;
  };
  const stillThere = async () => {
    if (browser.crashes?.length) {
      throw new Error(`A page crashed (${browser.crashes.join(", ")}).`);
    }
    if ((await browser.info(controller)).pageId !== pageId) {
      throw new Error("The controlling page was reloaded.");
    }
  };
  let raw;
  try {
    raw = await waitFor(
      "the result",
      async () => {
        try {
          await stillThere();
        } catch (error) {
          // A crash or reload cannot be recovered from; do not keep waiting.
          if (/crashed|reloaded/.test(error.message)) return { gone: error };
          throw error;
        }
        if ("times" in flags) await report();
        return await browser.execute(controller, READ_RESULT);
      },
      600,
    );
    if (raw.gone) throw raw.gone;
  } catch (error) {
    throw new Error(`${error.message} Finished runs: ${await progress()}`);
  }
  if ("times" in flags) await report();
  return JSON.parse(raw);
}

const BROWSERS = {
  edge: {
    path: process.env.EDGE_PATH ||
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    start: chromium,
    // Edge reloads every new tab page once, about 13 seconds after the first
    // start of a new profile. A run must not begin until that has happened.
    settleSeconds: 25,
  },
  brave: {
    path: process.env.BRAVE_PATH || join(
      process.env.LOCALAPPDATA || "",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ),
    start: chromium,
  },
  firefox: {
    path: process.env.FIREFOX_PATH ||
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    start: firefox,
  },
};

let failed = false;
for (const name of wanted.length ? wanted : Object.keys(BROWSERS)) {
  const config = BROWSERS[name];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${name}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  console.log(`\n${name} (${headed ? "headed" : "headless"})`);
  const features = "features" in flags;
  const list = features ? [["features"]] : Object.entries(ARRANGEMENTS);
  for (const [title, arrange] of list) {
    if (only && !only.includes(title)) continue;
    // Each arrangement gets a fresh profile and browser.
    const work = await mkdtemp(join(tmpdir(), "ydd-gate-"));
    let browser = null;
    try {
      browser = await config.start(config.path, work, config.settleSeconds);
      if (features) {
        console.log(`  ${browser.version}`);
        for (const { name, ok, detail } of await checkTabs(browser, flags.check)) {
          if (!ok) failed = true;
          console.log(
            `  ${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`,
          );
        }
        await browser.quit();
        continue;
      }
      const result = await runArrangement(browser, arrange);
      if (result.verdict !== "PASS") failed = true;
      console.log(
        `  ${title}: ${result.verdict} (${browser.version}, ${result.pages} ` +
          `pages, ${ops} operations each, pauses ` +
          `${result.threads?.pauses.join("/")} ms)`,
      );
      for (const [mode, list] of Object.entries(result.modes || {})) {
        const column = (key) => list.map((run) => run[key]).join(", ");
        console.log(
          `    ${mode.padEnd(7)} lost ${column("lost")}; refused ` +
            `${column("refused")}; alternations ${column("alternations")}`,
        );
      }
      await browser.quit();
    } catch (error) {
      console.log(`  ${title}: NOT VERIFIED, ${error.message}`);
      failed = true;
    } finally {
      browser?.dispose();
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
}
process.exitCode = failed ? 1 : 0;
// [tests/run-gate.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
