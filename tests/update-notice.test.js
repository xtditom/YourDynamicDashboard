// The notice of an update: which events count, that a closed one stays closed,
// and what the background script writes. The card itself needs a browser.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  dismissNotice,
  isNoticePending,
  noteUpdate,
  releaseNotesUrl,
  versionToAnnounce,
} from "../src/updateNotice.js";
import { openTab, settle, setupBrowser } from "./helpers/env.js";

const update = (previousVersion, extra = {}) => ({
  reason: "update",
  previousVersion,
  ...extra,
});

test("a newer version installed over an older one is announced", () => {
  assert.equal(versionToAnnounce(update("3.0.0"), "3.1.0", "normal"), "3.1.0");
  assert.equal(versionToAnnounce(update("3.9.0"), "3.10.0", "normal"), "3.10.0");
  assert.equal(versionToAnnounce(update("3.1"), "3.1.1", "normal"), "3.1.1");
});

test("a first install and a browser's own update are not announced", () => {
  for (
    const reason of [
      "install",
      "chrome_update",
      "browser_update",
      "shared_module_update",
    ]
  ) {
    const details = { reason, previousVersion: "3.0.0" };
    assert.equal(versionToAnnounce(details, "3.1.0", "normal"), null, reason);
  }
});

test("a reload of the same version and a downgrade are not announced", () => {
  assert.equal(versionToAnnounce(update("3.1.0"), "3.1.0", "normal"), null);
  assert.equal(versionToAnnounce(update("3.1"), "3.1.0", "normal"), null);
  assert.equal(versionToAnnounce(update("3.2.0"), "3.1.0", "normal"), null);
  assert.equal(versionToAnnounce(update(undefined), "3.1.0", "normal"), null);
});

test("only an installed package is told, not a development copy", () => {
  for (const type of ["development", "sideload", "admin", "other", undefined]) {
    assert.equal(versionToAnnounce(update("3.0.0"), "3.1.0", type), null, type);
  }
  // Firefox's mark on an add-on loaded from about:debugging.
  const temporary = update("3.0.0", { temporary: true });
  assert.equal(versionToAnnounce(temporary, "3.1.0", "normal"), null);
});

test("the release notes are those of the version", () => {
  assert.equal(
    releaseNotesUrl("3.1.0"),
    "https://github.com/xtditom/YourDynamicDashboard/releases/tag/v3.1.0",
  );
});

test("a closed notice stays closed, and the next version has its own", async () => {
  setupBrowser();
  assert.equal(await isNoticePending("3.1.0"), false);
  await noteUpdate("3.1.0");
  assert.equal(await isNoticePending("3.1.0"), true);

  await dismissNotice("3.1.0");
  assert.equal(await isNoticePending("3.1.0"), false);
  await noteUpdate("3.1.0");
  assert.equal(await isNoticePending("3.1.0"), false);

  await noteUpdate("3.2.0");
  assert.equal(await isNoticePending("3.2.0"), true);
  assert.equal(await isNoticePending("3.1.0"), false);
});

// The background script, with the parts of the extension API it uses.
async function install(details, installType = "normal") {
  const browser = setupBrowser();
  let listener;
  globalThis.chrome = {
    runtime: {
      onInstalled: { addListener: (added) => (listener = added) },
      getManifest: () => ({ version: "3.1.0" }),
    },
    management: {
      getSelf: async () => {
        if (!installType) throw new Error("Not available.");
        return { installType };
      },
    },
  };
  await openTab().load("background.js");
  await listener(details);
  await settle();
  return browser;
}

afterEach(() => delete globalThis.chrome);

test("the background script records a store's update", async () => {
  const { idb } = await install(update("3.0.0"));
  assert.deepEqual(idb.read("update", "notices", "YDD_Notices"), {
    version: "3.1.0",
  });
});

test("the background script records nothing otherwise", async () => {
  for (
    const [details, installType] of [
      [{ reason: "install" }, "normal"],
      [update("3.0.0"), "development"],
    ]
  ) {
    const { idb } = await install(details, installType);
    assert.equal(idb.read("update", "notices", "YDD_Notices"), undefined);
  }
});

test("the background script only warns where the API is missing", async () => {
  const { idb, log } = await install(update("3.0.0"), null);
  assert.equal(idb.read("update", "notices", "YDD_Notices"), undefined);
  assert.equal(log.filter(([level]) => level === "warn").length, 1);
});
// [tests/update-notice.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
