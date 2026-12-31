// The uploaded wallpaper in real browsers, with the real image store, Web Locks,
// theme-init.js and two pages of YDD at once. A local proxy serves the random
// wallpapers, so nothing reaches the network. Throwaway profiles.
//
//   node tests/run-wallpaper.js [edge] [firefox]
//   options: --ref=<commit>   an older build, to compare with
//            --shots=<directory> screenshots of the new controls
//
// tests/wallpaper.test.js covers the failure cases in Node.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { BROWSERS, sleep, waitFor } from "./helpers/browsers.js";
import { startProxy } from "./helpers/proxy.js";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) => {
    const [name, value = true] = arg.slice(2).split("=");
    return [name, value];
  }),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));
const shots = flags.shots ? resolve(String(flags.shots)) : null;

// ---- The network -----------------------------------------------------------

function png(width, height, [red, green, blue]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array(width).fill([red, green, blue]).flat()),
  ]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let served = 0;
let delay = 0;
const COLOURS = [[40, 90, 160], [150, 60, 40], [30, 120, 70], [110, 40, 130]];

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
      Location: `https://fastly.picsum.photos/id/${++served}/640/360.jpg`,
    });
  }
  if (url.hostname === "fastly.picsum.photos") {
    const id = Number(url.pathname.split("/")[2]);
    return setTimeout(
      () =>
        send(
          200,
          { "Content-Type": "image/png" },
          png(640, 360, COLOURS[id % COLOURS.length]),
        ),
      delay,
    );
  }
  send(404, { "Content-Type": "text/plain" });
}

// ---- The page --------------------------------------------------------------

// Added to the throwaway copy only, before YDD's own scripts.
const PROBE = `(() => {
  const hex = (buffer) => [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const sha = async (blob) =>
    blob ? hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))
      : null;

  // The bytes of every wallpaper painted from a blob, from the first frame on,
  // and every address painted by theme-init.js.
  const painted = new Set();
  const seen = new Set();
  const publish = () =>
    document.documentElement?.setAttribute(
      "data-painted", [...painted].join(" "));
  const note = (text) => {
    for (const [, url] of String(text || "").matchAll(/url\\("?([^")]+)/g)) {
      if (seen.has(url)) continue;
      seen.add(url);
      if (!url.startsWith("blob:")) {
        painted.add(url);
        publish();
        continue;
      }
      fetch(url).then((r) => r.blob()).then(sha).then((digest) => {
        painted.add(digest);
        publish();
      }).catch(() => {});
    }
  };
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeName === "STYLE") note(node.textContent);
      }
      if (record.type === "attributes") {
        note(record.target.getAttribute("style"));
      }
    }
  }).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ["style"],
  });

  window.__yddStored = () => new Promise((resolve, reject) => {
    const open = indexedDB.open("YDD_Storage", 2);
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => open.result.createObjectStore("images");
    open.onsuccess = () => {
      const db = open.result;
      const store = db.transaction("images").objectStore("images");
      const current = store.get("current_bg");
      const kept = store.get("kept_bg");
      kept.onsuccess = async () => {
        db.close();
        resolve(JSON.stringify({
          current: await sha(current.result),
          kept: await sha(kept.result),
        }));
      };
    };
  });

  const choose = (input, file) => {
    const files = new DataTransfer();
    files.items.add(file);
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  // A new picture, uploaded as a user would. Returns its digest.
  window.__yddUpload = (shade, selector = "#bg-file-input") =>
    new Promise((resolve) => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d");
      const gradient = context.createLinearGradient(0, 0, 640, 360);
      gradient.addColorStop(0, "hsl(" + shade + ", 60%, 35%)");
      gradient.addColorStop(1, "hsl(" + (shade + 90) + ", 60%, 20%)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 640, 360);
      canvas.toBlob(async (blob) => {
        choose(
          document.querySelector(selector),
          new File([blob], "wallpaper.png", { type: "image/png" }),
        );
        resolve(await sha(blob));
      }, "image/png");
    });
  // The restore button's handler, given a chosen file.
  window.__yddRestore = (text) => {
    window.__settingsManagerInstance.restore({
      target: {
        files: [new File([text], "ydd-backup.json", {
          type: "application/json",
        })],
        value: "",
      },
    });
  };

  // Keeps a downloaded file instead of saving it.
  let last = null;
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (value) => ((last = value), create(value));
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    last.text().then((text) => (window.__yddDownload = text));
  };
})();`;

const prepare = async (directory) => {
  await writeFile(join(directory, "probe.js"), PROBE);
  const page = join(directory, "index.html");
  await writeFile(
    page,
    (await readFile(page, "utf8")).replace(
      "<head>",
      '<head><script src="probe.js"></script>',
    ),
  );
};

let failed = false;
function check(what, ok, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "PASS" : "FAIL"} ${what}${!ok && detail ? `: ${detail}` : ""}`);
}

const PAGE = "const page = window.wrappedJSObject || window;";

// ---- The checks ------------------------------------------------------------

async function checks(browser) {
  const run = (body) => browser.run(`${PAGE} ${body}`);
  const stored = async () => JSON.parse(await run("return page.__yddStored();"));
  const item = (key) =>
    run(`return window.localStorage.getItem(${JSON.stringify(key)});`);
  const painted = async () =>
    String(
      await run(
        `return document.documentElement.getAttribute("data-painted") || "";`,
      ),
    ).split(" ").filter(Boolean);
  const click = (id) =>
    run(`document.getElementById(${JSON.stringify(id)}).click(); return 1;`);
  const ready = () =>
    waitFor("the dashboard", () =>
      run(`return document.body.classList.contains("loaded") &&
        Boolean(page.__settingsManagerInstance);`), 20);
  const load = async () => {
    await browser.go("index.html");
    await ready();
    await sleep(1200);
  };
  const until = (what, probe) => waitFor(what, probe, 15);
  const same = (found, current, kept) =>
    found.current === current && found.kept === kept;
  const show = (found) => JSON.stringify(found).slice(0, 160);
  const mode = async () => JSON.parse((await item("randomBgMode")) ?? "null");
  const shot = async (name) => {
    if (shots) await browser.shot(join(shots, `${browser.name}-${name}.png`));
  };
  const panel = () =>
    run(`document.getElementById("settings-toggle-button").click(); return 1;`);

  // Start clean.
  await browser.go("privacy-policy.html");
  await browser.run(
    `window.localStorage.clear();
     window.localStorage.setItem("welcomeShown_v3.0.0", "true");
     window.localStorage.setItem("glowDefaultOffMigrated", "true");
     window.localStorage.setItem("disableAnimations", "true");
     window.localStorage.setItem("userName", '"Alex"');`,
  );
  await load();

  const first = await run("return page.__yddUpload(200);");
  await until("the upload", async () => (await stored()).current === first);
  await load();
  let found = await stored();
  check("upload: stored as chosen, on screen", same(found, first, null), show(found));
  check("upload: painted at the next start", (await painted()).includes(first));

  await panel();
  await click("random-bg-rnd-btn");
  await until("a random wallpaper", async () => (await mode()) === "random" &&
    (await stored()).current === null);
  await sleep(800);
  found = await stored();
  check("New BG: the upload is kept, unchanged", same(found, null, first), show(found));
  check("New BG: the marker says so", (await item("has_kept_bg")) === "true" &&
    (await item("has_idb_bg")) === null);
  await load();
  check("New BG: the kept image is never painted", !(await painted()).includes(first));
  await panel();
  await sleep(600);
  await click("look-tab");
  await run(`document.getElementById("mini-kept-bg-row")
    .scrollIntoView({ block: "center" }); return 1;`);
  await sleep(400);
  check("Use my wallpaper is offered in Mini Settings",
    await run(`return document.getElementById("use-kept-bg-button")
      .getBoundingClientRect().height > 0;`));
  await shot("mini-settings-kept");

  await click("use-kept-bg-button");
  await until("the upload back", async () => (await stored()).current === first);
  await sleep(500);
  found = await stored();
  check("Use my wallpaper: the same bytes, on screen", same(found, first, null), show(found));
  check("Use my wallpaper: the row goes away",
    await run(`return document.getElementById("mini-kept-bg-row")
      .classList.contains("hidden");`));
  await load();
  check("Use my wallpaper: painted at the next start", (await painted()).includes(first));

  // A theme keeps it too, without asking.
  await run(`const manager = page.__settingsManagerInstance;
    return manager.applySelectedTheme(page.__YDD_THEMES.normal[2]);`);
  await until("the theme", async () => (await stored()).current === null);
  found = await stored();
  check("theme: kept without asking", same(found, null, first) &&
    !(await run(`return Boolean(
      document.querySelector(".ydd-custom-modal-overlay"));`)), show(found));
  await load();
  check("theme: the kept image is never painted", !(await painted()).includes(first));

  // Full Settings: the row, and Delete.
  await panel();
  await click("open-full-settings-btn");
  await sleep(800);
  await run(`document.getElementById("fs-tab-appearance-button")?.click(); return 1;`);
  await sleep(400);
  await run(`document.getElementById("fs-delete-kept-bg")
    .scrollIntoView({ block: "center" }); return 1;`);
  await sleep(400);
  await shot("full-settings-kept");
  check("Full Settings shows the saved wallpaper row",
    await run(`const button = document.getElementById("fs-use-kept-bg");
      return button.getBoundingClientRect().height > 0;`));
  await click("fs-delete-kept-bg");
  await until("the deletion", async () => (await stored()).kept === null);
  await sleep(300);
  found = await stored();
  check("Delete: gone for good", same(found, null, null), show(found));
  check("Delete: the row goes away",
    await run(`return document.getElementById("fs-delete-kept-bg")
      .getBoundingClientRect().height === 0;`));

  // Backup and restore, with the upload kept and on screen.
  await load();
  const kept = await run("return page.__yddUpload(20);");
  await until("the upload", async () => (await stored()).current === kept);
  await panel();
  await click("random-bg-rnd-btn");
  await until("the move", async () => (await stored()).kept === kept);
  await sleep(500);
  for (const place of ["kept", "on screen"]) {
    if (place === "on screen") {
      await load();
      await run("return page.__settingsManagerInstance.useKeptWallpaper();");
    }
    await run(`page.__yddDownload = null;
      return page.__settingsManagerInstance.backup();`);
    await until("the backup", () => run("return Boolean(page.__yddDownload);"));
    const file = JSON.parse(await run("return page.__yddDownload;"));
    check(`backup, ${place}: one image, in the right field`,
      place === "kept"
        ? file.backgroundImage === null && Boolean(file.keptBackgroundImage)
        : Boolean(file.backgroundImage) && !("keptBackgroundImage" in file));
    await run(`page.__yddBackup = page.__yddDownload; return 1;`);
    const backupText = await run("return page.__yddBackup;");
    await load();
    await run("return page.__yddUpload(300);");
    await sleep(800);
    await run(`document.documentElement.setAttribute("data-before", "");
      page.__yddRestore(${JSON.stringify(backupText)}); return 1;`);
    await until("the reload after restoring", () =>
      run(`return !document.documentElement.hasAttribute("data-before") &&
        document.readyState === "complete";`));
    await ready();
    await sleep(1200);
    found = await stored();
    check(`restore, ${place}: the same image, in the same place, and no other`,
      place === "kept" ? same(found, null, kept) : same(found, kept, null),
      show(found));
  }

  // What v3.0.0 can leave: an image on screen with one still kept.
  await load();
  await panel();
  await click("random-bg-rnd-btn");
  await until("the move", async () => (await stored()).kept === kept);
  await sleep(300);
  // As v3.0.0 stores an upload: current_bg and has_idb_bg, knowing no other.
  const second = await run(`
    return new Promise((resolve) => {
      const open = page.indexedDB.open("YDD_Storage", 2);
      open.onsuccess = () => {
        const db = open.result;
        const canvas = document.createElement("canvas");
        canvas.width = 64; canvas.height = 36;
        canvas.getContext("2d").fillRect(0, 0, 64, 36);
        canvas.toBlob((blob) => {
          const transaction = db.transaction("images", "readwrite");
          transaction.objectStore("images").put(blob, "current_bg");
          transaction.oncomplete = async () => {
            db.close();
            window.localStorage.setItem("has_idb_bg", "true");
            window.localStorage.setItem("randomBgMode", "null");
            window.localStorage.removeItem("savedBgUrl");
            window.localStorage.removeItem("backgroundImage");
            resolve(JSON.parse(await page.__yddStored()).current);
          };
        }, "image/png");
      };
    });`);
  await load();
  found = await stored();
  check("start after v3.0.0 stored an image: that one stays, the kept one goes",
    same(found, second, null), show(found));

  // An upload stranded behind a random background.
  await run(`window.localStorage.setItem("randomBgMode", '"random"');
    window.localStorage.setItem("savedBgUrl",
      '"https://fastly.picsum.photos/id/1/640/360.jpg"'); return 1;`);
  await load();
  found = await stored();
  check("start with a stranded upload: offered again", same(found, null, second), show(found));

  // Two pages of YDD: one is changing on schedule while the other uploads.
  await run(`return (async () => {
      const manager = page.__settingsManagerInstance;
      await manager.useKeptWallpaper();
      await manager.fetchRandomBackground();
      await manager._clearRandomBackgroundQueue();
      window.localStorage.setItem("randomBgSchedule", '"30s"');
      window.localStorage.setItem("randomBgLastChangedAt", "1");
      return 1;
    })();`);
  await run(`const frame = document.createElement("iframe");
    frame.id = "other-page";
    frame.style.cssText = "position:fixed;width:800px;height:600px;opacity:0.01";
    frame.src = "index.html";
    document.body.append(frame); return 1;`);
  await until("the other page", () =>
    run(`const other = document.getElementById("other-page").contentWindow;
      const inner = other.wrappedJSObject || other;
      return Boolean(inner.__settingsManagerInstance &&
        inner.document.body?.classList.contains("loaded"));`));
  await sleep(1500);
  delay = 2000;
  await run(`return (async () => {
      const manager = page.__settingsManagerInstance;
      await manager._clearRandomBackgroundQueue();
      window.localStorage.setItem("randomBgLastChangedAt", "1");
      manager._advanceRandomBackground("schedule");
      return 1;
    })();`);
  await sleep(300);
  const third = await run(`
    const other = document.getElementById("other-page").contentWindow;
    return (other.wrappedJSObject || other).__yddUpload(120);`);
  await until("the upload in the other page", async () =>
    (await stored()).current === third);
  await sleep(3000);
  delay = 0;
  found = await stored();
  check("two pages: a scheduled change in one gives way to an upload in the other",
    same(found, third, null) && (await mode()) === null, show(found));

  // Save Forever is painted at the next start.
  await run(`document.getElementById("other-page").remove(); return 1;`);
  await load();
  await panel();
  await click("random-bg-rnd-btn");
  await until("a random wallpaper", async () => (await mode()) === "random");
  await sleep(1000);
  const address = JSON.parse(await item("savedBgUrl"));
  await run(`const manager = page.__settingsManagerInstance;
    manager.freezeRandomBackground(); return 1;`);
  await sleep(600);
  await run(`[...document.querySelectorAll("button")].find((button) =>
    button.textContent.trim() === "Save Forever").click(); return 1;`);
  await until("the freeze", async () => (await item("randomBgTime")) === "-1");
  await load();
  check("Save Forever: painted before the app, at the next start",
    (await painted()).includes(address), (await painted()).join(" ").slice(0, 200));
  check("Save Forever: the upload stays kept and unpainted",
    (await stored()).kept === third && !(await painted()).includes(third));
}

// ---- Run -------------------------------------------------------------------

if (shots) await mkdir(shots, { recursive: true });
for (const browserName of wanted.length ? wanted : ["edge"]) {
  const config = BROWSERS[browserName];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${browserName}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-wallpaper-"));
  const proxy = await startProxy(work, answer);
  let browser = null;
  try {
    browser = await config.start(config.path, work, {
      ref: flags.ref,
      proxy: proxy.port,
      prepare,
    });
    browser.name = browserName;
    console.log(`\n${browser.version}: ${flags.ref || "working copy"}`);
    await browser.resize(1366, 768);
    await checks(browser);
    if (browser.errors?.length) {
      console.log(`  uncaught: ${browser.errors.join("; ").slice(0, 500)}`);
      failed = true;
    }
  } catch (error) {
    check("ran to the end", false, error.stack?.slice(0, 600));
  } finally {
    await browser?.quit();
    proxy.close();
    // Only the process tree this script started.
    if (browser?.child.exitCode === null) {
      spawnSync("taskkill", ["/pid", String(browser.child.pid), "/t", "/f"]);
    }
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
// [tests/run-wallpaper.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
