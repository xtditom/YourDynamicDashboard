// The compact recent searches list and the settings that follow the widgets
// shown, in a real browser. Run by run-interface.js.

import { sleep } from "./helpers/browsers.js";

export async function recent(browser, { base, check, click, open, press, q }) {
  const now = Date.now();
  await open(
    browser,
    base({
      searchHistory: [
        { query: "weather in Oslo", engineId: "google", timestamp: now - 1000 },
        { query: "sourdough bread", engineId: "google", timestamp: now - 2000 },
      ],
    }),
    { size: [1366, 930] },
  );
  const state = async () =>
    JSON.parse(
      await browser.run(
        `const input = document.getElementById("search-input");
         const list = document.getElementById("sh-quick-dropdown");
         const options = [...(list?.querySelectorAll('[role="option"]') || [])];
         const on = options.filter((o) => o.classList.contains("is-active"));
         return JSON.stringify({
           options: options.length,
           on: on.map((o) => o.textContent.trim().slice(0, 30)),
           selected: options.filter((o) =>
             o.getAttribute("aria-selected") === "true").length,
           follows: (input.getAttribute("aria-activedescendant") || "") ===
             (on[0]?.id || ""),
           focus: document.activeElement === input,
           history: Boolean(document.querySelector("#sh-modal-overlay.is-open")),
         });`,
      ),
    );
  const say = (value) => JSON.stringify(value);

  await browser.run(`${q("#search-input")}.focus();`);
  await sleep(400);
  await press(browser, "ArrowUp");
  let seen = await state();
  check(
    "recent searches: the up arrow reaches Full Search History from the field",
    seen.options === 3 && seen.selected === 1 && seen.follows && seen.focus &&
      seen.on.join() === "Full Search History",
    say(seen),
  );
  await press(browser, "ArrowDown");
  seen = await state();
  check(
    "recent searches: the down arrow goes round to the first search",
    seen.selected === 1 && seen.follows &&
      seen.on[0]?.startsWith("weather in Oslo"),
    say(seen),
  );
  await press(browser, "ArrowUp");
  await press(browser, "Enter");
  await sleep(500);
  seen = await state();
  check(
    "recent searches: Enter opens the full history",
    seen.history && seen.options === 0,
    say(seen),
  );
  await press(browser, "Escape");
  await sleep(500);
  seen = await state();
  check(
    "recent searches: Escape returns from the full history to the field",
    !seen.history && seen.focus,
    say(seen),
  );
  if (seen.options === 0) {
    await browser.run(`${q("#search-input")}.blur(); ${q("#search-input")}.focus();`);
    await sleep(400);
  }
  await click(browser, "#sh-full-history");
  await sleep(300);
  seen = await state();
  check(
    "recent searches: a click on Full Search History opens it",
    seen.history,
    say(seen),
  );
}
