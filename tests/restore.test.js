// Restore and reset across the two stores: settings and the background image.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openTab } from "./helpers/env.js";
import { closed, modals, waitForModal } from "./helpers/modals.js";
import {
  openSettings,
  OTHER_PNG,
  PNG,
  toDataUrl,
} from "./helpers/restore.js";
import { webShortcuts } from "./fixtures/v2.2.0.js";
import { troubledStorage, UNREADABLE_TODOS } from "./fixtures/troubled.js";
import {
  CUSTOM_LIGHT_COLORS,
  v300Backup,
  v300Storage,
} from "./fixtures/v3.0.0.js";

const current = () => ({
  ...v300Storage({ userName: "Current" }),
  has_idb_bg: "true",
});

function incoming(changes = {}) {
  const backup = v300Backup();
  backup.localStorage.userName = JSON.stringify("Incoming");
  backup.localStorage.has_idb_bg = "true";
  return { ...backup, backgroundImage: OTHER_PNG, ...changes };
}

// Makes writes of one key fail for the first `times` attempts.
function failWrites(storage, failing, times = 1) {
  const setItem = storage.setItem.bind(storage);
  let remaining = times;
  storage.setItem = (key, value) => {
    if (key === failing && remaining > 0) {
      remaining -= 1;
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    setItem(key, value);
  };
}

const message = (document) =>
  modals(document).map((modal) => modal.message).join(" | ");

// Checks that both stores are exactly as they were before the restore.
async function assertUnchanged(context, before) {
  assert.deepEqual(context.storage.snapshot(), before);
  assert.equal(await context.storedImage(), PNG);
  assert.equal(context.reloaded(), false);
}

test("a restore replaces both stores and reloads", async () => {
  const context = await openSettings(current(), { image: PNG });
  await context.restore(incoming());
  assert.equal(JSON.parse(context.storage.getItem("userName")), "Incoming");
  assert.equal(await context.storedImage(), OTHER_PNG);
  assert.equal(context.storage.getItem("has_idb_bg"), "true");
  assert.equal(context.storage.getItem("ydd_state_version:userName"), null);
  assert.equal(context.reloaded(), true);
  assert.equal(modals(context.document).length, 0);
});

test("after a restore another open tab cannot write old data back", async () => {
  const context = await openSettings(current(), { image: PNG });
  const other = await openTab().state();
  assert.equal(other.get("userName"), "Current");
  await context.restore(incoming());
  assert.equal(other.set("userName", "Current"), false);
  assert.equal(other.update("todos", () => []), false);
  assert.equal(JSON.parse(context.storage.getItem("userName")), "Incoming");
});

test("if the image cannot be saved, nothing changes", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["save:1"],
  });
  const before = context.storage.snapshot();
  await context.restore(incoming());
  await assertUnchanged(context, before);
  assert.match(message(context.document), /wallpaper could not be saved, so nothing/);
});

test("if the image cannot be removed, nothing changes", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["delete:1"],
  });
  const before = context.storage.snapshot();
  await context.restore(incoming({ backgroundImage: null }));
  await assertUnchanged(context, before);
  assert.match(message(context.document), /wallpaper could not be removed/);
});

test("an existing image that cannot be read stops the restore", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["get:1"],
  });
  const before = context.storage.snapshot();
  await context.restore(incoming());
  await assertUnchanged(context, before);
  assert.deepEqual(context.store.calls, ["get"]);
  assert.match(message(context.document), /could not be read safely/);
});

test("a failed settings write puts both stores back", async () => {
  const context = await openSettings(current(), { image: PNG });
  const before = context.storage.snapshot();
  failWrites(context.storage, "todos");
  await context.restore(incoming());
  await assertUnchanged(context, before);
  assert.match(message(context.document), /settings and wallpaper were kept/);
});

test("a failed recovery write rolls the restore back", async () => {
  const context = await openSettings(current(), { image: PNG });
  const before = context.storage.snapshot();
  failWrites(context.storage, "ydd_recovery:userSavedThemes");
  const backup = incoming();
  backup.localStorage.userSavedThemes = JSON.stringify([{ name: "Broken" }]);
  await context.restore(backup);
  await assertUnchanged(context, before);
  assert.match(message(context.document), /settings and wallpaper were kept/);
});

test("storage with no room left for the backup keeps everything", async () => {
  const context = await openSettings(current(), { image: PNG });
  context.storage.quota = context.storage.size;
  const before = context.storage.snapshot();
  const backup = incoming();
  backup.localStorage.userShortcuts = JSON.stringify(webShortcuts(27));
  await context.restore(backup);
  await assertUnchanged(context, before);
});

async function downloadPrevious(context) {
  const notice = await waitForModal(context.document, /could not be put back/);
  notice.click("Download previous data");
  const [file] = context.downloads;
  assert.equal(file.name, "ydd-previous-data.json");
  const data = JSON.parse(await file.blob.text());
  assert.equal(data.format, "YourDynamicDashboard");
  assert.equal(data.version, 2);
  assert.equal(JSON.parse(data.localStorage.userName), "Current");
  assert.equal(data.backgroundImage, PNG);
  await closed();
  return { message: notice.message, data };
}

test("a failed settings rollback says so and offers the previous data", async () => {
  const context = await openSettings(current(), { image: PNG });
  failWrites(context.storage, "todos", 2);
  await context.restore(incoming());
  assert.equal(await context.storedImage(), PNG);
  assert.equal(context.reloaded(), false);
  // Everything that could be written back was.
  assert.equal(JSON.parse(context.storage.getItem("userName")), "Current");
  const { message: text, data } = await downloadPrevious(context);
  assert.match(text, /previous settings could not be put back/);

  // The file restores as an ordinary backup once there is room again.
  const fresh = await openSettings();
  await fresh.restore(data);
  assert.equal(JSON.parse(fresh.storage.getItem("userName")), "Current");
  assert.equal(await fresh.storedImage(), PNG);
});

test("a failed image rollback names the background image", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["save:2"],
  });
  const before = context.storage.snapshot();
  failWrites(context.storage, "todos");
  await context.restore(incoming());
  assert.deepEqual(context.storage.snapshot(), before);
  assert.equal(await context.storedImage(), OTHER_PNG);
  assert.equal(context.reloaded(), false);
  const { message: text } = await downloadPrevious(context);
  assert.match(text, /previous wallpaper could not be put back/);
});

test("when both rollbacks fail, both parts are named", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["save:2"],
  });
  failWrites(context.storage, "todos", 2);
  await context.restore(incoming());
  assert.equal(context.reloaded(), false);
  const { message: text } = await downloadPrevious(context);
  assert.match(text, /previous settings and wallpaper could not/);
});

test("a rollback keeps what another tab saved during the restore", async () => {
  const context = await openSettings(current(), { image: PNG });
  const other = await context.tab.load("state.js").then(() => context.tab);
  const otherState = await (await import("./helpers/env.js")).openTab().state();
  assert.notEqual(otherState, await other.state());

  // The other tab saves while the file is decoded and while the image is saved.
  const { dataUrlToBlob } = context.manager;
  context.manager.dataUrlToBlob = async (dataUrl) => {
    otherState.set("userName", "Saved while decoding");
    return dataUrlToBlob.call(context.manager, dataUrl);
  };
  const storeImage = context.manager._storeImage;
  context.manager._storeImage = async (image) => {
    await storeImage.call(context.manager, image);
    otherState.set("yd_city", "Saved while storing");
  };
  failWrites(context.storage, "todos");
  await context.restore(incoming());

  assert.equal(context.reloaded(), false);
  assert.equal(
    JSON.parse(context.storage.getItem("userName")),
    "Saved while decoding",
  );
  assert.equal(
    JSON.parse(context.storage.getItem("yd_city")),
    "Saved while storing",
  );
});

test("cleanup failures after a restore do not undo it", async () => {
  const context = await openSettings(current(), {
    image: PNG,
    fail: ["queue:1", "current:1"],
  });
  context.window.__newsFeedInstance = {
    revokeAllPublisherAccess: async () => {
      throw new Error("no permission API");
    },
  };
  await context.restore(incoming());
  assert.equal(JSON.parse(context.storage.getItem("userName")), "Incoming");
  assert.equal(context.reloaded(), true);
});

// A backup from 2.x may name Brave, and Ecosia is new.
for (const id of ["brave", "ecosia"]) {
  test(`a restored ${id} choice and its history are applied`, async () => {
    const context = await openSettings(current(), { image: PNG });
    const backup = incoming();
    const chosen = JSON.stringify({ id, type: "engines" });
    backup.localStorage.searchProvider = chosen;
    backup.localStorage.searchHistory = JSON.stringify([
      { query: "old", engineId: id, timestamp: 1 },
    ]);
    await context.restore(backup);
    assert.equal(context.reloaded(), true);
    assert.equal(context.storage.getItem("searchProvider"), chosen);
    assert.equal(
      JSON.parse(context.storage.getItem("searchHistory"))[0].engineId,
      id,
    );
  });
}

test("an invalid item goes to recovery and is named, not applied", async () => {
  const context = await openSettings(current(), { image: PNG });
  const backup = incoming();
  const themes = JSON.stringify([
    { id: "theme-1", name: "Paper", colors: { ...CUSTOM_LIGHT_COLORS } },
    { id: "theme-2", name: "Half done", colors: {} },
  ]);
  backup.localStorage.userSavedThemes = themes;
  backup.localStorage["custom---bg-primary"] = JSON.stringify("parchment");
  backup.localStorage.randomBgNextPreview = JSON.stringify("not an image");

  const done = context.restore(backup);
  const notice = await waitForModal(context.document, /Backup restored/);
  assert.match(notice.message, /custom theme colors, saved themes\./);
  assert.equal(context.reloaded(), false);
  notice.click("OK");
  await done;

  const { storage } = context;
  assert.equal(context.reloaded(), true);
  assert.equal(JSON.parse(storage.getItem("userName")), "Incoming");
  assert.equal(JSON.parse(storage.getItem("userSavedThemes")).length, 1);
  assert.equal(storage.getItem("custom---bg-primary"), null);
  assert.equal(
    JSON.parse(storage.getItem("ydd_recovery:userSavedThemes"))[0].value,
    themes,
  );
  assert.ok(storage.getItem("ydd_recovery:custom---bg-primary"));
  assert.equal(storage.getItem("ydd_recovery:randomBgNextPreview"), null);
});

test("recovered data is kept, imported and never applied", async () => {
  const stored = current();
  stored["ydd_recovery:todos"] = JSON.stringify([{ value: "kept here" }]);
  stored.userSavedThemes = "unreadable themes";
  const context = await openSettings(stored, { image: PNG });
  const done = context.restore(incoming({
    recovery: {
      userName: [{ value: '"From the file"', savedAt: null }],
      tempUnit: [{ value: "set aside earlier", savedAt: null }],
    },
  }));
  const notice = await waitForModal(context.document, /Backup restored/);
  // Only what the file could not carry as a setting is named.
  assert.match(notice.message, /recovered data: the "tempUnit" setting\./);
  notice.click("OK");
  await done;
  const values = (key) =>
    JSON.parse(context.storage.getItem(`ydd_recovery:${key}`)).map((copy) =>
      copy.value
    );
  assert.deepEqual(values("todos"), ["kept here"]);
  assert.deepEqual(values("userName"), ['"From the file"']);
  // A current value that existed only in place survives being replaced.
  assert.deepEqual(values("userSavedThemes"), ["unreadable themes"]);
  assert.equal(JSON.parse(context.storage.getItem("userName")), "Incoming");
});

test("a damaged or wrong-type file changes nothing", async () => {
  for (const file of [
    "{not json",
    { hello: "world" },
    incoming({ backgroundImage: "data:text/plain;base64,AAAA" }),
    incoming({ recovery: { todos: "not a list" } }),
  ]) {
    const context = await openSettings(current(), { image: PNG });
    const before = context.storage.snapshot();
    await context.restore(file);
    await assertUnchanged(context, before);
    assert.match(message(context.document), /Invalid or incomplete backup/);
  }
});

async function reset(context) {
  const done = context.manager.resetAll();
  (await waitForModal(context.document, /Resetting all/)).click("Yes");
  return done;
}

const owned = () => ({
  ...troubledStorage(),
  todos: UNREADABLE_TODOS,
  "ydd_recovery:todos": '[{"value":"old"}]',
  ydd_news_fetch_lock: "{}",
  ydd_daily_greeting: "{}",
});

test("reset deletes settings, recovery copies, versions and the lock", async () => {
  const context = await openSettings(owned(), { image: PNG });
  await reset(context);
  // Only the marker that makes other tabs reload is left.
  assert.deepEqual(Object.keys(context.storage.snapshot()), ["ydd_data_epoch"]);
  assert.equal(await context.storedImage(), null);
  assert.equal(context.reloaded(), true);
});

test("reset says before reloading that the image was not deleted", async () => {
  const context = await openSettings(owned(), {
    image: PNG,
    fail: ["delete:1"],
  });
  const done = reset(context);
  const notice = await waitForModal(context.document, /could not be deleted/);
  assert.equal(context.reloaded(), false);
  assert.ok(context.storage.getItem("userName"));
  notice.click("OK");
  await done;
  assert.deepEqual(Object.keys(context.storage.snapshot()), ["ydd_data_epoch"]);
  assert.equal(context.reloaded(), true);
  assert.equal(await toDataUrl(context.store.image), PNG);
});

test("a restore drops no recovery copy, even above the limit", async () => {
  const stored = current();
  const list = (...values) =>
    values.map((value) => ({ value, savedAt: null }));
  stored["ydd_recovery:todos"] = JSON.stringify(list("a", "b", "c"));
  const context = await openSettings(stored, { image: PNG });
  const done = context.restore(incoming({
    recovery: { todos: list("c", "d", "e") },
  }));
  await done;
  assert.deepEqual(
    JSON.parse(context.storage.getItem("ydd_recovery:todos")).map((copy) =>
      copy.value
    ),
    ["a", "b", "c", "d", "e"],
  );
});
// [tests/restore.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
