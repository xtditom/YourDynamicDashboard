// How dark a wallpaper is made, and that theme-init.js paints the same level
// before the first frame as the app applies after it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { FakeElement } from "./helpers/dom.js";
import { MemoryStorage } from "./helpers/storage.js";
import {
  brightGray,
  DEFAULT_DIM,
  DIM_CHOICES,
  dimForGray,
  forgetDim,
  MAX_AUTO_DIM,
  rememberDim,
  rememberedDim,
  resolveDim,
} from "../src/wallpaperDim.js";

const SCRIPT = readFileSync(
  new URL("../src/theme-init.js", import.meta.url),
  "utf8",
);

const pixels = (...shares) =>
  Uint8ClampedArray.from(
    shares.flatMap(([count, value]) =>
      Array.from({ length: count }, () => [value, value, value, 255]).flat()
    ),
  );

const luminance = (value) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

test("white text reads at 4.5:1 on every gray once dimmed", () => {
  for (let value = 0; value <= 255; value++) {
    const level = dimForGray(value / 255);
    assert.ok(level >= DEFAULT_DIM && level <= MAX_AUTO_DIM, `${value}`);
    const shown = (value / 255) * (1 - level);
    assert.ok(1.05 / (luminance(shown) + 0.05) >= 4.5, `${value}`);
  }
  assert.equal(dimForGray(0), DEFAULT_DIM);
  assert.equal(dimForGray(1), 0.54);
});

test("the level follows the bright areas, not the average", () => {
  const level = (...shares) => dimForGray(brightGray(pixels(...shares)));
  assert.equal(level([100, 255]), 0.54);
  assert.equal(level([100, 0]), DEFAULT_DIM);
  // A fifth of the picture is white: the average is dark, the dim is not.
  assert.equal(level([80, 0], [20, 255]), 0.54);
  // A few highlights do not darken everything.
  assert.equal(level([95, 0], [5, 255]), DEFAULT_DIM);
});

function useStorage() {
  const storage = new MemoryStorage();
  globalThis.localStorage = storage;
  return storage;
}

test("levels are remembered per image, and an upload's by its size", () => {
  useStorage();
  assert.equal(rememberedDim("https://a.test/1"), null);
  assert.equal(resolveDim("auto", "https://a.test/1"), DEFAULT_DIM);
  rememberDim("https://a.test/1", 0.4);
  rememberDim("upload", 0.5, 1000);
  assert.equal(resolveDim("auto", "https://a.test/1"), 0.4);
  assert.equal(rememberedDim("upload", 1000), 0.5);
  assert.equal(rememberedDim("upload", 999), null);
  forgetDim("upload");
  assert.equal(rememberedDim("upload"), null);
  // A chosen level wins over the image's own; an unknown choice does not.
  assert.equal(resolveDim("0", "https://a.test/1"), 0);
  assert.equal(resolveDim("70", "https://a.test/1"), 0.7);
  assert.equal(resolveDim("90", "https://a.test/1"), 0.4);
  // Unreadable or odd stored levels are ignored.
  rememberDim("https://a.test/2", 3);
  assert.equal(rememberedDim("https://a.test/2"), null);
  localStorage.setItem("ydd_wallpaper_dim", "{not json");
  assert.equal(resolveDim("auto", "https://a.test/1"), DEFAULT_DIM);
});

test("only a few images are kept", () => {
  useStorage();
  for (let index = 0; index < 20; index++) {
    rememberDim(`https://a.test/${index}`, 0.3);
  }
  assert.ok(JSON.parse(localStorage.getItem("ydd_wallpaper_dim")).length <= 6);
  assert.equal(rememberedDim("https://a.test/19"), 0.3);
});

// Runs theme-init.js against stored settings and, if given, a stored upload.
async function prepaint(entries, upload = null) {
  const storage = useStorage();
  for (const [key, value] of Object.entries(entries)) {
    storage.setItem(key, value);
  }
  const root = new FakeElement("html");
  const later = (request, result) =>
    queueMicrotask(() => request.onsuccess?.({ target: { result } }));
  const database = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction: () => ({
      objectStore: () => ({
        get: () => {
          const request = {};
          later(request, upload);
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
        documentElement: root,
        head: new FakeElement("head"),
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
  await new Promise((resolve) => setTimeout(resolve, 0));
  return root.style.getPropertyValue("--bg-dim");
}

const json = JSON.stringify;
const CURRENT = "https://picsum.photos/id/10/1920/1080.jpg";
const NEXT = "https://picsum.photos/id/11/1920/1080.jpg";
const LEVELS = json([[CURRENT, 0.4], [NEXT, 0.5]]);

test("the first frame takes the level of the image it shows", async () => {
  const random = {
    randomBgMode: json("random"),
    savedBgUrl: json(CURRENT),
    backgroundImage: json(CURRENT),
    randomBgNextUrl: json(NEXT),
    randomBgLastChangedAt: json(Date.now()),
    ydd_wallpaper_dim: LEVELS,
  };
  assert.equal(
    await prepaint({ ...random, randomBgSchedule: json("1h") }),
    "0.4",
  );
  assert.equal(
    await prepaint({ ...random, randomBgSchedule: json("refresh") }),
    "0.5",
  );
  // A change that is due shows the queued image.
  assert.equal(
    await prepaint({
      ...random,
      randomBgSchedule: json("1h"),
      randomBgLastChangedAt: json(Date.now() - 2 * 3600000),
    }),
    "0.5",
  );
  assert.equal(
    await prepaint({
      randomBgMode: json("freeze"),
      savedBgUrl: json(CURRENT),
      randomBgTime: json(Date.now()),
      ydd_wallpaper_dim: LEVELS,
    }),
    "0.4",
  );
});

test("an upload's level counts only for the same upload", async () => {
  const upload = new Blob(["0123456789"]);
  const entries = {
    has_idb_bg: "true",
    ydd_wallpaper_dim: json([["upload", 0.45, 10]]),
  };
  assert.equal(await prepaint(entries, upload), "0.45");
  assert.equal(
    await prepaint(entries, new Blob(["another one"])),
    String(DEFAULT_DIM),
  );
});

test("a chosen level is painted from the first frame", async () => {
  for (const choice of DIM_CHOICES.filter((value) => value !== "auto")) {
    assert.equal(
      await prepaint({
        bgDim: json(choice),
        backgroundImage: json("https://a.test/picture.jpg"),
        ydd_wallpaper_dim: json([["https://a.test/picture.jpg", 0.33]]),
      }),
      String(Number(choice) / 100),
      choice,
    );
  }
});
// [tests/wallpaper-dim.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
