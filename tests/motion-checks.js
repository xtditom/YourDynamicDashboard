// Reduce Motion in a real browser (the `motion` group of run-interface.js):
// YDD's switch and the system's setting, from this tab and from another one.
// What must hold after every change: nothing one-off is playing or starts again,
// nothing is left invisible, and repeating movement stops and comes back.

import { sleep, waitFor } from "./helpers/browsers.js";

// The animations the stylesheet has on the page: one-off ones that have not
// finished, and repeating ones that are running. A countdown bar keeps its own
// time and is held still by a transform instead.
const PLAYING = `
  const css = document.getAnimations().filter((a) =>
    a.animationName && !a.animationName.endsWith("-countdown"));
  const endless = (a) => !Number.isFinite(a.effect.getComputedTiming().endTime);
  return JSON.stringify({
    unsettled: css.filter((a) => !endless(a) && a.playState !== "finished")
      .map((a) => a.animationName),
    repeating: [...new Set(css.filter((a) =>
      endless(a) && a.playState === "running").map((a) => a.animationName))],
    reduced: document.documentElement.classList.contains("disable-animations"),
  });
`;

// What the dashboard shows but cannot be seen: faded out or off its place.
const HIDDEN = `
  const still = (transform) => transform === "none" ||
    transform === "matrix(1, 0, 0, 1, 0, 0)";
  return [...document.querySelectorAll(
    "#search-form, #weather-widget, #quote-widget, #pinned-tasks-widget," +
    " .shortcut-item, #greeting-text, #clock-hours",
  )].filter((el) => {
    if (!el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return Number(style.opacity) < 0.99 || !still(style.transform) ||
      style.visibility !== "visible";
  }).map((el) => el.id || el.className).join(",");
`;

export async function motion(browser, tools) {
  const { base, check, click, open, press, q, shot, stored, flags } = tools;
  const playing = async () => {
    // A tab in the background runs no animations, so nothing could be judged.
    if (await browser.run("return document.hidden;")) {
      throw new Error("the tab under test is in the background");
    }
    return JSON.parse(await browser.run(PLAYING));
  };
  const hidden = () => browser.run(HIDDEN);
  const styleOf = (selector, property) =>
    browser.run(
      `return getComputedStyle(${q(selector)})[${JSON.stringify(property)}];`,
    );

  // Nothing is moving or about to, and everything that should show does.
  const still = async (what) => {
    const now = await playing();
    const unseen = await hidden();
    check(
      what,
      now.reduced && !now.unsettled.length && !now.repeating.length && !unseen,
      JSON.stringify({ ...now, unseen }),
    );
  };
  // Motion is on again, and nothing one-off has started over or jumped back.
  const noReplay = async (what) => {
    const now = await playing();
    const unseen = await hidden();
    check(
      what,
      !now.reduced && !now.unsettled.length && now.repeating.length > 0 &&
        !unseen,
      JSON.stringify({ ...now, unseen }),
    );
  };

  // A change made by another tab: a page of the extension in a frame.
  const otherTab = async (key, value) => {
    await browser.run(
      `if (!document.getElementById("other-tab")) {
         const frame = document.createElement("iframe");
         frame.id = "other-tab";
         frame.style.display = "none";
         frame.src = "privacy-policy.html";
         document.body.append(frame);
       }`,
    );
    await waitFor("the other tab", () =>
      browser.run(
        `const frame = document.getElementById("other-tab");
         return frame.contentWindow.location.pathname
           .endsWith("privacy-policy.html") &&
           frame.contentDocument.readyState === "complete";`,
      ));
    await browser.run(
      `document.getElementById("other-tab").contentWindow.localStorage
         .setItem(${JSON.stringify(key)},
           ${JSON.stringify(JSON.stringify(value))});`,
    );
    await sleep(150);
  };

  const SWITCH = "#fs-disable-animations-toggle + .slider";
  const fullSettings = async () => {
    await click(browser, "#settings-toggle-button");
    if (
      !await browser.run(
        `return !${q("#full-settings-modal")}.closest(".hidden");`,
      )
    ) {
      await click(browser, "#open-full-settings-btn");
    }
    await sleep(200);
  };

  await browser.reducedMotion(false);
  const dashboard = (extra = {}) =>
    base({
      disableAnimations: false,
      showDate: true,
      glowEffect: true,
      todos: [
        { id: "a", text: "Task a", completed: false, pinned: true },
        { id: "b", text: "Task b", completed: false, pinned: false },
      ],
      ...extra,
    });

  // This tab's switch, once the entrances are over.
  await open(browser, dashboard());
  await sleep(4500);
  await noReplay("motion: with it off, repeating movement runs");
  await fullSettings();
  check(
    "motion: the setting is called Reduce Motion",
    await browser.run(
      `return ${q("#fs-disable-animations-toggle")}.closest(".setting-row")
         .querySelector(".label > span").firstChild.textContent.trim() ===
         "Reduce Motion";`,
    ),
  );
  await click(browser, SWITCH);
  check("motion: the switch keeps its storage key",
    (await stored(browser, "disableAnimations")) === true);
  await still("motion on by the switch: all still and visible");
  if (flags.shots) {
    await browser.run(
      `${q("#fs-disable-animations-toggle")}.closest(".setting-row")
         .scrollIntoView({ block: "center" });`,
    );
    await sleep(200);
    await shot(browser, "motion-settings-row");
  }
  await click(browser, SWITCH);
  await noReplay("motion off again by the switch: nothing replays");

  // Rapid toggling.
  const at = JSON.parse(await browser.run(
    `const r = ${q(SWITCH)}.getBoundingClientRect();
     return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
  ));
  for (let n = 0; n < 7; n++) await browser.click(...at);
  await sleep(300);
  await still("motion, seven quick clicks: still and visible");
  for (let n = 0; n < 5; n++) await browser.click(...at);
  await sleep(300);
  await noReplay("motion, five more quick clicks: nothing replays");

  // Toggled by this tab while entrances run: a new widget choice restarts them.
  await browser.run(
    `const select = document.getElementById("fs-widget-control");
     for (const value of ["search-only", "all"]) {
       select.value = value;
       select.dispatchEvent(new Event("change", { bubbles: true }));
     }`,
  );
  await sleep(200);
  check("motion: entrances are running before the switch",
    (await playing()).unsettled.length > 0);
  await click(browser, SWITCH);
  await still("motion on during an entrance: final state at once");
  await click(browser, SWITCH);
  await noReplay("motion off right after: the entrance does not jump back");
  await press(browser, "Escape");

  // Toggled by another tab while the page's first entrances run.
  await open(browser, dashboard());
  await otherTab("disableAnimations", true);
  await still("motion on from another tab during loading: final state");
  await otherTab("disableAnimations", false);
  await noReplay("motion off from another tab: nothing jumps back");

  // Popups and dialogs opened while it is on, then turned off with them open.
  await open(browser, dashboard({ disableAnimations: true }));
  await still("motion: a tab that loads with it on is still and visible");
  const surfaces = [
    ["To-Do", "#todo-toggle-button", "#todo-popup"],
    ["apps", "#apps-toggle-button", "#apps-popup"],
    ["AI tools", "#ai-tools-toggle-button", "#ai-tools-popup"],
    ["search providers", "#search-provider-button", "#search-dropdown"],
    ["command palette", "#search-cp-badge", "#cp-modal-overlay .cp-modal"],
  ];
  const seen = (selector) =>
    browser.run(
      `const el = ${q(selector)};
       const style = getComputedStyle(el);
       return el.getClientRects().length > 0 && style.visibility === "visible"
         && Number(style.opacity) > 0.99;`,
    );
  for (const [name, button, surface] of surfaces) {
    await click(browser, button);
    check(`motion on: ${name} opens in its final state`,
      await seen(surface) && !(await playing()).unsettled.length,
      JSON.stringify(await playing()));
    await otherTab("disableAnimations", false);
    const after = await playing();
    check(`motion off with ${name} open: it does not replay`,
      await seen(surface) && !after.unsettled.length,
      JSON.stringify(after));
    await press(browser, "Escape");
    // Long enough for the surface's closing to be over before the next one.
    await sleep(700);
    await otherTab("disableAnimations", true);
  }
  await otherTab("disableAnimations", false);
  await browser.run(`${q("#search-provider-button")}.click();`);
  await sleep(30);
  check("motion off: what opens next animates again",
    (await playing()).unsettled.includes("dd-intro"),
    JSON.stringify(await playing()));

  // The system's setting, changed while the tab is open.
  await open(browser, dashboard());
  await sleep(4500);
  await browser.reducedMotion(true);
  await sleep(300);
  await still("system setting on: all still and visible");
  check("system setting: YDD's own switch is left alone",
    (await stored(browser, "disableAnimations")) === false);
  await browser.reducedMotion(false);
  await sleep(300);
  await noReplay("system setting off: nothing replays");
  await otherTab("disableAnimations", true);
  await browser.reducedMotion(true);
  await sleep(150);
  await browser.reducedMotion(false);
  await sleep(300);
  await still("system setting on and off with YDD's on: stays still");
  await otherTab("disableAnimations", false);
  await browser.reducedMotion(true);
  await open(browser, dashboard());
  await still("system setting on at load: still and visible");

  // The welcome dialog of a new installation.
  const welcome = async (what) => {
    const parts = JSON.parse(await browser.run(
      `return JSON.stringify([
         "#welcome-modal", ".ydd-welcome-about", ".ydd-welcome-support",
         ".ydd-welcome-cta",
       ].map((s) => Number(getComputedStyle(document.querySelector(s))
         .opacity)));`,
    ));
    check(what, parts.every((opacity) => opacity > 0.99), `${parts}`);
  };
  for (const [source, reduced, extra] of [
    ["the system setting", true, {}],
    ["YDD's switch", false, { disableAnimations: true }],
  ]) {
    await browser.reducedMotion(reduced);
    const fresh = dashboard(extra);
    delete fresh["welcomeShown_v3.0.0"];
    await open(browser, fresh);
    await welcome(`welcome dialog is visible with ${source}`);
    if (flags.shots) {
      await shot(browser, `motion-welcome-${reduced ? "system" : "switch"}`);
    }
    await browser.reducedMotion(false);
    await otherTab("disableAnimations", false);
    await welcome(`welcome dialog stays visible when ${source} goes off`);
    check(`welcome dialog does not replay when ${source} goes off`,
      !(await playing()).unsettled.length,
      JSON.stringify(await playing()));
  }

  // Particles: still, the same pattern, and drawn again after a resize. The
  // canvas is compared as a number made from its drawn pixels, "0" when blank.
  const canvas = () =>
    browser.run(
      `const c = ${q("#sample-dark-signal-canvas")};
       const data = c.getContext("2d")
         .getImageData(0, 0, c.width, c.height).data;
       let hash = 0;
       for (let i = 3; i < data.length; i += 4) {
         if (data[i]) hash = (hash * 31 + i + data[i]) % 1000000007;
       }
       return String(hash);`,
    );
  await open(browser, dashboard());
  let first = await canvas();
  await sleep(700);
  const later = await canvas();
  check(
    "particles move with motion on",
    later !== first && later !== "0",
    await browser.run(
      `return JSON.stringify({
         body: document.body.className,
         theme: document.body.getAttribute("data-theme"),
         id: document.body.getAttribute("data-theme-id"),
         active: ${q("#sample-dark-background")}.className,
         hidden: document.hidden,
         reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
       });`,
    ),
  );
  await otherTab("disableAnimations", true);
  first = await canvas();
  await sleep(700);
  check("particles are still with motion reduced", (await canvas()) === first);
  await browser.run(`document.body.classList.add("some-other-state");`);
  await sleep(200);
  check("particles keep their pattern when a class changes",
    (await canvas()) === first);
  await browser.resize(1200, 700);
  await sleep(400);
  check("particles are drawn again after a resize", (await canvas()) !== "0");
  await browser.resize(1366, 768);
  await sleep(300);
  first = await canvas();
  await otherTab("disableAnimations", false);
  await sleep(100);
  const resumed = await canvas();
  await sleep(500);
  check("particles move again", (await canvas()) !== resumed);

  // Search placeholder and greeting.
  const placeholder = () =>
    browser.run(`return ${q("#search-input")}.placeholder;`);
  const greeting = () =>
    browser.run(
      `return JSON.stringify([${q("#greeting-text")}.textContent,
         ${q("#greeting-text")}.classList.contains("typing-effect")]);`,
    );
  await open(browser, dashboard({ disableAnimations: true }));
  let shown = await placeholder();
  let words = await greeting();
  await sleep(1500);
  check("placeholder is a whole suggestion and does not move",
    shown.length > 3 && !shown.endsWith("|") && (await placeholder()) === shown,
    `${shown} / ${await placeholder()}`);
  check("greeting is complete at once, without typing",
    JSON.parse(words)[0].length > 3 && (await greeting()) === words, words);
  await otherTab("disableAnimations", false);
  await sleep(1000);
  check("motion off: placeholder and greeting stay as they are",
    (await placeholder()) === shown && (await greeting()) === words,
    `${await placeholder()} ${await greeting()}`);
  await waitFor("the next suggestion", async () =>
    (await placeholder()).endsWith("|"), 15);
  check("motion off: the next suggestion is typed", true);
  await otherTab("disableAnimations", true);
  shown = await placeholder();
  await sleep(800);
  check("motion on during typing: a whole suggestion, then still",
    shown.length > 3 && !shown.endsWith("|") && (await placeholder()) === shown,
    `${shown} / ${await placeholder()}`);
  await open(browser, dashboard());
  await waitFor("the greeting to be typing", async () =>
    JSON.parse(await greeting())[1], 5);
  await otherTab("disableAnimations", true);
  words = await greeting();
  await sleep(800);
  check("motion on while the greeting types: complete at once",
    JSON.parse(words)[1] === false && (await greeting()) === words &&
      /Alex[.!?]?$/.test(JSON.parse(words)[0]),
    words);

  // Glow: steady where it is on, off where it is off.
  for (const [type, selector, property] of [
    ["digital", "#clock-hours", "textShadow"],
    ["analog", "#analog-clock-svg", "filter"],
  ]) {
    await open(browser,
      dashboard({ clockType: type, disableAnimations: true }));
    const glow = await styleOf(selector, property);
    await sleep(600);
    check(`glow on, ${type}: lit and steady with motion reduced`,
      glow !== "none" && !glow.includes("rgba(0, 0, 0") &&
        (await styleOf(selector, property)) === glow,
      glow);
    if (flags.shots) await shot(browser, `motion-glow-${type}`);
    await open(browser, dashboard({
      clockType: type,
      disableAnimations: true,
      glowEffect: false,
    }));
    const off = await styleOf(selector, property);
    check(`glow off, ${type}: stays off with motion reduced`,
      off === "none" || off.includes("rgba(0, 0, 0"), off);
  }
  await open(browser, dashboard({ disableAnimations: true }));
  await fullSettings();
  check("glow switch can be used with motion reduced",
    await browser.run(`return !${q("#fs-glow-toggle")}.disabled;`));
  await press(browser, "Escape");
  await click(browser, "#search-cp-badge");
  for (const letter of "glow") await press(browser, letter);
  await sleep(300);
  check("glow command is offered with motion reduced",
    await browser.run(
      `return ${q("#cp-modal-overlay")}.textContent
         .includes("Toggle Glow Effect");`,
    ));
  await press(browser, "Escape");
  await click(browser, "#search-cp-badge");
  for (const letter of "anim") await press(browser, letter);
  await sleep(300);
  check("the palette command is Toggle Reduce Motion",
    await browser.run(
      `return ${q("#cp-modal-overlay")}.textContent
         .includes("Toggle Reduce Motion");`,
    ));
  await press(browser, "Escape");

  // The analog clock's hour hand reads the same time with motion reduced.
  await open(browser,
    dashboard({ clockType: "analog", disableAnimations: true }));
  await sleep(300);
  const off = await browser.run(
    `const now = new Date();
     const set = Number(/rotate\\(([\\d.]+)deg\\)/
       .exec(${q("#hour-hand")}.style.transform)[1]);
     const real = (now.getHours() % 12 + now.getMinutes() / 60) * 30;
     return Math.abs(((set - real + 540) % 360) - 180);`,
  );
  check("analog hour hand counts the minutes with motion reduced", off < 1.5,
    `${off} degrees out`);

  // Reordering tremble.
  await open(browser, dashboard({ disableAnimations: true }));
  await click(browser, "#ai-tools-toggle-button");
  await click(browser, "#tool-edit-button");
  await still("edit mode does not tremble with motion reduced");
  await otherTab("disableAnimations", false);
  check("edit mode trembles when motion is back",
    (await playing()).repeating.includes("ydd-tremble"),
    JSON.stringify(await playing()));

  // A countdown bar stays full, and shows the time left when motion is back.
  const bar = () => styleOf(".zen-notice-timer", "transform");
  await open(browser, dashboard({ disableAnimations: true }));
  await press(browser, "z");
  await sleep(1500);
  const full = await bar();
  check("countdown bar is full and still with motion reduced",
    full === "none", full);
  await otherTab("disableAnimations", false);
  const left = await bar();
  const scale = Number(/matrix\(([\d.]+)/.exec(left)?.[1]);
  check("countdown bar shows the time left when motion is back",
    scale > 0.5 && scale < 0.9, left);
  await browser.run(`window.localStorage.clear();`);
  await browser.reducedMotion(false);
}
