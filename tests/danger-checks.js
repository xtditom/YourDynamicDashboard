// Destructive controls in a real browser (the `danger` group of run-interface.js).
// There are two kinds: red at all times, and red under the pointer only.
// Themes, gradients, transparency and wallpapers may change neither.

import { crc32, deflateSync } from "node:zlib";
import { sleep, waitFor } from "./helpers/browsers.js";

const RED = "rgb(196, 43, 43)"; // #c42b2b
const DARKER = "rgb(169, 34, 34)"; // #a92222, pointer on a red button
const WHITE = "rgb(255, 255, 255)";
const REDS = [RED, DARKER, "rgb(143, 28, 28)"];

const VERDICTS = {
  // Red before the pointer is anywhere near, and darker under it.
  atRest: ({ rest, hover }) =>
    rest.bg === RED && rest.ink === WHITE && REDS.includes(hover.bg) &&
    hover.ink === WHITE,
  // Ordinary until pointed at; a red drawing turns white with the button.
  onHover: ({ rest, hover }) =>
    !REDS.includes(rest.bg) && REDS.includes(hover.bg) &&
    hover.ink === WHITE && ["", WHITE].includes(hover.icon),
};

function wallpaper() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const [width, height] = [96, 54];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = [0];
    for (let x = 0; x < width; x++) {
      row.push(40 + 2 * x, 80 + 2 * y, 160);
    }
    rows.push(Buffer.from(row));
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

const ICON = `data:image/png;base64,${wallpaper()}`;

// One of everything that can be deleted, reset or cleared.
const THINGS = {
  userShortcuts: [
    { name: "github", url: "https://github.com/", customIcon: ICON },
    { name: "Example", url: "https://example.com/" },
  ],
  keyMap: { search: { key: "j", enabled: true } },
  todos: [{ id: "a", text: "Task a", completed: false, pinned: false }],
  customQuotes: [{ id: "q1", text: "A quote", author: "" }],
  worldClocks: [{ id: "c1", label: "Tokyo", timeZone: "Asia/Tokyo" }],
  customApps: [
    { id: "custom-app-x", name: "Mine", url: "https://example.com/", icon: ICON },
  ],
  googleAppOverrides: { "app-default-gmail": { name: "Mail" } },
  customAiTools: [
    { id: "custom-ai-x", name: "Helper", url: "https://example.com/", icon: ICON },
  ],
  customSearchEngines: [{
    id: "custom-search-x",
    name: "Own engine",
    url: "https://example.com/?q=",
    icon: ICON,
    queryParams: ["q"],
    queryParam: "q",
  }],
  searchHistory: [{ query: "one", engineId: "google", timestamp: Date.now() }],
  userSavedThemes: [{
    id: "preset-x",
    name: "Preset 1",
    type: "dark",
    colors: Object.fromEntries(
      [
        "--bg-primary",
        "--bg-secondary",
        "--bg-tertiary",
        "--accent-color",
        "--text-primary",
        "--text-secondary",
        "--text-placeholder",
        "--glow-color",
      ].map((key) => [key, key.startsWith("--text") ? "#eeeeee" : "#223344"]),
    ),
  }],
};

export async function danger(browser, tools) {
  const { base, check, click, open, press, q, flags, themes } = tools;

  const look = async (selector) =>
    JSON.parse(
      await browser.run(
        `const el = ${q(selector)};
         if (!el || !el.getClientRects().length) return "null";
         const style = getComputedStyle(el);
         const shape = el.querySelector(
           "svg [fill]:not([fill='none']), svg [stroke]:not([stroke='none'])");
         const filled = shape && shape.getAttribute("fill") &&
           shape.getAttribute("fill") !== "none";
         return JSON.stringify({
           bg: style.backgroundColor,
           ink: style.color,
           icon: shape
             ? getComputedStyle(shape)[filled ? "fill" : "stroke"]
             : "",
         });`,
      ),
    );

  const pointAt = async (selector) => {
    const [x, y] = JSON.parse(
      await browser.run(
        `const el = ${q(selector)};
         el.scrollIntoView({ block: "nearest" });
         const r = el.getBoundingClientRect();
         return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
      ),
    );
    await browser.move(x, y);
    await sleep(350);
  };

  let found = {};
  const measure = async (name, kind, selector) => {
    await browser.move(2, 300);
    await sleep(350);
    const rest = await look(selector);
    if (!rest) {
      found[name] = { kind, missing: true };
      return;
    }
    await pointAt(selector);
    found[name] = { kind, rest, hover: await look(selector) };
  };

  // Marks a dialog's button by its text, to point at it.
  const button = async (text) => {
    await waitFor(`the ${text} button`, () =>
      browser.run(
        `for (const old of document.querySelectorAll("[data-probe]")) {
           old.removeAttribute("data-probe");
         }
         const match = [...document.querySelectorAll(
           ".ydd-custom-modal-overlay button")]
           .find((b) => b.textContent.trim() === ${JSON.stringify(text)});
         match?.setAttribute("data-probe", "");
         return Boolean(match);`,
      ), 5);
    await sleep(350);
    return "[data-probe]";
  };
  const escape = async () => {
    await press(browser, "Escape");
    await sleep(450);
  };
  // Closes dialogs and popups, whatever is open.
  const closeAll = async () => {
    for (let n = 0; n < 4; n++) await escape();
  };
  const fullSettings = async (tab) => {
    await click(browser, "#settings-toggle-button");
    await click(browser, "#open-full-settings-btn");
    await click(browser, `#fs-tab-${tab}-button`);
  };
  const upload = async () => {
    await browser.run(
      `const bytes = Uint8Array.from(atob("${ICON.split(",")[1]}"),
         (c) => c.charCodeAt(0));
       const transfer = new window.DataTransfer();
       transfer.items.add(
         new window.File([bytes], "wall.png", { type: "image/png" }));
       const input = document.getElementById("bg-file-input");
       input.files = transfer.files;
       input.dispatchEvent(new window.Event("change", { bubbles: true }));`,
    );
    await waitFor("the wallpaper", () =>
      browser.run(`return document.body.classList.contains("has-custom-bg");`));
    await sleep(600);
  };

  // An uploaded wallpaper is kept in IndexedDB, which open() does not clear.
  // Left there, it would be under every later case and every later group.
  const forgetWallpaper = async () => {
    await browser.go("privacy-policy.html");
    await browser.run(
      `window.localStorage.clear();
       const request = window.indexedDB.deleteDatabase("YDD_Storage");
       request.onsuccess = () => window.localStorage.setItem("__gone", "1");`,
    );
    await waitFor("the wallpaper to be forgotten", () =>
      browser.run(`return window.localStorage.getItem("__gone") === "1";`), 10);
    await browser.run(`window.localStorage.clear();`);
  };

  // Every value as its stored string, a theme's among them.
  const values = (theme, extra = {}) => ({
    ...theme,
    ...Object.fromEntries(
      Object.entries(base({ ...THINGS, ...extra })).map(([key, value]) => [
        key,
        key.startsWith("welcomeShown") ? value : JSON.stringify(value),
      ]),
    ),
    // A kept original, so that there is recovered data to delete.
    "ydd_recovery:todos": JSON.stringify([{ savedAt: null, value: "[]" }]),
  });

  async function walk(theme, extra, walled) {
    found = {};
    await open(browser, values(theme, extra), { raw: true });
    if (walled) {
      await upload();
      // Before the full settings are used, as the button reopens what was last.
      await click(browser, "#settings-toggle-button");
      await click(browser, "#look-tab");
      await measure("Mini Remove wallpaper", "onHover", "#remove-bg-button");
      await closeAll();
    }

    await fullSettings("data");
    const EXTRAS = "#fs-tab-data .fs-backup-controls";
    await measure("Reset All", "atRest", `${EXTRAS} .ydd-button--danger`);
    await click(browser, `${EXTRAS} .ydd-button--danger`);
    await measure("Reset All: Yes", "onHover", await button("Yes"));
    await escape();
    await measure(
      "recovered data Delete",
      "onHover",
      `${EXTRAS} .ydd-button--danger-hover`,
    );
    await click(browser, `${EXTRAS} .ydd-button--danger-hover`);
    await measure("recovered data: Yes", "onHover", await button("Yes"));
    await escape();

    await measure("Reset Keyboard Shortcuts", "atRest", "#fs-reset-keys");
    await click(browser, "#fs-reset-keys");
    await measure("reset keys: Yes", "onHover", await button("Yes"));
    await escape();

    await click(browser, "#fs-tab-shortcuts-button");
    const ROW = "#full-settings-modal .shortcut-editor-item";
    await measure("shortcut delete", "onHover", `${ROW} .action-btn.delete`);
    await measure("custom icon reset", "onHover", `${ROW} .action-btn.reset`);

    await click(browser, "#fs-tab-appearance-button");
    if (walled) {
      await measure("Remove wallpaper", "onHover", "#fs-remove-bg");
    }
    const PRESET = "#full-settings-modal .saved-preset-button .delete-preset";
    await measure("saved theme delete", "atRest", PRESET);
    if (walled) {
      // A theme asks only before it removes a random or frozen background; an
      // uploaded wallpaper is kept without asking.
      await browser.run(
        `window.localStorage.setItem("randomBgMode", '"random"');`,
      );
      await click(browser, "#full-settings-modal .saved-preset-button");
      await measure("theme over wallpaper: OK", "onHover", await button("OK"));
      await escape();
      await browser.run(`window.localStorage.removeItem("randomBgMode");`);
    }

    await click(browser, "#fs-tab-general-button");
    for (const [name, opener] of [
      ["quote delete", ".fs-manage-quotes"],
      ["world clock delete", ".fs-manage-clocks"],
    ]) {
      await click(browser, `#full-settings-modal ${opener}`);
      await measure(
        name,
        "onHover",
        ".ydd-list-modal .ydd-list-item .ydd-button--danger-hover",
      );
      await escape();
    }
    await closeAll();

    await click(browser, "#todo-toggle-button");
    await measure("task delete", "onHover", "#todo-list .delete-btn");
    await closeAll();

    await click(browser, "#apps-toggle-button");
    await click(browser, "#apps-edit-button");
    await click(browser, '#apps-grid [data-app-id="custom-app-x"]');
    await click(browser, "#apps-more-button");
    const appDelete = await button("Delete");
    await measure("app delete", "atRest", appDelete);
    await click(browser, appDelete);
    await measure("app delete: Yes", "onHover", await button("Yes"));
    await escape();
    await browser.run(
      `const page = window.wrappedJSObject || window;
       page.YD_Apps.openAppModal(page.YD_Apps.getAppById("app-default-gmail"));`,
    );
    await sleep(500);
    await measure("app Reset", "atRest", ".ydd-add-app-reset");
    await click(browser, ".ydd-add-app-reset");
    await measure("app Reset: Yes", "onHover", await button("Yes"));
    await escape();
    await closeAll();

    await click(browser, "#ai-tools-toggle-button");
    await click(browser, "#tool-edit-button");
    await click(browser, "#ai-tools-list .custom-tool-action");
    await measure("AI tool delete", "atRest", await button("Delete"));
    await closeAll();

    await browser.run(
      `(window.wrappedJSObject || window).YD_Search.buildHistoryModal();`,
    );
    await sleep(500);
    await measure("history Clear All", "onHover", ".sh-clear-btn");
    await measure(
      "history entry delete",
      "onHover",
      "#sh-modal-overlay .sh-delete-btn",
    );
    await click(browser, ".sh-clear-btn");
    await measure("clear history: confirm", "onHover", await button("Clear All"));
    await escape();
    await closeAll();

    await click(browser, "#search-provider-button");
    await click(browser, "#custom-search-engine-action");
    await measure("engine delete", "onHover", ".custom-search-delete");
    await click(browser, ".custom-search-delete");
    await measure("engine delete: Yes", "onHover", await button("Yes"));
    await escape();
    await closeAll();

    return found;
  }

  const judge = (name, results) => {
    for (const [kind, label] of [
      ["atRest", "red at rest"],
      ["onHover", "red under the pointer only"],
    ]) {
      const mine = Object.entries(results).filter(([, r]) => r.kind === kind);
      const bad = mine.filter(([, r]) => r.missing || !VERDICTS[kind](r));
      check(
        `danger, ${name}: ${mine.length} controls ${label}`,
        !bad.length,
        bad.map(([control, r]) =>
          r.missing
            ? `${control} not shown`
            : `${control} ${r.rest.bg}/${r.rest.ink} then ` +
              `${r.hover.bg}/${r.hover.ink} ${r.hover.icon}`
        ).join("; "),
      );
    }
  };

  const themed = (wanted) =>
    themes.find(wanted)?.entries ??
      (() => {
        throw new Error("No such theme case.");
      })();
  const contexts = [
    ["default", {}, {}, false],
    ["light theme", themed((t) => t.name.endsWith(", light")), {}, false],
    ["gradient", themed((t) => t.gradient), {}, false],
    [
      "wallpaper and transparency",
      {},
      { transparencyActive: true },
      true,
    ],
  ];
  await forgetWallpaper();
  for (const [name, theme, extra, walled] of contexts) {
    try {
      judge(name, await walk(theme, extra, walled));
      if (flags.shots) await shoot(name, theme, extra, walled);
    } catch (error) {
      check(`danger, ${name}: walked through`, false,
        `${error.message} after ${Object.keys(found).join(", ")}`);
    }
  }

  // Reset All in every theme, gradient and wallpaper there is.
  await forgetWallpaper();
  const wrong = [];
  const cases = [
    ...themes.map((t) => [t.name, t.entries, false]),
    ...themes.filter((t) => t.gradient).slice(0, 3)
      .map((t) => [`${t.name} with wallpaper`, t.entries, true]),
    ["wallpaper", {}, true],
  ];
  for (const [name, theme, walled] of cases) {
    await open(browser, values(theme), { raw: true });
    if (walled) await upload();
    await fullSettings("data");
    const seen = await look("#fs-tab-data .ydd-button--danger");
    if (seen?.bg !== RED || seen.ink !== WHITE) {
      wrong.push(`${name}: ${seen?.bg}/${seen?.ink}`);
    }
    const shown = await browser.run(
      `return document.body.classList.contains("has-custom-bg");`);
    if (shown !== walled) {
      wrong.push(`${name}: wallpaper ${shown ? "left over" : "missing"}`);
    }
  }
  check(
    `danger: Reset All is red in all ${cases.length} themes and wallpapers`,
    !wrong.length,
    wrong.join("; "),
  );
  await forgetWallpaper();

  async function shoot(name, theme, extra, walled) {
    const file = (what) =>
      `${flags.shots}/${browser.name}-danger-${name.replaceAll(" ", "-")}-` +
      `${what}.png`;
    await open(browser, values(theme, extra), { raw: true });
    if (walled) await upload();
    await fullSettings("data");
    await browser.shot(file("reset-all"));
    await click(browser, "#fs-tab-data .fs-backup-controls .ydd-button--danger");
    await pointAt(await button("Yes"));
    await browser.shot(file("reset-all-confirm-hover"));
    await escape();
    await click(browser, "#fs-reset-keys");
    await pointAt(await button("Yes"));
    await browser.shot(file("reset-keys-confirm-hover"));
    await escape();
    await closeAll();
  }
}
// [tests/danger-checks.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
