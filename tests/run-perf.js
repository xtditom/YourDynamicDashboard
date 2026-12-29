// Stage 4 measurements: how long a new tab takes to show, what an open one keeps
// doing, and what that costs the processor and graphics card. Throwaway
// profiles; a local proxy answers every request, so nothing reaches the
// network. Your own profiles are not used.
//
//   node tests/run-perf.js [edge] [firefox] <mode>
//     --work      frames, timers, page changes and requests per second
//     --usage     CPU time and GPU load, in a visible window (Windows only)
//     --startup   time until a new tab shows, with outside requests refused
//   options:
//     --ref=<commit>[,<commit>]   builds, alternated (default: working copy)
//     --only=<case>,...           see CASES and STARTUP below
//     --repeats=3  --loads=9      (startup: loads per repeat)
//     --settle=<s> --seconds=<s>  left alone before, and measured for
//     --out=<file.json>           every result, for later comparison
//     --shots=<directory>         one screenshot of each case (--work)
//
// Set EDGE_PATH or FIREFOX_PATH if a browser is installed elsewhere. The proxy
// needs openssl (Git for Windows has it); set OPENSSL_PATH if it is elsewhere.

import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import { BROWSERS, sleep, waitFor } from "./helpers/browsers.js";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) => {
    const [name, value = true] = arg.slice(2).split("=");
    return [name, value];
  }),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));
const names = wanted.length ? wanted : ["edge"];
const refs = flags.ref ? String(flags.ref).split(",") : [null];
const only = flags.only ? String(flags.only).split(",") : null;
const repeats = Number(flags.repeats || 3);

// ---- Cases -----------------------------------------------------------------

const shortcuts = (count, icons) =>
  Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    name: `Site ${i + 1}`,
    url: `https://site${i}.example.com/`,
    ...(icons && { customIcon: icons[i] }),
  }));

const RANDOM = {
  randomBgMode: "random",
  randomBgSchedule: "30s",
  randomBgScheduleBadgeDismissed: true,
  randomBgRefreshWarningDismissed: true,
};
const NEWS = {
  newsEnabled: true,
  newsPermissionModelVersion: 1,
  newsProviderIds: ["bbc"],
  newsCategoryIds: ["top"],
};
const LIGHT = { darkMode: false, normalThemeId: "default-light" };
const GRADIENT = { gradientModeActive: true, gradientThemeId: "electric-sky" };

// `hidden`: another tab is in front. `tabs`: that many dashboards are open.
// `work` cases are not part of the CPU measurement.
const CASES = {
  blank: { blank: true },
  default: {},
  light: { entries: LIGHT },
  "gradient-glass": { entries: GRADIENT },
  gradient: { entries: { ...GRADIENT, transparencyActive: false } },
  glow: { entries: { glowEffect: true } },
  analog: { entries: { clockType: "analog" } },
  "analog-reduced": {
    entries: { clockType: "analog", disableAnimations: true },
  },
  "wallpaper-blur": { wallpaper: true, entries: { bgBlurIntensity: "30" } },
  wallpaper: { wallpaper: true },
  "random-30s": { entries: RANDOM, seconds: 60 },
  "shortcuts-60": { entries: { userShortcuts: shortcuts(60) } },
  news: { entries: NEWS },
  hidden: { hidden: true },
  "tabs-5": { tabs: 5 },
  // The same with the tab hidden, for what it keeps doing.
  "hidden-analog": { entries: { clockType: "analog" }, hidden: true, work: true },
  "hidden-glow": { entries: { glowEffect: true }, hidden: true, work: true },
  "hidden-gradient": { entries: GRADIENT, hidden: true, work: true },
  "hidden-random-30s": {
    entries: RANDOM,
    hidden: true,
    seconds: 70,
    work: true,
  },
  "hidden-news": { entries: NEWS, hidden: true, work: true },
};

const COMMON = {
  "welcomeShown_v3.0.0": true,
  // Without this, stored data turns the glow on (main.js, first run only).
  glowDefaultOffMigrated: true,
};

// ---- The network -----------------------------------------------------------

function png(size, [red, green, blue]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array(size).fill([red, green, blue]).flat()),
  ]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The wallpaper the random service serves, drawn once in the browser.
let wallpaperJpeg = null;
let served = 0;
const published = Date.now();

function answer(request, response) {
  const url = new URL(
    request.url,
    request.socket.encrypted
      ? `https://${request.headers.host}`
      : undefined,
  );
  const send = (status, headers, body = Buffer.alloc(0)) => {
    response.writeHead(status, {
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      ...headers,
    });
    response.end(body);
  };
  const size = url.pathname.match(/^\/(\d+)\/(\d+)$/);
  if (url.hostname === "picsum.photos" && size) {
    return send(302, {
      Location: `https://fastly.picsum.photos/id/${++served}/${size[1]}/${
        size[2]
      }.jpg`,
    });
  }
  if (url.hostname === "fastly.picsum.photos" && wallpaperJpeg) {
    return send(200, { "Content-Type": "image/jpeg" }, wallpaperJpeg);
  }
  if (url.hostname === "feeds.bbci.co.uk") {
    const items = Array.from({ length: 8 }, (_, i) =>
      `<item><title>Headline number ${i + 1} of the measurement feed</title>
       <link>https://www.bbc.com/news/story-${i}</link>
       <pubDate>${new Date(published - i * 60000).toUTCString()}</pubDate>
       <media:thumbnail url="https://images.test/${i}.png"/></item>`).join("");
    return send(
      200,
      { "Content-Type": "application/rss+xml" },
      Buffer.from(
        `<?xml version="1.0"?><rss version="2.0"
         xmlns:media="http://search.yahoo.com/mrss/"><channel>
         <title>News</title>${items}</channel></rss>`,
      ),
    );
  }
  if (url.hostname === "images.test") {
    return send(200, { "Content-Type": "image/png" }, png(64, [200, 120, 40]));
  }
  send(404, { "Content-Type": "text/plain" });
}

async function startProxy(work) {
  const openssl = process.env.OPENSSL_PATH ||
    ["C:\\Program Files\\Git\\usr\\bin\\openssl.exe"].find(existsSync) ||
    "openssl";
  const key = join(work, "key.pem");
  const cert = join(work, "cert.pem");
  execFileSync(openssl, [
    ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=perf-test"
      .split(" "),
    "-keyout",
    key,
    "-out",
    cert,
  ], { stdio: "ignore" });
  const tls = {
    isServer: true,
    key: await readFile(key),
    cert: await readFile(cert),
  };
  const inner = createServer(answer);
  const server = createServer(answer);
  const sockets = new Set();
  server.on("connect", (request, socket, head) => {
    socket.on("error", () => {});
    sockets.add(socket);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.unshift(head);
    const secure = new TLSSocket(socket, tls);
    secure.on("error", () => {});
    inner.emit("connection", secure);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    close() {
      sockets.forEach((socket) => socket.destroy());
      server.close();
      server.closeAllConnections();
    },
  };
}

// ---- Probes, added to the throwaway copy only ------------------------------

// Counts what the page does, and from which line of YDD.
const COUNT_PROBE = `(() => {
  const source = () => {
    for (const line of (new Error().stack || "").split("\\n")) {
      const found = line.match(/(src\\/[\\w./-]+?\\.js):(\\d+)/);
      if (found) return found[1] + ":" + found[2];
    }
    return "?";
  };
  let counts, sources, started;
  const reset = () => {
    counts = { frames: 0, timers: 0, mutations: 0, fetches: 0, requests: 0 };
    sources = {};
    started = performance.now();
  };
  reset();
  const note = (kind, from) => {
    counts[kind]++;
    sources[kind + " " + from] = (sources[kind + " " + from] || 0) + 1;
  };
  for (const [name, kind] of [
    ["setTimeout", "timers"],
    ["setInterval", "timers"],
    ["requestAnimationFrame", "frames"],
  ]) {
    const original = window[name].bind(window);
    window[name] = (callback, ...rest) => {
      if (typeof callback !== "function") return original(callback, ...rest);
      const from = source();
      return original((...args) => {
        note(kind, from);
        return callback(...args);
      }, ...rest);
    };
  }
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(String(input?.url || input), location.href);
    if (url.protocol.startsWith("http")) {
      note("fetches", url.host + " " + source());
    }
    return realFetch(input, init);
  };
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.name.startsWith("http")) {
        note("requests", new URL(entry.name).host);
      }
    }
  }).observe({ type: "resource" });
  const describe = (node) => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el) return "?";
    return el.id
      ? "#" + el.id
      : el.classList?.[0]
      ? "." + el.classList[0]
      : el.localName;
  };
  new MutationObserver((records) => {
    for (const record of records) note("mutations", describe(record.target));
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  window.__yddWork = {
    reset,
    read: () => ({
      seconds: (performance.now() - started) / 1000,
      hidden: document.hidden,
      counts,
      sources,
      animations: document.getAnimations()
        .filter((animation) => animation.playState === "running")
        .map((animation) =>
          (animation.animationName || animation.transitionProperty ||
            "script") + " " + describe(animation.effect?.target) +
          (animation.effect?.pseudoElement || "")),
    }),
  };
})();`;

// Notes when the dashboard is shown, when every shortcut is in the bar and when
// an uploaded wallpaper can be painted.
const TIME_PROBE = `(() => {
  const seen = {};
  let worst = 0;
  try {
    new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
      worst = Math.max(worst, entry.duration);
    })).observe({ type: "longtask", buffered: true });
  } catch {}
  const publish = () => {
    const wantsWallpaper = localStorage.getItem("has_idb_bg") === "true";
    if (seen.sent || !seen.loaded || !seen.bar) return;
    if (wantsWallpaper && !(seen.wallpaper > 0)) return;
    seen.sent = true;
    setTimeout(() => {
      const [page] = performance.getEntriesByType("navigation");
      const paint = performance.getEntriesByName("first-contentful-paint")[0];
      document.documentElement.dataset.probe = JSON.stringify({
        dcl: page.domContentLoadedEventEnd,
        fcp: paint?.startTime,
        shown: seen.loaded,
        bar: seen.bar,
        wallpaper: seen.wallpaper,
        longTask: worst,
      });
    }, 1000);
  };
  new MutationObserver(() => {
    if (!seen.loaded && document.body?.classList.contains("loaded")) {
      seen.loaded = performance.now();
    }
    if (
      !seen.bar && document.querySelectorAll(".shortcut-item").length >=
        Number(localStorage.getItem("probeBar"))
    ) seen.bar = performance.now();
    const style = document.getElementById("ydd-idb-background");
    const url = style?.textContent.match(/url\\((blob:[^)]+)\\)/)?.[1];
    if (url && !seen.wallpaper) {
      seen.wallpaper = -1;
      const image = new Image();
      image.src = url;
      image.decode().then(() => {
        seen.wallpaper = performance.now();
        publish();
      });
    }
    publish();
  }).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class"],
  });
})();`;

const addProbe = (code) => async (directory) => {
  await writeFile(join(directory, "probe.js"), code);
  await writeFile(
    join(directory, "blank.html"),
    "<!doctype html><title>blank</title>",
  );
  const page = join(directory, "index.html");
  await writeFile(
    page,
    (await readFile(page, "utf8")).replace(
      "<head>",
      '<head><script src="probe.js"></script>',
    ),
  );
};

// ---- Browser and storage ---------------------------------------------------

async function withBrowser(name, options, work) {
  const config = BROWSERS[name];
  const directory = await mkdtemp(join(tmpdir(), "ydd-perf-"));
  let browser = null;
  try {
    browser = await config.start(config.path, directory, options);
    await work(browser, directory);
    if (browser.errors?.length) {
      console.log(`  uncaught: ${browser.errors.join("; ").slice(0, 600)}`);
      process.exitCode = 1;
    }
  } finally {
    await browser?.quit();
    // Only the process tree this script started.
    if (browser && browser.child.exitCode === null) {
      spawnSync("taskkill", ["/pid", String(browser.child.pid), "/t", "/f"]);
    }
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 500,
    }).catch((error) =>
      console.log(`Could not delete ${directory}: ${error.message}`)
    );
  }
}

async function setStorage(browser, entries, raw = {}) {
  await browser.go("privacy-policy.html");
  await browser.run(
    `window.localStorage.clear();
     for (const [key, value] of ${
      JSON.stringify(Object.entries(entries))
    }) window.localStorage.setItem(key, JSON.stringify(value));
     for (const [key, value] of ${
      JSON.stringify(Object.entries(raw))
    }) window.localStorage.setItem(key, value);
     return new Promise((resolve) => {
       const request = indexedDB.deleteDatabase("YDD_Storage");
       request.onsuccess = request.onerror = () => resolve(true);
     });`,
  );
}

// A picture with light and dark areas and grain, so that decoding it costs
// about what a photograph does.
const drawPicture = (width, height) => `
  const canvas = Object.assign(document.createElement("canvas"),
    { width: ${width}, height: ${height} });
  const g = canvas.getContext("2d");
  const fill = g.createLinearGradient(0, 0, 0, ${height});
  fill.addColorStop(0, "#f4f8ff");
  fill.addColorStop(0.45, "#8fb3d9");
  fill.addColorStop(1, "#1a2433");
  g.fillStyle = fill;
  g.fillRect(0, 0, ${width}, ${height});
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = "hsl(" + ((i * 47) % 360) + " 45% " + (20 + (i * 13) % 70) +
      "% / 0.35)";
    g.beginPath();
    g.arc((i * 7919) % ${width}, (i * 6151) % ${height},
      ${width} / 400 + (i * 31) % (${width} / 60), 0, 7);
    g.fill();
  }`;

async function storeWallpaper(browser, width, height) {
  await browser.run(
    `${drawPicture(width, height)}
     return new Promise((resolve, reject) => canvas.toBlob((blob) => {
       const request = indexedDB.open("YDD_Storage", 2);
       request.onupgradeneeded = () => request.result.createObjectStore("images");
       request.onsuccess = () => {
         const db = request.result;
         const transaction = db.transaction("images", "readwrite");
         transaction.objectStore("images").put(blob, "current_bg");
         transaction.oncomplete = () => {
           db.close();
           window.localStorage.setItem("has_idb_bg", "true");
           resolve(blob.size);
         };
         transaction.onerror = () => reject(transaction.error);
       };
     }, "image/jpeg", 0.9));`,
  );
}

const dashboardReady = (browser) =>
  waitFor("the dashboard", () =>
    browser.run(`return document.body.classList.contains("loaded") &&
      document.fonts.status === "loaded";`), 30);

async function openCase(browser, item) {
  await browser.closeOtherTabs();
  await setStorage(browser, { ...COMMON, ...item.entries });
  if (item.wallpaper) await storeWallpaper(browser, 1920, 1080);
  if (item.blank) return browser.go("blank.html");
  await browser.go("index.html");
  await dashboardReady(browser);
}

// After the first moments: the tab goes behind another, or more are opened.
async function arrange(browser, item) {
  if (item.hidden) {
    await browser.openTab("blank.html", { front: true });
    await waitFor("the tab to be hidden", () =>
      browser.run("return document.hidden;"), 10);
  }
  for (let extra = 1; extra < (item.tabs || 1); extra++) {
    await browser.openTab("index.html");
  }
}

async function makeWallpaper(browser) {
  if (wallpaperJpeg) return;
  await browser.go("privacy-policy.html");
  const data = await browser.run(
    `${drawPicture(1920, 1080)}
     return canvas.toDataURL("image/jpeg", 0.85);`,
  );
  wallpaperJpeg = Buffer.from(data.split(",")[1], "base64");
}

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value, places = 1) =>
  value === null || value === undefined ? null : Number(value.toFixed(places));
const chosen = (cases) =>
  Object.entries(cases).filter(([key]) => !only || only.includes(key));
const results = { machine: { processors: cpus().length }, runs: [] };
const save = () =>
  flags.out && writeFile(flags.out, JSON.stringify(results, null, 1));

// ---- Work done while left alone --------------------------------------------

async function measureWork(name, ref) {
  const work = await mkdtemp(join(tmpdir(), "ydd-proxy-"));
  const proxy = await startProxy(work);
  try {
    const options = { ref, proxy: proxy.port, prepare: addProbe(COUNT_PROBE) };
    await withBrowser(name, options, async (browser) => {
      console.log(`\n${browser.version}: ${ref || "working copy"}`);
      console.log(
        "case                 frames/s  timers/s  changes/s  requests  animations",
      );
      await makeWallpaper(browser);
      for (const [key, item] of chosen(CASES)) {
        if (item.blank || item.tabs) continue;
        await openCase(browser, item);
        await sleep(Number(flags.settle || 5) * 1000);
        await arrange(browser, item);
        if (item.hidden) await sleep(2000);
        await browser.run(
          "(window.wrappedJSObject || window).__yddWork.reset();",
        );
        const seconds = Number(flags.seconds || item.seconds || 25);
        await sleep(seconds * 1000);
        const seen = JSON.parse(
          await browser.run(
            `return JSON.stringify(
               (window.wrappedJSObject || window).__yddWork.read());`,
          ),
        );
        const rate = (kind) => round(seen.counts[kind] / seen.seconds);
        const animations = {};
        for (const animation of seen.animations) {
          animations[animation] = (animations[animation] || 0) + 1;
        }
        results.runs.push({
          browser: name,
          ref,
          case: key,
          hidden: seen.hidden,
          seconds: seen.seconds,
          counts: seen.counts,
          sources: seen.sources,
          animations,
        });
        console.log(
          `${key.padEnd(20)} ${String(rate("frames")).padStart(8)} ${
            String(rate("timers")).padStart(9)
          } ${String(rate("mutations")).padStart(10)} ${
            String(seen.counts.requests).padStart(9)
          }  ${Object.keys(animations).join(", ")}`,
        );
        if (flags.shots) {
          await browser.closeOtherTabs();
          await mkdir(flags.shots, { recursive: true });
          await browser.shot(join(flags.shots, `${name}-${key}.png`));
        }
        await save();
      }
    });
  } finally {
    proxy.close();
    await rm(work, { recursive: true, force: true });
  }
}

// ---- CPU and GPU -----------------------------------------------------------

const run = promisify(execFile);
const SCRIPT = fileURLToPath(
  new URL("./helpers/win-usage.ps1", import.meta.url),
);
const shell = process.env.PWSH_PATH || "pwsh";

// Holds the screen on until stopped: with it off, a browser may stop drawing
// and then seems to cost nothing.
function keepScreenOn() {
  const helper = spawn(shell, [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `$power = Add-Type -Namespace Ydd -Name Power -PassThru -MemberDefinition '
       [DllImport("kernel32.dll")]
       public static extern uint SetThreadExecutionState(uint flags);'
     # Continuous, with the system and the display required.
     [void]$power::SetThreadExecutionState([uint32]2147483651)
     while ($true) { Start-Sleep -Seconds 60 }`,
  ], { stdio: "ignore" });
  return () => helper.kill();
}

// How often the visible page is drawn, counted over one second.
const framesDrawn = (browser) =>
  browser.run(`return new Promise((resolve) => {
    let frames = 0;
    const end = performance.now() + 1000;
    const tick = () => {
      if (performance.now() >= end) return resolve(frames);
      frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => resolve(frames), 3000);
  });`);
// Fewer than this and the window was not being shown.
const LEAST_FRAMES = 20;

async function usageOf(browser, directory, seconds) {
  const { stdout } = await run(shell, [
    "-NoProfile",
    "-NonInteractive",
    "-File",
    SCRIPT,
    "-RootPid",
    String(browser.child.pid),
    "-Seconds",
    String(seconds),
  ], {
    env: { ...process.env, YDD_MATCH: directory },
    maxBuffer: 1 << 20,
  });
  return JSON.parse(stdout.trim().split("\n").at(-1));
}

async function measureUsage(name, ref, repeat) {
  const work = await mkdtemp(join(tmpdir(), "ydd-proxy-"));
  const proxy = await startProxy(work);
  try {
    const options = {
      ref,
      proxy: proxy.port,
      headed: true,
      // A covered window would otherwise stop drawing part way through.
      args: name === "edge"
        ? [
          "--disable-features=CalculateNativeWinOcclusion",
          "--window-position=0,0",
          "--window-size=1920,1080",
        ]
        : [],
      prefs: { "widget.windows.window_occlusion_tracking.enabled": false },
      prepare: addProbe(""),
    };
    await withBrowser(name, options, async (browser, directory) => {
      await browser.maximize();
      await makeWallpaper(browser);
      const [width, height, ratio] = await browser.run(
        "return [innerWidth, innerHeight, devicePixelRatio];",
      );
      console.log(
        `\n${browser.version}: ${ref || "working copy"}, repeat ${repeat}, ` +
          `page ${width}x${height} at ${ratio}`,
      );
      const cases = chosen(CASES).filter(([, item]) => !item.work);
      // A different order each time, so that a slow drift of the machine is
      // not always charged to the same case.
      const shift = ((repeat - 1) * 5) % cases.length;
      for (const [key, item] of [
        ...cases.slice(shift),
        ...cases.slice(0, shift),
      ]) {
        let used, frames = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          await openCase(browser, item);
          await arrange(browser, item);
          await sleep(Number(flags.settle || 30) * 1000);
          // A tab behind another is not drawn, so there is nothing to check.
          const before = item.hidden ? null : await framesDrawn(browser);
          used = await usageOf(browser, directory, Number(flags.seconds || 60));
          frames = item.hidden
            ? null
            : Math.min(before, await framesDrawn(browser));
          if (frames === null || frames >= LEAST_FRAMES) break;
          console.log(`  ${key}: only ${frames} frames/s, measured again`);
        }
        const row = {
          browser: name,
          ref,
          repeat,
          case: key,
          view: [width, height],
          framesDrawn: frames,
          drawn: frames === null || frames >= LEAST_FRAMES,
          cpuPercent: round(used.cpuSeconds / used.wallSeconds * 100, 2),
          gpuPercent: round(used.gpuTotal, 2),
          gpu3d: round(used.gpu["3D"] || 0, 2),
          gpu: used.gpu,
          processes: used.processes,
          systemPercent: round(used.systemPercent),
        };
        results.runs.push(row);
        console.log(
          `  ${key.padEnd(18)} cpu ${String(row.cpuPercent).padStart(7)}% ` +
            `gpu ${String(row.gpuPercent).padStart(6)}% ` +
            `(machine ${row.systemPercent}% busy)` +
            (row.drawn ? "" : "  NOT DRAWN, left out"),
        );
        await save();
      }
    });
  } finally {
    proxy.close();
    await rm(work, { recursive: true, force: true });
  }
}

// Median of the repeats, less the same browser showing a blank page.
function summariseUsage() {
  const table = [];
  const key = (row) => `${row.browser}|${row.ref || "working copy"}`;
  for (const group of new Set(results.runs.map(key))) {
    const rows = results.runs.filter((row) => key(row) === group && row.drawn);
    const of = (name, field) =>
      median(rows.filter((row) => row.case === name).map((row) => row[field]));
    const blank = {
      cpu: of("blank", "cpuPercent") || 0,
      gpu: of("blank", "gpuPercent") || 0,
    };
    console.log(
      `\n${group}: median of ${repeats}, less a blank page (cpu ${
        round(blank.cpu, 2)
      }%, gpu ${round(blank.gpu, 2)}%). CPU as a share of one processor.`,
    );
    for (const name of new Set(rows.map((row) => row.case))) {
      if (name === "blank") continue;
      const range = (field) => {
        const values = rows.filter((row) => row.case === name)
          .map((row) => row[field]);
        return `${round(Math.min(...values))}-${round(Math.max(...values))}`;
      };
      const entry = {
        group,
        case: name,
        cpu: round(of(name, "cpuPercent") - blank.cpu),
        cpuRange: range("cpuPercent"),
        gpu: round(of(name, "gpuPercent") - blank.gpu),
        gpuRange: range("gpuPercent"),
      };
      table.push(entry);
      console.log(
        `  ${name.padEnd(18)} cpu ${String(entry.cpu).padStart(6)}% (${
          entry.cpuRange
        })  gpu ${String(entry.gpu).padStart(6)}% (${entry.gpuRange})`,
      );
    }
  }
  results.summary = table;
}

// ---- Startup ---------------------------------------------------------------

const TASKS_AND_MORE = {
  todos: Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    text: `A task of ordinary length, number ${i}`,
    completed: false,
    pinned: i < 5,
  })),
  customQuotes: Array.from({ length: 100 }, (_, i) => ({
    id: `q${i}`,
    text: `Quote ${i} `.padEnd(150, "x"),
    author: "Someone",
  })),
  quoteSource: "both",
  worldClocks: [
    "Europe/London",
    "Asia/Tokyo",
    "America/New_York",
    "Asia/Kathmandu",
  ].map((timeZone, i) => ({ id: `c${i}`, label: `City ${i}`, timeZone })),
};

const STARTUP = {
  "5-shortcuts": { count: 5 },
  "60-shortcuts": { count: 60 },
  "60-icons": { count: 60, icons: true },
  "60-icons-and-more": { count: 60, icons: true, entries: TASKS_AND_MORE },
  "wallpaper-24mp": { count: 5, wallpaper: [6000, 4000] },
};

const uploadedIcons = `return Array.from({ length: 60 }, (_, n) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d");
  const data = g.createImageData(128, 128);
  for (let i = 0; i < data.data.length; i++) {
    data.data[i] = i % 4 === 3
      ? 255
      : (Math.imul(i + n * 7919, 2654435761) >>> 24);
  }
  g.putImageData(data, 0, 0);
  return canvas.toDataURL("image/webp", 0.9);
});`;

async function measureStartup(name, ref, repeat) {
  // A closed port: outside requests fail at once, so nothing depends on the
  // network.
  const options = { ref, proxy: 9, prepare: addProbe(TIME_PROBE) };
  const loads = Number(flags.loads || 9);
  await withBrowser(name, options, async (browser) => {
    await browser.go("privacy-policy.html");
    const icons = await browser.run(uploadedIcons);
    for (const [key, item] of chosen(STARTUP)) {
      await setStorage(
        browser,
        {
          ...COMMON,
          userShortcuts: shortcuts(item.count, item.icons && icons),
          ...item.entries,
        },
        { probeBar: String(item.count) },
      );
      if (item.wallpaper) await storeWallpaper(browser, ...item.wallpaper);
      const timings = [];
      for (let load = 0; load < loads; load++) {
        await browser.go("privacy-policy.html");
        await sleep(300);
        await browser.go("index.html");
        timings.push(JSON.parse(
          await waitFor("the probe", () =>
            browser.run(
              `return location.pathname === "/index.html" &&
                 document.documentElement.dataset.probe;`,
            ), 60),
        ));
      }
      results.runs.push({ browser: name, ref, repeat, case: key, timings });
      const mid = (field) =>
        round(median(timings.map((timing) => timing[field])), 0);
      console.log(
        `  ${browser.version.split("/")[0]} ${(ref || "working").padEnd(9)} #${repeat} ${
          key.padEnd(20)
        } dcl ${mid("dcl")} paint ${mid("fcp")} shown ${mid("shown")} bar ${
          mid("bar")
        }${item.wallpaper ? ` wallpaper ${mid("wallpaper")}` : ""}`,
      );
      await save();
      await browser.go("privacy-policy.html");
    }
  });
}

function summariseStartup() {
  const fields = ["dcl", "fcp", "shown", "bar", "wallpaper", "longTask"];
  const table = [];
  const groups = new Map();
  for (const row of results.runs) {
    const key = `${row.browser}|${row.case}|${row.ref || "working copy"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  console.log("\nmedian over all loads; in brackets, the lowest and highest repeat");
  for (const [key, rows] of [...groups].sort()) {
    const [browser, name, ref] = key.split("|");
    const entry = { browser, case: name, ref };
    for (const field of fields) {
      entry[field] = round(
        median(rows.flatMap((row) => row.timings.map((t) => t[field]))),
        0,
      );
    }
    const perRepeat = rows.map((row) =>
      median(row.timings.map((t) => t.shown))
    );
    entry.shownRange = [
      round(Math.min(...perRepeat), 0),
      round(Math.max(...perRepeat), 0),
    ];
    table.push(entry);
    console.log(
      `  ${browser.padEnd(8)} ${name.padEnd(20)} ${ref.padEnd(12)} dcl ${entry.dcl} paint ${entry.fcp} shown ${entry.shown} (${
        entry.shownRange.join("-")
      }) bar ${entry.bar}${
        entry.wallpaper ? ` wallpaper ${entry.wallpaper}` : ""
      }`,
    );
  }
  results.summary = table;
}

// ---- Run -------------------------------------------------------------------

if (flags.startup) {
  // Builds take turns, so that the machine's drift is shared between them.
  for (const name of names) {
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const ref of refs) await measureStartup(name, ref, repeat);
    }
  }
  summariseStartup();
} else if (flags.usage) {
  const release = keepScreenOn();
  try {
    for (const name of names) {
      for (let repeat = 1; repeat <= repeats; repeat++) {
        for (const ref of refs) await measureUsage(name, ref, repeat);
      }
    }
  } finally {
    release();
  }
  summariseUsage();
} else {
  for (const name of names) {
    for (const ref of refs) await measureWork(name, ref);
  }
}
await save();
