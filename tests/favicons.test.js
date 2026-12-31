// Which icon requests an address may cause. The fake DOM loads nothing: the
// tests fire `onload` and `onerror` themselves. run-favicons.js checks the
// requests real browsers make.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONSENTED, openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";

const google = (host) =>
  `https://www.google.com/s2/favicons?sz=64&domain=${host}`;
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const YDD_ICON = "assets/icons/icon32.png";

const LOCAL = [
  "http://localhost:3000/",
  "http://LOCALHOST./",
  "http://127.0.0.1/",
  "http://127.1/",
  "http://2130706433/",
  "http://0x7f000001/",
  "http://192.168.1.1/admin",
  "http://10.0.0.2:8080/",
  "https://8.8.8.8/",
  "http://[::1]/",
  "http://[2001:db8::1]:8080/",
  "http://[fe80::1]/",
  "http://nas/",
  "http://router./",
  "http://printer.local/",
  "http://app.localhost/",
  "http://router.lan/",
  "http://media.home/",
  "http://home.arpa/",
  "http://pi.home.arpa/",
  "http://svc.internal/",
  "http://wiki.intranet/",
  "http://mail.corp/",
  "http://A.B.Corp./",
];

const PUBLIC = [
  "https://example.com/",
  "https://example.com./",
  "http://local.example.com/",
  "https://locals.example/",
  "https://homelan.com/",
  "https://server.corporation/",
  "https://127.0.0.1.example.com/",
  "https://xn--bcher-kva.example/",
];

const UNSUPPORTED = [
  "chrome://bookmarks/",
  "file:///C:/Users/example/notes.html",
  "ftp://ftp.example.com/",
  "http://admin:secret@example.com/",
  "javascript:alert(1)",
  "data:text/html,hello",
  "about:blank",
  "example.com",
  "",
  undefined,
];

async function load(storage = {}) {
  const browser = setupBrowser({ ...CONSENTED, ...storage });
  const tab = openTab();
  return { ...browser, tab, state: await tab.state() };
}

// An <img> whose requests are answered by the test, in the order made.
function image() {
  const requested = [];
  const img = new FakeElement("img");
  Object.defineProperty(img, "src", {
    get: () => requested.at(-1),
    set: (value) => requested.push(value),
  });
  return {
    img,
    requested,
    answer(size) {
      img.naturalWidth = img.naturalHeight = size;
      img.onload();
    },
    fail: () => img.onerror(),
  };
}

const find = (element, test) =>
  test(element)
    ? [element]
    : element.children.flatMap((child) => find(child, test));
const byClass = (element, name) =>
  find(element, (el) => el.classList.contains(name));
const images = (element) => find(element, (el) => el.tagName === "IMG");

test("local addresses are recognised by name", async () => {
  const { tab } = await load();
  const { isLocalAddress, canRequestIcon } = await tab.load("validators.js");
  for (const url of LOCAL) {
    assert.equal(isLocalAddress(url), true, url);
    assert.equal(canRequestIcon(url), false, url);
  }
  for (const url of PUBLIC) {
    assert.equal(isLocalAddress(url), false, url);
    assert.equal(canRequestIcon(url), true, url);
  }
  for (const url of UNSUPPORTED) {
    assert.equal(canRequestIcon(url), false, String(url));
  }
});

test("a public shortcut: its icon, Google, then the site's favicon.ico", async () => {
  const { tab } = await load();
  const { getShortcutIconSources } = await tab.load("modules/shortcuts.js");
  const url = "https://www.example.com:8443/private/path?q=secret#part";
  const fallbacks = [
    google("www.example.com"),
    "https://www.example.com:8443/favicon.ico",
  ];
  assert.deepEqual(getShortcutIconSources({ url }), fallbacks);
  assert.deepEqual(getShortcutIconSources({ url, customIcon: PNG }), [
    PNG,
    ...fallbacks,
  ]);
  // The request follows the address, not what was saved with it.
  assert.deepEqual(
    getShortcutIconSources({ url, icon: google("nas.local") }),
    fallbacks,
  );
});

test("a local or unsupported shortcut has nothing to request", async () => {
  const { tab } = await load();
  const { getShortcutIconSources } = await tab.load("modules/shortcuts.js");
  for (const url of LOCAL) {
    const saved = { url, icon: google(new URL(url).hostname) };
    assert.deepEqual(getShortcutIconSources(saved), [], url);
    assert.deepEqual(
      getShortcutIconSources({ ...saved, customIcon: PNG }),
      [PNG],
      url,
    );
  }
  for (const url of UNSUPPORTED) {
    const saved = { url, icon: google("secret.example") };
    assert.deepEqual(getShortcutIconSources(saved), [YDD_ICON], String(url));
  }
});

test("Google's 16px answer moves on, a 16px favicon.ico is kept", async () => {
  const { tab } = await load();
  const { loadShortcutIcon } = await tab.load("modules/shortcuts.js");
  let letters = 0;
  const icon = image();
  loadShortcutIcon(icon.img, { url: "https://a.example/" }, () => letters++);
  assert.equal(icon.img.referrerPolicy, "no-referrer");
  assert.equal(icon.img.style.visibility, "hidden");
  icon.answer(16);
  assert.equal(icon.img.style.visibility, "hidden");
  icon.answer(16);
  assert.equal(icon.img.style.visibility, "");
  assert.deepEqual(icon.requested, [
    google("a.example"),
    "https://a.example/favicon.ico",
  ]);
  assert.equal(letters, 0);
});

test("a Google icon over 16px is the only request", async () => {
  const { tab } = await load();
  const { loadShortcutIcon } = await tab.load("modules/shortcuts.js");
  const icon = image();
  loadShortcutIcon(icon.img, { url: "https://a.example/" }, () => {
    assert.fail("no letter");
  });
  icon.answer(64);
  assert.equal(icon.img.style.visibility, "");
  assert.deepEqual(icon.requested, [google("a.example")]);
});

test("when nothing loads, offline included, a letter follows", async () => {
  const { tab } = await load();
  const { loadShortcutIcon } = await tab.load("modules/shortcuts.js");
  let letters = 0;
  const icon = image();
  loadShortcutIcon(icon.img, { url: "https://a.example/" }, () => letters++);
  icon.fail();
  icon.fail();
  assert.equal(icon.requested.length, 2);
  assert.equal(letters, 1);

  const local = image();
  loadShortcutIcon(local.img, { url: "http://nas/" }, () => letters++);
  assert.deepEqual(local.requested, []);
  assert.equal(letters, 2);
});

const stored = [
  {
    name: "Router",
    url: "http://192.168.1.1/",
    icon: google("192.168.1.1"),
  },
  { name: "nas", url: "http://nas/", icon: google("nas") },
  { name: "Wiki", url: "http://wiki.lan/", customIcon: PNG },
  { name: "Site", url: "https://site.example/", icon: google("site.example") },
  { name: "Files", url: "file:///C:/notes.html" },
];
const storage = { userShortcuts: JSON.stringify(stored) };
// The saved list as it was, apart from the ids every list gets.
const unchanged = (state) =>
  assert.deepEqual(
    state.get("userShortcuts").map(({ id, ...item }) => item),
    stored,
  );

function checkShortcutImages(items) {
  const sources = items.map((item) => images(item)[0].src);
  assert.deepEqual(sources, [
    undefined,
    undefined,
    PNG,
    google("site.example"),
    YDD_ICON,
  ]);
}

test("the shortcut bar requests nothing for local shortcuts", async () => {
  const context = await load(storage);
  const { Shortcuts } = await context.tab.load("modules/shortcuts.js");
  const links = new Shortcuts().container.children;
  checkShortcutImages(links);
  const letters = links.flatMap((link) =>
    byClass(link, "shortcut-fallback-text")
  );
  assert.deepEqual(letters.map((letter) => letter.textContent), ["R", "N"]);
  unchanged(context.state);
});

test("the full settings editor requests nothing for them either", async () => {
  const context = await load(storage);
  const { FullSettingsModal } = await context.tab.load(
    "modules/settingsModal.js",
  );
  const panel = Object.create(FullSettingsModal.prototype);
  panel.els = { fsShortcutList: new FakeElement("div") };
  panel._renderShortcutEditor();
  const rows = panel.els.fsShortcutList.children;
  checkShortcutImages(rows);
  const letters = rows.flatMap((row) => byClass(row, "ydd-letter-icon"));
  assert.deepEqual(letters.map((letter) => letter.textContent), ["R", "N"]);
  unchanged(context.state);
});

test("most visited local sites cause no request", async () => {
  const context = await load({
    shortcutsDisplayMode: JSON.stringify("most-visited"),
  });
  context.window.browser = undefined;
  globalThis.browser = {
    permissions: {},
    topSites: {
      get: async () => [
        { title: "Router", url: "http://192.168.0.1/" },
        { title: "Dev", url: "http://localhost:5173/app" },
        { title: "Site", url: "https://site.example/" },
      ],
    },
  };
  try {
    const { Shortcuts } = await context.tab.load("modules/shortcuts.js");
    const shortcuts = new Shortcuts();
    await shortcuts.render();
    assert.deepEqual(
      shortcuts.container.children.map((link) => images(link)[0].src),
      [undefined, undefined, google("site.example")],
    );
  } finally {
    delete globalThis.browser;
  }
});

test("other custom items: an uploaded icon, Google for public, else none", async () => {
  const { tab } = await load();
  const { getItemIcon } = await tab.load("utils.js");
  for (const url of LOCAL) {
    const icon = google(new URL(url).hostname);
    assert.equal(getItemIcon({ url, icon }), null, url);
    assert.equal(getItemIcon({ url, icon: PNG }), PNG, url);
  }
  // No favicon.ico step, and a saved address naming another host is not used.
  assert.equal(
    getItemIcon({ url: "https://a.example/x", icon: google("nas.local") }),
    google("a.example"),
  );
});

const local = {
  name: "lab",
  url: "http://lab.lan/?q=",
  icon: google("lab.lan"),
};
const remote = {
  name: "Web",
  url: "https://web.example/?q=",
  icon: google("web.example"),
};
const items = (prefix) => [
  { id: `${prefix}local`, ...local, queryParams: ["q"], queryParam: "q" },
  { id: `${prefix}remote`, ...remote, queryParams: ["q"], queryParam: "q" },
];

test("the apps grid shows a letter for a local app", async () => {
  const context = await load({
    customApps: JSON.stringify(items("custom-app-")),
  });
  const { AppGrid } = await context.tab.load("modules/apps.js");
  const grid = Object.create(AppGrid.prototype);
  Object.assign(grid, {
    els: { grid: new FakeElement("div") },
    selectedIds: new Set(),
    isEditMode: false,
    enableDragAndDrop() {},
    updateEditorControls() {},
  });
  grid.render();
  const sources = images(grid.els.grid).map((img) => img.src);
  assert.equal(sources.some((src) => src.includes("lab.lan")), false);
  assert.equal(sources.includes(google("web.example")), true);
  assert.deepEqual(
    byClass(grid.els.grid, "ydd-letter-icon").map((el) => el.textContent),
    ["L"],
  );
});

test("the AI and social lists show a letter for a local item", async () => {
  for (const [type, key] of [["ai", "customAiTools"], [
    "social",
    "customSocialLinks",
  ]]) {
    const context = await load({
      [key]: JSON.stringify(items(`custom-${type}-`)),
    });
    const { AiTools } = await context.tab.load("modules/aitools.js");
    const tools = Object.create(AiTools.prototype);
    Object.assign(tools, { hiddenTools: {}, isEditMode: false });
    const all = tools.getCustomTools(type);
    assert.equal(all.length, 2);
    const list = new FakeElement("div");
    tools.renderList(list, all, all.map((tool) => tool.id), "x/", type);
    assert.deepEqual(images(list).map((img) => img.src), [
      google("web.example"),
    ]);
    assert.deepEqual(
      byClass(list, "ydd-letter-icon").map((el) => el.textContent),
      ["L"],
    );
  }
});

test("search box and history show a letter for a local engine", async () => {
  const context = await load({
    customSearchEngines: JSON.stringify(items("custom-search-")),
  });
  const { Search } = await context.tab.load("modules/search.js");
  const search = Object.create(Search.prototype);
  search.els = lazyElements();

  const icon = search._createHistoryIcon("custom-search-local", "row", 22);
  assert.equal(icon.tagName, "SPAN");
  assert.equal(icon.textContent, "L");
  assert.equal(icon.getAttribute("aria-label"), "lab");
  assert.equal(
    search._createHistoryIcon("custom-search-remote").src,
    google("web.example"),
  );

  const [engine, other] = search.getCustomSearchEngines();
  search._showCurrentProviderIcon(search._getProviderImage(engine), "lab");
  const box = search.els.providerIcon;
  assert.equal(box.src, undefined);
  assert.equal(box.classList.contains("hidden"), true);
  assert.equal(search.els.providerBtn.children[0].textContent, "L");

  search._showCurrentProviderIcon(search._getProviderImage(other), "Web");
  assert.equal(box.src, google("web.example"));
  assert.equal(box.classList.contains("hidden"), false);
});
// [tests/favicons.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
