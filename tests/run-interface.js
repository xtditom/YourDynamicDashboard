// Behaviour that needs a real browser: To-Do by mouse and keyboard, focus and
// Escape in the settings popup, the tab lists, the color painted before the
// modules load, fallback letters and a theme preset with full storage. Runs in
// headless Edge or Firefox with a throwaway profile.
//
//   node tests/run-interface.js [edge] [firefox]
//   options: --ref=<commit>   an older build, to compare with
//            --only=<text>    groups whose name contains the text
//            --axe=<file>     also run axe-core (axe.min.js, not in the
//                             repository) for the tab list rules
//            --shots=<directory> screenshots

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSERS, sleep, waitFor } from "./helpers/browsers.js";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((arg) => arg.startsWith("--")).map((arg) =>
    arg.slice(2).split("=")
  ),
);
const wanted = args.filter((arg) => !arg.startsWith("--"));

// Each theme as the app's own code stores it, made in Node.
async function themeStorages() {
  const realConsole = { ...console };
  const cases = [];
  const blank = async () => {
    const browser = setupBrowser();
    const tab = openTab();
    const { SettingsManager, THEMES } = await tab.load("modules/settings.js");
    const { secondStorage } = await tab.load("secondStorage.js");
    secondStorage.getImage = async () => null;
    const manager = Object.create(SettingsManager.prototype);
    manager.els = lazyElements({ tabs: [], panes: [], fontFamily: null });
    browser.window.__settingsManagerInstance = manager;
    manager.loadInitialState();
    browser.document.body = new FakeElement("body");
    return { browser, manager, THEMES };
  };
  const { THEMES } = await blank();
  for (const { id } of THEMES.normal) {
    for (const dark of [null, true, false]) {
      const app = await blank();
      const theme = app.THEMES.normal.find((item) => item.id === id);
      app.manager.applyNormalTheme(theme);
      if (dark !== null) {
        if (!app.manager.isDarkModeAvailableForTheme(theme)) continue;
        app.manager.applyDarkModePreference(dark);
      }
      cases.push({
        name: `${id}${dark === null ? "" : dark ? ", dark" : ", light"}`,
        entries: app.browser.storage.snapshot(),
      });
    }
  }
  for (const { id } of THEMES.gradient) {
    const app = await blank();
    app.manager.applyGradientTheme(
      app.THEMES.gradient.find((item) => item.id === id),
    );
    cases.push({
      name: id,
      gradient: true,
      entries: app.browser.storage.snapshot(),
    });
  }
  Object.assign(console, realConsole);
  return cases;
}

let failed = false;
function check(what, ok, detail = "") {
  if (!ok) failed = true;
  console.log(`  ${ok ? "PASS" : "FAIL"} ${what}${!ok && detail ? `: ${detail}` : ""}`);
}

const base = (extra = {}) => ({
  "welcomeShown_v3.0.0": "true",
  disableAnimations: true,
  userName: "Alex",
  fullSettingsEverOpened: true,
  userShortcuts: [
    { name: "github 1", url: "https://github.com/" },
    {
      name: "Zed",
      url: "https://example.com/",
      customIcon: "data:image/png;base64,AAAA",
    },
  ],
  ...extra,
});

// Puts values into storage (JSON, except those given as stored strings) and
// loads the dashboard.
async function open(browser, values, { raw = false, size = [1366, 768] } = {}) {
  await browser.go("privacy-policy.html");
  await browser.resize(...size);
  const entries = Object.entries(values).map(([key, value]) => [
    key,
    raw || key.startsWith("welcomeShown") ? value : JSON.stringify(value),
  ]);
  await browser.run(
    `window.localStorage.clear();
     for (const [key, value] of ${JSON.stringify(entries)}) {
       window.localStorage.setItem(key, value);
     }`,
  );
  await browser.go("index.html");
  await waitFor("the dashboard", () =>
    browser.run(
      `return document.body.classList.contains("loaded") &&
         document.fonts.status === "loaded";`,
    ), 20);
  await sleep(500);
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;

// A real click in the middle of an element.
async function click(browser, selector) {
  const at = JSON.parse(
    await browser.run(
      `const el = ${q(selector)};
       el.scrollIntoView({ block: "nearest" });
       const r = el.getBoundingClientRect();
       return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
    ),
  );
  await browser.click(...at);
  await sleep(450);
}

async function press(browser, name, options) {
  await browser.key(name, options);
  await sleep(120);
}

const focusOn = async (browser, selector) => {
  await browser.run(`${q(selector)}.focus();`);
  await sleep(50);
};

// What has focus, in words.
const FOCUSED = `
  const el = document.activeElement;
  return el === document.body ? "body"
    : el.id || el.getAttribute("aria-label") || el.className || el.tagName;
`;
const focused = (browser) => browser.run(FOCUSED);

const stored = async (browser, key) =>
  JSON.parse(
    await browser.run(
      `return window.localStorage.getItem(${JSON.stringify(key)}) || "null";`,
    ),
  );

const POPUP = "#settings-popup";
const BUTTON = "#settings-toggle-button";
const popupState = async (browser) =>
  JSON.parse(
    await browser.run(
      `const popup = ${q(POPUP)};
       return JSON.stringify({
         open: popup.classList.contains("visible"),
         inert: popup.hasAttribute("inert"),
         hidden: popup.getAttribute("aria-hidden"),
         expanded: ${q(BUTTON)}.getAttribute("aria-expanded"),
         inside: popup.contains(document.activeElement),
         inDialog: ${q("#full-settings-modal")}.contains(document.activeElement),
         dialog: !${q("#full-settings-modal")}.closest(".hidden"),
       });`,
    ),
  );

async function todo(browser) {
  const task = (id, extra = {}) => ({
    id,
    text: `Task ${id}`,
    completed: false,
    pinned: false,
    ...extra,
  });
  await open(browser, base({
    todos: [
      task("a", { pinned: true }),
      task("b"),
      task("c", { pinned: true }),
      task("d", { pinned: true }),
      task("e"),
    ],
  }));
  const card = () =>
    browser.run(
      `return ${q("#pinned-tasks-widget")}.getClientRects().length > 0;`,
    );
  check("To-Do: the pinned card is shown", await card());

  await click(browser, BUTTON);
  await click(browser, "#open-full-settings-btn");
  await click(browser, "#fs-tab-data-button");
  await click(browser, "#fs-todo-toggle + .slider");
  const todos = await stored(browser, "todos");
  check(
    "To-Do off: the pinned card goes and the pins stay",
    !(await card()) && (await stored(browser, "showTodo")) === false &&
      todos.filter((item) => item.pinned).length === 3,
  );
  await click(browser, "#fs-todo-toggle + .slider");
  check("To-Do on again: the pinned card is back", await card());
  await press(browser, "Escape");

  const row = (n) => `#todo-list .todo-item:nth-child(${n})`;
  await click(browser, "#todo-toggle-button");
  await click(browser, `${row(2)} .todo-text`);
  check(
    "To-Do: clicking the text opens an edit field with focus",
    await browser.run(
      `return document.activeElement?.className === "todo-edit-input" &&
         document.activeElement.value === "Task b";`,
    ) && (await stored(browser, "todos"))[1].completed === false,
    await focused(browser),
  );
  await press(browser, "Escape");
  check(
    "To-Do: Escape ends the edit and focus returns to the text",
    await browser.run(
      `return document.activeElement === ${q(`${row(2)} .todo-text`)} &&
         ${q("#todo-popup")}.classList.contains("visible");`,
    ),
    await focused(browser),
  );

  await click(browser, `${row(2)} .todo-checkbox`);
  check(
    "To-Do: clicking the checkbox completes the task",
    (await stored(browser, "todos"))[1].completed === true &&
      await browser.run(
        `return ${q(`${row(2)} .todo-checkbox`)}.checked &&
           !document.querySelector(".todo-edit-input");`,
      ),
  );

  await focusOn(browser, `${row(1)} .todo-checkbox`);
  await press(browser, "Space");
  check(
    "To-Do: Space on the checkbox completes and keeps focus there",
    (await stored(browser, "todos"))[0].completed === true &&
      await browser.run(
        `return document.activeElement ===
           ${q(`${row(1)} .todo-checkbox`)};`,
      ),
    await focused(browser),
  );
  await press(browser, "Tab");
  const onText = await focused(browser);
  await press(browser, "Enter");
  check(
    "To-Do: Tab reaches the text and Enter edits it",
    onText === "Edit task: Task a" &&
      await browser.run(
        `return document.activeElement?.className === "todo-edit-input";`,
      ),
    `${onText}, then ${await focused(browser)}`,
  );
  await press(browser, "Enter");
  await press(browser, "Tab");
  check(
    "To-Do: Tab goes on to the pin button",
    (await focused(browser)) === "Pin to Dashboard: Task a",
    await focused(browser),
  );

  // Bring it back, so that three are pinned again.
  await click(browser, `${row(1)} .todo-checkbox`);
  await click(browser, `${row(5)} .pin-btn`);
  check(
    "To-Do: a fourth pin is refused",
    (await stored(browser, "todos"))[4].pinned === false &&
      await browser.run(
        `return document.body.textContent.includes("maximum of 3");`,
      ),
  );
}

async function popup(browser) {
  await open(browser, base());
  const closed = await popupState(browser);
  check("popup: inert while closed", closed.inert && !closed.open);
  const reachable = await browser.run(
    `return [...${q(POPUP)}.querySelectorAll("button, input, select, a[href]")]
       .filter((el) => {
         el.focus();
         return document.activeElement === el;
       }).length;`,
  );
  check("popup: nothing in it takes focus while closed", reachable === 0,
    `${reachable} controls`);

  const reopen = async () => {
    await focusOn(browser, BUTTON);
    await press(browser, "Enter");
    await sleep(350);
  };
  await reopen();
  let now = await popupState(browser);
  check("popup: Enter on its button opens it", now.open && !now.inert);

  await focusOn(browser, `${POPUP} .settings-pane.active input[type=checkbox]`);
  await press(browser, "Escape");
  now = await popupState(browser);
  check(
    "popup: Escape on a switch closes it and focuses its button",
    !now.open && now.inert && now.expanded === "false" &&
      now.hidden === "true" &&
      (await focused(browser)) === "settings-toggle-button",
    `${JSON.stringify(now)}, focus ${await focused(browser)}`,
  );

  await reopen();
  await focusOn(browser, "#quick-tab");
  await press(browser, "Escape");
  now = await popupState(browser);
  check(
    "popup: Escape on a button closes it and focuses its button",
    !now.open && (await focused(browser)) === "settings-toggle-button",
  );

  await reopen();
  const field = await browser.run(
    `const el = [...${q(POPUP)}.querySelectorAll("input[type=text]")]
       .find((input) => input.getClientRects().length && !input.disabled);
     if (!el) return "";
     el.focus();
     return el.id;`,
  );
  await press(browser, "Escape");
  const first = await popupState(browser);
  const left = await focused(browser);
  await press(browser, "Escape");
  check(
    "popup: in a text field, Escape leaves the field, then closes",
    Boolean(field) && first.open && left === "body" &&
      !(await popupState(browser)).open,
    `field ${field}, after one ${left}`,
  );

  await reopen();
  await focusOn(browser, "#open-full-settings-btn");
  await press(browser, "Enter");
  await sleep(400);
  now = await popupState(browser);
  check(
    "popup: opening full settings moves focus into the dialog",
    now.dialog && now.inDialog && now.inert,
    `${JSON.stringify(now)}, focus ${await focused(browser)}`,
  );
  await focusOn(browser, "#open-mini-settings-btn");
  await press(browser, "Enter");
  await sleep(400);
  now = await popupState(browser);
  check(
    "popup: back to mini settings keeps focus on the settings button",
    !now.dialog && now.open && !now.inert &&
      (await focused(browser)) === "settings-toggle-button",
    `${JSON.stringify(now)}, focus ${await focused(browser)}`,
  );
  await browser.click(600, 300);
  await sleep(350);
  now = await popupState(browser);
  check("popup: a click outside closes it", !now.open && now.inert);

  // Last: in Firefox, Tab can carry focus out of the page to the toolbar.
  await browser.run(`document.activeElement.blur();`);
  let entered = 0;
  for (let i = 0; i < 30; i++) {
    await press(browser, "Tab");
    const at = await popupState(browser);
    if (at.inside || at.inDialog) entered++;
  }
  check("popup: Tab never enters a closed panel", entered === 0, `${entered}`);
}

// A tab list is one Tab stop, and arrows, Home and End select.
async function tabList(browser, name, list, count) {
  const state = async () =>
    JSON.parse(
      await browser.run(
        `const tabs = [...${q(list)}.querySelectorAll('[role="tab"]')];
         return JSON.stringify({
           selected: tabs.findIndex((t) =>
             t.getAttribute("aria-selected") === "true"),
           focused: tabs.indexOf(document.activeElement),
           stops: tabs.filter((t) => t.tabIndex === 0).length,
           panels: tabs.every((t) => {
             const panel = document.getElementById(
               t.getAttribute("aria-controls"));
             return panel?.getAttribute("role") === "tabpanel" &&
               panel.getAttribute("aria-labelledby") === t.id &&
               (panel.getClientRects().length > 0) ===
                 (t.getAttribute("aria-selected") === "true");
           }),
           role: ${q(list)}.getAttribute("role"),
         });`,
      ),
    );
  const is = (at, index) =>
    at.selected === index && at.focused === index && at.stops === 1 &&
    at.panels && at.role === "tablist";
  await focusOn(browser, `${list} [role="tab"][aria-selected="true"]`);
  const steps = [];
  const walk = async (key, index) => {
    await press(browser, key);
    const at = await state();
    if (!is(at, index)) steps.push(`${key}: ${JSON.stringify(at)}`);
  };
  for (let i = 1; i < count; i++) await walk("ArrowRight", i);
  await walk("ArrowRight", 0);
  await walk("ArrowLeft", count - 1);
  await walk("Home", 0);
  await walk("End", count - 1);
  await walk("Home", 0);
  check(`${name}: arrows, Home and End move and select`, !steps.length,
    steps.slice(0, 3).join("; "));
  await press(browser, "Tab");
  const after = await state();
  check(`${name}: Tab leaves the list into the panel`, after.focused === -1,
    JSON.stringify(after));
}

async function axe(browser, name) {
  if (!flags.axe) return;
  await browser.run(await readFile(flags.axe, "utf8") + "\nwindow.axe = axe;");
  await browser.run(
    `window.axeResult = "";
     window.axe.run(document, { runOnly: { type: "rule", values: [
       "aria-required-children", "aria-required-parent", "aria-allowed-attr",
       "aria-allowed-role", "aria-valid-attr", "aria-valid-attr-value",
       "tabindex",
     ] } }).then((result) => {
       window.axeResult = JSON.stringify(result.violations.map((violation) => ({
         id: violation.id,
         nodes: violation.nodes.map((node) => node.target.join(" ")),
       })));
     });`,
  );
  await waitFor("axe", () => browser.run(`return window.axeResult;`), 60);
  const violations = JSON.parse(await browser.run(`return window.axeResult;`));
  // The AI tools popup's tabs are not part of this work; they are listed.
  const settings = violations.filter((violation) =>
    violation.nodes.some((node) => !/tool-tab|ai-tools/.test(node))
  );
  check(`${name}: axe finds no tab list violation in the settings`,
    !settings.length, JSON.stringify(settings).slice(0, 400));
  const others = violations.filter((violation) => !settings.includes(violation));
  if (others.length) {
    console.log(`  elsewhere, axe: ${JSON.stringify(others).slice(0, 300)}`);
  }
}

async function tabs(browser) {
  await open(browser, base());
  await click(browser, BUTTON);
  await tabList(browser, "mini settings tabs", ".settings-tabs", 2);
  await axe(browser, "mini settings");
  await click(browser, "#open-full-settings-btn");
  await tabList(browser, "full settings tabs", ".fs-tabs", 5);
  await axe(browser, "full settings");
  let outside = 0;
  for (const shift of [false, true]) {
    for (let i = 0; i < 40; i++) {
      await press(browser, "Tab", { shift });
      if (!(await popupState(browser)).inDialog) outside++;
    }
  }
  check("full settings: Tab stays in the dialog", outside === 0, `${outside}`);
  await press(browser, "Escape");
  check("full settings: Escape closes it", !(await popupState(browser)).dialog);
}

// The page without its modules shows what is painted before they run.
async function prepaint(browser, themes) {
  const page = await readFile(join(browser.extension, "index.html"), "utf8");
  await writeFile(
    join(browser.extension, "prepaint.html"),
    page.replace(/<script type="module"[^>]*><\/script>/, ""),
  );
  const COLOR = `return getComputedStyle(document.body).backgroundColor;`;
  const mismatched = [];
  for (const { name, gradient, entries } of themes) {
    await open(browser, {
      ...entries,
      "welcomeShown_v3.0.0": "true",
      disableAnimations: "true",
    }, { raw: true });
    const applied = await browser.run(
      gradient
        ? `const probe = document.createElement("div");
           probe.style.color = document.body.style
             .getPropertyValue("--gradient-color-1");
           document.body.append(probe);
           const color = getComputedStyle(probe).color;
           probe.remove();
           return color;`
        : COLOR,
    );
    await browser.go("prepaint.html");
    await waitFor("the page", () =>
      browser.run(`return document.readyState === "complete";`));
    await sleep(100);
    const painted = await browser.run(COLOR);
    if (painted !== applied) {
      mismatched.push(`${name}: ${painted} then ${applied}`);
    }
  }
  check(
    `pre-paint: ${themes.length} themes and modes start in their own color`,
    !mismatched.length,
    `${mismatched.length} differ: ${mismatched.slice(0, 6).join("; ")}`,
  );
}

// The letter is large bold text, for which WCAG asks 3:1.
const CONTRAST = `
  const parse = (value) => {
    const n = value.match(/[\\d.]+/g).map(Number);
    return { rgb: n.slice(0, 3), a: n[3] ?? 1 };
  };
  const over = (top, under) =>
    top.rgb.map((c, i) => c * top.a + under[i] * (1 - top.a));
  const light = (rgb) => {
    const [r, g, b] = rgb.map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const color = (value) => {
    const probe = document.createElement("div");
    probe.style.color = value;
    document.body.append(probe);
    const result = parse(getComputedStyle(probe).color);
    probe.remove();
    return result;
  };
  const letter = document.querySelector(".shortcut-fallback-text");
  if (!letter) return 0;
  const style = getComputedStyle(letter);
  if (parseFloat(style.fontSize) < 18.66 || Number(style.fontWeight) < 700) {
    return 0;
  }
  const icon = parse(getComputedStyle(letter.parentElement).backgroundColor);
  const unders = document.body.classList.contains("gradient-mode-active")
    ? ["--gradient-color-1", "--gradient-color-2"].map((name) =>
      color(document.body.style.getPropertyValue(name)).rgb)
    : [parse(getComputedStyle(document.body).backgroundColor).rgb];
  const text = parse(getComputedStyle(letter).color);
  return Math.min(...unders.map((under) => {
    const back = over(icon, under);
    const front = over(text, back);
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }));
`;

async function letters(browser, themes) {
  const low = [];
  let worst = Infinity;
  for (const { name, entries } of themes) {
    const shortcuts = base().userShortcuts;
    await open(browser, {
      ...entries,
      "welcomeShown_v3.0.0": "true",
      disableAnimations: "true",
      userShortcuts: JSON.stringify(shortcuts),
    }, { raw: true });
    await waitFor("the fallback letter", () =>
      browser.run(`return !!${q(".shortcut-fallback-text")};`), 10);
    const ratio = await browser.run(CONTRAST);
    worst = Math.min(worst, ratio);
    if (ratio < 3) low.push(`${name} ${ratio.toFixed(1)}`);
    if (flags.shots && ["default-dark", "theme-1", "theme-5"].includes(name)) {
      await mkdir(flags.shots, { recursive: true });
      await browser.shot(
        join(flags.shots, `${browser.name}-letter-${name}.png`),
      );
    }
  }
  console.log(`  lowest letter contrast ${worst.toFixed(2)}:1`);
  check(`fallback letters: readable on ${themes.length} themes and modes`,
    !low.length, `${low.length} under 3:1: ${low.join(", ")}`);
}

// Fills storage, then leaves a little room, so that the first values of a theme
// fit and the later, longer ones do not.
const FILL = (room) => `
  const storage = window.localStorage;
  let size = 1 << 22, index = 0;
  while (size >= 1) {
    try {
      storage.setItem("filler" + index, "x".repeat(size));
      index++;
    } catch {
      size >>= 1;
    }
  }
  for (let i = 0; i < index; i++) {
    const value = storage.getItem("filler" + i);
    if (value.length > ${room}) {
      storage.setItem("filler" + i, value.slice(${room}));
      break;
    }
  }
`;

// What applying a theme saves, and what the page shows of it.
async function fullStorage(browser) {
  const SNAPSHOT = `
    const storage = window.localStorage;
    return JSON.stringify([
      Object.keys(storage).filter((key) =>
        /^(custom-|normalThemeId|gradient|darkMode|autoTheme|transparency|grayscale)/
          .test(key)).sort().map((key) => [key, storage.getItem(key)]),
      document.body.style.getPropertyValue("--bg-primary"),
      document.body.style.getPropertyValue("--gradient-color-1"),
      document.body.getAttribute("data-theme-id"),
    ]);
  `;
  const fresh = async () => {
    await open(browser, base({ autoTheme: false }));
    await click(browser, BUTTON);
    await click(browser, "#look-tab");
  };
  const pick = async (index) => {
    await browser.run(
      `document.querySelectorAll(".mini-theme-swatch")[${index}].id =
         "swatch-under-test";`,
    );
    await click(browser, "#swatch-under-test");
  };
  const snapshot = async () => JSON.parse(await browser.run(SNAPSHOT));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const partial = [];
  let refused = 0;
  // The third normal swatch and the first gradient one.
  for (const [name, index] of [["Sakura", 2], ["Glacier", 3]]) {
    await fresh();
    await pick(index);
    // Everything it saves when there is room.
    const [whole] = await snapshot();
    for (const room of [0, 40, 120, 300, 600]) {
      await fresh();
      await browser.run(FILL(room));
      const before = await snapshot();
      await pick(index);
      const after = await snapshot();
      if (same(after, before)) refused++;
      else if (!same(after[0], whole)) partial.push(`${name}, ${room}`);
    }
  }
  check(
    "full storage: a preset is saved whole or not at all",
    !partial.length && refused > 0,
    partial.length
      ? `partly saved: ${partial.join("; ")}`
      : "storage never refused a theme",
  );
  await browser.run(`window.localStorage.clear();`);
}

const themes = await themeStorages();
const GROUPS = {
  todo,
  popup,
  tabs,
  prepaint: (browser) => prepaint(browser, themes),
  letters: (browser) => letters(browser, themes),
  storage: fullStorage,
};

for (const browserName of wanted.length ? wanted : ["edge"]) {
  const config = BROWSERS[browserName];
  if (!config || !existsSync(config.path)) {
    console.log(`\n${browserName}: not available, NOT VERIFIED.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-interface-"));
  let browser = null;
  try {
    browser = await config.start(config.path, work, flags);
    browser.name = browserName;
    console.log(`\n${browser.version}: ${flags.ref || "working copy"}`);
    for (const [name, group] of Object.entries(GROUPS)) {
      if (flags.only && !name.includes(flags.only)) continue;
      try {
        await group(browser);
      } catch (error) {
        check(`${name} ran to the end`, false, error.message.slice(0, 300));
      }
    }
    if (browser.errors?.length) {
      console.log(`  uncaught: ${browser.errors.join("; ").slice(0, 500)}`);
      failed = true;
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
