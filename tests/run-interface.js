// Behaviour that needs a real browser: To-Do by mouse and keyboard, the pinned
// card, hiding the clock's seconds, the shortcut limit, editor and icon
// uploads, custom quotes in their dialog and on the card, world clocks in
// their dialog and under the date, focus and
// Escape in the settings popup, destructive controls, controls kept current and
// in place, the tab lists, the color painted before the
// modules load, fallback letters, a theme preset with full storage, what the
// keyboard reaches with dialogs open, the recent searches list, and the
// settings that follow the widgets shown. Runs in headless Edge or Firefox with
// a throwaway profile.
//
//   node tests/run-interface.js [edge] [firefox]
//   options: --ref=<commit>   an older build, to compare with
//            --only=<text>    groups whose name contains the text
//            --axe=<file>     also run axe-core (axe.min.js, not in the
//                             repository) for the tab list rules
//            --shots=<directory> screenshots
//            --live           world clocks: search the real Open-Meteo instead
//                             of the recorded answers

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BROWSERS,
  otherTab,
  sleep,
  waitFor,
} from "./helpers/browsers.js";
import { openTab, setupBrowser } from "./helpers/env.js";
import { FakeElement, lazyElements } from "./helpers/dom.js";
import { danger } from "./danger-checks.js";
import { inplace } from "./inplace-checks.js";
import { motion } from "./motion-checks.js";
import { recent, rows, widgetsettings } from "./refinement-checks.js";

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
  const hover = async (selector) => {
    const at = JSON.parse(await browser.run(
      `const r = ${q(selector)}.getBoundingClientRect();
       return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
    ));
    await browser.move(...at);
    await sleep(350);
  };
  const away = async () => {
    await browser.move(900, 700);
    await sleep(350);
  };
  // Which of the row's pencil, pin and delete can be seen: "111" is all.
  const actions = (n) =>
    browser.run(
      `return [...${q(row(n))}.querySelectorAll(".action-btn")].map((b) =>
         Number(getComputedStyle(b).opacity) > 0.9 ? 1 : 0).join("");`,
    );
  // The checkbox as drawn: seen, round, not masked into another shape, ringed.
  const box = async (n) =>
    JSON.parse(await browser.run(
      `const el = ${q(`${row(n)} .todo-checkbox`)};
       const s = getComputedStyle(el);
       const r = el.getBoundingClientRect();
       return JSON.stringify({
         seen: r.width >= 17 && r.height >= 17 && Number(s.opacity) === 1 &&
           s.visibility === "visible",
         round: s.borderRadius === "50%" &&
           (s.maskImage || s.webkitMaskImage || "none") === "none",
         ringed: s.boxShadow !== "none",
         outline: s.outlineStyle === "none" ? 0 : parseFloat(s.outlineWidth),
       });`,
    ));
  const taskTexts = () =>
    browser.run(
      `return [...document.querySelectorAll("#todo-list .todo-text")]
         .map((el) => el.textContent.replace("Task ", "")).join("");`,
    );
  const completed = async (n) => (await stored(browser, "todos"))[n].completed;
  const editing = () =>
    browser.run(
      `return document.activeElement?.classList.contains("todo-edit-input")
         ? document.activeElement.value : null;`,
    );
  const has = (selector) =>
    browser.run(`return document.activeElement === ${q(selector)};`);

  await click(browser, "#todo-toggle-button");
  await away();
  const atRest = [await actions(1), await actions(2), await box(2)];
  check(
    "To-Do at rest: a round checkbox, and no buttons but a pinned task's pin",
    atRest[0] === "010" && atRest[1] === "000" && atRest[2].seen &&
      atRest[2].round && !atRest[2].ringed,
    JSON.stringify(atRest),
  );
  if (flags.shots) await shot(browser, "todo-rest");

  await hover(`${row(2)} .todo-text`);
  const over = [await actions(2), await actions(5), await box(2)];
  check(
    "To-Do hover: pencil, pin and delete appear; the checkbox stays a checkbox",
    over[0] === "111" && over[1] === "000" && over[2].seen && over[2].round &&
      over[2].ringed,
    JSON.stringify(over),
  );
  check(
    "To-Do: the row itself does not look clickable; text and checkbox do",
    await browser.run(
      `const cursor = (s) => getComputedStyle(document.querySelector(s)).cursor;
       return cursor(${JSON.stringify(row(2))}) !== "pointer" &&
         cursor(${JSON.stringify(`${row(2)} .todo-text`)}) === "pointer" &&
         cursor(${JSON.stringify(`${row(2)} .todo-checkbox`)}) === "pointer";`,
    ),
  );
  if (flags.shots) await shot(browser, "todo-hover");
  await hover(`${row(2)} .edit-btn`);
  if (flags.shots) await shot(browser, "todo-hover-pencil");

  await click(browser, `${row(2)} .todo-text`);
  check(
    "To-Do: clicking the text completes the task, with no edit field",
    (await completed(1)) === true && (await editing()) === null &&
      await browser.run(`return ${q(`${row(2)} .todo-checkbox`)}.checked;`),
  );
  await click(browser, `${row(2)} .todo-text`);
  check("To-Do: clicking it again brings it back", !(await completed(1)));
  await click(browser, `${row(2)} .todo-checkbox`);
  check("To-Do: clicking the checkbox completes it", await completed(1));
  await away();
  if (flags.shots) await shot(browser, "todo-completed");
  await click(browser, `${row(2)} .todo-checkbox`);

  await click(browser, `${row(2)} .edit-btn`);
  check(
    "To-Do: the pencil opens the task in a field with focus",
    (await editing()) === "Task b" && !(await completed(1)),
    await focused(browser),
  );
  if (flags.shots) await shot(browser, "todo-editing");
  await press(browser, "Escape");
  check(
    "To-Do: Escape ends the edit, focus returns to the pencil, popup stays",
    await has(`${row(2)} .edit-btn`) &&
      await browser.run(
        `return ${q("#todo-popup")}.classList.contains("visible");`,
      ),
    await focused(browser),
  );

  // By keyboard, with the pointer away.
  await away();
  await focusOn(browser, `${row(1)} .todo-checkbox`);
  await press(browser, "Space");
  check(
    "To-Do: Space on the checkbox completes and keeps focus there",
    (await completed(0)) === true && await has(`${row(1)} .todo-checkbox`),
    await focused(browser),
  );
  await press(browser, "Space");
  const onBox = await box(1);
  check(
    "To-Do: the focused checkbox has a 2px ring and its row shows the buttons",
    onBox.outline === 2 && (await actions(1)) === "111",
    `${JSON.stringify(onBox)} ${await actions(1)}`,
  );
  const order = [];
  for (let n = 0; n < 4; n++) {
    await press(browser, "Tab");
    order.push(await focused(browser));
  }
  check(
    "To-Do: Tab goes checkbox, pencil, pin, delete, then the next checkbox",
    order.join(" | ") === "Edit task: Task a | Pin to Dashboard: Task a" +
        " | Delete task: Task a | Complete task: Task b",
    order.join(" | "),
  );
  await press(browser, "Tab", { shift: true });
  await press(browser, "Tab", { shift: true });
  await press(browser, "Tab", { shift: true });
  const ring = await browser.run(
    `const s = getComputedStyle(document.activeElement);
     return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;`,
  );
  check(
    "To-Do: Shift+Tab comes back to the pencil, which is seen and ringed",
    await has(`${row(1)} .edit-btn`) && ring && (await actions(1)) === "111",
    `${await focused(browser)} ${ring} ${await actions(1)}`,
  );
  if (flags.shots) await shot(browser, "todo-keyboard");

  await press(browser, "Enter");
  const opened = await editing();
  await press(browser, "x");
  await press(browser, "Enter");
  check(
    "To-Do: Enter on the pencil edits; Enter saves and returns to it",
    opened === "Task a" &&
      (await stored(browser, "todos"))[0].text === "Task ax" &&
      await has(`${row(1)} .edit-btn`),
    `${opened}; ${await focused(browser)}`,
  );
  await press(browser, "Space");
  await press(browser, "y");
  await press(browser, "Tab");
  check(
    "To-Do: Space edits too; Tab saves and stays at the row's pencil",
    (await stored(browser, "todos"))[0].text === "Task axy" &&
      await has(`${row(1)} .edit-btn`),
    await focused(browser),
  );
  await press(browser, "Enter");
  await press(browser, "Tab", { shift: true });
  check(
    "To-Do: Shift+Tab out of the field goes back to the checkbox",
    await has(`${row(1)} .todo-checkbox`),
    await focused(browser),
  );
  await press(browser, "Tab");
  await press(browser, "Enter", { repeats: 3 });
  check(
    "To-Do: a held Enter does not close the field it opened",
    (await editing()) === "Task axy",
    await focused(browser),
  );
  await press(browser, "Escape");

  await press(browser, "Tab");
  await press(browser, "Space");
  const unpinned = !(await stored(browser, "todos"))[0].pinned;
  const title = await browser.run(`return document.activeElement.title;`);
  await press(browser, "Enter");
  check(
    "To-Do: Space and Enter work the pin, which keeps focus and says what it does",
    unpinned && title === "Pin to Dashboard" &&
      (await stored(browser, "todos"))[0].pinned === true &&
      await has(`${row(1)} .pin-btn`) &&
      await browser.run(
        `return document.activeElement.title === "Unpin from Dashboard";`,
      ),
    `${unpinned} ${title} ${await focused(browser)}`,
  );

  await focusOn(browser, `${row(2)} .todo-checkbox`);
  await press(browser, "ArrowDown");
  check(
    "To-Do: arrow down moves the task and focus goes with it",
    (await taskTexts()) === "axycbdefg" &&
      await has(`${row(3)} .todo-checkbox`),
    `${await taskTexts()} ${await focused(browser)}`,
  );
  await focusOn(browser, `${row(3)} .edit-btn`);
  await press(browser, "ArrowUp");
  check(
    "To-Do: arrow up moves it back from the pencil too",
    (await taskTexts()) === "axybcdefg" && await has(`${row(2)} .edit-btn`),
    `${await taskTexts()} ${await focused(browser)}`,
  );

  // Dragging: by hand in Edge; Firefox's driver cannot drop, so the events are
  // dispatched there.
  if (browser.drag) {
    const at = JSON.parse(await browser.run(
      `const mid = (s) => {
         const r = document.querySelector(s).getBoundingClientRect();
         return [r.x + r.width / 2, r.y + r.height / 2];
       };
       return JSON.stringify([
         mid(${JSON.stringify(`${row(5)} .todo-text`)}),
         mid(${JSON.stringify(`${row(3)} .todo-text`)}),
       ]);`,
    ));
    await browser.drag(...at);
  } else {
    await browser.run(
      `const data = new DataTransfer();
       const fire = (el, type) => el.dispatchEvent(new DragEvent(type, {
         bubbles: true, cancelable: true, dataTransfer: data,
       }));
       const source = ${q(row(5))};
       const target = ${q(row(3))};
       fire(source, "dragstart");
       fire(target, "dragover");
       fire(target, "drop");
       fire(source, "dragend");`,
    );
  }
  await sleep(300);
  check(
    "To-Do: dragging a task by its text reorders it and completes nothing",
    (await taskTexts()) === "axybecdfg" &&
      (await stored(browser, "todos")).every((item) => !item.completed),
    await taskTexts(),
  );

  await focusOn(browser, `${row(3)} .delete-btn`);
  await press(browser, "Enter");
  check(
    "To-Do: deleting by keyboard moves focus to the next task's delete",
    (await taskTexts()) === "axybcdfg" && await has(`${row(3)} .delete-btn`),
    `${await taskTexts()} ${await focused(browser)}`,
  );

  // Another tab.
  const elsewhere = async (change) =>
    otherTab(browser, "todos", change(await stored(browser, "todos")));
  await elsewhere((list) =>
    list.map((item) => item.id === "b" ? { ...item, completed: true } : item)
  );
  check(
    "To-Do: a task completed in another tab shows here",
    await browser.run(`return ${q(`${row(2)} .todo-checkbox`)}.checked;`),
  );
  await click(browser, `${row(3)} .edit-btn`);
  await press(browser, "z");
  await elsewhere((list) => [...list, task("h")]);
  check(
    "To-Do: a change from another tab does not take an edit away",
    (await editing()) === "Task cz",
    await focused(browser),
  );
  await press(browser, "Enter");
  check(
    "To-Do: saving it keeps the other tab's task",
    (await taskTexts()) === "axybczdfgh" &&
      await has(`${row(3)} .edit-btn`),
    `${await taskTexts()} ${await focused(browser)}`,
  );

  // Where nothing can hover, as on a touch screen.
  await browser.run(`document.activeElement.blur();`);
  await away();
  const before = await actions(2);
  await browser.noHover(true);
  await sleep(300);
  const touch = await browser.run(
    `return JSON.stringify({
       none: matchMedia("(hover: none)").matches,
       buttons: [...document.querySelectorAll("#todo-list .action-btn")].every(
         (b) => Number(getComputedStyle(b).opacity) > 0.9 &&
           b.getBoundingClientRect().width >= 28 &&
           b.getBoundingClientRect().height >= 28,
       ),
     });`,
  );
  check(
    "To-Do without hover: every button is there, at least compact size",
    before === "000" && JSON.parse(touch).none && JSON.parse(touch).buttons,
    `${before} ${touch}`,
  );
  if (flags.shots) await shot(browser, "todo-no-hover");
  await browser.noHover(false);

  // The longest task: it wraps beside the buttons and the row does not widen.
  await elsewhere((list) =>
    list.map((item) =>
      item.id === "d"
        ? { ...item, text: "W".repeat(50) }
        : item.id === "f"
        ? { ...item, text: "Write the quarterly report and send it to all" }
        : item
    )
  );
  check(
    "To-Do: the longest task wraps, and its buttons keep their size",
    await browser.run(
      `const list = ${q("#todo-list")};
       return list.scrollWidth <= list.clientWidth &&
         [...list.querySelectorAll(".action-btn")].every((b) =>
           b.getBoundingClientRect().width >= 28);`,
    ),
  );
  if (flags.shots) {
    await hover(`${row(4)} .todo-text`);
    await shot(browser, "todo-long");
  }

  // The pin limit: three are pinned.
  await click(browser, `${row(5)} .pin-btn`);
  await click(browser, `${row(6)} .pin-btn`);
  check(
    "To-Do: a fourth and a fifth task can be pinned",
    (await stored(browser, "todos")).filter((item) => item.pinned).length ===
        5 && (await pinnedShown(browser)) === 5,
    `${await pinnedShown(browser)} shown`,
  );
  if (flags.shots) {
    await away();
    await shot(browser, "todo-pinned");
  }
  await click(browser, `${row(7)} .pin-btn`);
  check(
    "To-Do: a sixth pin is refused",
    (await stored(browser, "todos"))[6].pinned === false &&
      await browser.run(
        `return document.body.textContent.includes("maximum of 5");`,
      ),
  );

  // One width with the other popup on this edge, down to a narrow window.
  const widths = [];
  for (const size of [[1366, 768], [500, 800]]) {
    await browser.resize(...size);
    await sleep(300);
    widths.push(await browser.run(
      `return ["todo-popup", "ai-tools-popup"].map((id) =>
         document.getElementById(id).offsetWidth).join();`,
    ));
  }
  await browser.resize(1366, 768);
  check(
    "To-Do: its popup is as wide as AI Tools & Social",
    widths.every((pair) => {
      const [todoWidth, toolsWidth] = pair.split(",");
      return todoWidth === toolsWidth && Number(todoWidth) >= 360;
    }),
    widths.join(" then "),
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

  await click(browser, "#fs-clock-format-24 + span");
  now = await clockState(browser);
  check("clock: 24 hour, seconds hidden, digits centred",
    /^\d\d:\d\d$/.test(now.text) && Math.abs(now.offset) <= 1.5,
    JSON.stringify(now));
  await press(browser, "Escape");
  if (flags.shots) await shot(browser, "clock-hidden-24h");
  await fullSettings();
  await click(browser, "#fs-clock-format-12 + span");
  now = await clockState(browser);
  check("clock: back to 12 hour, AM or PM keeps its space",
    /(AM|PM)$/.test(now.text) && Math.abs(now.offset) <= 1.5,
    JSON.stringify(now));

  await click(browser, "#fs-clock-type-analog + span");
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

const DIALOG = ".ydd-list-modal";
const ITEMS = `${DIALOG} .ydd-list-item`;
const ADD_QUOTE = `${DIALOG} .ydd-list-view .ydd-add-tool-actions :last-child`;
const CLOSE_LIST = `${DIALOG} .ydd-list-view .ydd-add-tool-cancel`;
const MANAGE = "#full-settings-modal .fs-manage-quotes";
const TEXT = `${DIALOG} textarea`;
const AUTHOR = `${DIALOG} input`;
const SAVE = `${DIALOG} [type="submit"]`;
const rowAction = (n, label) =>
  `${ITEMS}:nth-child(${n}) [aria-label^="${label}"]`;

async function quoteSettings(browser, block = "start") {
  await click(browser, BUTTON);
  if (!(await popupState(browser)).dialog) {
    await click(browser, "#open-full-settings-btn");
  }
  await click(browser, "#fs-tab-general-button");
  await browser.run(
    `${q("#fs-quote-source")}.closest(".fs-section")
       .scrollIntoView({ block: ${JSON.stringify(block)} });`,
  );
  await sleep(200);
}

async function manage(browser) {
  await click(browser, MANAGE);
  await sleep(200);
}

const chooseSource = (browser, value) =>
  browser.run(
    `const select = ${q("#fs-quote-source")};
     select.value = ${JSON.stringify(value)};
     select.dispatchEvent(new Event("change", { bubbles: true }));`,
  );

async function typeText(browser, text) {
  for (const character of text) await browser.key(character);
  await sleep(150);
}

const fill = (browser, selector, value) =>
  browser.run(
    `const field = ${q(selector)};
     field.value = ${JSON.stringify(value)};
     field.dispatchEvent(new Event("input", { bubbles: true }));`,
  );

// What General settings shows and what the dialog shows.
const quoteState = async (browser) =>
  JSON.parse(
    await browser.run(
      `const shown = (el) => Boolean(el) && el.getClientRects().length > 0;
       const section = ${q("#fs-quote-source")}?.closest(".fs-section");
       const dialog = document.querySelector(".ydd-list-modal");
       const list = dialog?.querySelector(".ydd-list");
       const active = document.activeElement;
       return JSON.stringify({
         count: section?.querySelector(".fs-manage-quotes")
           .closest(".setting-row").querySelector("small").textContent,
         note: shown(section?.querySelector(".settings-note")),
         // The source is a choice of radios; this counts fields to type in.
         fields: section?.querySelectorAll("input:not([type=radio]), textarea")
           .length,
         settings: shown(document.querySelector("#full-settings-modal")),
         behind: document.querySelector("#full-settings-overlay")?.inert,
         open: Boolean(dialog?.closest(".is-open")),
         form: shown(dialog?.querySelector("form")),
         listed: shown(dialog?.querySelector(".ydd-list-view")),
         empty: shown(list),
         title: dialog?.querySelector("h2").textContent,
         rows: list?.children.length,
         inside: Boolean(dialog?.contains(active)),
         focus: active?.getAttribute("aria-label") ||
           active?.textContent || active?.tagName,
         scroll: document.querySelector(".fs-content")?.scrollTop,
       });`,
    ),
  );

// Whether the dialog fits the window and nothing in it is cut off.
const geometry = async (browser) =>
  JSON.parse(
    await browser.run(
      `const dialog = document.querySelector(".ydd-list-modal");
       const list = dialog.querySelector(".ydd-list");
       const form = dialog.querySelector("form");
       const view = form.hidden
         ? dialog.querySelector(".ydd-list-view")
         : form;
       const box = dialog.getBoundingClientRect();
       const buttons = view.querySelector(".ydd-add-tool-actions");
       const before = dialog.scrollTop;
       buttons.scrollIntoView({ block: "nearest" });
       const b = buttons.getBoundingClientRect();
       const reachable = b.top >= box.top - 1 && b.bottom <= box.bottom + 1 &&
         b.bottom <= innerHeight;
       dialog.scrollTop = before;
       return JSON.stringify({
         window: [innerWidth, innerHeight],
         box: [box.left, box.top, box.right, box.bottom].map(Math.round),
         fits: box.left >= 0 && box.top >= 0 && box.right <= innerWidth &&
           box.bottom <= innerHeight && box.height <= 600,
         sideways: [dialog, list].some((el) =>
           el.scrollWidth > el.clientWidth),
         dialogScrolls: dialog.scrollHeight > dialog.clientHeight + 1,
         listScrolls: list.scrollHeight > list.clientHeight + 1,
         listHeight: list.clientHeight,
         reachable,
       });`,
    ),
  );

// The quote card: what it says and whether it stays inside itself.
const card = async (browser) =>
  JSON.parse(
    await browser.run(
      `const widget = document.getElementById("quote-widget");
       const box = widget.getBoundingClientRect();
       // Where the letters are drawn, not only the elements holding them.
       const inside = [...widget.querySelectorAll("p, span")].every((el) => {
         const range = document.createRange();
         range.selectNodeContents(el);
         return [...range.getClientRects()].every((r) =>
           r.left >= box.left - 0.5 && r.right <= box.right + 0.5 &&
           r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5);
       });
       return JSON.stringify({
         text: document.getElementById("quote-text").textContent,
         author: document.getElementById("quote-author").textContent,
         elements: widget.querySelectorAll("*").length,
         shown: widget.getClientRects().length > 0,
         inside,
         sideways: document.documentElement.scrollWidth -
           document.documentElement.clientWidth,
       });`,
    ),
  );

async function quotes(browser, themes) {
  const saved = async () =>
    (await stored(browser, "customQuotes")) || [];
  const rawList = () =>
    browser.run(`return window.localStorage.getItem("customQuotes");`);
  const state = () => quoteState(browser);
  const says = (seen) => JSON.stringify(seen);
  const many = (count) =>
    Array.from({ length: count }, (_, n) => ({
      id: `q${n + 1}`,
      text: `Saved quote number ${n + 1}`,
      author: n % 3 ? `Author ${n + 1}` : "",
    }));

  await open(browser, base({ showDate: true }), { size: [1920, 1080] });
  const builtIn = await card(browser);
  check("quotes: built-in by default, nothing stored",
    /^".+"$/.test(builtIn.text) && builtIn.author.startsWith("- ") &&
      (await stored(browser, "quoteSource")) === null, JSON.stringify(builtIn));

  await quoteSettings(browser);
  let seen = await state();
  check("quotes: General shows the source, the count and the button only",
    seen.count === "0 of 100 saved" && !seen.note && seen.fields === 0 &&
      seen.rows === undefined, says(seen));
  await chooseSource(browser, "mine");
  await sleep(300);
  check("quotes: Mine with none says so and keeps the built-in quotes",
    (await state()).note && (await card(browser)).text === builtIn.text &&
      (await stored(browser, "quoteSource")) === "mine");

  // By keyboard: "t" and Space must not reach the dashboard's own keys.
  await focusOn(browser, MANAGE);
  const before = (await state()).scroll;
  await press(browser, "Enter");
  await sleep(500);
  seen = await state();
  check("quotes: the dialog opens over the settings, focus on Add",
    seen.open && seen.behind && !seen.form && seen.listed && !seen.empty &&
      seen.focus === "Add Quote" && seen.title === "Manage Quotes", says(seen));
  await press(browser, "t");
  check("quotes: keys do not reach the dashboard behind",
    await browser.run(
      `return !document.querySelector("#todo-popup.visible");`,
    ));
  await press(browser, "Enter");
  seen = await state();
  check("quotes: Add shows empty fields with focus on the quote",
    seen.form && !seen.listed && seen.title === "Add Quote" &&
      seen.focus === "Quote",
    says(seen));
  await typeText(browser, "Take the small step today");
  await press(browser, "Tab");
  await typeText(browser, "Alex");
  await press(browser, "Enter");
  await sleep(300);
  let list = await saved();
  seen = await state();
  check("quotes: a quote typed and entered is added",
    list.length === 1 && list[0].text === "Take the small step today" &&
      list[0].author === "Alex", JSON.stringify(list));
  check("quotes: back on the list, count and note updated, card follows",
    !seen.form && seen.rows === 1 && seen.focus === "Add Quote" &&
      seen.count === "1 of 100 saved" && !seen.note &&
      (await card(browser)).text === '"Take the small step today"',
    says(seen));

  const kept = [];
  for (let n = 0; n < 9; n++) {
    await press(browser, "Tab", { shift: n > 5 });
    kept.push((await state()).inside);
  }
  check("quotes: Tab and Shift+Tab stay in the dialog", kept.every(Boolean),
    String(kept));

  // Escape leaves the form, then the dialog; the settings stay.
  await click(browser, rowAction(1, "Edit"));
  await press(browser, "End");
  await typeText(browser, " too");
  await press(browser, "Escape");
  seen = await state();
  check("quotes: Escape in the form cancels it and keeps the dialog",
    seen.open && !seen.form && seen.focus === "Edit quote 1" &&
      (await saved())[0].text === "Take the small step today", says(seen));
  await press(browser, "Escape");
  await sleep(500);
  seen = await state();
  check("quotes: a second Escape closes the dialog only",
    seen.rows === undefined && seen.settings && !seen.behind &&
      seen.focus === "Manage Quotes" && seen.scroll === before, says(seen));

  await manage(browser);
  await click(browser, rowAction(1, "Edit"));
  await press(browser, "End");
  await typeText(browser, " too");
  await click(browser, SAVE);
  seen = await state();
  check("quotes: Save keeps an edit and the card follows",
    !seen.form && seen.focus === "Edit quote 1" &&
      (await saved())[0].text === "Take the small step today too" &&
      (await card(browser)).text === '"Take the small step today too"',
    says(seen));

  // Beside the dialog: the form stays, the list closes.
  await click(browser, rowAction(1, "Edit"));
  await browser.click(8, 8);
  await sleep(450);
  const held = await state();
  await click(browser, `${DIALOG} form .ydd-add-tool-cancel`);
  await browser.click(8, 8);
  await sleep(450);
  seen = await state();
  check("quotes: a click beside closes the list, not the form",
    held.open && held.form && seen.rows === undefined && seen.settings,
    `${says(held)} ${says(seen)}`);

  await manage(browser);
  const markup = '<img src=x onerror="document.title=1">';
  await click(browser, ADD_QUOTE);
  await fill(browser, TEXT, markup);
  await fill(browser, AUTHOR, "<b>bold</b>");
  await click(browser, SAVE);
  await click(browser, rowAction(1, "Delete"));
  list = await saved();
  seen = await state();
  const safe = await card(browser);
  check("quotes: delete works and focus stays in the dialog",
    list.length === 1 && seen.rows === 1 && seen.focus === "Edit quote 1",
    says(seen));
  check("quotes: markup is shown as text",
    safe.text === `"${markup}"` && safe.author === "- <b>bold</b>" &&
      safe.elements === builtIn.elements, JSON.stringify(safe));
  await click(browser, CLOSE_LIST);
  await press(browser, "Escape");

  // Where the settings were scrolled, with the list scrolled meanwhile.
  await open(browser, base({ quoteSource: "mine", customQuotes: many(100) }),
    { size: [1366, 650] });
  await quoteSettings(browser);
  const place = (await state()).scroll;
  await manage(browser);
  await browser.run(`${q(`${DIALOG} .ydd-list`)}.scrollTop = 900;`);
  await click(browser, rowAction(20, "Edit"));
  await press(browser, "Escape");
  const listPlace = await browser.run(
    `return ${q(`${DIALOG} .ydd-list`)}.scrollTop;`,
  );
  await press(browser, "Escape");
  await sleep(500);
  seen = await state();
  check("quotes: the list and the settings keep their places",
    place > 0 && seen.scroll === place && listPlace > 0,
    `settings ${place} then ${seen.scroll}, list ${listPlace}`);

  // Smaller and zoomed windows (1366x768 at 150% and 200% are the middle two).
  for (const size of [[1920, 1080], [911, 512], [683, 384], [500, 844]]) {
    await open(browser, base({ quoteSource: "mine", customQuotes: many(100) }),
      { size });
    await quoteSettings(browser);
    await manage(browser);
    const listed = await geometry(browser);
    if (flags.shots) await shot(browser, `modal-list-${size.join("x")}`);
    check(`quotes: the list fits and scrolls at ${size.join("x")}`,
      listed.fits && !listed.sideways && listed.listScrolls &&
        listed.listHeight >= 70 && listed.reachable, JSON.stringify(listed));
    await click(browser, rowAction(2, "Edit"));
    const form = await geometry(browser);
    if (flags.shots) await shot(browser, `modal-edit-${size.join("x")}`);
    check(`quotes: the form fits and Save is reachable at ${size.join("x")}`,
      form.fits && !form.sideways && form.reachable, JSON.stringify(form));
  }

  // The card with long and unbroken quotes.
  const words = (
    "The work you keep putting off is often smaller than the worry about it. " +
    "Open the file, write one honest line, and let that line ask for the next."
  ).padEnd(150, " and on").slice(0, 150).trim();
  const cases = {
    "150-words": [words, "A Person With A Rather Long Name Who Signs Everything"],
    "150-unbroken": ["W".repeat(150), "M".repeat(60)],
    "no-author": ["Quiet mornings make good work", ""],
    "stored-600": ["overlimit ".repeat(30) + "x".repeat(300), "y".repeat(90)],
  };
  for (const size of [[1920, 1080], [1366, 650], [1093, 700], [500, 844]]) {
    for (const [name, [text, author]] of Object.entries(cases)) {
      await open(browser, base({
        showDate: true,
        quoteSource: "mine",
        customQuotes: [{ id: "q1", text, author }],
      }), { size });
      await browser.run(
        `${q("#quote-widget")}.scrollIntoView({ block: "nearest" });`,
      );
      await sleep(200);
      const shown = await card(browser);
      check(`quotes: ${name} stays inside the card at ${size.join("x")}`,
        shown.shown && shown.inside && shown.sideways <= 0 &&
          shown.text === `"${text.trim()}"` &&
          shown.author === (author ? `- ${author}` : ""),
        JSON.stringify(shown));
      if (flags.shots && size[0] === 1920) await shot(browser, `card-${name}`);
    }
  }

  // Long and damaged entries in the list.
  const stored600 = cases["stored-600"];
  await open(browser, base({
    quoteSource: "mine",
    customQuotes: [
      { author: "No text" },
      "a string",
      { id: "a", text: stored600[0], author: stored600[1] },
      { id: "b", text: "W".repeat(150), author: "M".repeat(60) },
    ],
  }));
  await quoteSettings(browser);
  const untouched = await rawList();
  await manage(browser);
  const long = await geometry(browser);
  seen = await state();
  check("quotes: long rows stay inside, damaged entries left, nothing written",
    seen.rows === 2 && !long.sideways && long.fits &&
      untouched === await rawList(), JSON.stringify(long));
  await click(browser, rowAction(1, "Edit"));
  await click(browser, SAVE);
  check("quotes: an over-limit quote saved unchanged stays as stored",
    !(await state()).form && untouched === await rawList());

  // The limit.
  await open(browser, base({ quoteSource: "both", customQuotes: many(99) }),
    { size: [1366, 768] });
  await quoteSettings(browser);
  await manage(browser);
  await click(browser, ADD_QUOTE);
  await fill(browser, TEXT, "Number one hundred");
  await click(browser, SAVE);
  seen = await state();
  check("quotes: the 100th is added and in view, focus stays",
    (await saved()).length === 100 && seen.focus === "Close" &&
      await browser.run(
        `const list = ${q(`${DIALOG} .ydd-list`)};
         const last = list.lastElementChild.getBoundingClientRect();
         const box = list.getBoundingClientRect();
         return last.bottom <= box.bottom + 1 && last.top >= box.top - 1;`,
      ), says(seen));
  const hundred = await rawList();
  check("quotes: at 100 Add is off, with a note saying why",
    await browser.run(
      `const note = [...document.querySelectorAll(".ydd-list-note")]
         .find((el) => el.textContent.includes("up to 100 quotes"));
       return ${q(ADD_QUOTE)}.disabled && note.getClientRects().length > 0;`,
    ));
  await click(browser, ADD_QUOTE);
  check("quotes: the 101st cannot be added",
    !(await state()).form && hundred === await rawList());
  if (flags.shots) await shot(browser, "modal-limit");

  // Full storage: the notice comes above the dialog and takes Escape first.
  await open(browser, base({ quoteSource: "mine", customQuotes: many(3) }));
  await quoteSettings(browser);
  await manage(browser);
  await click(browser, ADD_QUOTE);
  await browser.run(FILL(0));
  const full = await rawList();
  await fill(browser, TEXT, "No room for this one");
  await click(browser, SAVE);
  await sleep(400);
  const warned = await message(browser);
  await press(browser, "Escape");
  await sleep(500);
  seen = await state();
  check("quotes: with storage full an add is refused and said so",
    warned.includes("could not be saved") && full === await rawList(), warned);
  check("quotes: Escape closes the notice and keeps the form",
    seen.open && seen.form && (await message(browser)) === "", says(seen));
  await browser.run(`window.localStorage.clear();`);

  if (!flags.shots) return;
  // For looking at.
  const filled = base({
    quoteSource: "mine",
    customQuotes: [
      { id: "a", text: "Take the small step today", author: "Alex" },
      { id: "b", text: words, author: "" },
      { id: "c", text: "Quiet mornings make good work", author: "Sam" },
      { id: "d", text: "Finish the draft, then judge it", author: "Priya" },
    ],
  });
  for (const size of [[1920, 1080], [1366, 768], [500, 844]]) {
    await open(browser, filled, { size });
    await quoteSettings(browser, "end");
    await shot(browser, `general-${size.join("x")}`);
  }
  await open(browser, base({ quoteSource: "mine" }), { size: [1920, 1080] });
  await quoteSettings(browser, "end");
  await shot(browser, "general-empty");
  await manage(browser);
  await shot(browser, "modal-empty");

  const variants = [["dark", {}]];
  for (const name of ["default-light", "glacier"]) {
    variants.push([name, themes.find((each) => each.name === name).entries]);
  }
  for (const [name, entries] of variants) {
    const values = Object.entries(filled).map(([key, value]) => [
      key,
      key.startsWith("welcomeShown") ? value : JSON.stringify(value),
    ]);
    await open(browser, { ...Object.fromEntries(values), ...entries }, {
      raw: true,
      size: [1920, 1080],
    });
    await quoteSettings(browser, "end");
    if (name !== "dark") await shot(browser, `general-${name}`);
    await manage(browser);
    await shot(browser, `modal-list-${name}`);
    await click(browser, ADD_QUOTE);
    await shot(browser, `modal-add-${name}`);
    await press(browser, "Escape");
    await click(browser, rowAction(2, "Edit"));
    await fill(browser, TEXT, `${words} and then one more sentence`);
    await browser.run(`${q(TEXT)}.removeAttribute("maxlength");`);
    await fill(browser, TEXT, `${words} and then one more sentence`);
    await click(browser, SAVE);
    await shot(browser, `modal-edit-${name}`);
  }
}

// World clocks. The city search is answered by the test copy itself, with
// replies recorded from Open-Meteo, unless --live.
const CITIES = Object.fromEntries(
  Object.entries({
    London: [
      ["London", "England", "United Kingdom", "Europe/London"],
      ["London", "Ontario", "Canada", "America/Toronto"],
      ["London", "Ohio", "United States", "America/New_York"],
      ["London", "Kentucky", "United States", "America/New_York"],
      ["London", "Arkansas", "United States", "America/Chicago"],
    ],
    Tokyo: [["Tokyo", "Tokyo", "Japan", "Asia/Tokyo"]],
    "New York": [["New York", "New York", "United States", "America/New_York"]],
    Auckland: [["Auckland", "Auckland", "New Zealand", "Pacific/Auckland"]],
  }).map(([name, places]) => [
    name,
    places.map(([name, admin1, country, timezone]) => ({
      name,
      admin1,
      country,
      timezone,
      latitude: 1,
      longitude: 2,
    })),
  ]),
);

async function stubCitySearch(directory) {
  await writeFile(
    join(directory, "test-city-search.js"),
    `const CITIES = ${JSON.stringify(CITIES)};
     const real = window.fetch.bind(window);
     window.fetch = (url, options) => {
       if (!String(url).startsWith("https://geocoding-api.open-meteo.com/")) {
         return real(url, options);
       }
       const log = JSON.parse(localStorage.getItem("__searches") || "[]");
       localStorage.setItem("__searches", JSON.stringify([...log, String(url)]));
       const name = new URL(url).searchParams.get("name");
       const reply = () =>
         new Response(JSON.stringify({ results: CITIES[name] || [] }));
       const delay = Number(localStorage.getItem("__searchDelay"));
       return delay
         ? new Promise((done) => setTimeout(() => done(reply()), delay))
         : Promise.resolve(reply());
     };`,
  );
  const page = join(directory, "index.html");
  const html = await readFile(page, "utf8");
  await writeFile(
    page,
    html.replace("</head>", '<script src="test-city-search.js"></script></head>'),
  );
}

const CHOICES = ".ydd-custom-modal-overlay .modal-box";
const ADD_CLOCK = `${DIALOG} .ydd-list-view .ydd-add-tool-actions :last-child`;
const MANAGE_CLOCKS = "#full-settings-modal .fs-manage-clocks";
const CITY = `${DIALOG} form input`;

const zoned = (id, label, timeZone) => ({ id, label, timeZone });
const SHORT_NAMES = [
  zoned("a", "London", "Europe/London"),
  zoned("b", "New York", "America/New_York"),
  zoned("c", "Tokyo", "Asia/Tokyo"),
  zoned("d", "Auckland", "Pacific/Auckland"),
];
const LONG_NAMES = [
  zoned("a", "Llanfairpwllgwyngyllgogerychwyrndrobwll", "Europe/London"),
  zoned("b", "Santa Cruz de la Sierra and Surroundings", "America/La_Paz"),
  zoned("c", "W".repeat(40), "Asia/Kathmandu"),
  zoned("d", "Thiruvananthapuram International Airport", "Asia/Kolkata"),
];

// What the dashboard shows of the clocks, and what lies on what.
const dashboard = async (browser) =>
  JSON.parse(
    await browser.run(
      `const list = document.getElementById("world-clocks");
       const box = (el) => el.getBoundingClientRect();
       const shown = (el) => Boolean(el) && el.getClientRects().length > 0 &&
         getComputedStyle(el).visibility !== "hidden" &&
         getComputedStyle(el).opacity !== "0";
       if (shown(list)) list.scrollIntoView({ block: "center" });
       const items = [...list.children];
       const outer = box(list);
       const column = box(document.querySelector(".column-left"));
       const over = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 &&
         a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
       // What is drawn, in the list and around it.
       const parts = items.flatMap((item) => [...item.children].map((el) => {
         const range = document.createRange();
         range.selectNodeContents(el);
         const drawn = range.getBoundingClientRect();
         const own = box(el);
         return {
           left: Math.max(drawn.left, own.left),
           right: Math.min(drawn.right, own.right),
           top: own.top,
           bottom: own.bottom,
         };
       }));
       const others = [
         "#clock-date-row", "#digital-clock-container",
         "#analog-clock-container", "#greeting-text", "#welcome-text",
         "#search-form", "#weather-widget", "#quote-widget",
         "#pinned-tasks-container", ".corner-button",
         "#shortcuts-container .shortcut-item", "#news-feed-container",
       ].flatMap((selector) => [...document.querySelectorAll(selector)]
         .filter(shown).map((el) => [selector, box(el)]));
       const covered = others.filter(([, other]) =>
         parts.some((part) => over(part, other))).map(([selector]) => selector);
       const layout = document.querySelector(".layout-container");
       const search = document.getElementById("search-form");
       return JSON.stringify({
         window: [innerWidth, innerHeight],
         shown: shown(list),
         count: items.length,
         rows: new Set(items.map((item) => Math.round(box(item).top))).size,
         text: items.map((item) =>
           [...item.children].map((el) => el.textContent).join(" ")),
         inside: items.every((item) => box(item).left >= outer.left - 0.5 &&
           box(item).right <= outer.right + 0.5) &&
           (!items.length || (outer.left >= column.left - 0.5 &&
             outer.right <= column.right + 0.5 && outer.left >= 0 &&
             outer.right <= innerWidth)),
         cut: items.filter((item) =>
           item.firstElementChild.scrollWidth >
             item.firstElementChild.clientWidth).length,
         titled: items.every((item) => item.firstElementChild.title),
         covered: [...new Set(covered)],
         sideways: Math.max(
           document.documentElement.scrollWidth -
             document.documentElement.clientWidth,
           layout.scrollWidth - layout.clientWidth,
         ),
         width: Math.round(outer.width),
         height: Math.round(outer.height),
         column: Math.round(column.width),
         search: search && shown(search)
           ? Math.round(box(search).bottom + layout.scrollTop) : null,
       });`,
    ),
  );

async function clockSettings(browser) {
  await click(browser, BUTTON);
  if (!(await popupState(browser)).dialog) {
    await click(browser, "#open-full-settings-btn");
  }
  await click(browser, "#fs-tab-general-button");
  await browser.run(
    `${q(MANAGE_CLOCKS)}.scrollIntoView({ block: "center" });`,
  );
  await sleep(200);
}

const dialogState = async (browser) =>
  JSON.parse(
    await browser.run(
      `const shown = (el) => Boolean(el) && el.getClientRects().length > 0;
       const dialog = document.querySelector(".ydd-list-modal");
       const choices = document.querySelector(${JSON.stringify(CHOICES)});
       const active = document.activeElement;
       const first = choices?.querySelector("button");
       const at = first?.getBoundingClientRect();
       return JSON.stringify({
         count: ${q(MANAGE_CLOCKS)}?.closest(".setting-row")
           .querySelector("small").textContent,
         open: Boolean(dialog?.closest(".is-open")),
         title: dialog?.querySelector("h2").textContent,
         form: shown(dialog?.querySelector("form")),
         rows: [...(dialog?.querySelectorAll(".ydd-list-item") ?? [])]
           .map((row) => row.querySelector(".ydd-list-text").innerText
             .replace(/\\n+/g, " | ")),
         error: dialog?.querySelector(".ydd-add-tool-form-error").textContent,
         action: dialog?.querySelector('[type="submit"]').textContent,
         choices: choices
           ? [...choices.querySelectorAll("button")].map((b) => b.textContent)
           : null,
         // The matches are on top, not behind the dialog.
         onTop: Boolean(first) && document.elementFromPoint(
           at.x + at.width / 2, at.y + at.height / 2) === first,
         focus: active?.getAttribute("aria-label") ||
           active?.textContent || active?.tagName,
       });`,
    ),
  );

async function worldClocks(browser, themes) {
  const state = () => dialogState(browser);
  const see = () => dashboard(browser);
  const says = (seen) => JSON.stringify(seen);
  const searches = async () => (await stored(browser, "__searches")) || [];
  const savedClocks = async () => (await stored(browser, "worldClocks")) || [];
  const live = flags.live === true;
  const weather = {
    yd_city: "London",
    yd_lat: 51.5,
    yd_lon: -0.12,
    ydd_weather_cache: {
      latitude: 51.5,
      longitude: -0.12,
      fetchedAt: Date.now(),
      current: {
        temperature_2m: 7,
        relative_humidity_2m: 71,
        apparent_temperature: 4,
        weather_code: 2,
      },
      daily: { temperature_2m_min: [3], temperature_2m_max: [9] },
    },
  };
  const values = (extra = {}) => {
    const all = base({ showDate: true, ...weather, ...extra });
    delete all.userShortcuts;
    return all;
  };

  // None configured.
  await open(browser, values(), { size: [1920, 1080] });
  let now = await see();
  check("clocks: none by default, nothing shown, stored or searched",
    !now.shown && now.count === 0 &&
      (await stored(browser, "worldClocks")) === null &&
      (await searches()).length === 0, says(now));

  // The dialog, by keyboard.
  await clockSettings(browser);
  let seen = await state();
  check("clocks: General has one row with the count",
    seen.count === "0 of 4 added", says(seen));
  await focusOn(browser, MANAGE_CLOCKS);
  await press(browser, "Enter");
  await sleep(500);
  seen = await state();
  check("clocks: the dialog opens with focus on Add",
    seen.open && !seen.form && seen.title === "Manage World Clocks" &&
      seen.focus === "Add Clock", says(seen));
  if (flags.shots) await shot(browser, "modal-empty");
  await press(browser, "Enter");
  await typeText(browser, "London");
  seen = await state();
  check("clocks: the add form asks for a city; typing searches nothing",
    seen.form && seen.title === "Add Clock" && seen.action === "Search" &&
      (await searches()).length === 0, says(seen));
  if (flags.shots) await shot(browser, "modal-search");
  await press(browser, "Enter");
  await waitFor("the matches", async () => (await state()).choices, 15);
  await sleep(500);
  seen = await state();
  check("clocks: matches open above the dialog, focus on the first",
    seen.onTop && seen.choices.length === 6 && seen.action === "Searching…" &&
      seen.focus === seen.choices[0], says(seen));
  if (flags.shots) await shot(browser, "modal-matches");
  await press(browser, "Escape");
  await sleep(600);
  seen = await state();
  check("clocks: Escape on the matches keeps the form and adds nothing",
    seen.open && seen.form && !seen.choices && seen.focus === "City" &&
      (await savedClocks()).length === 0, says(seen));
  await press(browser, "Enter");
  await waitFor("the matches", async () => (await state()).choices, 15);
  await sleep(500);
  await press(browser, "Enter");
  await sleep(600);
  seen = await state();
  let list = await savedClocks();
  check("clocks: a chosen match is added, name and zone only",
    !seen.form && list.length === 1 && list[0].label === "London" &&
      list[0].timeZone === "Europe/London" &&
      Object.keys(list[0]).sort().join() === "id,label,timeZone" &&
      seen.rows[0] === "London | Europe/London" &&
      seen.count === "1 of 4 added" && seen.focus === "Add Clock",
    says(seen) + JSON.stringify(list));
  if (!live) {
    check("clocks: one request for each Search, nothing else",
      (await searches()).length === 2, says(await searches()));
  }

  for (const city of ["Tokyo", "New York", "Auckland"]) {
    await click(browser, ADD_CLOCK);
    await fill(browser, CITY, city);
    await click(browser, SAVE);
    await waitFor(city, async () => {
      const at = await state();
      if (!at.choices) return !at.form;
      await click(browser, `${CHOICES} button`);
      return false;
    }, 15);
  }
  seen = await state();
  check("clocks: four can be added, then Add is off",
    seen.rows.length === 4 && seen.count === "4 of 4 added" &&
      await browser.run(`return ${q(ADD_CLOCK)}.disabled;`), says(seen));
  if (flags.shots) await shot(browser, "modal-list");
  await click(browser, rowAction(2, "Edit"));
  await fill(browser, CITY, "Tokyo office");
  if (flags.shots) await shot(browser, "modal-edit");
  await click(browser, SAVE);
  check("clocks: an edited name shows under the date",
    (await see()).text[1].startsWith("Tokyo office"), says(await see()));
  await click(browser, rowAction(4, "Delete"));
  seen = await state();
  check("clocks: delete removes one, and focus stays in the dialog",
    seen.rows.length === 3 && (await see()).count === 3 &&
      seen.focus === "Edit clock 3", says(seen));
  await press(browser, "Escape");
  await sleep(500);
  check("clocks: Escape closes the dialog, focus back on its button",
    (await state()).focus === "Manage Clocks", says(await state()));

  // A place that does not exist.
  await manageClocks(browser);
  await click(browser, ADD_CLOCK);
  await fill(browser, CITY, "Qqzzxxqq");
  await click(browser, SAVE);
  await waitFor("an answer", async () => (await state()).error, 15);
  seen = await state();
  check("clocks: no match is said in the form",
    seen.form && seen.error.includes("Could not find city") &&
      seen.action === "Search", says(seen));
  if (flags.shots) await shot(browser, "modal-no-match");

  // Times, against the browser's own reading, in both formats.
  const agrees = (hour12) =>
    browser.run(
      `const zones = ${JSON.stringify(SHORT_NAMES.map((each) => each.timeZone))};
       const times = [...document.querySelectorAll(".world-clock-time")]
         .map((el) => el.textContent.replace(/(AM|PM)$/, " $1"));
       return zones.every((timeZone, n) => times[n] ===
         new Intl.DateTimeFormat("en-US", {
           timeZone, hour: "2-digit", minute: "2-digit",
           ${hour12 ? 'hourCycle: "h12"' : 'hourCycle: "h23"'},
         }).format(new Date()).replace(/\\u202f/g, " "));`,
    );
  // The clock's timer is not aligned to the minute, so a redraw can trail it by
  // up to a second. A wrong zone or format never comes to agree.
  const comesToAgree = (hour12) =>
    waitFor("the times", () => agrees(hour12), 3).then(() => true, () => false);
  await open(browser, values({ worldClocks: SHORT_NAMES }));
  check("clocks: 12 hour times match the browser's", await comesToAgree(true),
    says(await see()));
  await open(browser, values({ worldClocks: SHORT_NAMES, clockFormat: "24" }));
  check("clocks: 24 hour times match the browser's", await comesToAgree(false),
    says(await see()));

  // Zen mode, the analog clock and other colors.
  await open(browser, values({
    worldClocks: SHORT_NAMES,
    zenMode: true,
    zenNoticeAcknowledged: true,
  }));
  now = await see();
  check("clocks: they stay in Zen mode", now.shown && now.count === 4,
    says(now));
  if (flags.shots) await shot(browser, "zen-4");
  await open(browser, values({ worldClocks: SHORT_NAMES, clockType: "analog" }),
    { size: [1366, 768] });
  now = await see();
  check("clocks: under the analog clock's date", now.count === 4 &&
    now.inside && !now.covered.length, says(now));
  if (flags.shots) await shot(browser, "analog-4");

  for (const name of ["default-light", "glacier", "sakura", "gradient"]) {
    const theme = name === "gradient"
      ? themes.find((each) => each.gradient)
      : themes.find((each) => each.name === name);
    if (!theme) continue;
    const stored = Object.entries(values({ worldClocks: SHORT_NAMES })).map(
      ([key, value]) => [
        key,
        key.startsWith("welcomeShown") ? value : JSON.stringify(value),
      ],
    );
    await open(browser, { ...Object.fromEntries(stored), ...theme.entries }, {
      raw: true,
      size: [1920, 1080],
    });
    const colors = JSON.parse(
      await browser.run(
        `const color = (id) => getComputedStyle(
           document.getElementById(id)).color;
         return JSON.stringify([color("clock-date-row"),
           color("world-clocks")]);`,
      ),
    );
    check(`clocks: the date's color in ${theme.name}`, colors[0] === colors[1],
      says(colors));
    if (flags.shots) await shot(browser, `theme-${name}-4`);
  }

  // Where they go, window by window.
  const sizes = [
    [1920, 1080], [1536, 730], [1366, 650], [1093, 520], [911, 512],
    [683, 384], [500, 844],
    ...(browser.name === "edge" ? [[390, 844]] : []),
  ];
  const report = [];
  for (const size of sizes) {
    const name = size.join("x");
    const bad = [];
    for (const [kind, clocks] of [
      ["0", []],
      ["1", SHORT_NAMES.slice(0, 1)],
      ["2", SHORT_NAMES.slice(0, 2)],
      ["4", SHORT_NAMES],
      ["1-long", LONG_NAMES.slice(0, 1)],
      ["4-long", LONG_NAMES],
    ]) {
      await open(browser, values({ worldClocks: clocks }), { size });
      now = await see();
      const good = now.count === clocks.length &&
        now.shown === clocks.length > 0 && now.inside && now.titled &&
        !now.covered.length && now.sideways <= 0;
      if (!good) bad.push(`${kind}: ${says(now)}`);
      report.push(`${name} ${kind}: rows ${now.rows}, ${now.width}x` +
        `${now.height}, cut ${now.cut}, column ${now.column}, ` +
        `search box ends ${now.search}`);
      if (flags.shots && !kind.startsWith("1-")) {
        await browser.run(
          `document.querySelector(".layout-container").scrollTop = 0;`,
        );
        if (["1920x1080", "1366x650", "1093x520", "500x844", "390x844"]
          .includes(name)) {
          await shot(browser, `dashboard-${name}-${kind}`);
        }
      }
    }
    check(`clocks: 0, 1, 2, 4 and long names fit at ${name}`, !bad.length,
      bad.join("\n      "));
  }
  for (const line of report) console.log(`        ${line}`);

  // A shortcut bar at each side, a 12 hour row with the date hidden, news on.
  for (const size of [[1366, 650], [1093, 700], [500, 844]]) {
    const bad = [];
    for (const shortcutsPosition of ["top", "left", "right", "bottom"]) {
      await open(browser, values({
        worldClocks: LONG_NAMES,
        shortcutsPosition,
        showDate: false,
      }), { size });
      now = await see();
      if (!now.inside || now.covered.length || now.sideways > 0) {
        bad.push(`${shortcutsPosition}: ${says(now)}`);
      }
      if (flags.shots && size[0] === 1366 && shortcutsPosition === "left") {
        await browser.run(
          `document.querySelector(".layout-container").scrollTop = 0;`,
        );
        await shot(browser, "dashboard-1366x650-4-long-bar-left");
      }
    }
    check(`clocks: a bar on any side at ${size.join("x")}`, !bad.length,
      bad.join("\n      "));
  }

  if (flags.shots) {
    await open(browser, values({ worldClocks: SHORT_NAMES }),
      { size: [1920, 1080] });
    await clockSettings(browser);
    await shot(browser, "general-settings");
    await open(browser, values(), { size: [500, 844] });
    await clockSettings(browser);
    await manageClocks(browser);
    await click(browser, ADD_CLOCK);
    await fill(browser, CITY, "London");
    await shot(browser, "modal-search-500x844");
    await click(browser, SAVE);
    await waitFor("the matches", async () => (await state()).choices, 15);
    await sleep(500);
    await shot(browser, "modal-matches-500x844");
    await press(browser, "Escape");
    await sleep(500);
  }
  await browser.run(`window.localStorage.clear();`);
}

async function manageClocks(browser) {
  await click(browser, MANAGE_CLOCKS);
  await sleep(200);
}

// Modal dialogs and the keyboard: where focus goes, what Tab, Escape and Enter
// reach, and what stays behind.
const PLACES = {
  confirm: ".ydd-custom-modal-overlay",
  add: ".ydd-add-tool-overlay",
  palette: "#cp-modal-overlay",
  history: "#sh-modal-overlay",
  info: "#info-modal-overlay",
  welcome: "#welcome-modal-overlay",
  settings: "#full-settings-overlay",
  popup: ".popup-container",
};

// What has focus, where it is, and what is open.
const modalView = async (browser) =>
  JSON.parse(
    await browser.run(
      `const el = document.activeElement;
       const at = !el || el === document.body ? null : el;
       const shown = (id) => {
         const box = document.getElementById(id);
         return Boolean(box) && !box.classList.contains("hidden") &&
           !box.classList.contains("closing");
       };
       const places = ${JSON.stringify(PLACES)};
       return JSON.stringify({
         focus: at ? at.id || at.getAttribute("aria-label") ||
           at.textContent.trim().slice(0, 30) || at.tagName : "body",
         in: Object.keys(places).find((name) => at?.closest(places[name])) ||
           "page",
         confirms: document.querySelectorAll(places.confirm).length,
         add: Boolean(document.querySelector(".ydd-add-tool-overlay.is-open")),
         settings: shown("full-settings-overlay"),
         palette: shown("cp-modal-overlay"),
         history: shown("sh-modal-overlay"),
         info: shown("info-modal-overlay"),
         welcome: shown("welcome-modal-overlay"),
         popups: [...document.querySelectorAll(".popup-container.visible")]
           .map((popup) => popup.id).join(),
       });`,
    ),
  );

async function dialogs(browser) {
  // Longer than a dialog takes to fade out.
  const key = async (name, options, wait = 500) => {
    await browser.key(name, options);
    await sleep(wait);
  };
  const see = async (what, expected) => {
    const now = await modalView(browser);
    check(
      `dialogs: ${what}`,
      Object.entries(expected).every(([name, value]) => now[name] === value),
      JSON.stringify(now),
    );
  };
  // Tab, then Shift+Tab, past both ends of the dialog.
  const staysIn = async (what, place, stops) => {
    const seen = [];
    for (const shift of [false, true]) {
      for (let press = 0; press <= stops; press++) {
        await key("Tab", { shift }, 80);
        seen.push((await modalView(browser)).in);
      }
    }
    check(`dialogs: ${what}: Tab and Shift+Tab stay inside`,
      seen.every((each) => each === place), seen.join());
  };
  const palette = (command) =>
    browser.run(
      `(window.wrappedJSObject || window).YD_CommandPalette.open();
       const field = document.getElementById("cp-search-input");
       field.value = ${JSON.stringify(command)};
       field.dispatchEvent(new Event("input", { bubbles: true }));`,
    );
  const RESET = "#fs-tab-data .fs-backup-controls .ydd-button--danger";

  await open(browser, base());
  await key("s");
  await see("Full Settings takes focus", { in: "settings", settings: true });

  // A destructive confirm over Full Settings.
  await click(browser, "#fs-tab-data-button");
  await focusOn(browser, RESET);
  await key("Enter");
  await see("Reset All asks, starting on Cancel",
    { confirms: 1, focus: "Cancel" });
  await staysIn("Reset All", "confirm", 2);
  await key("t");
  await key("s");
  await see("dashboard keys do nothing under it",
    { confirms: 1, settings: true, popups: "" });
  await key("Escape");
  await see("Escape closes only the confirm, focus back on Reset All",
    { confirms: 0, settings: true, focus: "Reset All" });
  await key("Enter");
  await key("Enter");
  await see("a second Enter cancels; no second dialog",
    { confirms: 0, settings: true, focus: "Reset All" });
  await key("Enter", { repeats: 4 });
  await see("a held Enter opens one dialog and answers nothing",
    { confirms: 1, focus: "Cancel" });
  await key("Enter", { repeats: 4 }, 900);
  await see("a held Enter on Cancel does not reopen it",
    { confirms: 0, settings: true, focus: "Reset All" });
  check("dialogs: nothing was reset",
    (await stored(browser, "userName")) === "Alex");

  // Escape ends a key capture first.
  await click(browser, "#fs-tab-data .key-btn");
  await key("Escape");
  await see("Escape ends a key capture and keeps the settings",
    { settings: true, in: "settings" });
  check("dialogs: the capture ended", await browser.run(
    `return !document.querySelector(".key-btn.listening");`,
  ));

  // The command palette and the information dialog over Full Settings.
  await palette("");
  await sleep(400);
  await see("the palette takes focus", { palette: true, in: "palette" });
  await key("Escape");
  await see("Escape closes the palette only",
    { palette: false, settings: true, in: "settings" });
  await palette("Help & Info");
  await key("Enter", undefined, 900);
  await see("the information dialog takes focus",
    { info: true, in: "info" });
  check("dialogs: it is above Full Settings", await browser.run(
    `return Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)
       .closest("#info-modal-overlay"));`,
  ));
  await key("Escape");
  await see("Escape closes it only",
    { info: false, settings: true, in: "settings" });
  await key("Escape");
  await see("the next Escape closes Full Settings", { settings: false });

  // The city search, answered by the test copy.
  if (flags.prepare) {
    await open(browser, base());
    await key("s");
    await focusOn(browser, "#fs-location-input");
    await typeText(browser, "London");
    await key("Enter", undefined, 900);
    await see("city matches start on the first",
      { confirms: 1, in: "confirm" });
    await staysIn("city matches", "confirm", 6);
    await key("Escape", undefined, 700);
    await see("Escape returns to the City field",
      { confirms: 0, settings: true, focus: "fs-location-input" });
  }

  // While a search or an "Add anyway" question is under way, the control looks
  // busy, keeps the keyboard and sends nothing twice.
  // For each element: aria-busy, disabled and how strongly it is drawn.
  const looks = (...selectors) =>
    browser.run(
      `return ${JSON.stringify(selectors)}.map((selector) => {
         const el = document.querySelector(selector);
         return [el.getAttribute("aria-busy"), el.disabled,
           getComputedStyle(el).opacity].join(" ");
       }).join(", ");`,
    );
  const BUSY = "true false 0.45";
  const FREE = "false false 1";

  if (flags.prepare) {
    const sent = async () =>
      ((await stored(browser, "__searches")) || []).length;
    const asked = async () => (await modalView(browser)).confirms;
    for (
      const [place, shortcut, field, save] of [
        [
          "Full Settings",
          "s",
          "#fs-location-input",
          "#full-settings-modal .fs-location-save",
        ],
        ["Mini Settings", "m", "#custom-location-input", "#save-location-btn"],
      ]
    ) {
      await open(browser, base({ __searchDelay: 2500 }));
      await key(shortcut);
      await focusOn(browser, field);
      await typeText(browser, "London");
      await key("Enter", undefined, 200);
      const waiting = await looks(field, save);
      if (flags.shots) await shot(browser, `busy-${shortcut}-city`);
      await key("Enter", undefined, 100);
      await browser.run(`${q(save)}.click();`);
      const held = await focused(browser);
      check(
        `dialogs: ${place}: a running search looks busy and keeps the field`,
        waiting === `${BUSY}, ${BUSY}` && held === field.slice(1),
        `${waiting}; ${held}`,
      );
      await waitFor("the matches", async () => (await asked()) === 1);
      check(
        `dialogs: ${place}: Enter and Save send no second search`,
        (await sent()) === 1 && (await asked()) === 1,
        `${await sent()} sent`,
      );
      await key("Escape", undefined, 700);
      const after = await looks(field, save);
      await key("Enter", undefined, 200);
      check(
        `dialogs: ${place}: then another search can be sent`,
        after === `${FREE}, ${FREE}` && (await sent()) === 2,
        `${after}; ${await sent()} sent`,
      );
    }
  }

  const ADD = ".ydd-add-tool-overlay [type=submit]";
  for (
    const [what, openForm] of [
      ["AI tool", async () => {
        await key("a");
        await click(browser, "#tool-edit-button");
        await click(browser, "#tool-add-button");
      }],
      ["search engine", async () => {
        await browser.run(
          `(window.wrappedJSObject || window).YD_Search
             .openCustomSearchEngineModal();`,
        );
        await sleep(500);
      }],
    ]
  ) {
    await open(browser, base());
    await openForm();
    await browser.run(
      `const [name, link] = document.querySelectorAll(
         ".ydd-add-tool-overlay .ydd-add-tool-field .ydd-field");
       for (const [field, value] of [
         [name, "Zzz"], [link, "https://zzz-nothing.invalid/x?k=1"],
       ]) {
         field.value = value;
         field.dispatchEvent(new Event("input", { bubbles: true }));
       }`,
    );
    await focusOn(browser, ADD);
    await key("Enter", undefined, 700);
    const waiting = await looks(ADD);
    if (flags.shots) await shot(browser, `busy-add-${what.split(" ")[0]}`);
    await browser.run(
      `document.querySelector(".ydd-add-tool-overlay form").requestSubmit();`,
    );
    await sleep(500);
    const now = await modalView(browser);
    check(
      `dialogs: ${what}: Add looks busy while it asks, and asks once`,
      waiting === BUSY && now.confirms === 1 && now.focus === "Cancel",
      `${waiting}; ${JSON.stringify(now)}`,
    );
    await key("Escape", undefined, 700);
    const after = await looks(ADD);
    await see(`${what}: answering no returns to Add`,
      { confirms: 0, add: true, focus: "Add" });
    check(`dialogs: ${what}: Add is free again`, after === FREE, after);
  }

  // Removing what opened the dialog: focus stays in the settings.
  await open(browser, base({
    "ydd_recovery:userShortcuts": [{ savedAt: null, value: "zzz" }],
  }));
  await key("s");
  await click(browser, "#fs-tab-data-button");
  await focusOn(browser,
    "#fs-tab-data .fs-backup-controls .ydd-button--danger-hover");
  await key("Enter");
  await see("deleting recovered data starts on Cancel",
    { confirms: 1, focus: "Cancel" });
  await key("Tab", { shift: true });
  await key("Enter", undefined, 700);
  await see("its button gone, focus stays in the settings",
    { confirms: 0, settings: true, in: "settings" });
  check("dialogs: the recovered data is deleted", await browser.run(
    `return localStorage.getItem("ydd_recovery:userShortcuts") === null;`,
  ));

  // A confirm over an add dialog over a popup.
  await open(browser, base());
  await key("a");
  await click(browser, "#tool-edit-button");
  await click(browser, "#tool-add-button");
  await see("the AI tool dialog takes focus",
    { add: true, in: "add", popups: "ai-tools-popup" });
  await typeText(browser, "Zzz");
  await key("Tab");
  await typeText(browser, "https://zzz-nothing.invalid/x");
  await key("Enter", undefined, 700);
  await see("an unknown link asks above it, starting on Cancel",
    { confirms: 1, add: true, focus: "Cancel" });
  await staysIn("that confirm", "confirm", 2);
  await key("t");
  await see("To-Do stays closed", { popups: "ai-tools-popup" });
  await key("Escape", undefined, 700);
  await see("Escape closes the confirm only",
    { confirms: 0, add: true, in: "add", popups: "ai-tools-popup" });
  await key("Escape");
  await see("then the add dialog, focus back on Add",
    { add: false, popups: "ai-tools-popup", focus: "tool-add-button" });
  await key("Escape");
  await see("then the popup", { popups: "" });

  await open(browser, base());
  await key("g");
  await click(browser, "#apps-edit-button");
  await click(browser, "#apps-add-button");
  await staysIn("the app dialog", "add", 6);
  await key("Escape");
  await see("Escape leaves the Apps popup open",
    { add: false, popups: "apps-popup", focus: "apps-add-button" });

  // Search history, and its confirm.
  await open(browser, base({
    searchHistory: [
      { query: "alpha", timestamp: Date.now(), engineId: "google" },
    ],
  }));
  await palette("Search History");
  await key("Enter", undefined, 900);
  await see("search history opens on its filter",
    { history: true, focus: "sh-filter-input" });
  await click(browser, "#sh-modal-overlay .sh-clear-btn");
  await see("Clear All asks, starting on Cancel",
    { confirms: 1, focus: "Cancel" });
  await key("Escape", undefined, 700);
  await see("Escape closes the confirm only",
    { confirms: 0, history: true, focus: "Clear All" });
  check("dialogs: the history is kept",
    (await stored(browser, "searchHistory")).length === 1);
  await key("Escape");
  await see("then the history", { history: false });

  // The information dialog from the settings popup.
  await open(browser, base());
  await key("m");
  await click(browser, "#info-btn");
  await staysIn("the information dialog", "info", 1);
  await key("t");
  await key("Escape");
  await see("Escape closes it and keeps the popup",
    { info: false, popups: "settings-popup", focus: "info-btn" });

  // The welcome dialog of a new installation.
  const fresh = base();
  delete fresh["welcomeShown_v3.0.0"];
  await open(browser, fresh);
  await see("the welcome dialog takes focus",
    { welcome: true, focus: "welcome-modal" });
  await staysIn("the welcome dialog", "welcome", 4);
  await key("t");
  await see("To-Do stays closed under it", { welcome: true, popups: "" });
  await key("Escape");
  await see("Escape closes it", { welcome: false, popups: "" });
  await browser.run(`window.localStorage.clear();`);
}

const themes = await themeStorages();
if ("live" in flags) flags.live = true;
else if (!flags.ref) flags.prepare = stubCitySearch;
const GROUPS = {
  todo,
  pinned,
  clock,
  shortcuts,
  quotes: (browser) => quotes(browser, themes),
  worldclocks: (browser) => worldClocks(browser, themes),
  popup,
  tabs,
  prepaint: (browser) => prepaint(browser, themes),
  letters: (browser) => letters(browser, themes),
  storage: fullStorage,
  dialogs,
  danger: (browser) =>
    danger(browser, { base, check, click, open, press, q, flags, themes }),
  inplace: (browser) =>
    inplace(browser, { base, check, click, open, press, q, shot, stored, flags }),
  motion: (browser) =>
    motion(browser, { base, check, click, open, press, q, shot, stored, flags }),
  recent: (browser) => recent(browser, { base, check, click, open, press, q }),
  widgetsettings: (browser) =>
    widgetsettings(browser, { base, check, click, open, press, q, stored }),
  rows: (browser) =>
    rows(browser, { base, check, click, open, press, q, stored }),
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
// [tests/run-interface.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
