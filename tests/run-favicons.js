// Which icon requests headless Edge and Firefox really make, that a Link
// Direction change makes none, and which addresses search asks for. A local
// proxy gets every request, loopback and local names included, answers it
// itself and logs it; nothing reaches the network. Throwaway profiles only.
//
//   node tests/run-favicons.js [edge] [firefox]
//   options: --ref=<commit>   an older build, as a control
//            --only=links     the Link Direction checks only
//            --only=search    Open, every way of searching and voice search
//            --shots=<directory>
//            --log=<directory>   the request log of each browser
//            --live   no proxy: the real Google service and two public names
//
// Set EDGE_PATH or FIREFOX_PATH if a browser is installed elsewhere. The proxy
// needs openssl (Git for Windows has it) for a throwaway certificate; set
// OPENSSL_PATH if it is elsewhere.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { crc32, deflateSync } from "node:zlib";
import { BROWSERS, otherTab, sleep, waitFor } from "./helpers/browsers.js";
import { search, stubVoice } from "./search-checks.js";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) => {
    const [name, value = true] = arg.slice(2).split("=");
    return [name, value];
  }),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));

// ---- Images ----------------------------------------------------------------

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

const UPLOADED = `data:image/png;base64,${
  png(64, [200, 60, 60]).toString("base64")
}`;

// ---- The network -----------------------------------------------------------

// Hosts Google "has an icon for", and sites with a favicon.ico of a given size.
// Everything else gets Google's answer for an unknown host (404 with a 16px
// image) and no favicon.ico.
const GOOGLE_KNOWS = new Set([
  "known.test",
  "app-public.test",
  "ai-public.test",
  "social-public.test",
  "search-public.test",
  "top-public.test",
]);
const SITE_ICONS = {
  "noicon.test": 32,
  "small-ico.test": 16,
  "port.test": 32,
  "plain.test": 32,
};

// `feed` is the headlines the news publisher serves, sent after `delay`.
const network = { offline: false, log: [], feed: null, delay: 0 };

const slug = (title) => title.toLowerCase().replaceAll(" ", "-");

const rss = (titles) =>
  `<?xml version="1.0"?><rss version="2.0"
     xmlns:media="http://search.yahoo.com/mrss/"><channel><title>News</title>
     ${
    titles.map((title, index) =>
      `<item><title>${title}</title>
       <link>https://www.bbc.com/news/${slug(title)}</link>
       <pubDate>${new Date(network.feedTime - index * 60000).toUTCString()}
       </pubDate>
       <media:thumbnail url="https://images.test/${slug(title)}.png"/></item>`
    ).join("")
  }</channel></rss>`;

function answer(request, response) {
  const secure = request.socket.encrypted;
  const url = secure
    ? new URL(request.url, `https://${request.headers.host}`)
    : new URL(request.url);
  network.log.push({
    url: url.href,
    host: url.hostname,
    referer: request.headers.referer || null,
    cookie: request.headers.cookie || null,
  });
  if (network.offline) return request.socket.destroy();
  const send = (status, type, body) => {
    response.writeHead(status, {
      "Content-Type": type,
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    response.end(body);
  };
  if (url.hostname === "images.test") {
    return send(200, "image/png", png(8, [200, 120, 40]));
  }
  if (url.hostname === "feeds.bbci.co.uk" && network.feed) {
    const titles = network.feed;
    return setTimeout(
      () => send(200, "application/rss+xml", Buffer.from(rss(titles))),
      network.delay,
    );
  }
  if (url.hostname === "www.google.com" && url.pathname === "/s2/favicons") {
    return GOOGLE_KNOWS.has(url.searchParams.get("domain"))
      ? send(200, "image/png", png(64, [40, 100, 220]))
      : send(404, "image/png", png(16, [128, 128, 128]));
  }
  const size = url.pathname === "/favicon.ico" && SITE_ICONS[url.hostname];
  if (size) return send(200, "image/x-icon", png(size, [40, 160, 80]));
  send(404, "text/html", Buffer.from("<p>Not found</p>"));
}

async function startProxy(work) {
  const openssl = process.env.OPENSSL_PATH ||
    ["C:\\Program Files\\Git\\usr\\bin\\openssl.exe"].find(existsSync) ||
    "openssl";
  const key = join(work, "key.pem");
  const cert = join(work, "cert.pem");
  execFileSync(openssl, [
    ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=favicon-test"
      .split(" "),
    "-keyout",
    key,
    "-out",
    cert,
  ], { stdio: "ignore" });
  const tlsOptions = {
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
    // A connection alone already tells the other side, so it is logged too.
    network.log.push({
      connect: true,
      url: `connect:${request.url}`,
      host: new URL(`https://${request.url}`).hostname,
    });
    if (network.offline) return socket.destroy();
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.unshift(head);
    const secure = new TLSSocket(socket, tlsOptions);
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

// ---- Stored data -----------------------------------------------------------

const saved = (host) =>
  `https://www.google.com/s2/favicons?sz=64&domain=${host}`;

// Every one also has a Google address saved, as an older build left it.
const LOCAL = [
  "localhost:3000",
  "127.0.0.1",
  "192.168.1.1",
  "[::1]",
  "nas",
  "printer.local",
  "app.localhost",
  "router.lan",
  "media.home",
  "pi.home.arpa",
  "svc.internal",
  "wiki.intranet",
  "mail.corp",
].map((address) => {
  const url = `http://${address}/`;
  const host = new URL(url).hostname;
  return { name: host, url, icon: saved(host) };
});

const UNSUPPORTED = [
  "http://user:secret@creds.test/",
  "ftp://ftp-only.test/",
  "chrome://bookmarks/",
  "file:///C:/notes.html",
  "javascript:alert(1)",
].map((url, index) => ({
  name: `Unsupported ${index + 1}`,
  url,
  icon: saved(["creds.test", "ftp-only.test"][index] || "unsupported.test"),
}));

// name, address, and what the bar should show.
const PUBLIC = [
  ["Known", "https://known.test/private/path?q=secret", "google"],
  ["Site icon", "https://noicon.test/", "ico"],
  ["Small icon", "https://small-ico.test/", "ico"],
  ["Port", "https://port.test:8443/a", "ico"],
  ["Nothing", "https://nothing.test/", "letter"],
  ["Plain http", "http://plain.test/", "ico"],
];

const SHORTCUTS = [
  ...PUBLIC.map(([name, url]) => ({
    name,
    url,
    icon: saved(new URL(url).hostname),
  })),
  { name: "Own public", url: "https://own.test/", customIcon: UPLOADED },
  { name: "Own local", url: "http://own.lan/", customIcon: UPLOADED },
  // A public address whose saved icon names a local host.
  { name: "Stale", url: "https://known.test/b", icon: saved("stale.lan") },
  ...LOCAL,
  ...UNSUPPORTED,
];

const items = (prefix, name) => [
  {
    id: `${prefix}local`,
    name: `${name} lan`,
    url: `http://${name}-local.lan/?q=`,
    icon: saved(`${name}-local.lan`),
  },
  {
    id: `${prefix}public`,
    name: `${name} web`,
    url: `https://${name}-public.test/?q=`,
    icon: saved(`${name}-public.test`),
  },
  {
    id: `${prefix}own`,
    name: `${name} own`,
    url: `http://${name}-own.lan/?q=`,
    icon: UPLOADED,
  },
];
const APPS = items("custom-app-", "app");
const AI = items("custom-ai-", "ai");
const SOCIAL = items("custom-social-", "social");
const ENGINES = items("custom-search-", "search").map((engine) => ({
  ...engine,
  queryParams: ["q"],
  queryParam: "q",
}));

const STORAGE = {
  "welcomeShown_v3.0.0": "true",
  userShortcuts: JSON.stringify(SHORTCUTS),
  customApps: JSON.stringify(APPS),
  customAiTools: JSON.stringify(AI),
  customSocialLinks: JSON.stringify(SOCIAL),
  customSearchEngines: JSON.stringify(ENGINES),
  searchProvider: JSON.stringify({ id: ENGINES[0].id, type: "engines" }),
  searchHistory: JSON.stringify(
    ENGINES.map((engine, index) => ({
      query: `query ${index}`,
      engineId: engine.id,
      timestamp: Date.now() - index * 1000,
    })),
  ),
};

const TOP_SITES = [
  { title: "Top router", url: "http://192.168.0.254/" },
  { title: "Top dev", url: "http://localhost:5173/" },
  { title: "Top name", url: "http://fileserver/" },
  {
    title: "Top web",
    url: "https://top-public.test/",
    // Firefox hands over its own icon with includeFavicon.
    favicon: `data:image/png;base64,${
      png(32, [10, 150, 90]).toString("base64")
    }`,
  },
];

// Most Visited needs real browsing history, so the copy under test answers the
// API itself. Edge has no Most Visited in YDD.
async function stubTopSites(directory) {
  await writeFile(
    join(directory, "top-sites-stub.js"),
    `if (globalThis.browser && localStorage.getItem("test_top_sites")) {
       Object.defineProperty(globalThis.browser, "topSites", {
         value: { get: async () => ${JSON.stringify(TOP_SITES)} },
         configurable: true,
       });
     }`,
  );
  const path = join(directory, "index.html");
  const html = await readFile(path, "utf8");
  const marker = html.indexOf('<script type="module"');
  if (marker < 0) throw new Error("No module script in index.html.");
  await writeFile(
    path,
    html.slice(0, marker) + '<script src="top-sites-stub.js"></script>\n' +
      html.slice(marker),
  );
}

// ---- Reading the page ------------------------------------------------------

// Runs in the page: what each item of a list shows.
const SHOWN = `const shown = (selector, nameOf) =>
  [...document.querySelectorAll(selector)].map((item) => {
    const img = item.querySelector("img");
    const letter = item.querySelector(
      ".ydd-letter-icon, .shortcut-fallback-text, " +
      ".ydd-tool-icon-preview span");
    // Its own style: an item of a closed popup is still an item.
    const visible = img && img.style.display !== "none" &&
      img.style.visibility !== "hidden";
    const box = letter?.getBoundingClientRect();
    return {
      name: nameOf(item),
      letter: letter ? letter.textContent : null,
      src: visible ? img.getAttribute("src") : null,
      size: letter
        ? [Math.round(box.width), Math.round(box.height)]
        : img && [Math.round(img.getBoundingClientRect().width),
          Math.round(img.getBoundingClientRect().height)],
      broken: visible && (!img.complete || !img.naturalWidth),
    };
  });`;

const list = async (browser, selector, nameOf) =>
  JSON.parse(
    await browser.run(
      `${SHOWN} return JSON.stringify(shown(${JSON.stringify(selector)},
         (item) => ${nameOf}));`,
    ),
  );

const bar = (browser) =>
  list(
    browser,
    "#shortcuts-container .shortcut-item",
    `item.querySelector(".shortcut-label").textContent`,
  );

// Until every shortcut has an accepted image or its letter.
async function barSettled(browser) {
  await waitFor("the shortcut icons", async () => {
    const shown = await bar(browser);
    return shown.length &&
      shown.every((item) => item.letter || (item.src && !item.broken));
  }, 30).catch(() => {});
  await sleep(1500);
  return bar(browser);
}

const kind = (item) => {
  if (!item) return "missing";
  if (item.letter) return "letter";
  if (!item.src) return "nothing";
  if (item.src.startsWith("data:")) return "uploaded";
  if (item.src.startsWith("https://www.google.com/s2/")) return "google";
  if (item.src.endsWith("/favicon.ico")) return "ico";
  return "packaged";
};

// ---- Checks ----------------------------------------------------------------

let failed = false;
function check(what, ok, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
}

async function setStorage(browser, entries) {
  await browser.go("privacy-policy.html");
  await browser.run(
    `window.localStorage.clear();
     for (const [key, value] of ${JSON.stringify(Object.entries(entries))}) {
       window.localStorage.setItem(key, value);
     }`,
  );
}

const PAGE = "const page = window.wrappedJSObject || window;";

// Opens every place a saved item's icon is shown.
async function openEverything(browser, name) {
  const step = async (label, body, wait = 900) => {
    await browser.run(`${PAGE} ${body}`);
    await sleep(wait);
    if (flags.shots) {
      await browser.shot(join(flags.shots, `${name}-${label}.png`));
    }
  };
  const icons = async (selector) => list(browser, selector, "item.textContent");
  const seen = {};

  await step(
    "apps",
    `page.YD_Apps.toggle();
     document.querySelector('#apps-grid [data-app-id="custom-app-own"]')
       ?.scrollIntoView({ block: "end" });`,
  );
  seen.apps = await icons("#apps-grid .app-item");
  await step(
    "app-edit",
    `page.YD_Apps.setEditMode(true);
     page.YD_Apps.openAppModal(page.YD_Apps.getAppById("custom-app-local"));`,
  );
  seen.appEdit = await icons(".ydd-tool-icon-picker");
  await step("closed", `page.YD_Apps.close();`, 500);

  const aiButton = `document.getElementById("ai-tools-toggle-button").click();`;
  await step(
    "ai",
    `${aiButton}
     document.querySelector("#ai-tools-list .custom-tool-item:last-child")
       ?.scrollIntoView({ block: "end" });`,
  );
  seen.ai = await icons("#ai-tools-popup .ai-tool-item.custom-tool-item");
  await step("ai-closed", aiButton, 500);

  await step(
    "search-list",
    `document.getElementById("search-provider-button").click();`,
  );
  seen.dropdown = await icons(".custom-search-provider-item");
  seen.searchBox = await icons("#search-provider-button");
  await step(
    "search-edit",
    `document.getElementById("search-provider-button").click();
     page.YD_Search.openCustomSearchEngineModal(
       page.YD_Search.getProvider("custom-search-local", "engines"));`,
  );
  seen.searchEdit = await icons(".ydd-tool-icon-picker");
  await step(
    "search-edit-closed",
    `page.YD_Search.customSearchModal?.close(true);`,
    300,
  );
  await step(
    "history-quick",
    `document.getElementById("search-input").focus();
     page.YD_Search.renderSuggestionsForCurrentInput();`,
  );
  seen.quick = await icons("#sh-quick-dropdown li[data-suggestion-index]");
  await step(
    "history",
    `document.getElementById("search-input").blur();
     page.YD_Search.buildHistoryModal();`,
  );
  seen.history = await icons(".sh-row");
  await step("history-closed", `page.YD_Search.closeHistoryModal();`, 500);

  await step(
    "settings",
    `document.getElementById("settings-toggle-button").click();
     document.getElementById("open-full-settings-btn").click();`,
  );
  await browser.run(
    `const panel = document.querySelector(".fs-shortcuts-list")
       ?.closest("[role=tabpanel]");
     if (panel) {
       document.querySelector('[aria-controls="' + panel.id + '"]')?.click();
     }`,
  );
  await sleep(1500);
  await browser.run(
    `[...document.querySelectorAll(".shortcut-editor-item .name-input")]
       .find((input) => input.value === "Nothing")
       ?.scrollIntoView({ block: "start" });`,
  );
  await sleep(500);
  if (flags.shots) {
    await browser.shot(join(flags.shots, `${name}-settings.png`));
  }
  seen.editor = await list(
    browser,
    ".shortcut-editor-item",
    `item.querySelector(".name-input").value`,
  );
  return seen;
}

const localHosts = new Set([
  ...LOCAL.map((item) => new URL(item.url).hostname),
  ...TOP_SITES.slice(0, 3).map((site) => new URL(site.url).hostname),
  "own.lan",
  "stale.lan",
  "app-local.lan",
  "app-own.lan",
  "ai-local.lan",
  "ai-own.lan",
  "social-local.lan",
  "social-own.lan",
  "search-local.lan",
  "search-own.lan",
]);
const unsupportedHosts = new Set([
  "creds.test",
  "ftp-only.test",
  "unsupported.test",
  "bookmarks",
]);

const googleDomains = (log) =>
  log.flatMap((entry) => {
    const url = !entry.connect && new URL(entry.url);
    return url && url.pathname === "/s2/favicons"
      ? [url.searchParams.get("domain")]
      : [];
  });

// Requests that are about an icon or go to an address of this run; the rest is
// the browser's own background traffic.
const relevant = (log) =>
  log.filter((entry) =>
    !entry.connect && (
      entry.url.includes("/s2/favicons") || entry.host.endsWith(".test") ||
      localHosts.has(entry.host)
    )
  );

async function proxied(browser, name) {
  await setStorage(browser, STORAGE);
  network.log.length = 0;
  await browser.go("index.html");
  const shown = await barSettled(browser);
  const by = (names) =>
    names.map((label) => kind(shown.find((item) => item.name === label)));
  const seen = await openEverything(browser, name);
  await sleep(1000);
  const log = [...network.log];
  if (flags.log) {
    await writeFile(
      join(flags.log, `${name}-requests.json`),
      JSON.stringify(relevant(log), null, 1),
    );
  }

  const toLocal = log.filter((entry) => localHosts.has(entry.host));
  const aboutLocal = googleDomains(log).filter((host) => localHosts.has(host));
  check(
    "no request or connection to a local address",
    !toLocal.length,
    [...new Set(toLocal.map((entry) => entry.url))].join(" "),
  );
  check(
    "Google is not told of a local address",
    !aboutLocal.length,
    [...new Set(aboutLocal)].join(" "),
  );
  const unsupported = [
    ...log.filter((entry) => unsupportedHosts.has(entry.host))
      .map((entry) => entry.url),
    ...googleDomains(log).filter((host) => unsupportedHosts.has(host)),
  ];
  check(
    "nothing is requested for unsupported links",
    !unsupported.length,
    [...new Set(unsupported)].join(" "),
  );

  const paths = (host) => [
    ...new Set(
      relevant(log).flatMap((entry) => {
        const url = new URL(entry.url);
        if (url.pathname === "/s2/favicons") {
          return url.searchParams.get("domain") === host ? ["google"] : [];
        }
        return url.hostname === host ? [url.pathname] : [];
      }),
    ),
  ];
  const expected = {
    "known.test": ["google"],
    "noicon.test": ["google", "/favicon.ico"],
    "small-ico.test": ["google", "/favicon.ico"],
    "port.test": ["google", "/favicon.ico"],
    "nothing.test": ["google", "/favicon.ico"],
    "own.test": [],
    "app-public.test": ["google"],
    "ai-public.test": ["google"],
    "social-public.test": ["google"],
    "search-public.test": ["google"],
  };
  for (const [host, wantedPaths] of Object.entries(expected)) {
    check(
      `${host}: ${wantedPaths.join(", then ") || "no request"}`,
      JSON.stringify(paths(host)) === JSON.stringify(wantedPaths),
      paths(host).join(", "),
    );
  }
  check(
    "the port is kept for favicon.ico, and Google gets the host name only",
    log.some((entry) => entry.url === "https://port.test:8443/favicon.ico") &&
      googleDomains(log).includes("port.test") &&
      !log.some((entry) => /secret|private/.test(entry.url)),
  );
  // Browsers may upgrade this one; which way is worth knowing.
  console.log(
    "  NOTE an http site's favicon.ico was requested as " +
      [
        ...new Set(
          log.filter((entry) => entry.host === "plain.test")
            .map((entry) => entry.url),
        ),
      ].join(" "),
  );
  const referred = relevant(log).filter((entry) => entry.referer);
  check(
    "no icon request carries a referrer",
    !referred.length,
    referred.map((entry) => entry.referer).join(" "),
  );

  check(
    "bar: public shortcuts show Google, favicon.ico or a letter",
    by(PUBLIC.map(([label]) => label)).join() ===
      PUBLIC.map(([, , want]) => want).join(),
    by(PUBLIC.map(([label]) => label)).join(),
  );
  const own = by(["Own public", "Own local", "Stale"]).join();
  check("bar: uploaded icons shown", own === "uploaded,uploaded,google", own);
  check(
    "bar: every local shortcut shows a letter",
    by(LOCAL.map((item) => item.name)).every((value) => value === "letter"),
  );
  check(
    "bar: unsupported links keep YDD's own icon",
    by(UNSUPPORTED.map((item) => item.name))
      .every((value) => value === "packaged"),
  );
  check(
    "settings editor shows the same as the bar",
    shown.length === seen.editor.length &&
      shown.every((item, index) => kind(item) === kind(seen.editor[index])),
    `${seen.editor.length} rows`,
  );
  const sizes = (entries, wantedKind) => [
    ...new Set(
      entries.filter((item) => kind(item) === wantedKind)
        .map((item) => String(item.size)),
    ),
  ].join(" ");
  check(
    "editor: a letter takes the same box as an icon",
    sizes(seen.editor, "letter") === sizes(seen.editor, "google"),
    `${sizes(seen.editor, "letter")} against ${sizes(seen.editor, "google")}`,
  );

  // Custom items: local with a saved Google address, public, uploaded.
  const three = (entries, pattern) =>
    ["lan", "web", "own"].map((suffix) =>
      kind(
        entries.find((item) => item.name.includes(`${pattern} ${suffix}`)),
      )
    ).join();
  for (const [place, entries, pattern] of [
    ["apps grid", seen.apps, "app"],
    ["AI tools", seen.ai, "ai"],
    ["social links", seen.ai, "social"],
    ["search engine list", seen.dropdown, "search"],
  ]) {
    const value = three(entries, pattern);
    check(
      `${place}: letter, Google icon, uploaded icon`,
      value === "letter,google,uploaded",
      value,
    );
  }
  for (const [place, entries] of [
    ["search box", seen.searchBox],
    ["app edit dialog", seen.appEdit],
    ["search engine edit dialog", seen.searchEdit],
  ]) {
    const value = entries.map(kind).join();
    check(`${place}: a letter for the local item`, value === "letter", value);
  }
  // The quick list shows one recent search in windows under 900px high.
  const quick = seen.quick.map(kind).join();
  check(
    "quick history: a letter for the local engine",
    quick === "letter" || quick === "letter,google",
    quick,
  );
  const full = seen.history.map(kind).join();
  check(
    "full history: letter, Google icon, uploaded icon",
    full === "letter,google,uploaded",
    full,
  );

  const stored = JSON.parse(
    await browser.run(
      `const out = {};
       for (const key of ${JSON.stringify(Object.keys(STORAGE))}) {
         out[key] = window.localStorage.getItem(key);
       }
       return JSON.stringify(out);`,
    ),
  );
  const changed = [
    "userShortcuts",
    "customApps",
    "customAiTools",
    "customSocialLinks",
    "customSearchEngines",
  ].filter((key) => stored[key] !== STORAGE[key]);
  check("stored items are byte for byte as before", !changed.length, changed);

  // Offline, with names not seen before so that nothing is cached.
  network.offline = true;
  await setStorage(browser, {
    "welcomeShown_v3.0.0": "true",
    userShortcuts: JSON.stringify([
      ...["a", "b", "c", "d", "e"].map((letter) => ({
        name: `${letter} offline`,
        url: `https://offline-${letter}.test/`,
      })),
      { name: "Own", url: "https://own.test/", customIcon: UPLOADED },
    ]),
  });
  await browser.go("index.html");
  const offline = (await barSettled(browser)).map(kind).join();
  check(
    "offline: letters, and the uploaded icon",
    offline === "letter,letter,letter,letter,letter,uploaded",
    offline,
  );
  if (flags.shots) {
    await browser.shot(join(flags.shots, `${name}-offline.png`));
  }
  network.offline = false;

  // An upload over a letter, through the editor's own file input.
  await setStorage(browser, STORAGE);
  await browser.go("index.html");
  await barSettled(browser);
  await browser.run(
    `document.getElementById("settings-toggle-button").click();
     document.getElementById("open-full-settings-btn").click();`,
  );
  await sleep(1000);
  const index = SHORTCUTS.findIndex((item) => item.name === "router.lan");
  await browser.run(
    `const row = document.querySelectorAll(".shortcut-editor-item")[${index}];
     const input = row.querySelector("input[type=file]");
     const bytes = Uint8Array.from(
       atob("${UPLOADED.split(",")[1]}"), (c) => c.charCodeAt(0));
     const transfer = new window.DataTransfer();
     transfer.items.add(
       new window.File([bytes], "icon.png", { type: "image/png" }));
     input.files = transfer.files;
     input.dispatchEvent(new window.Event("change", { bubbles: true }));`,
  );
  await sleep(2000);
  const row = (await list(
    browser,
    ".shortcut-editor-item",
    `item.querySelector(".name-input").value`,
  )).find((item) => item.name === "router.lan");
  check(
    "editor: an upload replaces the letter",
    kind(row) === "uploaded" && row.letter === null,
    kind(row),
  );

  if (name === "firefox") {
    await setStorage(browser, {
      "welcomeShown_v3.0.0": "true",
      shortcutsDisplayMode: JSON.stringify("most-visited"),
      test_top_sites: "1",
    });
    network.log.length = 0;
    await browser.go("index.html");
    const top = await barSettled(browser);
    const value = top.map(kind).join();
    // A data: picture counts as "uploaded" here; it is the browser's own.
    check(
      "most visited: the browser's own icon for the public site, letters for local ones",
      value === "letter,letter,letter,uploaded",
      value,
    );
    check(
      "most visited: Google is not asked about any visited site",
      !googleDomains(network.log).some((host) =>
        TOP_SITES.some((site) => new URL(site.url).hostname === host)
      ),
      googleDomains(network.log).join(),
    );
    const local = network.log.filter((entry) => localHosts.has(entry.host));
    check(
      "most visited: no request or mention of a local site",
      !local.length &&
        !googleDomains(network.log).some((host) => localHosts.has(host)),
    );
  }
}

// ---- Link Direction --------------------------------------------------------

const LINK_KEYS = ["ai", "apps", "shortcuts", "searchOpen", "news"];
const targets = (value) =>
  Object.fromEntries(LINK_KEYS.map((key) => [key, value]));
const STORIES = ["First story", "Second story", "Third story", "Fourth story"];

// Every list that shows links, and the pictures in them.
const LISTS = {
  "shortcuts": "#shortcuts-container .shortcut-item",
  "shortcut icons": "#shortcuts-container .shortcut-item img",
  "apps": "#apps-grid .app-item",
  "app icons": "#apps-grid .app-item img",
  "AI tools": "#ai-tools-popup .ai-tool-item",
  "AI icons": "#ai-tools-popup .ai-tool-item img",
  "stories": "#news-feed-container .news-card",
  "story pictures": "#news-feed-container .news-card img",
  "Link Direction rows": "#full-settings-modal [id^='fs-link-']",
};

// Publisher news for one provider, fetched just now.
function newsStorage(titles, fetchedAt = Date.now()) {
  return {
    version: 2,
    imageParserVersion: 6,
    ageMinutes: 0,
    selectionKey: JSON.stringify({
      sourceVersion: 3,
      providers: ["bbc"],
      categories: ["top"],
    }),
    lastAttemptAt: Date.now(),
    fetchedAt,
    items: titles.map((title, index) => ({
      providerId: "bbc",
      providerName: "BBC News",
      categoryId: "top",
      title,
      url: `https://www.bbc.com/news/${slug(title)}`,
      imageUrl: `https://images.test/${slug(title)}.png`,
      publishedAt: fetchedAt - index * 60000,
    })),
    failures: [],
  };
}

async function linkDirection(browser, name) {
  network.feed = null;
  network.delay = 0;
  network.feedTime = Date.now() - 120000;
  await setStorage(browser, {
    ...STORAGE,
    userShortcuts: JSON.stringify(
      Array.from({ length: 40 }, (_, index) => ({
        name: `Site ${index}`,
        url: `https://known.test/${index}`,
      })),
    ),
    newsEnabled: "true",
    newsPermissionModelVersion: "1",
    newsProviderIds: '["bbc"]',
    newsCategoryIds: '["top"]',
    newsTotalCards: "4",
    newsRefreshIntervalMinutes: "10",
    newsCache: JSON.stringify(newsStorage(STORIES)),
    linkTargets: JSON.stringify(targets("_blank")),
    fullSettingsEverOpened: "true",
  });
  // More shortcuts than this window has room for: the bar scrolls.
  await browser.resize(900, 600);
  await browser.go("index.html");
  await barSettled(browser);

  const run = (body) => browser.run(`${PAGE} ${body}`);
  const read = async (body) => JSON.parse(await run(body));
  const click = async (selector) => {
    const [x, y] = await read(
      `const el = document.querySelector(${JSON.stringify(selector)});
       el.scrollIntoView({ block: "nearest" });
       const r = el.getBoundingClientRect();
       return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
    );
    await browser.click(x, y);
    await sleep(500);
  };
  // Opens each popup once, so that all of the lists are built.
  await run(`page.YD_Apps.toggle();`);
  await sleep(900);
  await run(`page.YD_Apps.close();`);
  await sleep(400);
  await click("#ai-tools-toggle-button");
  await click("#ai-tools-toggle-button");

  const openSettings = async () => {
    await click("#settings-toggle-button");
    if (await run(`return !document.querySelector("#full-settings-modal")
        .closest(".hidden") ? "" : "mini";`)) {
      await click("#open-full-settings-btn");
    }
    await click("#fs-tab-data-button");
    await sleep(1200);
  };
  await openSettings();

  const mark = () =>
    run(`for (const selector of ${JSON.stringify(Object.values(LISTS))}) {
       for (const el of document.querySelectorAll(selector)) {
         el.setAttribute("data-kept", "");
       }
     }`);
  // The lists that lost an element since they were marked, or are empty.
  const replaced = () =>
    read(`return JSON.stringify(Object.entries(${JSON.stringify(LISTS)})
       .flatMap(([list, selector]) => {
         const all = [...document.querySelectorAll(selector)];
         const kept = all.filter((el) => el.hasAttribute("data-kept"));
         return all.length && kept.length === all.length
           ? []
           : [list + " " + kept.length + " of " + all.length];
       }));`);
  const requested = () =>
    relevant(network.log).concat(
      network.log.filter((entry) =>
        !entry.connect && entry.host === "feeds.bbci.co.uk"
      ),
    ).map((entry) => entry.url);
  const linkTargetsShown = () =>
    read(`return JSON.stringify([...new Set([...document.querySelectorAll(
       "#shortcuts-container a.shortcut-item, a.news-card")]
       .map((link) => link.target))]);`);

  await mark();
  network.log.length = 0;
  for (const key of ["shortcuts", "news", "apps", "ai"]) {
    await click(`#fs-link-${key} label:nth-child(2)`);
  }
  await sleep(1500);
  let lost = await replaced();
  check("links: the same elements after a change here", !lost.length,
    lost.join(", "));
  check("links: no request after a change here", !requested().length,
    [...new Set(requested())].slice(0, 6).join(" "));
  check(
    "links: shortcuts and stories open where chosen",
    JSON.stringify(await linkTargetsShown()) === '["_self"]',
    JSON.stringify(await linkTargetsShown()),
  );
  const focus = await run(`return document.activeElement.id;`);
  check("links: the chosen option keeps the focus",
    focus === "fs-link-ai-_self", focus);
  if (name === "edge") {
    const opened = await read(
      `const seen = [];
       const real = window.open;
       window.open = (url, target) => seen.push(target);
       document.querySelector("#apps-grid .app-item").click();
       document.querySelector("#ai-tools-popup .ai-tool-item").click();
       window.open = real;
       return JSON.stringify(seen);`,
    );
    check("links: apps and AI tools open where chosen",
      opened.join() === "_self,_self", opened.join());
  }
  // Back to the default by its own option, which keeps the keyboard.
  await click("#fs-link-news label:nth-child(1)");
  const afterDefault = await run(
    `return document.activeElement.id + " " +
       document.querySelector("#fs-link-news-_blank").checked;`,
  );
  check("links: the default can be chosen again",
    afterDefault === "fs-link-news-_blank true", afterDefault);

  // Another tab changes it, with a shortcut focused and the bar scrolled.
  for (let n = 0; n < 3; n++) {
    await browser.key("Escape");
    await sleep(400);
  }
  const scrolled = await read(
    `const bar = document.querySelector("#shortcuts-container");
     const links = document.querySelectorAll("a.shortcut-item");
     links[links.length - 1].focus();
     bar.scrollTop = bar.scrollHeight;
     return JSON.stringify(bar.scrollTop);`,
  );
  await sleep(500);
  await mark();
  network.log.length = 0;
  await otherTab(browser, "linkTargets", targets("_blank"));
  await otherTab(browser, "linkTargets", targets("_self"));
  await sleep(1500);
  lost = await replaced();
  check("links: the same elements after another tab's change", !lost.length,
    lost.join(", "));
  check("links: no request after another tab's change", !requested().length,
    [...new Set(requested())].slice(0, 6).join(" "));
  const kept = await read(
    `const el = document.activeElement;
     return JSON.stringify({
       focused: el.classList.contains("shortcut-item") &&
         el.hasAttribute("data-kept"),
       scroll: document.querySelector("#shortcuts-container").scrollTop,
     });`,
  );
  check("links: focus and the bar's scroll are kept",
    kept.focused && scrolled > 0 && kept.scroll === scrolled,
    `${JSON.stringify(kept)} from ${scrolled}`);
  const followed = JSON.stringify(await linkTargetsShown());
  await openSettings();
  const rows = await run(
    `return [...document.querySelectorAll("[id^='fs-link-'] input:checked")]
       .map((input) => input.value).join();`,
  );
  check("links: this tab follows the other one",
    followed === '["_self"]' && rows === "_self,_self,_self,_self,_self",
    `${followed} ${rows}`);
  if (flags.shots) await browser.shot(join(flags.shots, `${name}-links.png`));
  for (let n = 0; n < 3; n++) {
    await browser.key("Escape");
    await sleep(400);
  }

  // ---- The news feed goes on updating ----
  const feed = () =>
    read(`const root = document.querySelector("#news-feed-container");
     const button = root.querySelector(".news-feed-empty-refresh");
     return JSON.stringify({
       status: root.querySelector(".news-feed-header span")?.textContent,
       message: root.querySelector(".news-feed-empty span")?.textContent ?? "",
       busy: button?.getAttribute("aria-busy"),
       focusOnButton: Boolean(button) && document.activeElement === button,
       focused: document.activeElement.getAttribute("href"),
       cards: [...root.querySelectorAll(".news-card")].map((card) =>
         card.getAttribute("aria-label").split(" \u2014 ")[0]),
       kept: root.querySelectorAll(".news-card[data-kept]").length,
     });`);
  const refresh = () =>
    run(`page.__newsFeedInstance.refresh({ reason: "manual" });`);
  const says = (value) => JSON.stringify(value);

  await otherTab(browser, "newsCache", {
    ...newsStorage([]),
    fetchedAt: 0,
  });
  await sleep(500);
  let seen = await feed();
  check("news: with no stories, the message and Refresh are shown",
    seen.message === "No saved stories yet" && seen.busy === "false" &&
      !seen.cards.length, says(seen));

  network.feed = STORIES;
  network.delay = 2500;
  await run(
    `document.querySelector(".news-feed-empty-refresh").focus();`,
  );
  await browser.key("Enter");
  await sleep(600);
  seen = await feed();
  check("news: while fetching it says so, and Refresh keeps the focus",
    seen.message === "Updating news\u2026" && seen.busy === "true" &&
      seen.focusOnButton, says(seen));
  if (flags.shots) {
    await browser.shot(join(flags.shots, `${name}-news-updating.png`));
  }
  await waitFor("the stories", async () => (await feed()).cards.length, 15);
  await sleep(800);
  seen = await feed();
  check("news: new stories appear, and the first takes the focus",
    seen.cards.join() === STORIES.join() && !seen.message &&
      seen.focused === "https://www.bbc.com/news/first-story", says(seen));

  network.delay = 0;
  await mark();
  await run(
    `document.querySelectorAll("a.news-card")[2].focus();`,
  );
  network.log.length = 0;
  await refresh();
  await sleep(2000);
  seen = await feed();
  check("news: the same stories again keep the cards and the focus",
    seen.kept === 4 &&
      seen.focused === "https://www.bbc.com/news/third-story",
    says(seen));
  const again = requested();
  check("news: and fetch the feed only, no picture",
    again.length === 1 && again[0].includes("feeds.bbci.co.uk"),
    again.join(" "));

  network.feed = ["Breaking story", ...STORIES.slice(0, 3)];
  network.feedTime = Date.now() - 120000;
  await refresh();
  await sleep(2000);
  seen = await feed();
  check("news: a new story redraws the cards, and focus stays on its story",
    seen.cards[0] === "Breaking story" && seen.kept === 0 &&
      seen.focused === "https://www.bbc.com/news/third-story", says(seen));

  const older = {
    ...newsStorage(network.feed, Date.now() - 5 * 60000),
  };
  await otherTab(browser, "newsCache", older);
  await sleep(500);
  await mark();
  await otherTab(browser, "newsCache", {
    ...older,
    fetchedAt: Date.now() - 9 * 60000,
  });
  await sleep(500);
  seen = await feed();
  check("news: the age advances without redrawing the cards",
    seen.status === "Updated 9m ago" && seen.kept === 4, says(seen));
  network.feed = null;
}

// The real Google service: it still answers an unknown host with 16px.
async function live(browser, name) {
  await setStorage(browser, {
    "welcomeShown_v3.0.0": "true",
    userShortcuts: JSON.stringify([
      { name: "Wikipedia", url: "https://www.wikipedia.org/" },
      { name: "Example", url: "https://example.org/" },
      { name: "Unknown", url: "https://no-such-site.invalid/" },
      { name: "Local", url: "http://router.lan/", icon: saved("router.lan") },
      { name: "Python", url: "https://www.python.org/" },
    ]),
  });
  await browser.go("index.html");
  const shown = await barSettled(browser);
  console.log(
    `  ${shown.map((item) => `${item.name}=${kind(item)}`).join(", ")}`,
  );
  const value = ["Wikipedia", "Unknown", "Local"]
    .map((label) => kind(shown.find((item) => item.name === label))).join();
  check(
    "live: known site from Google, unknown and local show letters",
    value === "google,letter,letter",
    value,
  );
  if (flags.shots) await browser.shot(join(flags.shots, `${name}-live.png`));
}

for (const directory of [flags.shots, flags.log]) {
  if (directory) await mkdir(directory, { recursive: true });
}
const searching = (browser, name) =>
  search(browser, name, { network, check, setStorage, shots: flags.shots });
// Each scenario has its own browser and profile: in Firefox, the first one's
// page loads give up the publisher access that the Link Direction one needs.
const scenarios = flags.live
  ? [live]
  : flags.only === "links"
  ? [linkDirection]
  : flags.only === "search"
  ? [searching]
  : [proxied, linkDirection, searching];
const runs = (wanted.length ? wanted : Object.keys(BROWSERS)).flatMap((name) =>
  scenarios.map((scenario) => [name, scenario])
);
for (const [name, scenario] of runs) {
  const config = BROWSERS[name];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${name}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-favicons-"));
  let browser = null;
  let proxy = null;
  try {
    proxy = flags.live ? null : await startProxy(work);
    browser = await config.start(config.path, work, {
      ref: flags.ref,
      proxy: proxy?.port,
      prepare: scenario === searching
        ? stubVoice
        : name === "firefox" && !flags.live
        ? stubTopSites
        : undefined,
    });
    console.log(`\n${browser.version}: ${flags.ref || "working copy"}`);
    await scenario(browser, name);
    if (browser.errors) {
      check(
        "no uncaught exception on any page",
        !browser.errors.length,
        browser.errors.join("; ").slice(0, 500),
      );
    }
  } catch (error) {
    console.log(`  NOT VERIFIED: ${error.stack}`);
    failed = true;
  } finally {
    await browser?.quit();
    // Only the process tree this script started.
    if (browser?.child.exitCode === null) {
      spawnSync("taskkill", ["/pid", String(browser.child.pid), "/t", "/f"]);
    }
    proxy?.close();
    network.offline = false;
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
process.exitCode = failed ? 1 : 0;
// [tests/run-favicons.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
