// Backups: nothing stored is lost on the way through a file, v3.0.0 can still
// read one, and backing up never writes.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openTab } from "./helpers/env.js";
import { waitForModal } from "./helpers/modals.js";
import { openSettings, PNG } from "./helpers/restore.js";
import { blackThemeStorage } from "./fixtures/black-theme.js";
import { troubledStorage } from "./fixtures/troubled.js";
import { v220Storage } from "./fixtures/v2.2.0.js";
import { v300Storage } from "./fixtures/v3.0.0.js";

const FIXTURES = {
  "v2.2.0": v220Storage,
  "v3.0.0": v300Storage,
  "black theme": blackThemeStorage,
  troubled: troubledStorage,
};

const isVersionKey = (key) => key.startsWith("ydd_state_version:");

async function backUp(context) {
  await context.manager.backup();
  const file = context.downloads.at(-1);
  assert.equal(file?.name, "ydd-backup.json");
  return JSON.parse(await file.blob.text());
}

async function loadAll(state, stored) {
  const views = {};
  for (const key of Object.keys(stored)) {
    if (!isVersionKey(key)) views[key] = state.get(key);
  }
  return views;
}

// Edits one shortcut, adds one task and changes the name.
function edit(state) {
  const shortcuts = state.get("userShortcuts");
  if (shortcuts) {
    shortcuts[0].name = "Edited";
    state.set("userShortcuts", shortcuts);
  }
  state.set("todos", [
    ...(state.get("todos") || []),
    { id: 3, text: "Added", completed: false, pinned: false },
  ]);
  state.set("userName", "Edited");
}

// Every original value is still in place, or a recovery copy holds it. Lists are
// compared item by item, apart from the one shortcut that was edited.
function assertSurvives(original, storage, isContentPreserved) {
  for (const [key, raw] of Object.entries(original)) {
    if (isVersionKey(key)) continue;
    const copies = JSON.parse(storage.getItem(`ydd_recovery:${key}`) ?? "[]");
    if (copies.some((copy) => copy.value === raw)) continue;
    const now = storage.getItem(key);
    if (now === raw) continue;
    let before;
    let after;
    try {
      before = JSON.parse(raw);
      after = JSON.parse(now);
    } catch {
      assert.fail(`${key} was lost: ${raw}`);
    }
    if (Array.isArray(before)) {
      const items = key === "userShortcuts" ? before.slice(1) : before;
      for (const item of items) {
        assert.ok(
          after.some((other) => isContentPreserved(item, other)),
          `${key} lost ${JSON.stringify(item)}`,
        );
      }
    } else if (key !== "userName") {
      assert.ok(isContentPreserved(before, after), `${key} changed: ${now}`);
    }
  }
}

for (const [name, fixture] of Object.entries(FIXTURES)) {
  for (const full of [false, true]) {
    const room = full ? "full storage" : "free storage";
    test(`${name} data survives load, edit, backup and restore (${room})`, async () => {
      const original = fixture();
      const context = await openSettings(original, { image: PNG });
      const { isContentPreserved } = await context.tab.load("validators.js");
      if (full) context.storage.quota = context.storage.size;

      const first = await loadAll(await context.tab.state(), original);
      const reloaded = await loadAll(await openTab().state(), original);
      assert.deepEqual(reloaded, first);
      assert.deepEqual(context.storage.writes, []);

      edit(await openTab().state());
      assertSurvives(original, context.storage, isContentPreserved);

      const writes = context.storage.writes.length;
      const backup = await backUp(context);
      assert.equal(context.storage.writes.length, writes);

      const fresh = await openSettings();
      const done = fresh.restore(backup);
      if (name === "troubled") {
        const notice = await waitForModal(fresh.document, /Backup restored/);
        assert.match(notice.message, /custom theme colors/);
        notice.click("OK");
      }
      await done;
      assert.equal(fresh.reloaded(), true);
      assertSurvives(original, fresh.storage, isContentPreserved);
      assert.equal(await fresh.storedImage(), PNG);
    });
  }
}

test("a backup without recovered data has no recovery field", async () => {
  const context = await openSettings(v300Storage());
  assert.equal("recovery" in await backUp(context), false);
});

// Loads the released v3.0.0 validation code from its git tag.
async function v300Validator(directory) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  for (const file of ["config.js", "validators.js", "storageKeys.js"]) {
    const source = execFileSync("git", ["show", `v3.0.0:src/${file}`], {
      cwd: root,
      maxBuffer: 1 << 24,
    });
    writeFileSync(join(directory, file), source);
  }
  writeFileSync(join(directory, "package.json"), '{"type":"module"}');
  return import(pathToFileURL(join(directory, "storageKeys.js")));
}

test("v3.0.0 accepts a new backup and reads its settings", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ydd-v300-"));
  try {
    const { validateYddStorageEntries } = await v300Validator(directory);
    for (const [name, fixture] of Object.entries(FIXTURES)) {
      const context = await openSettings(fixture(), { image: PNG });
      const backup = await backUp(context);
      assert.equal(backup.format, "YourDynamicDashboard", name);
      assert.equal(backup.version, 2, name);
      const restored = validateYddStorageEntries(backup.localStorage);
      assert.equal(
        JSON.parse(restored.userShortcuts).length > 0,
        true,
        name,
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
// [tests/backup.test.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
