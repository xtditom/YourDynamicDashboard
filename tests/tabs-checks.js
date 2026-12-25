// Live synchronisation between two real YDD tabs, driven through the page: what
// one tab saves appears in the other, and neither undoes the other's work.
// Run by `node tests/run-gate.js --features`.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function checkTabs(browser, only = "") {
  const first = await browser.open("tab");
  const second = await browser.open("tab");

  // Runs `body` in a tab. `page` is its window, with what YDD put on it.
  const run = (tab, body) =>
    browser.execute(
      tab,
      `const page = window.wrappedJSObject || window;
       const byId = (id) => document.getElementById(id);
       const json = (key) => JSON.parse(localStorage.getItem(key));
       return (async () => { ${body} })();`,
    );
  const until = async (tab, body) => {
    const deadline = Date.now() + 5000;
    for (;;) {
      if (await run(tab, body)) return true;
      if (Date.now() > deadline) return false;
      await sleep(100);
    }
  };
  const results = [];
  // A task returns true, or false or a string saying what was wrong.
  const check = async (name, task) => {
    if (!name.includes(only)) return;
    try {
      const outcome = await task();
      results.push({
        name,
        ok: outcome === true,
        detail: typeof outcome === "string" ? outcome : undefined,
      });
    } catch (error) {
      results.push({ name, ok: false, detail: error.message });
    }
  };

  const addTask = (tab, text) =>
    run(
      tab,
      `byId("todo-input").value = ${JSON.stringify(text)};
       byId("todo-add-form").requestSubmit();`,
    );
  const rows = `[...byId("todo-list").querySelectorAll(".todo-text")]
    .map((row) => row.textContent)`;
  const listIs = (tab, ...texts) =>
    until(
      tab,
      `const shown = ${rows}.filter((text) => /^(From|Twin)/.test(text));
       return shown.join("|") === ${JSON.stringify(texts.join("|"))};`,
    );
  const removeTask = (tab, text) =>
    run(
      tab,
      `[...byId("todo-list").querySelectorAll(".todo-item")].find((item) =>
         item.querySelector(".todo-text").textContent ===
           ${JSON.stringify(text)}).querySelector(".delete-btn").click();`,
    );

  await check("tasks added in each tab show in both", async () => {
    await addTask(first, "From A");
    await addTask(second, "From B");
    return await listIs(first, "From A", "From B") &&
      await listIs(second, "From A", "From B");
  });
  await check("a task deleted in one tab leaves the other", async () => {
    await removeTask(second, "From A");
    return await listIs(first, "From B") && await listIs(second, "From B");
  });
  await check("identical tasks are deleted one at a time", async () => {
    await addTask(first, "Twin");
    await addTask(first, "Twin");
    if (!await listIs(second, "From B", "Twin", "Twin")) return false;
    await removeTask(second, "Twin");
    return await listIs(first, "From B", "Twin");
  });

  // The settings button opens whichever panel was used last, or closes the one
  // that is open.
  const panelOpen = `(byId("settings-popup").classList.contains("visible") ||
    Boolean(page.__fullSettingsModalInstance?.isOpen))`;
  const openSettings = (tab) =>
    run(tab, `if (!${panelOpen}) byId("settings-toggle-button").click();`);
  const closeSettings = (tab) =>
    run(tab, `if (${panelOpen}) byId("settings-toggle-button").click();`);

  await check("a shortcut added in one tab shows in the other", async () => {
    // The shortcut editor is in the full settings.
    await openSettings(second);
    await run(second, `byId("open-full-settings-btn").click();`);
    await run(
      first,
      `await page.__settingsManagerInstance.addShortcut(
         "Added in A", "https://a.example.com/");`,
    );
    const bar = await until(
      second,
      `return byId("shortcuts-container").textContent.includes("Added in A");`,
    );
    const editor = await until(
      second,
      `return [...byId("fs-shortcuts-editor-list").querySelectorAll("input")]
         .some((input) => input.value === "Added in A");`,
    );
    return bar && editor || `bar ${bar}, editor ${editor}`;
  });
  await closeSettings(second);

  const themeKeys = `JSON.stringify(Object.keys(localStorage).filter((key) =>
    /^custom-|ThemeId$|^darkMode$|^gradient/.test(key)).sort()
    .map((key) => [key, localStorage.getItem(key)]))`;
  const shownTheme =
    `return document.body.getAttribute("data-theme-id") + "/" +
       getComputedStyle(document.body).getPropertyValue("--bg-primary").trim();`;
  const pickTheme = async (tab, index) => {
    await openSettings(tab);
    await run(
      tab,
      `byId("mini-themes-grid").children[${index}].click();`,
    );
    await sleep(600);
  };

  await check("a closed tab keeps its theme until asked", async () => {
    const before = await run(second, shownTheme);
    await pickTheme(first, 1);
    const chosen = await run(first, shownTheme);
    if (chosen === before || await run(second, shownTheme) !== before) {
      return false;
    }
    const saved = await run(second, `return ${themeKeys};`);
    await openSettings(second);
    await sleep(500);
    return await run(second, shownTheme) === chosen &&
      await run(second, `return ${themeKeys};`) === saved;
  });
  await check("a tab with settings open follows a new theme", async () => {
    await pickTheme(first, 2);
    const chosen = await run(first, shownTheme);
    return await until(
      second,
      `return (() => { ${shownTheme} })() === ${JSON.stringify(chosen)};`,
    );
  });
  await closeSettings(first);
  await closeSettings(second);

  await check("a welcome message is not undone by a stale tab", async () => {
    await run(
      first,
      `const text = byId("welcome-text");
       text.focus();
       text.textContent = "Hello from A";
       text.dispatchEvent(new Event("input", { bubbles: true }));
       text.blur();
       // A tab that is not in front gets no focus events of its own.
       text.dispatchEvent(new FocusEvent("blur"));`,
    );
    const shown = await until(
      second,
      `return byId("welcome-text").textContent === "Hello from A";`,
    );
    await run(
      second,
      `const text = byId("welcome-text");
       text.focus();
       text.blur();
       text.dispatchEvent(new FocusEvent("blur"));`,
    );
    const kept = await run(second, `return json("welcomeText");`);
    return shown && kept === "Hello from A" || run(
      second,
      `return "shown ${shown}, stored " +
         localStorage.getItem("welcomeText") + ", element " +
         JSON.stringify(byId("welcome-text").textContent);`,
    );
  });

  const backgroundIs = (tab, shown) =>
    until(
      tab,
      `return document.body.classList.contains("has-custom-bg") === ${shown} &&
         document.body.style.backgroundImage.includes("blob:") === ${shown};`,
    );
  await check("a background added or removed reaches the other tab", async () => {
    await openSettings(first);
    await run(
      first,
      `const canvas = document.createElement("canvas");
       canvas.width = canvas.height = 64;
       canvas.getContext("2d").fillRect(0, 0, 64, 64);
       const blob = await new Promise((done) => canvas.toBlob(done));
       const files = new DataTransfer();
       files.items.add(new File([blob], "test.png", { type: "image/png" }));
       const input = byId("bg-file-input");
       input.files = files.files;
       input.dispatchEvent(new Event("change", { bubbles: true }));`,
    );
    const uploaded = await backgroundIs(first, true);
    await sleep(500);
    // With no panel open the other tab leaves it for later.
    const waited = await backgroundIs(second, false);
    await openSettings(second);
    const added = await backgroundIs(second, true);
    await run(first, `await page.__settingsManagerInstance.removeCustomBg();`);
    const removed = await backgroundIs(second, false);
    return uploaded && waited && added && removed ||
      `uploaded ${uploaded}, waited ${waited}, added ${added}, ` +
        `removed ${removed}`;
  });
  await closeSettings(first);
  await closeSettings(second);

  await check("custom quotes follow from one tab to the other", async () => {
    const dialog = `document.querySelector(".ydd-list-modal")`;
    const press = (tab, selector) =>
      run(tab, `${dialog}.querySelector(${JSON.stringify(selector)}).click();`);
    const add = async (tab, text) => {
      await press(tab, ".ydd-list-view .ydd-add-tool-actions :last-child");
      await run(
        tab,
        `${dialog}.querySelector("textarea").value = ${JSON.stringify(text)};`,
      );
      await press(tab, '[type="submit"]');
    };
    const listed = (tab, ...texts) =>
      until(
        tab,
        `return [...document.querySelectorAll(".ydd-list-primary")]
           .map((row) => row.textContent).join("|") ===
           ${JSON.stringify(texts.join("|"))};`,
      );
    const cardIs = (tab, text) =>
      until(
        tab,
        `return byId("quote-text").textContent === ${JSON.stringify(text)};`,
      );
    const counted = (tab, text) =>
      until(
        tab,
        `return document.querySelector(".fs-manage-quotes")
           .closest(".setting-row").querySelector("small").textContent ===
           ${JSON.stringify(text)};`,
      );
    const source = (tab) => run(tab, `return byId("fs-quote-source").value;`);
    for (const tab of [first, second]) {
      await openSettings(tab);
      await run(tab, `byId("open-full-settings-btn")?.click();`);
    }
    await run(
      first,
      `byId("fs-quote-source").value = "mine";
       byId("fs-quote-source").dispatchEvent(new Event("change"));`,
    );
    for (const tab of [first, second]) {
      await run(tab, `document.querySelector(".fs-manage-quotes").click();`);
    }
    await add(first, "One from A");
    const followed = await listed(second, "One from A") &&
      await cardIs(second, '"One from A"') && await source(second) === "mine";
    await add(second, "One from B");
    const both = await listed(first, "One from A", "One from B") &&
      await counted(first, "2 of 100 saved");
    await press(second, '[aria-label="Delete quote 1"]');
    const deleted = await listed(first, "One from B") &&
      await cardIs(first, '"One from B"') &&
      await counted(first, "1 of 100 saved");
    for (const tab of [first, second]) {
      await press(tab, ".ydd-list-view .ydd-add-tool-cancel");
      await closeSettings(tab);
    }
    return followed && both && deleted ||
      `followed ${followed}, both ${both}, deleted ${deleted}`;
  });

  await check("world clocks follow from one tab to the other", async () => {
    const dialog = `document.querySelector(".ydd-list-modal")`;
    const press = (tab, selector) =>
      run(tab, `${dialog}.querySelector(${JSON.stringify(selector)}).click();`);
    const shows = (tab, ...names) =>
      until(
        tab,
        `const rows = [...document.querySelectorAll(".ydd-list-primary")]
           .map((row) => row.textContent).join("|");
         const under = [...document.querySelectorAll(".world-clock-city")]
           .map((city) => city.textContent).join("|");
         const count = document.querySelector(".fs-manage-clocks")
           .closest(".setting-row").querySelector("small").textContent;
         return rows === ${JSON.stringify(names.join("|"))} &&
           under === rows && count === "${names.length} of 4 added" &&
           byId("world-clocks").hidden === ${!names.length};`,
      );
    for (const tab of [first, second]) {
      await openSettings(tab);
      await run(tab, `byId("open-full-settings-btn")?.click();`);
      await run(tab, `document.querySelector(".fs-manage-clocks").click();`);
    }
    // Saved by the first tab without its city search, which would go online.
    await run(
      first,
      `localStorage.setItem("worldClocks", JSON.stringify([
         { id: "a", label: "London", timeZone: "Europe/London" },
         { id: "b", label: "Tokyo", timeZone: "Asia/Tokyo" },
       ]));`,
    );
    const added = await shows(second, "London", "Tokyo");
    await press(second, '[aria-label="Edit clock 1"]');
    await run(second, `${dialog}.querySelector("form input").value = "Home";`);
    await press(second, '[type="submit"]');
    const edited = await shows(first, "Home", "Tokyo");
    await press(first, '[aria-label="Delete clock 2"]');
    const deleted = await shows(second, "Home");
    await press(second, '[aria-label="Delete clock 1"]');
    const emptied = await shows(first);
    for (const tab of [first, second]) {
      await press(tab, ".ydd-list-view .ydd-add-tool-cancel");
      await closeSettings(tab);
    }
    return added && edited && deleted && emptied ||
      `added ${added}, edited ${edited}, deleted ${deleted}, emptied ${emptied}`;
  });

  await check("searches from both tabs stay in history", async () => {
    await run(first, `page.YD_Search.saveSearch("alpha", "google");`);
    await run(second, `page.YD_Search.saveSearch("beta", "google");`);
    return await run(
      first,
      `const queries = json("searchHistory").map((item) => item.query);
       return queries.includes("alpha") && queries.includes("beta");`,
    );
  });

  await check("a restored backup reloads the other tab and stays", async () => {
    await addTask(first, "From before restore");
    await until(second, `return ${rows}.includes("From before restore");`);
    const { pageId } = await browser.info(second);
    // As the second tab is unloaded it still holds the old data: it tries to
    // save some of it.
    await run(
      second,
      `window.addEventListener("beforeunload", () => {
         byId("todo-input").value = "From a stale tab";
         byId("todo-add-form").requestSubmit();
         const text = byId("welcome-text");
         text.textContent = "Stale welcome";
         text.dispatchEvent(new FocusEvent("blur"));
         sessionStorage.setItem("triedStaleWrite", "yes");
       });`,
    );
    const backup = {
      format: "YourDynamicDashboard",
      version: 2,
      createdAt: new Date().toISOString(),
      localStorage: {
        todos: JSON.stringify([{ id: 1, text: "From backup" }]),
        welcomeText: JSON.stringify("Restored welcome"),
      },
      backgroundImage: null,
    };
    await run(
      first,
      `const files = new DataTransfer();
       files.items.add(new File([${JSON.stringify(JSON.stringify(backup))}],
         "backup.json", { type: "application/json" }));
       // The Restore button of the full settings.
       const input =
         document.querySelector(".fs-backup-controls input[type=file]");
       input.files = files.files;
       input.dispatchEvent(new Event("change", { bubbles: true }));`,
    );
    const deadline = Date.now() + 20000;
    let reloaded = false;
    while (!reloaded && Date.now() < deadline) {
      await sleep(500);
      try {
        const info = await browser.info(second);
        reloaded = Boolean(info?.isYdd) && info.pageId !== pageId;
      } catch {
        // The page is loading.
      }
    }
    await sleep(2000);
    const seen = await run(
      second,
      `return JSON.stringify({
         tried: sessionStorage.getItem("triedStaleWrite"),
         stored: (json("todos") || []).map((task) => task.text),
         shown: ${rows},
         welcome: byId("welcome-text").textContent,
       });`,
    );
    const expected = JSON.stringify({
      tried: "yes",
      stored: ["From backup"],
      shown: ["From backup"],
      welcome: "Restored welcome",
    });
    return reloaded && seen === expected || `reloaded ${reloaded}, ${seen}`;
  });

  await check("a reset reloads the other tab and stays reset", async () => {
    const { pageId } = await browser.info(second);
    await run(first, `void page.__settingsManagerInstance.resetAll();`);
    await sleep(500);
    await run(
      first,
      `[...document.querySelectorAll(".ydd-custom-modal-overlay button")]
         .find((button) => button.textContent === "Yes").click();`,
    );
    const deadline = Date.now() + 20000;
    let reloaded = false;
    while (!reloaded && Date.now() < deadline) {
      await sleep(500);
      try {
        const info = await browser.info(second);
        reloaded = Boolean(info?.isYdd) && info.pageId !== pageId;
      } catch {
        // The page is loading.
      }
    }
    await sleep(2000);
    return reloaded && await run(
      second,
      `const tasks = JSON.stringify(json("todos") || []);
       return !/From|Twin/.test(tasks) &&
         !(json("searchHistory") || []).length &&
         json("welcomeText") !== "Hello from A";`,
    );
  });

  return results;
}
