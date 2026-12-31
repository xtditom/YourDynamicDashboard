// The shortcut limit, the entry animation and the encoding of uploaded icons.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement } from "./helpers/dom.js";
import { closed, waitForModal } from "./helpers/modals.js";

// An icon as an earlier version stored it: larger than a new one would be.
const oldIcon = (n) =>
  `data:image/png;base64,${String.fromCharCode(65 + (n % 26)).repeat(2000)}`;

const list = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `s${index + 1}`,
    name: `Site ${index + 1}`,
    url: `https://site${index + 1}.example.com/`,
    ...(index % 3 === 0 && { customIcon: oldIcon(index) }),
  }));

async function load(count) {
  const browser = setupBrowser({ userShortcuts: JSON.stringify(list(count)) });
  const tab = openTab();
  const { SettingsManager } = await tab.load("modules/settings.js");
  const manager = Object.create(SettingsManager.prototype);
  manager.els = { shortcutList: new FakeElement("div") };
  browser.storage.writes.length = 0;
  return { ...browser, tab, manager, state: await tab.state() };
}

const stored = (context) =>
  JSON.parse(context.storage.getItem("userShortcuts"));

// The custom icons as stored, by shortcut name.
const icons = (items) =>
  Object.fromEntries(
    items.filter((item) => item.customIcon)
      .map((item) => [item.id, item.customIcon]),
  );

test("the 60th shortcut can be added and the 61st is refused", async () => {
  const context = await load(59);
  const { manager, document } = context;
  assert.equal(await manager.addShortcut("Sixty", "sixty.example.com"), true);
  assert.equal(stored(context).length, 60);
  const refused = manager.addShortcut("One more", "more.example.com");
  (await waitForModal(document, /up to 60 shortcuts/)).click("OK");
  assert.equal(await refused, false);
  assert.equal(stored(context).length, 60);
  await closed();
});

test("more than 60 stored shortcuts stay whole and can be changed", async () => {
  const context = await load(65);
  const { manager } = context;
  assert.equal(manager.updateShortcut("s65", "Last"), true);
  manager.reorderShortcuts("s65", "s1");
  assert.equal(stored(context).length, 65);
  assert.equal(stored(context)[0].name, "Last");
  assert.deepEqual(icons(stored(context)), icons(list(65)));
  assert.equal(manager.deleteShortcut("s64"), true);
  assert.equal(stored(context).length, 64);
});

test("existing icons stay as they are through add, rename and reorder", async () => {
  const context = await load(30);
  const { manager, state } = context;
  state.get("userShortcuts");
  assert.deepEqual(context.storage.writes, []);
  await manager.addShortcut("New", "new.example.com");
  manager.updateShortcut("s1", "Renamed");
  manager.reorderShortcuts("s4", "s2");
  assert.equal(stored(context).length, 31);
  assert.deepEqual(icons(stored(context)), icons(list(30)));
});

test("full storage refuses an add and an icon with nothing lost", async () => {
  const context = await load(59);
  const { manager, storage, document } = context;
  storage.quota = storage.size;
  const before = storage.getItem("userShortcuts");

  assert.equal(await manager.addShortcut("Sixty", "sixty.example.com"), false);
  (await waitForModal(document, /could not be saved/)).click("OK");
  await closed();
  const icon = `data:image/webp;base64,${"A".repeat(40000)}`;
  assert.equal(manager.updateShortcut("s2", undefined, undefined, icon), false);
  (await waitForModal(document, /could not be saved/)).click("OK");
  await closed();

  assert.equal(storage.getItem("userShortcuts"), before);
  assert.equal(context.state.get("userShortcuts").length, 59);
});

test("60 shortcuts take no longer to come in than 20", async () => {
  const delays = async (count) => {
    const { tab } = await load(count);
    const { Shortcuts } = await tab.load("modules/shortcuts.js");
    return new Shortcuts().container.children.map((link) =>
      parseInt(link.style.transitionDelay, 10)
    );
  };
  const twenty = await delays(20);
  const sixty = await delays(60);
  assert.deepEqual(sixty.slice(0, 20), twenty);
  assert.equal(Math.max(...sixty), Math.max(...twenty));
});

// A canvas whose encodings have the given lengths: `webp` by quality, or
// nothing for a browser that cannot encode WebP.
async function encode({ png, webp }) {
  const { document } = setupBrowser();
  const asked = [];
  const canvas = {
    getContext: () => ({ drawImage: (...args) => asked.push(args.slice(1)) }),
    toDataURL(type, quality) {
      const kind = type === "image/webp" && webp ? "webp" : "png";
      const length = kind === "png" ? png : webp(quality);
      if (type === "image/webp") asked.push(quality);
      return `data:image/${kind};base64,`.padEnd(length, "A");
    },
  };
  document.createElement = () => canvas;
  const { encodeShortcutIcon } = await openTab().load("modules/shortcuts.js");
  const result = encodeShortcutIcon({});
  return {
    canvas,
    asked,
    type: result.slice(5, result.indexOf(";")),
    length: result.length,
  };
}

test("an uploaded icon is drawn at 128px and the shorter kind is kept", async () => {
  const flat = await encode({ png: 3000, webp: () => 5000 });
  assert.equal(flat.canvas.width, 128);
  assert.equal(flat.canvas.height, 128);
  assert.deepEqual(flat.asked, [[0, 0, 128, 128], 0.9]);
  assert.equal(flat.type, "image/png");

  const photo = await encode({ png: 60000, webp: () => 9000 });
  assert.deepEqual([photo.type, photo.length], ["image/webp", 9000]);
});

test("an icon over 40 KB is encoded at a lower WebP quality", async () => {
  const large = await encode({ png: 90000, webp: (q) => q * 60000 });
  assert.deepEqual(large.asked.slice(1), [0.9, 0.8, 0.65]);
  assert.deepEqual([large.type, large.length], ["image/webp", 39000]);
  // Never refused for its size: the shortest there is.
  const huge = await encode({ png: 900000, webp: (q) => 100000 + q * 1000 });
  assert.deepEqual([huge.type, huge.length], ["image/webp", 100300]);
});

test("without WebP encoding an icon is a PNG", async () => {
  const result = await encode({ png: 50000 });
  assert.deepEqual([result.type, result.length], ["image/png", 50000]);
});
// [tests/shortcuts.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
