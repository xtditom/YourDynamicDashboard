// Headless Edge and Firefox with the extension loaded in a throwaway profile,
// for the browser checks. `flags` are the runner's options: ref (an older
// build), zoom, scrollbars, proxy (the port of a local proxy that gets every
// request, loopback ones too, with any certificate) and prepare (a function
// that may change the copy of the extension before it is loaded). The copy
// starts with every consent question answered yes (helpers/consent.js);
// consent: "off" leaves them unanswered. For tests/run-perf.js: headed (a
// visible window), args (further command line arguments) and prefs (further
// Firefox preferences).

import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowAll } from "./consent.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// key, code, key code, typed text
const KEYS = {
  Tab: ["Tab", "Tab", 9],
  Enter: ["Enter", "Enter", 13, "\r"],
  Escape: ["Escape", "Escape", 27],
  Space: [" ", "Space", 32, " "],
  ArrowLeft: ["ArrowLeft", "ArrowLeft", 37],
  ArrowRight: ["ArrowRight", "ArrowRight", 39],
  ArrowUp: ["ArrowUp", "ArrowUp", 38],
  ArrowDown: ["ArrowDown", "ArrowDown", 40],
  Home: ["Home", "Home", 36],
  End: ["End", "End", 35],
};
const WEBDRIVER_KEYS = {
  Tab: "\uE004",
  Enter: "\uE007",
  Escape: "\uE00C",
  Space: " ",
  ArrowLeft: "\uE012",
  ArrowRight: "\uE014",
  ArrowUp: "\uE013",
  ArrowDown: "\uE015",
  Home: "\uE011",
  End: "\uE010",
};

export async function waitFor(what, probe, seconds = 30) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
    } catch {
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(50);
  }
}

async function buildExtension(directory, manifestName, flags) {
  const items = ["index.html", "privacy-policy.html", "src", "css", "assets"];
  await mkdir(directory, { recursive: true });
  if (flags.ref) {
    execFileSync("git", [
      "archive",
      "-o",
      join(directory, "source.tar"),
      flags.ref,
      ...items,
      manifestName,
    ], { cwd: root });
    execFileSync("tar", ["-xf", "source.tar"], { cwd: directory });
    await rm(join(directory, "source.tar"));
  } else {
    for (const item of [...items, manifestName]) {
      await cp(join(root, item), join(directory, item), { recursive: true });
    }
  }
  const path = join(directory, manifestName);
  const manifest = JSON.parse(await readFile(path, "utf8"));
  // News is shown only with access to its publishers, which a person grants.
  manifest.host_permissions = [
    ...(manifest.host_permissions || []),
    ...(manifest.optional_host_permissions || []),
  ];
  delete manifest.optional_host_permissions;
  if (flags.consent !== "off") await allowAll(directory, manifest);
  await writeFile(path, JSON.stringify(manifest));
  await flags.prepare?.(directory);
  return manifest;
}

// Edge, over the DevTools protocol.
async function edge(executable, work, flags) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await buildExtension(extension, "manifest.json", flags);
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
    .export({ type: "spki", format: "der" });
  manifest.key = der.toString("base64");
  const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));

  const child = spawn(executable, [
    ...(flags.headed ? [] : ["--headless=new"]),
    `--user-data-dir=${profile}`,
    `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`,
    "--remote-debugging-port=0",
    "--window-size=1600,1000",
    "--no-first-run",
    "--no-default-browser-check",
    ...(flags.proxy
      ? [
        `--proxy-server=127.0.0.1:${flags.proxy}`,
        "--proxy-bypass-list=<-loopback>",
        "--ignore-certificate-errors",
      ]
      : []),
    ...(flags.args || []),
    "about:blank",
  ], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  const [port, path] = await waitFor("the debugging port", async () => {
    const lines = (await readFile(portFile, "utf8")).trim().split("\n");
    return lines.length === 2 && lines;
  });
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const pending = new Map();
  const errors = [];
  const origins = new Map();
  let frames = null;
  let lastId = 0;
  let dragged = null;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.executionContextCreated") {
      const { id: context, origin } = message.params.context;
      origins.set(context, origin);
    }
    if (message.method === "Runtime.exceptionThrown") {
      const { executionContextId, exception } = message.params.exceptionDetails;
      // A web page that a check went to has errors of its own.
      if (!origins.get(executionContextId)?.startsWith("http")) {
        errors.push(exception?.description);
      }
    }
    if (message.method === "Page.screencastFrame") {
      const { sessionId, metadata, data } = message.params;
      frames?.push({ time: metadata.timestamp, data });
      socket.send(JSON.stringify({
        id: ++lastId,
        method: "Page.screencastFrameAck",
        params: { sessionId },
        sessionId: message.sessionId,
      }));
    }
    if (message.method === "Input.dragIntercepted") {
      dragged?.(message.params.data);
    }
    if (message.method) return;
    const request = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) request?.reject(new Error(message.error.message));
    else request?.resolve(message.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const messageId = ++lastId;
      pending.set(messageId, { resolve, reject });
      socket.send(
        JSON.stringify({ id: messageId, method, params, sessionId }),
      );
    });
  const version = (await send("Browser.getVersion")).product;
  // Edge reloads new tab pages once shortly after a new profile first starts.
  await sleep(15000);

  const { targetId } = await send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const own = (method, params) => send(method, params, sessionId);
  await own("Page.enable");
  await own("Runtime.enable");
  await own("Network.enable");
  // A proxy answers everything itself, so nothing needs blocking before it.
  await own("Network.setBlockedURLs", {
    urls: flags.proxy ? [] : [
      // With `live`, the city search reaches Open-Meteo; forecasts do not.
      flags.live ? "*//api.open-meteo.com*" : "*open-meteo.com*",
      "*bbci.co.uk*",
      "*theguardian.com*",
      "*cnn.io*",
      "*dw.com*",
      "*euronews.com*",
      "*npr.org*",
    ],
  });
  const run = async (body) => {
    const reply = await own("Runtime.evaluate", {
      expression: `(() => { ${body} })()`,
      returnByValue: true,
      // As Marionette does, a promise the script returns is waited for.
      awaitPromise: true,
    });
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description);
    }
    return reply.result.value;
  };
  const go = async (file) => {
    await own("Page.navigate", { url: `chrome-extension://${id}/${file}` });
    await waitFor(file, () =>
      run(`return location.pathname === "/${file}" &&
        document.readyState !== "loading";`));
  };
  return {
    version,
    errors,
    run,
    go,
    // Closes the tabs a check's clicks opened, and comes back to this one.
    async closeOtherTabs() {
      const { targetInfos } = await send("Target.getTargets");
      for (const target of targetInfos) {
        if (target.type === "page" && target.targetId !== targetId) {
          await send("Target.closeTarget", { targetId: target.targetId })
            .catch(() => {});
        }
      }
      await own("Page.bringToFront");
    },
    // As `go`, from a web page too.
    reopen: go,
    // Another tab on a page of the extension, behind this one unless `front`.
    openTab: (file, { front = false } = {}) =>
      send("Target.createTarget", {
        url: `chrome-extension://${id}/${file}`,
        background: !front,
      }),
    async maximize() {
      const { windowId } = await send("Browser.getWindowForTarget", {
        targetId,
      });
      // Maximizing alone leaves a window of the size it was started with.
      for (const windowState of ["normal", "maximized"]) {
        await send("Browser.setWindowBounds", {
          windowId,
          bounds: { windowState },
        });
        await sleep(500);
      }
    },
    // The copy under test, for a check that adds a page to it.
    extension,
    // Every frame the page shows for this long, with its time in seconds.
    async record(milliseconds) {
      frames = [];
      await own("Page.startScreencast", { format: "jpeg", quality: 92 });
      await sleep(milliseconds);
      await own("Page.stopScreencast");
      const taken = frames;
      frames = null;
      return taken;
    },
    async click(x, y) {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await own("Input.dispatchMouseEvent", {
          type,
          x,
          y,
          button: type === "mouseMoved" ? "none" : "left",
          clickCount: 1,
        });
      }
    },
    // The pointer, without pressing.
    move: (x, y) =>
      own("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }),
    // Drags with the mouse from one point to another, as a person would. Edge
    // only: Marionette's drag starts in Firefox and never drops.
    async drag([x, y], [toX, toY]) {
      await own("Input.setInterceptDrags", { enabled: true });
      const mouse = (type, atX, atY) =>
        own("Input.dispatchMouseEvent", {
          type,
          x: atX,
          y: atY,
          button: "left",
          buttons: 1,
          clickCount: 1,
        });
      const started = new Promise((resolve) => (dragged = resolve));
      await mouse("mousePressed", x, y);
      await mouse("mouseMoved", x, y + Math.sign(toY - y) * 12);
      const data = await Promise.race([started, sleep(3000)]);
      if (data) {
        for (const type of ["dragEnter", "dragOver", "drop"]) {
          await own("Input.dispatchDragEvent", { type, x: toX, y: toY, data });
        }
      }
      await mouse("mouseReleased", toX, toY);
      await own("Input.setInterceptDrags", { enabled: false });
    },
    // With `repeats`, the key is held: it goes down again that many times,
    // half a second after the first, before it comes up.
    async key(name, { shift = false, repeats = 0 } = {}) {
      const [key, code, keyCode, typed] = KEYS[name] ||
        [name, `Key${name.toUpperCase()}`, name.toUpperCase().charCodeAt(0), name];
      const event = {
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        modifiers: shift ? 8 : 0,
      };
      const down = {
        ...event,
        type: typed ? "keyDown" : "rawKeyDown",
        ...(typed && { text: typed }),
      };
      await own("Input.dispatchKeyEvent", down);
      for (let repeat = 0; repeat < repeats; repeat++) {
        await sleep(repeat ? 50 : 500);
        await own("Input.dispatchKeyEvent", { ...down, autoRepeat: true });
      }
      await own("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
    },
    wheel: (x, y, deltaY) =>
      own("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x,
        y,
        deltaX: 0,
        deltaY,
      }),
    resize: (width, height) =>
      own("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      }),
    // The system's "reduce motion" setting, for pages already open too.
    reducedMotion: (on) =>
      own("Emulation.setEmulatedMedia", {
        features: [{
          name: "prefers-reduced-motion",
          value: on ? "reduce" : "no-preference",
        }],
      }),
    // The system's forced colours, as with a Windows contrast theme.
    forcedColors: (on) =>
      own("Emulation.setEmulatedMedia", {
        features: [{ name: "forced-colors", value: on ? "active" : "none" }],
      }),
    // A device with nothing that can hover, as a touch screen.
    noHover: (on) =>
      own("Emulation.setTouchEmulationEnabled", {
        enabled: on,
        ...(on && { maxTouchPoints: 1 }),
      }),
    async shot(file) {
      const { data } = await own("Page.captureScreenshot", {});
      await writeFile(file, data, "base64");
    },
    async quit() {
      await send("Browser.close").catch(() => {});
      socket.close();
      await sleep(1500);
    },
    child,
  };
}

// Firefox, through Marionette.
async function firefox(executable, work, flags) {
  const zoom = Number(flags.zoom || 1);
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await buildExtension(extension, "firefox-manifest.json", flags);
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  const uuid = randomUUID();
  const base = `moz-extension://${uuid}/`;
  const preferences = {
    "marionette.port": 0,
    "extensions.webextensions.uuids": JSON.stringify({
      [manifest.browser_specific_settings.gecko.id]: uuid,
    }),
    // Forecast and news requests go nowhere.
    "network.dns.localDomains": [
      "api.open-meteo.com",
      "feeds.bbci.co.uk",
      "www.theguardian.com",
      "search.prod.di.api.cnn.io",
      "rss.dw.com",
      "www.euronews.com",
      "feeds.npr.org",
    ].join(","),
    "browser.shell.checkDefaultBrowser": false,
    "browser.startup.homepage_override.mstone": "ignore",
    "datareporting.policy.dataSubmissionEnabled": false,
    "toolkit.telemetry.reportingpolicy.firstRun": false,
  };
  if (flags.scrollbars) {
    preferences["ui.useOverlayScrollbars"] =
      flags.scrollbars === "overlay" ? 1 : 0;
  }
  if (flags.proxy) {
    Object.assign(preferences, {
      "network.proxy.type": 1,
      "network.proxy.http": "127.0.0.1",
      "network.proxy.http_port": flags.proxy,
      "network.proxy.ssl": "127.0.0.1",
      "network.proxy.ssl_port": flags.proxy,
      "network.proxy.no_proxies_on": "",
      "network.proxy.allow_hijacking_localhost": true,
      "network.proxy.failover_direct": false,
      "network.captive-portal-service.enabled": false,
      "security.cert_pinning.enforcement_level": 0,
    });
  }
  Object.assign(preferences, flags.prefs);
  await mkdir(profile);
  await writeFile(
    join(profile, "user.js"),
    Object.entries(preferences).map(([name, value]) =>
      `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`
    ).join("\n"),
  );
  const child = spawn(executable, [
    ...(flags.headed ? [] : ["--headless"]),
    "--no-remote",
    "--wait-for-browser",
    "--marionette",
    "--window-size=1600,1000",
    ...(flags.args || []),
    "--profile",
    profile,
  ], {
    stdio: "ignore",
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
  });
  const portFile = join(profile, "MarionetteActivePort");
  await waitFor("Marionette", () => existsSync(portFile), 60);
  await sleep(500);

  const socket = connect(Number(await readFile(portFile, "utf8")), "127.0.0.1");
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
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  });
  await ready;
  const send = (name, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { resolve, reject });
      const text = JSON.stringify([0, id, name, params]);
      socket.write(`${Buffer.byteLength(text)}:${text}`);
    });
  const session = await send(
    "WebDriver:NewSession",
    flags.proxy ? { acceptInsecureCerts: true } : {},
  );
  await send("Addon:Install", { path: extension, temporary: true });

  const run = async (body) =>
    (await send("WebDriver:ExecuteScript", { script: body, args: [] })).value;
  await send("Marionette:SetContext", { value: "chrome" });
  const handle = await run(
    `const win = Services.wm.getMostRecentWindow("navigator:browser");
     const { gBrowser } = win;
     const tab = gBrowser.addTab(${JSON.stringify(base + "privacy-policy.html")}, {
       triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
     });
     gBrowser.selectedTab = tab;
     tab.setAttribute("data-under-test", "");
     return ChromeUtils.importESModule(
       "chrome://remote/content/shared/NavigableManager.sys.mjs",
     ).NavigableManager.getIdForBrowser(tab.linkedBrowser);`,
  );
  await send("Marionette:SetContext", { value: "content" });
  await send("WebDriver:SwitchToWindow", { handle, focus: true });
  const go = async (file) => {
    // Extension pages may not be opened by URL from here; they open each other.
    // The mark tells the new document from the old one of the same name.
    await run(`document.documentElement.setAttribute("data-leaving", "");
      location.href = ${JSON.stringify(base + file)};`);
    await waitFor(file, () =>
      run(`return location.pathname === "/${file}" &&
        !document.documentElement.hasAttribute("data-leaving") &&
        document.readyState !== "loading";`));
    // A Tab past the end of an earlier page leaves focus in the toolbar. Keys
    // then reach the next page but activate nothing on it.
    await send("Marionette:SetContext", { value: "chrome" });
    await run(`Services.wm.getMostRecentWindow("navigator:browser")
      .gBrowser.selectedBrowser.focus();`);
    await send("Marionette:SetContext", { value: "content" });
  };
  let outer = { width: 1600, height: 1000 };
  // Preferences of the running browser, which open pages follow.
  const setIntPrefs = async (values) => {
    await send("Marionette:SetContext", { value: "chrome" });
    await run(Object.entries(values).map(([name, value]) =>
      value === null
        ? `Services.prefs.clearUserPref(${JSON.stringify(name)});`
        : `Services.prefs.setIntPref(${JSON.stringify(name)}, ${value});`
    ).join("\n"));
    await send("Marionette:SetContext", { value: "content" });
  };
  // Runs in the browser's own window, with `tab` the one under test.
  const inWindow = async (body) => {
    await send("Marionette:SetContext", { value: "chrome" });
    await run(`const { gBrowser } =
         Services.wm.getMostRecentWindow("navigator:browser");
       const tab = [...gBrowser.tabs]
         .find((item) => item.hasAttribute("data-under-test"));
       ${body}`);
    await send("Marionette:SetContext", { value: "content" });
  };
  return {
    version: `Firefox ${session.capabilities.browserVersion}`,
    // Closes the tabs a check's clicks opened, and comes back to this one.
    async closeOtherTabs() {
      await inWindow(
        `for (const other of [...gBrowser.tabs]) {
           if (other !== tab) gBrowser.removeTab(other);
         }
         gBrowser.selectedTab = tab;`,
      );
      await send("WebDriver:SwitchToWindow", { handle, focus: true });
    },
    // As `go`, from a web page too, which may not open an extension page.
    async reopen(file) {
      await inWindow(
        `tab.linkedBrowser.loadURI(
           Services.io.newURI(${JSON.stringify(base + file)}),
           {
             triggeringPrincipal:
               Services.scriptSecurityManager.getSystemPrincipal(),
           },
         );`,
      );
      await send("WebDriver:SwitchToWindow", { handle, focus: true });
      await waitFor(file, () =>
        run(`return location.href === ${JSON.stringify(base + file)} &&
          document.readyState !== "loading";`));
      await inWindow("tab.linkedBrowser.focus();");
    },
    // Another tab on a page of the extension, behind this one unless `front`.
    openTab: (file, { front = false } = {}) =>
      inWindow(
        `const other = gBrowser.addTab(${JSON.stringify(base + file)}, {
           triggeringPrincipal:
             Services.scriptSecurityManager.getSystemPrincipal(),
         });
         if (${front}) gBrowser.selectedTab = other;`,
      ),
    maximize: () => send("WebDriver:MaximizeWindow"),
    // The system's "reduce motion" setting, for pages already open too.
    reducedMotion: (on) =>
      setIntPrefs({ "ui.prefersReducedMotion": on ? 1 : 0 }),
    // A device with nothing that can hover: a coarse pointer (1) only.
    noHover: (on) =>
      setIntPrefs({
        "ui.primaryPointerCapabilities": on ? 1 : null,
        "ui.allPointerCapabilities": on ? 1 : null,
      }),
    run,
    go,
    // For a check that changes something of the browser's own.
    inWindow,
    // The copy under test, for a check that adds a page to it.
    extension,
    move: (x, y) =>
      send("WebDriver:PerformActions", {
        actions: [{
          type: "pointer",
          id: "mouse",
          actions: [{
            type: "pointerMove",
            x: Math.round(x),
            y: Math.round(y),
            origin: "viewport",
          }],
        }],
      }),
    click: (x, y) =>
      send("WebDriver:PerformActions", {
        actions: [{
          type: "pointer",
          id: "mouse",
          actions: [
            {
              type: "pointerMove",
              x: Math.round(x),
              y: Math.round(y),
              origin: "viewport",
            },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        }],
      }),
    key(name, { shift = false, repeats = 0 } = {}) {
      const value = WEBDRIVER_KEYS[name] || name;
      const press = (type, key) => ({ type, value: key });
      // A key that goes down while it is down is a repeat.
      const held = Array.from({ length: repeats }, (_, repeat) => [
        { type: "pause", duration: repeat ? 50 : 500 },
        press("keyDown", value),
      ]).flat();
      return send("WebDriver:PerformActions", {
        actions: [{
          type: "key",
          id: "keyboard",
          actions: [
            ...(shift ? [press("keyDown", "\uE008")] : []),
            press("keyDown", value),
            ...held,
            press("keyUp", value),
            ...(shift ? [press("keyUp", "\uE008")] : []),
          ],
        }],
      });
    },
    wheel: (x, y, deltaY) =>
      send("WebDriver:PerformActions", {
        actions: [{
          type: "wheel",
          id: "wheel",
          actions: [{
            type: "scroll",
            x: Math.round(x),
            y: Math.round(y),
            deltaX: 0,
            deltaY,
            origin: "viewport",
          }],
        }],
      }),
    // Sizes the window until the page has the wanted size. Zoomed, the page's
    // pixels are larger than the window's.
    async resize(width, height) {
      const wantedWidth = Math.round(width / zoom);
      const wantedHeight = Math.round(height / zoom);
      for (let attempt = 0; attempt < 3; attempt++) {
        const [innerWidth, innerHeight] = await run(
          "return [innerWidth, innerHeight];",
        );
        if (innerWidth === wantedWidth && innerHeight === wantedHeight) return;
        outer = {
          width: outer.width + Math.round((wantedWidth - innerWidth) * zoom),
          height: outer.height + Math.round((wantedHeight - innerHeight) * zoom),
        };
        outer = await send("WebDriver:SetWindowRect", outer);
        await sleep(200);
      }
    },
    async shot(file) {
      const reply = await send("WebDriver:TakeScreenshot", { full: false });
      await writeFile(file, reply.value, "base64");
    },
    async quit() {
      await send("Marionette:Quit").catch(() => {});
      socket.destroy();
      await sleep(1500);
    },
    child,
  };
}

export const BROWSERS = {
  edge: {
    path: process.env.EDGE_PATH ||
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    start: edge,
  },
  firefox: {
    path: process.env.FIREFOX_PATH ||
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    start: firefox,
  },
};

// A change made by another tab: a page of the extension in a frame.
export async function otherTab(browser, key, value) {
  await browser.run(
    `if (!document.getElementById("other-tab")) {
       const frame = document.createElement("iframe");
       frame.id = "other-tab";
       frame.style.display = "none";
       frame.src = "privacy-policy.html";
       document.body.append(frame);
     }`,
  );
  await waitFor("the other tab", () =>
    browser.run(
      `const frame = document.getElementById("other-tab");
       return frame.contentWindow.location.pathname
         .endsWith("privacy-policy.html") &&
         frame.contentDocument.readyState === "complete";`,
    ));
  await browser.run(
    `document.getElementById("other-tab").contentWindow.localStorage
       .setItem(${JSON.stringify(key)},
         ${JSON.stringify(JSON.stringify(value))});`,
  );
  await sleep(150);
}

// The browser's zoom, kept for every page of the extension.
export async function setZoom(browser, zoom) {
  if (zoom === 1) return;
  await browser.go("privacy-policy.html");
  await browser.run(
    `const page = window.wrappedJSObject || window;
     const api = page.browser || page.chrome;
     api.tabs.getCurrent((tab) => api.tabs.setZoom(tab.id, ${zoom}));`,
  );
  await waitFor("the zoom", () =>
    browser.run(`return Math.abs(devicePixelRatio - ${zoom}) < 0.01;`), 10);
}
// [tests/helpers/browsers.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
