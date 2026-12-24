// Behaviour that needs a real browser: To-Do by mouse and keyboard, the pinned
// card, hiding the clock's seconds, the shortcut limit, editor and icon
// uploads, focus and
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
      task("f"),
      task("g"),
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
  await click(browser, `${row(6)} .pin-btn`);
  check(
    "To-Do: a fourth and a fifth task can be pinned",
    (await stored(browser, "todos")).filter((item) => item.pinned).length ===
        5 && (await pinnedShown(browser)) === 5,
    `${await pinnedShown(browser)} shown`,
  );
  await click(browser, `${row(7)} .pin-btn`);
  check(
    "To-Do: a sixth pin is refused",
    (await stored(browser, "todos"))[6].pinned === false &&
      await browser.run(
        `return document.body.textContent.includes("maximum of 5");`,
      ),
  );
}

const pinnedShown = (browser) =>
  browser.run(
    `return document.querySelectorAll("#pinned-tasks-list li").length;`,
  );

// The pinned card with the longest tasks there can be, and with more stored
// pins than the limit.
async function pinned(browser) {
  const long = (n) => ({
    id: `p${n}`,
    text: `Task ${n}: write the quarterly report and send it on`
      .padEnd(50, "!").slice(0, 50),
    completed: false,
    pinned: true,
  });
  // Every task can be scrolled to, with nothing lying over it.
  const reachable = () =>
    browser.run(
      `const items = [...document.querySelectorAll("#pinned-tasks-list li")];
       return items.filter((li) => {
         li.scrollIntoView({ block: "center" });
         const r = li.getBoundingClientRect();
         return [r.top + 2, r.bottom - 2].every((y) =>
           li.contains(document.elementFromPoint(r.x + r.width / 2, y)));
       }).length;`,
    );
  const sideways = () =>
    browser.run(
      `const page = document.documentElement;
       return page.scrollWidth - page.clientWidth;`,
    );
  for (const [count, size] of [[5, [1366, 650]], [5, [1093, 520]],
    [7, [1366, 650]]]) {
    const todos = Array.from({ length: count }, (_, n) => long(n + 1));
    await open(browser, base({ todos }), { size });
    const at = `${count} stored pins at ${size.join("x")}`;
    check(`pinned card: ${at} all show`,
      (await pinnedShown(browser)) === count);
    if (flags.shots) {
      await shot(browser, `pinned-${count}-${size.join("x")}`);
    }
    const seen = await reachable();
    check(`pinned card: ${at} can all be reached`, seen === count, `${seen}`);
    check(`pinned card: ${at}, no sideways overflow`, (await sideways()) <= 0);
    check(
      `pinned card: ${at} stay stored as they were`,
      JSON.stringify(await stored(browser, "todos")) === JSON.stringify(todos),
    );
  }
}

async function shot(browser, name) {
  await mkdir(flags.shots, { recursive: true });
  await browser.shot(join(flags.shots, `${browser.name}-${name}.png`));
}

// The clock as `doc` draws it: which parts show, and how far the shown digits
// are from the middle.
const clockState = async (browser, doc = "document") =>
  JSON.parse(
    await browser.run(
      `const doc = ${doc};
       const view = doc.defaultView;
       const shows = (el) =>
         view.getComputedStyle(el).visibility === "visible" &&
         el.getClientRects().length > 0;
       const by = (id) => doc.getElementById(id);
       const digital = by("digital-clock-container");
       const parts = [...digital.children].filter((el) =>
         shows(el) && el.textContent.trim());
       const box = digital.getBoundingClientRect();
       const left = parts[0]?.getBoundingClientRect().left;
       const right = parts.at(-1)?.getBoundingClientRect().right;
       return JSON.stringify({
         text: parts.map((el) => el.textContent.trim()).join(""),
         offset: parts.length
           ? (left + right) / 2 - (box.left + box.right) / 2 : 0,
         digital: digital.getClientRects().length > 0,
         seconds: shows(by("clock-seconds")),
         colon: shows(by("clock-seconds-separator")),
         dot: by("analog-clock-container").getClientRects().length > 0 &&
           view.getComputedStyle(by("second-dot")).visibility === "visible",
         height: by("digital-clock-container").parentElement
           .getBoundingClientRect().height,
       });`,
    ),
  );

async function clock(browser) {
  const SECOND = `document.getElementById("second-tab").contentDocument`;
  await open(browser, base({ showDate: true }));
  // A second dashboard on the same storage, to be told of each change.
  await browser.run(
    `const frame = document.createElement("iframe");
     frame.id = "second-tab";
     frame.style.cssText =
       "position:fixed;left:-3000px;top:0;width:1366px;height:768px";
     frame.src = "index.html";
     document.body.append(frame);
     document.documentElement.dataset.sameDocument = "yes";`,
  );
  await waitFor("the second dashboard", () =>
    browser.run(
      `return ${SECOND}.body.classList.contains("loaded");`,
    ), 20);

  let now = await clockState(browser);
  check(
    "clock: seconds show by default, and nothing is stored",
    now.seconds && now.colon && /^\d\d:\d\d:\d\d(AM|PM)$/.test(now.text) &&
      (await stored(browser, "hideSeconds")) === null,
    JSON.stringify(now),
  );
  const tall = now.height;

  // The settings button reopens whichever settings were used last.
  const fullSettings = async () => {
    await click(browser, BUTTON);
    if (!(await popupState(browser)).dialog) {
      await click(browser, "#open-full-settings-btn");
    }
  };
  await fullSettings();
  if (flags.shots) {
    await browser.run(
      `${q("#fs-hide-seconds-toggle")}.closest(".fs-section")
         .scrollIntoView({ block: "start" });`,
    );
    await shot(browser, "settings-row");
  }
  await click(browser, "#fs-hide-seconds-toggle + .slider");
  now = await clockState(browser);
  check(
    "clock: the switch hides seconds and their colon at once",
    !now.seconds && !now.colon && /^\d\d:\d\d(AM|PM)$/.test(now.text) &&
      (await stored(browser, "hideSeconds")) === true &&
      await browser.run(
        `return document.documentElement.dataset.sameDocument === "yes";`,
      ),
    JSON.stringify(now),
  );
  check("clock: without seconds the digits are centred, at the same height",
    Math.abs(now.offset) <= 1.5 && now.height === tall,
    `off by ${now.offset}, height ${tall} then ${now.height}`);
  await sleep(200);
  const second = await clockState(browser, SECOND);
  check("clock: the second dashboard follows",
    !second.seconds && !second.colon, JSON.stringify(second));

  await click(browser, "#fs-clock-format-toggle + .slider");
  now = await clockState(browser);
  check("clock: 24 hour, seconds hidden, digits centred",
    /^\d\d:\d\d$/.test(now.text) && Math.abs(now.offset) <= 1.5,
    JSON.stringify(now));
  await press(browser, "Escape");
  if (flags.shots) await shot(browser, "clock-hidden-24h");
  await fullSettings();
  await click(browser, "#fs-clock-format-toggle + .slider");
  now = await clockState(browser);
  check("clock: back to 12 hour, AM or PM keeps its space",
    /(AM|PM)$/.test(now.text) && Math.abs(now.offset) <= 1.5,
    JSON.stringify(now));

  await click(browser, "#fs-clock-type-toggle + .slider");
  now = await clockState(browser);
  check("clock: analog, the second dot is hidden",
    !now.digital && !now.dot, JSON.stringify(now));
  await press(browser, "Escape");
  await sleep(1600);
  if (flags.shots) await shot(browser, "analog-hidden");

  const palette = async () => {
    await browser.run(
      `document.dispatchEvent(new KeyboardEvent("keydown",
         { key: "k", ctrlKey: true, bubbles: true }));`,
    );
    await sleep(400);
    for (const letter of "seconds") await press(browser, letter);
    await sleep(200);
  };
  await palette();
  if (flags.shots) await shot(browser, "palette");
  await press(browser, "Enter");
  await sleep(500);
  now = await clockState(browser);
  check("clock: the palette command shows the second dot again",
    now.dot && (await stored(browser, "hideSeconds")) === false,
    JSON.stringify(now));
  await sleep(200);
  check("clock: the second dashboard shows seconds again",
    (await clockState(browser, SECOND)).dot);

  await palette();
  await press(browser, "Enter");
  await sleep(500);
  check("clock: the palette command hides it again",
    !(await clockState(browser)).dot &&
      (await stored(browser, "hideSeconds")) === true);

  // Read at the moment the page is first shown: until then the clock is
  // transparent.
  const page = await readFile(join(browser.extension, "index.html"), "utf8");
  await writeFile(
    join(browser.extension, "first-paint.js"),
    `new MutationObserver((changes, observer) => {
       if (!document.body?.classList.contains("loaded")) return;
       observer.disconnect();
       document.documentElement.dataset.hiddenWhenShown = String(document
         .querySelector(".master-clock-container")
         .classList.contains("seconds-hidden"));
     }).observe(document.documentElement,
       { subtree: true, attributes: true, attributeFilter: ["class"] });`,
  );
  await writeFile(
    join(browser.extension, "first-paint.html"),
    page.replace("<head>", `<head><script src="first-paint.js"></script>`),
  );
  await browser.go("first-paint.html");
  await waitFor("the page to show", () =>
    browser.run(
      `return !!document.documentElement.dataset.hiddenWhenShown;`,
    ), 20);
  check("clock: a new tab is first shown with seconds already hidden",
    await browser.run(
      `return document.documentElement.dataset.hiddenWhenShown === "true";`,
    ));

  await open(browser, base({ showDate: true }));
  now = await clockState(browser);
  check("clock: with the setting removed seconds are back",
    now.seconds && now.colon, JSON.stringify(now));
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

// The full settings on their Shortcuts tab.
async function shortcutEditor(browser) {
  await click(browser, BUTTON);
  if (!(await popupState(browser)).dialog) {
    await click(browser, "#open-full-settings-btn");
  }
  await click(browser, "#fs-tab-shortcuts-button");
}

const ROWS = "#fs-shortcuts-editor-list .shortcut-editor-item";
const row = (n) => `${ROWS}:nth-child(${n})`;

// The centre of an element, without scrolling to it.
const centre = async (browser, selector) =>
  JSON.parse(
    await browser.run(
      `const r = ${q(selector)}.getBoundingClientRect();
       return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
    ),
  );

const scrollTop = (browser) =>
  browser.run(`return ${q(".fs-content")}.scrollTop;`);

const raw = (browser) =>
  browser.run(`return window.localStorage.getItem("userShortcuts");`);

async function add(browser, name, url) {
  await browser.run(
    `${q("#fs-add-shortcut-form")}.scrollIntoView({ block: "end" });
     const [name, url] = ${q("#fs-add-shortcut-form")}
       .querySelectorAll("input");
     name.value = ${JSON.stringify(name)};
     url.value = ${JSON.stringify(url)};`,
  );
  await click(browser, "#fs-add-shortcut-form button");
}

const message = (browser) =>
  browser.run(
    `return [...document.querySelectorAll(".ydd-custom-modal-overlay")]
       .map((el) => el.textContent.trim()).join(" | ");`,
  );

async function dismiss(browser) {
  await browser.run(
    `[...document.querySelectorAll(".ydd-custom-modal-overlay button")]
       .find((button) => button.textContent === "OK")?.click();`,
  );
  await sleep(400);
}

// Puts a file of the given kind on a row's icon input, as choosing it would.
// The logo has a clear surround and a half clear disc; the photo is the middle
// of a wallpaper screenshot; noise is the hardest there is to compress.
async function upload(browser, n, kind) {
  await browser.run(
    `const input = ${q(`${row(n)} input[type=file]`)};
     const canvas = document.createElement("canvas");
     const size = ${kind === "noise" ? 512 : 1024};
     canvas.width = canvas.height = size;
     const context = canvas.getContext("2d");
     const send = (type) => canvas.toBlob((blob) => {
       const files = new DataTransfer();
       files.items.add(new File([blob], "icon", { type: blob.type }));
       input.files = files.files;
       document.documentElement.dataset.uploaded = blob.type;
       input.dispatchEvent(new Event("change", { bubbles: true }));
     }, type, 0.92);
     delete document.documentElement.dataset.uploaded;
     if (${JSON.stringify(kind)} === "logo") {
       context.fillStyle = "rgba(37, 99, 235, 0.5)";
       context.beginPath();
       context.arc(512, 512, 440, 0, 7);
       context.fill();
       context.fillStyle = "#f59e0b";
       context.fillRect(312, 312, 400, 400);
       send("image/png");
     } else if (${JSON.stringify(kind)} === "noise") {
       const pixels = context.createImageData(size, size);
       for (let i = 0; i < pixels.data.length; i++) {
         pixels.data[i] = Math.random() * 256;
       }
       context.putImageData(pixels, 0, 0);
       send("image/png");
     } else {
       const photo = new Image();
       photo.onload = () => {
         const side = Math.min(photo.width, photo.height);
         context.drawImage(photo, (photo.width - side) / 2,
           (photo.height - side) / 2, side, side, 0, 0, size, size);
         send("image/jpeg");
       };
       photo.src = "assets/the-showcase/YDD-Field.png";
     }`,
  );
  await waitFor("the file", () =>
    browser.run(`return !!document.documentElement.dataset.uploaded;`), 20);
  await sleep(900);
}

// What a stored icon decodes to.
async function decoded(browser, src) {
  await browser.run(
    `delete document.documentElement.dataset.icon;
     const image = new Image();
     image.onload = () => {
       const canvas = document.createElement("canvas");
       canvas.width = image.width;
       canvas.height = image.height;
       const context = canvas.getContext("2d");
       context.drawImage(image, 0, 0);
       const alpha = (x, y) => context.getImageData(x, y, 1, 1).data[3];
       document.documentElement.dataset.icon = JSON.stringify({
         width: image.width, height: image.height,
         corner: alpha(1, 1), disc: alpha(64, 20), middle: alpha(64, 64),
       });
     };
     image.src = ${JSON.stringify(src)};`,
  );
  await waitFor("the icon", () =>
    browser.run(`return !!document.documentElement.dataset.icon;`), 20);
  return JSON.parse(
    await browser.run(`return document.documentElement.dataset.icon;`),
  );
}

async function shortcuts(browser) {
  // Icons as earlier versions stored them, on every fifth shortcut.
  const old = `data:image/png;base64,${
    (await readFile("assets/icons/icon128.png")).toString("base64")
  }`;
  const list = (count) =>
    Array.from({ length: count }, (_, n) => ({
      id: `s${n + 1}`,
      name: `Site ${n + 1}`,
      url: `https://site${n + 1}.example.com/`,
      ...(n % 5 === 0 && { customIcon: old }),
    }));
  const kept = async () =>
    (await stored(browser, "userShortcuts"))
      .filter((item) => /^s\d+$/.test(item.id) && Number(item.id.slice(1)) % 5 === 1)
      .every((item) => item.customIcon === old);
  const bar = () =>
    browser.run(
      `const items = [...document.querySelectorAll(".shortcut-item")];
       return JSON.stringify({ count: items.length, delay: Math.max(...items
         .map((el) => parseFloat(el.style.transitionDelay))) });`,
    ).then(JSON.parse);
  const rows = () =>
    browser.run(`return document.querySelectorAll("${ROWS}").length;`);

  await open(browser, base({ userShortcuts: list(20) }));
  const twenty = await bar();
  const before = list(59);
  await open(browser, base({ userShortcuts: before }), { size: [1366, 650] });
  check("shortcuts: opening changes nothing stored",
    (await raw(browser)) === JSON.stringify(before));

  await shortcutEditor(browser);
  await add(browser, "Sixty", "sixty.example.com");
  let items = await stored(browser, "userShortcuts");
  check("shortcuts: the 60th is added",
    items.length === 60 && items[59].name === "Sixty" &&
      (await rows()) === 60 && await kept());
  const sixty = await raw(browser);
  await add(browser, "Extra", "extra.example.com");
  const said = await message(browser);
  if (flags.shots) await shot(browser, "limit-message");
  check("shortcuts: the 61st is refused with a message",
    said.includes("You can add up to 60 shortcuts.") &&
      (await raw(browser)) === sixty, said);
  await dismiss(browser);

  const all = await bar();
  check("shortcuts: the bar shows 60, coming in no later than 20",
    all.count === 60 && all.delay === twenty.delay,
    `${JSON.stringify(all)} against ${JSON.stringify(twenty)}`);
  check("shortcuts: the editor has no sideways overflow",
    await browser.run(
      `const c = ${q(".fs-content")};
       return c.scrollWidth <= c.clientWidth;`,
    ));

  // Editing and reordering at the far end of the list.
  await browser.run(`${q(row(60))}.scrollIntoView({ block: "end" });`);
  await sleep(200);
  await click(browser, `${row(60)} .name-input`);
  await press(browser, "End");
  await press(browser, "X");
  await browser.run(`document.activeElement.blur();`);
  await sleep(300);
  items = await stored(browser, "userShortcuts");
  check("shortcuts: the 60th can be renamed", items[59].name === "SixtyX",
    items[59].name);

  await browser.run(`${q(row(60))}.scrollIntoView({ block: "end" });`);
  await sleep(200);
  if (flags.shots) await shot(browser, "editor-60");
  let at = await scrollTop(browser);
  // A mouse drag where the browser's automation can make one, otherwise the
  // same events made by script.
  if (browser.drag) {
    await browser.drag(
      await centre(browser, `${row(60)} .drag-handle`),
      await centre(browser, `${row(58)} .drag-handle`),
    );
  } else {
    await browser.run(
      `const from = ${q(row(60))}, to = ${q(row(58))};
       const data = new DataTransfer();
       const fire = (el, type) => el.dispatchEvent(new DragEvent(type,
         { bubbles: true, cancelable: true, dataTransfer: data }));
       fire(from, "dragstart");
       fire(to, "dragover");
       fire(to, "drop");
       fire(from, "dragend");`,
    );
  }
  await sleep(500);
  items = await stored(browser, "userShortcuts");
  check("shortcuts: dragging the last one up reorders",
    items.length === 60 && items[57].name === "SixtyX" && await kept(),
    items.slice(56).map((item) => item.name).join(", "));
  check("shortcuts: the list stays where it was scrolled after a drag",
    Math.abs((await scrollTop(browser)) - at) <= 2,
    `${at} then ${await scrollTop(browser)}`);

  at = await scrollTop(browser);
  await click(browser, `${row(59)} .action-btn.delete`);
  check("shortcuts: deleting near the end works and keeps the place",
    (await rows()) === 59 && Math.abs((await scrollTop(browser)) - at) <= 80,
    `${await rows()} rows, ${at} then ${await scrollTop(browser)}`);

  // Uploads.
  await upload(browser, 2, "logo");
  await upload(browser, 3, "photo");
  await upload(browser, 4, "noise");
  items = await stored(browser, "userShortcuts");
  for (const [n, kind] of [[1, "logo"], [2, "photo"], [3, "noise"]]) {
    const icon = items[n].customIcon || "";
    const facts = icon ? await decoded(browser, icon) : {};
    console.log(`  note: ${kind} stored as ${icon.slice(11, icon.indexOf(";"))
      }, ${icon.length} characters`);
    check(`shortcuts: the ${kind} is stored at 128px within 40 KB`,
      facts.width === 128 && facts.height === 128 && icon.length <= 40960,
      `${JSON.stringify(facts)}, ${icon.length}`);
    if (kind === "logo") {
      check("shortcuts: the logo keeps its transparency",
        facts.corner === 0 && Math.abs(facts.disc - 128) <= 4 &&
          facts.middle === 255, JSON.stringify(facts));
    }
  }
  check("shortcuts: existing icons are byte for byte as before", await kept());
  await browser.run(`${q(row(1))}.scrollIntoView({ block: "start" });`);
  await sleep(200);
  if (flags.shots) await shot(browser, "uploaded-editor");
  await press(browser, "Escape");
  await sleep(1500);
  if (flags.shots) await shot(browser, "uploaded-bar-1366x650");

  // Full storage.
  await shortcutEditor(browser);
  await browser.run(FILL(0));
  const full = await raw(browser);
  await add(browser, "Refused", "refused.example.com");
  await sleep(400);
  let warned = await message(browser);
  check("shortcuts: with storage full an add is refused and said so",
    warned.includes("could not be saved") && (await raw(browser)) === full &&
      (await rows()) === 59, warned);
  await dismiss(browser);
  await upload(browser, 6, "noise");
  warned = await message(browser);
  check("shortcuts: with storage full an icon is refused and nothing is lost",
    warned.includes("could not be saved") && (await raw(browser)) === full,
    warned);
  await dismiss(browser);
  await browser.run(`window.localStorage.clear();`);

  // More than the limit already stored.
  const over = list(65);
  await open(browser, base({ userShortcuts: over }), { size: [1920, 1080] });
  check("shortcuts: 65 stored all show", (await bar()).count === 65);
  if (flags.shots) await shot(browser, "stored-65-1920x1080");
  await shortcutEditor(browser);
  await add(browser, "Extra", "extra.example.com");
  warned = await message(browser);
  check("shortcuts: with 65 an add is refused and all stay",
    warned.includes("up to 60") && (await rows()) === 65 &&
      (await raw(browser)) === JSON.stringify(over), warned);
  await dismiss(browser);
}

const themes = await themeStorages();
const GROUPS = {
  todo,
  pinned,
  clock,
  shortcuts,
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
