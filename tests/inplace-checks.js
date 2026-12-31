// Controls that stay current and in place (the `inplace` group of
// run-interface.js): Mini Settings shows what was changed elsewhere, a rebound
// shortcut key keeps the keyboard, and the weather card's city search runs one
// at a time. Link Direction is checked against a request log in run-favicons.js.

import { sleep, waitFor } from "./helpers/browsers.js";

export async function inplace(browser, tools) {
  const { base, check, click, open, press, q, shot, stored, flags } = tools;
  const picture = async (name) => {
    if (flags.shots) await shot(browser, name);
  };
  const run = (body) => browser.run(body);
  const read = async (body) => JSON.parse(await run(body));
  const escapeAll = async () => {
    for (let n = 0; n < 4; n++) {
      await press(browser, "Escape");
      await sleep(300);
    }
  };
  const choose = async (select, value) => {
    await run(
      `const el = ${q(select)};
       el.value = ${JSON.stringify(value)};
       el.dispatchEvent(new Event("change", { bubbles: true }));`,
    );
    await sleep(300);
  };

  // ---- Mini Settings follows ----
  await open(browser, base({
    keyMap: { tempDisplay: { key: "f", enabled: true } },
    // The temperature choice needs a place to show the weather of.
    yd_city: "London",
    yd_lat: 51.5,
    yd_lon: -0.12,
  }));
  const mini = () =>
    read(
      `return JSON.stringify({
         format: ${q("#mini-clock-format input:checked")}?.value,
         temperature: ${q("#mini-temp-display input:checked")}?.value,
         position: ${q("#shortcuts-position-select")}?.value,
         dark: ${q("#dark-mode-toggle")}.checked,
       });`,
    );
  const before = await mini();

  await click(browser, "#settings-toggle-button");
  await click(browser, "#open-full-settings-btn");
  await click(browser, "#fs-tab-general-button");
  await click(browser, "#fs-clock-format label:nth-child(2)");
  await click(browser, "#fs-temp-display label:nth-child(1)");
  await click(browser, "#fs-tab-shortcuts-button");
  await choose("#fs-sc-position", "top");
  await click(browser, "#fs-tab-appearance-button");
  await click(browser, "#fs-dark-mode-toggle + .slider");
  await escapeAll();

  const saved = {
    format: await stored(browser, "clockFormat"),
    temperature: String(await stored(browser, "tempDisplayMode") === true),
    position: await stored(browser, "shortcutsPosition"),
    // On unless turned off.
    dark: await stored(browser, "darkMode") !== false,
  };
  const changed = Object.keys(saved).filter((key) => saved[key] !== before[key]);
  check(
    "mini: four settings were changed in the full settings",
    changed.length === 4,
    `${JSON.stringify(before)} to ${JSON.stringify(saved)}`,
  );
  let shown = await mini();
  check(
    "mini: it shows what the full settings changed",
    JSON.stringify(shown) === JSON.stringify(saved),
    `${JSON.stringify(shown)} for ${JSON.stringify(saved)}`,
  );

  // By a key, with no panel open.
  await press(browser, "f");
  await sleep(300);
  const toggled = String(await stored(browser, "tempDisplayMode") === true);
  shown = await mini();
  check(
    "mini: it shows what a shortcut key changed",
    toggled !== saved.temperature && shown.temperature === toggled,
    `${shown.temperature} for ${toggled}`,
  );
  // The button reopens what was last used, so go back to Mini Settings.
  await click(browser, "#settings-toggle-button");
  await click(browser, "#open-mini-settings-btn");
  await picture("mini-settings-after-changes");
  await escapeAll();

  // ---- A rebound key ----
  await open(browser, base());
  await click(browser, "#settings-toggle-button");
  await click(browser, "#open-full-settings-btn");
  await click(browser, "#fs-tab-data-button");
  const KEY = ".fs-key-grid .key-row:first-child .key-btn";
  // Reached by keyboard, so that the ring is due.
  await run(`${q(KEY)}.focus({ focusVisible: true });`);
  await press(browser, "Enter");
  await press(browser, "y");
  await sleep(300);
  const kept = await read(
    `const button = ${q(KEY)};
     return JSON.stringify({
       text: button.textContent,
       focused: document.activeElement === button,
       ring: button.matches(":focus-visible"),
     });`,
  );
  check(
    "keys: a rebound shortcut button keeps the focus and its ring",
    kept.text === "Y" && kept.focused && kept.ring,
    JSON.stringify(kept),
  );
  await picture("key-rebound");
  await press(browser, "Tab");
  const next = await run(
    `const el = document.activeElement;
     return el.id || el.tagName + "." + el.className;`,
  );
  check("keys: Tab goes on to the row's switch", next === "fs-key-todo", next);
  await escapeAll();

  // ---- The weather card's city search ----
  await open(browser, base());
  const INPUT = "#widget-location-input";
  const SAVE = "#widget-save-btn";
  const form = () =>
    read(
      `const input = ${q(INPUT)}, save = ${q(SAVE)};
       const r = save.getBoundingClientRect();
       return JSON.stringify({
         busy: [input.getAttribute("aria-busy"), save.getAttribute("aria-busy")]
           .join(),
         readOnly: input.readOnly,
         text: save.textContent.trim(),
         box: [r.width, r.height, r.x, r.y].map(Math.round).join(),
         focus: document.activeElement.id,
         searches: JSON.parse(localStorage.getItem("__searches") || "[]").length,
       });`,
    );
  await run(
    `localStorage.setItem("__searchDelay", "1500");
     ${q(INPUT)}.value = "Nowhere";
     ${q(INPUT)}.focus();`,
  );
  const idle = await form();
  for (let n = 0; n < 3; n++) await press(browser, "Enter");
  await click(browser, SAVE);
  const busy = await form();
  check(
    "weather: one search for repeated Enter and Save",
    busy.searches === 1,
    `${busy.searches} searches`,
  );
  check(
    "weather: field and Save show they are busy, at the same size",
    busy.busy === "true,true" && busy.readOnly && busy.text === "..." &&
      busy.box === idle.box,
    `${JSON.stringify(idle)} then ${JSON.stringify(busy)}`,
  );
  await picture("weather-searching");
  await waitFor("the answer", () =>
    run(`return Boolean(${q(".ydd-custom-modal-overlay")});`), 10);
  await press(browser, "Escape");
  await sleep(600);
  const after = await form();
  check(
    "weather: both are ready again afterwards",
    after.busy === "false,false" && !after.readOnly && after.text === "Save",
    JSON.stringify(after),
  );
  await run(`${q(INPUT)}.focus();`);
  await press(browser, "Enter");
  await sleep(300);
  check("weather: and another search can be made",
    (await form()).searches === 2);
  await waitFor("the answer", () =>
    run(`return Boolean(${q(".ydd-custom-modal-overlay")});`), 10);
  await press(browser, "Escape");
  await sleep(600);
  await run(`window.localStorage.clear();`);
}
// [tests/inplace-checks.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
