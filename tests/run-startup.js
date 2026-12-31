// Startup in real browsers: loads YDD into headless Edge and Firefox with throwaway
// profiles, behind a local proxy that hangs or refuses their requests. Your own
// profiles are not used.
//
//   node tests/run-startup.js [edge] [firefox]
//   options: --ref=<commit>   an older build, as a control for the timing
//            --shots=<directory>
//
// Set EDGE_PATH or FIREFOX_PATH if a browser is installed elsewhere. In Edge
// forecasts and geocoding are answered through the DevTools protocol, and going
// offline and online is emulated. Firefox gets the failure cases only.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowAll } from "./helpers/consent.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) =>
    arg.slice(2).split("=")
  ),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));

// The network. `hang` never answers the weather and wallpaper services; every
// other request is refused at once, so that nothing else holds the page up.
const network = { mode: "hang", hosts: [], held: new Set() };
const SLOW_HOSTS = /open-meteo\.com|picsum\.photos|bigdatacloud\.net/;

async function startProxy() {
  const server = createServer((request, response) => {
    response.writeHead(502).end();
  });
  server.on("connect", (request, socket) => {
    socket.on("error", () => {});
    const host = request.url.split(":")[0];
    network.hosts.push(host);
    if (network.mode === "hang" && SLOW_HOSTS.test(host)) {
      network.held.add(socket);
      return;
    }
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

const forecastRequests = () =>
  network.hosts.filter((host) => host === "api.open-meteo.com").length;

// Stored data
const PLACES = {
  oslo: { city: "Oslo", latitude: 59.91, longitude: 10.75 },
  dhaka: { city: "Dhaka", latitude: 23.81, longitude: 90.41 },
};

const forecast = (temperature) => ({
  current: {
    temperature_2m: temperature,
    relative_humidity_2m: 40,
    apparent_temperature: temperature - 2,
    weather_code: 99,
  },
  daily: {
    temperature_2m_min: [temperature - 5],
    temperature_2m_max: [temperature + 5],
  },
});

function storage({ place = PLACES.oslo, minutesOld, extra = {} } = {}) {
  const entries = {
    "welcomeShown_v3.0.0": "true",
    yd_city: JSON.stringify(place.city),
    yd_lat: JSON.stringify(place.latitude),
    yd_lon: JSON.stringify(place.longitude),
    ...extra,
  };
  if (minutesOld !== undefined) {
    entries.ydd_weather_cache = JSON.stringify({
      latitude: place.latitude,
      longitude: place.longitude,
      fetchedAt: Date.now() - minutesOld * 60000,
      ...forecast(4),
    });
  }
  return entries;
}

const RANDOM_BACKGROUND = { randomBgMode: JSON.stringify("random") };

// Checks
let failed = false;
function check(what, ok, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
}

const CARD = `const text = (id) => document.getElementById(id).textContent;
  const note = document.getElementById("weather-updated");
  return [text("location"), text("current-temp"), text("weather-condition"),
    note && !note.classList.contains("hidden") ? note.textContent : ""
  ].join(" | ");`;

async function waitFor(what, probe, seconds = 30) {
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

async function cardIs(browser, expected, what, seconds = 5) {
  let shown = "";
  await waitFor(what, async () => {
    shown = await browser.run(CARD);
    return shown === expected;
  }, seconds).catch(() => {});
  check(what, shown === expected, shown);
}

// Opens the new tab page and, with real input, the full settings and then the
// palette. Returns when the page was ready and how long it took to answer each,
// timed in the page so that the driver's own delays are left out. Null: it did
// not answer within 5 seconds.
const TIMERS = `const { dataset } = document.documentElement;
  const now = () => String(performance.now());
  const page = window.wrappedJSObject || window;
  document.addEventListener("click", () => (dataset.clickAt = now()), true);
  document.addEventListener("keydown", () => (dataset.keyAt = now()), true);
  new MutationObserver(() => {
    const full = document.getElementById("full-settings-overlay");
    if (!dataset.fullAt && full && !full.classList.contains("hidden")) {
      dataset.fullAt = now();
    }
    if (!dataset.paletteAt && page.YD_CommandPalette?.isOpen) {
      dataset.paletteAt = now();
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
  });`;

async function responsiveness(browser) {
  await browser.open();
  await browser.run(TIMERS);
  const mark = (name) =>
    browser.run(`return document.documentElement.dataset.${name} || null;`);
  await waitFor("the full settings", async () => {
    if (await mark("fullAt")) return true;
    // The toolbar button shows the mini panel; its button opens the full one.
    const mini = await browser.run(
      `return document.getElementById("settings-popup")
         .classList.contains("visible");`,
    );
    await browser.click(
      mini ? "#open-full-settings-btn" : "#settings-toggle-button",
    );
    return false;
  }, 5).catch(() => {});
  const settings = await mark("fullAt")
    ? Math.round(await mark("fullAt") - await mark("clickAt"))
    : null;
  if (settings !== null) await browser.click(".fs-close-btn");
  await waitFor("the palette", async () => {
    if (await mark("paletteAt")) return true;
    await browser.paletteKey();
    return false;
  }, 5).catch(() => {});
  const palette = await mark("paletteAt")
    ? Math.round(await mark("paletteAt") - await mark("keyAt"))
    : null;
  const ready = await browser.run(
    `return Math.round(performance.getEntriesByType("navigation")[0]
       .domContentLoadedEventEnd);`,
  );
  return { ready, settings, palette };
}

// Runs in both browsers.
async function commonChecks(browser) {
  network.mode = "hang";
  await browser.setStorage(storage({ extra: RANDOM_BACKGROUND }));
  network.hosts.length = 0;
  const times = await responsiveness(browser);
  const within = (ms) => ms !== null && ms < 1000;
  check(
    "forecast and wallpaper hanging: full settings and palette within 1 s",
    within(times.ready) && within(times.settings) && within(times.palette),
    `page ready at ${times.ready} ms; full settings answered in ` +
      `${times.settings ?? "never"} ms, palette in ${times.palette ?? "never"} ms`,
  );
  if (flags.ref) return false;
  check(
    "both services had been asked",
    forecastRequests() > 0 && network.hosts.includes("picsum.photos"),
    [...new Set(network.hosts)].join(", "),
  );
  if (flags.ref) return false;
  await cardIs(
    browser,
    "Oslo | --° | Weather Unavailable | ",
    "a forecast that never answers times out",
    15,
  );

  network.mode = "fail";
  await browser.setStorage(storage({ minutesOld: 125 }));
  await browser.open();
  await cardIs(
    browser,
    "Oslo | 4° | Thunderstorm with Heavy Hail | Updated 2 h ago",
    "network failing: city, last result and its age",
  );
  await sleep(1500);
  await browser.shot("stale-note");

  await browser.setStorage(storage({ minutesOld: 25 * 60 }));
  await browser.open();
  await cardIs(
    browser,
    "Oslo | --° | Weather Unavailable | ",
    "a forecast over 24 hours old is not shown",
  );

  await browser.setStorage(storage({ minutesOld: 5 }));
  network.hosts.length = 0;
  await browser.open();
  await cardIs(
    browser,
    "Oslo | 4° | Thunderstorm with Heavy Hail | ",
    "a 5 minute old forecast is shown without a note",
  );
  await sleep(1500);
  check("and no forecast is requested", forecastRequests() === 0);

  await browser.setStorage(
    storage({
      extra: {
        yd_city: JSON.stringify("Dhaka"),
        yd_lat: "23.81",
        yd_lon: "90.41",
        ydd_weather_cache: storage({ minutesOld: 1 }).ydd_weather_cache,
      },
    }),
  );
  await browser.open();
  await cardIs(
    browser,
    "Dhaka | --° | Weather Unavailable | ",
    "another place's cached forecast is not shown",
  );
  return true;
}

// Where the note sits against the rest of the card, at each window size.
async function layoutChecks(browser) {
  await browser.setStorage(
    storage({
      minutesOld: 1200,
      place: {
        ...PLACES.oslo,
        city: "Llanfairpwllgwyngyll",
      },
      extra: { tempDisplayMode: "true" },
    }),
  );
  for (const [width, height] of [[1600, 1000], [1280, 650], [390, 844]]) {
    await browser.resize(width, height);
    await browser.open();
    await sleep(1500);
    const layout = JSON.parse(
      await browser.run(
        `const box = (id) => document.getElementById(id).getBoundingClientRect();
         const note = box("weather-updated");
         const card = box("weather-widget");
         const hit = ["weather-condition", "location", "feels-like-temp",
           "current-temp", "weather-icon", "humidity-value"].filter((id) => {
           const other = box(id);
           return note.left < other.right && other.left < note.right &&
             note.top < other.bottom && other.top < note.bottom;
         });
         const before = card.height;
         document.getElementById("weather-updated").classList.add("hidden");
         const without = box("weather-widget").height;
         document.getElementById("weather-updated").classList.remove("hidden");
         return JSON.stringify({
           hit,
           inside: note.width > 0 && note.left >= card.left &&
             note.right <= card.right && note.bottom <= card.bottom,
           moved: before - without,
         });`,
      ),
    );
    check(
      `note at ${width}x${height}: inside the card, over nothing, moves nothing`,
      layout.inside && !layout.hit.length && layout.moved === 0,
      JSON.stringify(layout),
    );
    await browser.shot(`note-${width}x${height}`);
  }
  await browser.resize(1600, 1000);
}

// Edge only: answers to requests, location changes through the real controls.
async function edgeChecks(browser) {
  network.mode = "fail";
  await layoutChecks(browser);

  await browser.setStorage(storage({ minutesOld: 20 }));
  await browser.offline(true);
  await browser.open();
  await cardIs(
    browser,
    "Oslo | 4° | Thunderstorm with Heavy Hail | Updated 20 min ago",
    "offline: city, last result and its age",
  );
  const requests = await browser.intercept();
  await browser.offline(false);
  await waitFor("the retry", () => requests.length, 5).catch(() => {});
  check("coming online asks again", requests.length === 1);
  await requests[0]?.answer(forecast(9));
  await cardIs(
    browser,
    "Oslo | 9° | Thunderstorm with Heavy Hail | ",
    "the answer replaces the old forecast and its note",
  );

  requests.length = 0;
  await browser.open();
  await sleep(1500);
  check("a new tab within 15 minutes asks nothing", requests.length === 0);

  const second = await browser.otherTab();
  await browser.run(
    `document.getElementById("settings-toggle-button").click();
     document.getElementById("open-full-settings-btn").click();`,
  );
  const search = (city) =>
    browser.run(
      `document.getElementById("fs-location-input").value = "${city}";
       document.getElementById("fs-location-input").dispatchEvent(
         new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));`,
    );
  await search("Dhaka");
  await waitFor("geocoding", () => requests.length, 5);
  await requests.shift().answer({
    results: [{ name: "Dhaka", latitude: 23.81, longitude: 90.41 }],
  });
  await cardIs(
    browser,
    "Dhaka | --° | Loading Weather... | ",
    "after a location change nothing of the old forecast is left",
  );
  await waitFor("the forecast request", () => requests.length, 5);
  check(
    "the new forecast is asked for the new coordinates",
    requests[0].url.includes("latitude=23.81&longitude=90.41"),
  );
  await requests.shift().fail();
  await cardIs(
    browser,
    "Dhaka | --° | Weather Unavailable | ",
    "if it fails the old forecast does not come back",
  );
  await second.select();
  await waitFor("the other tab's request", () => requests.length, 5);
  await requests.shift().answer(forecast(31));
  await cardIs(
    second,
    "Dhaka | 31° | Thunderstorm with Heavy Hail | ",
    "the other tab follows the change when selected",
  );

  requests.length = 0;
  await browser.open();
  await browser.run(
    `document.getElementById("settings-toggle-button").click();
     document.getElementById("open-full-settings-btn")?.click();`,
  );
  await waitFor(
    "the full settings",
    () => browser.run(`return !document.getElementById("full-settings-overlay")
      .classList.contains("hidden");`),
    5,
  ).catch(() => {});
  const started = Date.now();
  await search("Paris");
  await waitFor(
    "the failure message",
    () => browser.run(`return /Could not look up/.test(
      document.querySelector(".ydd-custom-modal-overlay")?.textContent || "");`),
    15,
  ).catch(() => {});
  const seconds = (Date.now() - started) / 1000;
  check(
    "a geocoding request that never answers gives up and frees the field",
    seconds >= 9 && seconds < 14 &&
      await browser.run(
        `return !document.getElementById("fs-location-input").disabled;`,
      ),
    `after ${seconds.toFixed(1)} s`,
  );
}

async function buildExtension(directory, manifestName) {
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
  const manifest = JSON.parse(
    await readFile(join(directory, manifestName), "utf8"),
  );
  if (flags.consent !== "off") await allowAll(directory, manifest);
  return manifest;
}

// Edge, over the DevTools protocol.
async function edge(executable, work, proxyPort) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await buildExtension(extension, "manifest.json");
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
    .export({ type: "spki", format: "der" });
  manifest.key = der.toString("base64");
  const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));

  const child = spawn(executable, [
    "--headless=new",
    `--user-data-dir=${profile}`,
    `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`,
    `--proxy-server=127.0.0.1:${proxyPort}`,
    "--remote-debugging-port=0",
    "--window-size=1600,1000",
    "--no-first-run",
    "--no-default-browser-check",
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
  const listeners = [];
  const errors = [];
  let lastId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) {
      listeners.forEach((listener) => listener(message));
      if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception?.description);
      }
      return;
    }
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

  async function page() {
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
    const run = async (body) => {
      const reply = await own("Runtime.evaluate", {
        expression: `(() => { ${body} })()`,
        returnByValue: true,
      });
      if (reply.exceptionDetails) {
        throw new Error(reply.exceptionDetails.exception?.description);
      }
      return reply.result.value;
    };
    const go = async (file) => {
      await own("Page.navigate", {
        url: `chrome-extension://${id}/${file}`,
      });
      await waitFor(file, () =>
        run(`return location.pathname === "/${file}" &&
          document.readyState !== "loading";`));
    };
    const key = async (type) =>
      own("Input.dispatchKeyEvent", {
        type,
        key: "k",
        code: "KeyK",
        windowsVirtualKeyCode: 75,
        modifiers: 2,
      });
    return {
      run,
      select: () => send("Target.activateTarget", { targetId }),
      open: () => go("index.html"),
      // Written from a page of the extension that runs none of YDD.
      async setStorage(entries) {
        await go("privacy-policy.html");
        await run(
          `localStorage.clear();
           for (const [key, value] of ${JSON.stringify(Object.entries(entries))}) {
             localStorage.setItem(key, value);
           }`,
        );
      },
      async paletteKey() {
        await key("rawKeyDown");
        await key("keyUp");
      },
      async click(selector) {
        const point = await run(
          `const box = document.querySelector("${selector}").getBoundingClientRect();
           return { x: box.x + box.width / 2, y: box.y + box.height / 2 };`,
        );
        for (const type of ["mousePressed", "mouseReleased"]) {
          await own("Input.dispatchMouseEvent", {
            type,
            ...point,
            button: "left",
            clickCount: 1,
          });
        }
      },
      resize: (width, height) =>
        own("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        }),
      offline: (offline) =>
        own("Network.emulateNetworkConditions", {
          offline,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        }),
      // Holds every Open-Meteo request of this context until it is answered.
      async intercept() {
        const requests = [];
        const hold = (session) =>
          send(
            "Fetch.enable",
            { patterns: [{ urlPattern: "https://*.open-meteo.com/*" }] },
            session,
          );
        listeners.push(({ method, params, sessionId: from }) => {
          if (method !== "Fetch.requestPaused") return;
          const { requestId, request } = params;
          requests.push({
            url: request.url,
            answer: (body) =>
              send("Fetch.fulfillRequest", {
                requestId,
                responseCode: 200,
                responseHeaders: [
                  { name: "Access-Control-Allow-Origin", value: "*" },
                  { name: "Content-Type", value: "application/json" },
                ],
                body: Buffer.from(JSON.stringify(body)).toString("base64"),
              }, from),
            fail: () =>
              send("Fetch.failRequest", {
                requestId,
                errorReason: "Failed",
              }, from),
          });
        });
        await hold(sessionId);
        requests.hold = hold;
        this.requests = requests;
        return requests;
      },
      sessionId,
    };
  }

  const first = await page();
  const intercept = first.intercept.bind(first);
  let requests = null;
  return {
    ...first,
    version,
    errors,
    async intercept() {
      requests = await intercept();
      return requests;
    },
    async otherTab() {
      const other = await page();
      await requests.hold(other.sessionId);
      await other.open();
      await sleep(1000);
      await first.select();
      return other;
    },
    async shot(name) {
      if (!flags.shots) return;
      const { data } = await send(
        "Page.captureScreenshot",
        {},
        first.sessionId,
      );
      await writeFile(join(flags.shots, `edge-${name}.png`), data, "base64");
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
async function firefox(executable, work, proxyPort) {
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
    "network.proxy.type": 1,
    "network.proxy.http": "127.0.0.1",
    "network.proxy.http_port": proxyPort,
    "network.proxy.ssl": "127.0.0.1",
    "network.proxy.ssl_port": proxyPort,
    "network.proxy.failover_direct": false,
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
  const child = spawn(executable, [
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
  const session = await send("WebDriver:NewSession");
  await send("Addon:Install", { path: extension, temporary: true });

  const run = async (body) =>
    (await send("WebDriver:ExecuteScript", { script: body, args: [] })).value;
  // A new tab each time, the only one with a page of YDD.
  const go = async (file) => {
    await send("Marionette:SetContext", { value: "chrome" });
    const handle = await run(
      `const win = Services.wm.getMostRecentWindow("navigator:browser");
       const { gBrowser } = win;
       const old = [...gBrowser.tabs].slice(1);
       const tab = gBrowser.addTab(${JSON.stringify(base + file)}, {
         triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
       });
       gBrowser.selectedTab = tab;
       old.forEach((item) => gBrowser.removeTab(item));
       return ChromeUtils.importESModule(
         "chrome://remote/content/shared/NavigableManager.sys.mjs",
       ).NavigableManager.getIdForBrowser(tab.linkedBrowser);`,
    );
    await send("Marionette:SetContext", { value: "content" });
    await send("WebDriver:SwitchToWindow", { handle, focus: true });
    await waitFor(file, () =>
      run(`return location.pathname === "/${file}" &&
        document.readyState !== "loading";`));
  };
  return {
    version: `Firefox ${session.capabilities.browserVersion}`,
    run,
    open: () => go("index.html"),
    async setStorage(entries) {
      await go("privacy-policy.html");
      await run(
        `const storage = window.localStorage;
         storage.clear();
         for (const [key, value] of ${JSON.stringify(Object.entries(entries))}) {
           storage.setItem(key, value);
         }`,
      );
    },
    async paletteKey() {
      const CONTROL = "\uE009";
      await send("WebDriver:PerformActions", {
        actions: [{
          type: "key",
          id: "keyboard",
          actions: [
            { type: "keyDown", value: CONTROL },
            { type: "keyDown", value: "k" },
            { type: "keyUp", value: "k" },
            { type: "keyUp", value: CONTROL },
          ],
        }],
      });
    },
    async click(selector) {
      const reply = await send("WebDriver:FindElement", {
        using: "css selector",
        value: selector,
      });
      await send("WebDriver:ElementClick", {
        id: Object.values(reply.value)[0],
      });
    },
    async shot(name) {
      if (!flags.shots) return;
      const reply = await send("WebDriver:TakeScreenshot", { full: false });
      await writeFile(
        join(flags.shots, `firefox-${name}.png`),
        reply.value,
        "base64",
      );
    },
    async quit() {
      await send("Marionette:Quit").catch(() => {});
      socket.destroy();
      await sleep(1500);
    },
    child,
  };
}

const BROWSERS = {
  edge: {
    path: process.env.EDGE_PATH ||
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    start: edge,
    extra: edgeChecks,
  },
  firefox: {
    path: process.env.FIREFOX_PATH ||
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    start: firefox,
  },
};

const proxy = await startProxy();
for (const name of wanted.length ? wanted : Object.keys(BROWSERS)) {
  const config = BROWSERS[name];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${name}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-startup-"));
  let browser = null;
  try {
    browser = await config.start(config.path, work, proxy.address().port);
    console.log(
      `\n${browser.version}: ${flags.ref || "working copy"}`,
    );
    if (await commonChecks(browser)) await config.extra?.(browser);
    if (browser.errors) {
      check(
        "no uncaught exception on any page",
        !browser.errors.length,
        browser.errors.join("; ").slice(0, 500),
      );
    }
  } catch (error) {
    console.log(`  NOT VERIFIED: ${error.message}`);
    failed = true;
  } finally {
    await browser?.quit();
    // Only the process tree this script started.
    if (browser?.child.exitCode === null) {
      spawnSync("taskkill", ["/pid", String(browser.child.pid), "/t", "/f"]);
    }
    network.held.forEach((socket) => socket.destroy());
    network.held.clear();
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
proxy.close();
proxy.closeAllConnections();
process.exitCode = failed ? 1 : 0;
// [tests/run-startup.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
