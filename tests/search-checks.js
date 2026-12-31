// The address Open asks for, the address each way of searching asks for, the
// voice search messages and the error dialog's "Try again" (the `search`
// scenario of run-favicons.js). The
// local proxy answers every request, so what is recorded is what the browser
// asked for. It says nothing about what Google shows there.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { otherTab, sleep, waitFor } from "./helpers/browsers.js";

const HOSTS = new Set(["www.google.com", "www.bing.com"]);
// The addresses a search can open. A browser also asks these hosts for things
// of its own.
const PATHS = new Set(["/", "/ai", "/search"]);
const HOME = "https://www.google.com/";
const AI_MODE = "https://www.google.com/ai";
const results = (words, ai) =>
  `https://www.google.com/search?q=${words.replaceAll(" ", "+")}${
    ai ? "&udm=50" : ""
  }`;

const GOOGLE = { id: "google", type: "engines" };
const BING = { id: "bing", type: "engines" };
const targets = (searchOpen) => ({
  ai: "_blank",
  apps: "_blank",
  shortcuts: "_blank",
  searchOpen,
  news: "_blank",
});

// A microphone and a recognition service that do what the check tells them, and
// a record of every text the search box shows.
const STUB = `
  navigator.mediaDevices.getUserMedia = () => new Promise((resolve, reject) => {
    window.__voice.requests++;
    window.__voice.grant = () =>
      resolve({ getAudioTracks: () => [1], getTracks: () => [] });
    window.__voice.deny = () => reject(
      Object.assign(new Error("denied"), { name: "NotAllowedError" }),
    );
  });
  window.SpeechRecognition = class {
    start() { window.__voice.recognition = this; }
    stop() { this.onend?.(); }
    abort() {}
  };
  const box = () => document.getElementById("search-input");
  const seen = [];
  const observer = new MutationObserver(() => seen.push(box().placeholder));
  const end = (event, ...args) => {
    const heard = window.__voice.recognition;
    heard[event](...args);
    heard.onend();
  };
  window.__voice = {
    requests: 0,
    started: () => window.__voice.recognition.onstart(),
    hear: (words) =>
      end("onresult", { results: [[{ transcript: words }]] }),
    fail: (error) => end("onerror", { error }),
    nothing: () => end("onnomatch"),
    watch() {
      seen.length = 0;
      seen.push(box().placeholder);
      observer.disconnect();
      observer.observe(box(), { attributeFilter: ["placeholder"] });
    },
    seen: () => JSON.stringify([...new Set(seen)]),
  };
`;

// For the runner's `prepare`: puts the stub into the copy under test.
export async function stubVoice(directory) {
  await writeFile(join(directory, "voice-stub.js"), STUB);
  const path = join(directory, "index.html");
  const page = await readFile(path, "utf8");
  const changed = page.replace(
    "</head>",
    `<script src="voice-stub.js"></script></head>`,
  );
  if (changed === page) throw new Error("index.html has no </head>.");
  await writeFile(path, changed);
}

export async function search(browser, name, tools) {
  const { network, check, setStorage, shots } = tools;
  const PAGE = "const page = window.wrappedJSObject || window;";
  const run = (body) => browser.run(`${PAGE} ${body}`);
  const read = async (body) => JSON.parse(await run(body));
  const asked = () => [
    ...new Set(
      network.log
        .filter((entry) => !entry.connect && HOSTS.has(entry.host))
        .map((entry) => entry.url)
        .filter((url) => PATHS.has(new URL(url).pathname)),
    ),
  ];

  const ready = async () => {
    await waitFor("the dashboard", () =>
      run(`return location.pathname === "/index.html" &&
        document.body.classList.contains("loaded") &&
        Boolean(page.YD_Search);`), 20);
    await sleep(500);
  };
  // A dashboard over these settings and nothing else.
  const fresh = async (values = {}) => {
    await browser.closeOtherTabs();
    await browser.reopen("privacy-policy.html");
    await setStorage(browser, {
      "welcomeShown_v3.0.0": "true",
      userShortcuts: "[]",
      ...Object.fromEntries(
        Object.entries({ disableAnimations: true, ...values })
          .map(([key, value]) => [key, JSON.stringify(value)]),
      ),
    });
    await browser.go("index.html");
    await ready();
  };
  const click = async (selector) => {
    const [x, y] = await read(
      `const r = document.querySelector(${JSON.stringify(selector)})
         .getBoundingClientRect();
       return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
    );
    await browser.click(x, y);
    await sleep(400);
  };
  const press = async (key) => {
    await browser.key(key);
    await sleep(200);
  };
  const type = (value) =>
    run(
      `const input = document.getElementById("search-input");
       input.focus();
       input.value = ${JSON.stringify(value)};
       input.dispatchEvent(new Event("input", { bubbles: true }));`,
    );
  const buttons = () =>
    read(
      `const open = document.getElementById("open-site-button");
       const submit = document.getElementById("search-button");
       return JSON.stringify({
         open: open.classList.contains("hidden") ? null : open.title,
         name: open.getAttribute("aria-label"),
         search: !submit.classList.contains("hidden"),
       });`,
    );
  const arrived = async () => {
    await waitFor("the request", () => asked().length, 8).catch(() => {});
    await sleep(700);
  };

  // ---- Open ----
  const opens = async (what, title, url, { sameTab = false } = {}) => {
    const shown = await buttons();
    network.log.length = 0;
    await click("#open-site-button");
    await arrived();
    await browser.closeOtherTabs();
    const stayed = await run(`return location.pathname === "/index.html";`);
    check(
      what,
      shown.open === title && shown.name === title && !shown.search &&
        asked().join() === url &&
        stayed === !sameTab,
      `"${shown.open}" asked ${asked().join(" ") || "nothing"} in ${
        stayed ? "a new tab" : "this tab"
      }`,
    );
  };
  const listItem = async (selector) => {
    await click("#search-provider-button");
    await click(`#search-dropdown ${selector}`);
    // Choosing an engine closes the list; the AI badge leaves it open.
    if (await run(`return !document.getElementById("search-dropdown")
        .classList.contains("hidden");`)) {
      await click("#search-provider-button");
    }
  };
  const badge = () => listItem(".google-ai-badge");
  const choose = (engine) => listItem(`[aria-label="Use ${engine}"]`);

  await fresh({ searchProvider: GOOGLE });
  await opens("open: Google, AI off", "Open Google", HOME);
  await badge();
  await opens("open: AI switched on", "Open Google AI Mode", AI_MODE);
  await choose("Bing");
  await opens("open: Bing while AI is on", "Open Bing", "https://www.bing.com/");
  await badge();
  await opens(
    "open: the badge switches AI off, staying on Bing",
    "Open Bing",
    "https://www.bing.com/",
  );
  await choose("Google");
  await opens("open: back to Google, AI off", "Open Google", HOME);
  await choose("Bing");
  await badge();
  await opens(
    "open: AI badge switches from Bing to Google",
    "Open Google AI Mode",
    AI_MODE,
  );

  await otherTab(browser, "googleAiSearchActive", false);
  await opens("open: another tab switches AI off", "Open Google", HOME);
  await otherTab(browser, "googleAiSearchActive", true);
  await otherTab(browser, "linkTargets", targets("_self"));
  await opens(
    "open: Link Direction, same tab",
    "Open Google AI Mode",
    AI_MODE,
    { sameTab: true },
  );
  await fresh({
    searchProvider: GOOGLE,
    googleAiSearchActive: true,
    linkTargets: targets("_self"),
  });
  await otherTab(browser, "linkTargets", targets("_blank"));
  await opens(
    "open: Link Direction back to a new tab",
    "Open Google AI Mode",
    AI_MODE,
  );

  await fresh({ searchProvider: BING, googleAiSearchActive: true });
  await type("!g ");
  await sleep(400);
  const afterBang = await buttons();
  check(
    "open: after a bang empties the box, Open is back",
    afterBang.open === "Open Google AI Mode" &&
      afterBang.name === afterBang.open && !afterBang.search,
    JSON.stringify(afterBang),
  );

  // ---- Every way of searching ----
  const paths = {
    Enter: async (words) => {
      await type(words);
      await press("Enter");
    },
    "Search button": async (words) => {
      await type(words);
      await click("#search-button");
    },
    "a recent search, clicked": async () => {
      await click("#search-input");
      await click('#sh-quick-dropdown li[data-suggestion-index="0"]');
    },
    "a recent search, by keyboard": async () => {
      await click("#search-input");
      await press("ArrowDown");
      await press("Enter");
    },
    "the full history": async () => {
      await run(`page.YD_Search.buildHistoryModal();`);
      await sleep(600);
      await click("#sh-modal-overlay .sh-row-query");
    },
    "a bang": async (words) => {
      await type("!g ");
      await type(words);
      await press("Enter");
    },
    "the palette's /s": async (words) => {
      await run(`page.YD_CommandPalette.open();`);
      await sleep(500);
      await run(
        `const input = document.getElementById("cp-search-input");
         input.focus();
         input.value = ${JSON.stringify(`/s ${words}`)};
         input.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      await press("Enter");
    },
  };
  paths["voice"] = async (words) => {
    await click("#voice-search-btn");
    await run(`page.__voice.grant();`);
    await sleep(300);
    await run(
      `page.__voice.started();
       page.__voice.hear(${JSON.stringify(words)});`,
    );
  };
  for (const ai of [false, true]) {
    for (const [path, go] of Object.entries(paths)) {
      const words = "ydd words";
      await fresh({
        searchProvider: path === "a bang" ? BING : GOOGLE,
        googleAiSearchActive: ai,
        searchHistory: [
          { query: words, engineId: "google", timestamp: Date.now() },
        ],
      });
      network.log.length = 0;
      await go(words);
      await arrived();
      check(
        `search: ${path}, AI ${ai ? "on" : "off"}`,
        asked().join() === results(words, ai),
        asked().join(" ") || "nothing",
      );
    }
  }
  await fresh({ searchProvider: BING, googleAiSearchActive: true });
  network.log.length = 0;
  await type("ydd words");
  await press("Enter");
  await arrived();
  check(
    "search: Bing while AI is on",
    asked().join() === "https://www.bing.com/search?q=ydd+words",
    asked().join(" ") || "nothing",
  );

  // ---- Voice search messages ----
  await fresh({ disableAnimations: false });
  const placeholder = () =>
    run(`return document.getElementById("search-input").placeholder;`);
  const stays = async (what, message, milliseconds) => {
    await run(`page.__voice.watch();`);
    await sleep(milliseconds);
    const texts = await read(`return page.__voice.seen();`);
    check(
      what,
      texts.length === 1 && texts[0] === message,
      JSON.stringify(texts.slice(0, 5)),
    );
  };
  const picture = async (label) => {
    if (shots) await browser.shot(join(shots, `${name}-voice-${label}.png`));
  };
  const whole = () =>
    waitFor("a whole suggestion", async () => {
      const text = await placeholder();
      return text && !text.endsWith("|");
    }, 30);
  const typingAgain = (what) =>
    waitFor("typing", async () => (await placeholder()).endsWith("|"), 15)
      .then(() => check(what, true), async () =>
        check(what, false, await placeholder()));
  const listen = async () => {
    await run(`page.__voice.grant();`);
    await sleep(300);
    await run(`page.__voice.started();`);
    await sleep(300);
  };

  await waitFor("typing", async () => (await placeholder()).length > 3 &&
    (await placeholder()).endsWith("|"), 30);
  await click("#voice-search-btn");
  await stays(
    "voice: asked while typing, the request message stays",
    "Requesting microphone...",
    1000,
  );
  await listen();
  await stays("voice: and the listening message", "Listening...", 1500);
  await click("#voice-search-btn");
  await typingAgain("voice: cancelled, the suggestions come back");

  // The longest part of the cycle: a whole suggestion, waiting to be erased.
  await whole();
  await click("#voice-search-btn");
  await listen();
  await stays(
    "voice: asked over a whole suggestion, the message outlasts its wait",
    "Listening...",
    11000,
  );
  await picture("listening");
  await click("#voice-search-btn");
  await typingAgain("voice: cancelled again, the suggestions come back");

  const failures = {
    "a service error": [`page.__voice.fail("network");`, "Error. Try again."],
    "no speech": [
      `page.__voice.fail("no-speech");`,
      "No speech detected. Try again.",
    ],
    "nothing understood": [
      `page.__voice.nothing();`,
      "Could not understand. Try again.",
    ],
    "a refused microphone": [null, "Voice search unavailable. Try again."],
  };
  for (const [what, [event, message]] of Object.entries(failures)) {
    // Started while the box is typing, when a message is easiest to lose.
    await waitFor("typing", async () => (await placeholder()).endsWith("|"), 30);
    await click("#voice-search-btn");
    if (event) {
      await listen();
      await run(event);
    } else {
      await run(`page.__voice.deny();`);
    }
    await sleep(500);
    await stays(`voice: after ${what}, its message stays`, message, 3000);
    if (what === "a service error") await picture("error");
    // Close the error dialog, where there is one.
    await press("Escape");
    await sleep(500);
  }
  await typingAgain("voice: after a message is read, the suggestions come back");

  await fresh({ disableAnimations: true });
  await click("#voice-search-btn");
  await stays(
    "voice: motion reduced, the request message stays",
    "Requesting microphone...",
    1000,
  );
  await listen();
  await run(`page.__voice.nothing();`);
  await sleep(300);
  await stays(
    "voice: motion reduced, a failure message stays",
    "Could not understand. Try again.",
    1500,
  );

  // ---- The error dialog's "Try again" ----
  const voice = () =>
    read(
      `const active = document.activeElement;
       const mic = document.getElementById("voice-search-btn");
       return JSON.stringify({
         dialog: document.querySelector(
           ".ydd-custom-modal-overlay .ydd-dialog-text")?.textContent ?? null,
         focus: active.id || active.textContent.trim(),
         mic: mic.getAttribute("aria-label"),
         shown: document.getElementById("search-input").placeholder,
         requests: page.__voice.requests,
       });`,
    );
  const retrying = (now, requests) =>
    now.dialog === null && now.requests === requests &&
    now.focus === "voice-search-btn" && now.mic === "Cancel voice search" &&
    now.shown === "Requesting microphone...";
  const serviceError = async () => {
    await listen();
    await run(`page.__voice.fail("network");`);
    await sleep(600);
  };
  const retryButton = `[...document.querySelectorAll(
    ".ydd-custom-modal-overlay button")].find((button) =>
      button.textContent === "Try again")`;

  await fresh({ searchProvider: GOOGLE });
  await click("#voice-search-btn");
  await serviceError();
  let now = await voice();
  check(
    "retry: the error dialog starts on Try again",
    now.dialog?.includes("could not be reached") && now.focus === "Try again",
    JSON.stringify(now),
  );
  // Held, so that a repeat would press whatever takes focus next.
  await browser.key("Enter", { repeats: 6 });
  await sleep(600);
  now = await voice();
  check(
    "retry: a held Enter starts one request and does not cancel it",
    retrying(now, 2),
    JSON.stringify(now),
  );

  await run(`page.__voice.deny();`);
  await sleep(600);
  now = await voice();
  check(
    "retry: a refused microphone brings its dialog",
    now.dialog?.includes("Microphone access is blocked"),
    JSON.stringify(now),
  );
  await run(`const button = ${retryButton}; button.click(); button.click();`);
  await sleep(800);
  now = await voice();
  check(
    "retry: two clicks on Try again make one request",
    retrying(now, 3),
    JSON.stringify(now),
  );

  await run(`page.__voice.deny();`);
  await sleep(600);
  const [x, y] = await read(
    `const r = ${retryButton}.getBoundingClientRect();
     return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);`,
  );
  await browser.click(x, y);
  await sleep(800);
  now = await voice();
  check("retry: by mouse", retrying(now, 4), JSON.stringify(now));
  network.log.length = 0;
  await listen();
  await run(`page.__voice.hear("ydd words");`);
  await arrived();
  check(
    "retry: what is then said is searched for",
    asked().join() === results("ydd words", false),
    asked().join(" ") || "nothing",
  );

  // Started from the box, as by the command palette: focus still goes to the
  // button that cancels.
  await fresh({ searchProvider: GOOGLE });
  await run(
    `document.getElementById("search-input").focus();
     page.YD_Search.toggleVoiceSearch();`,
  );
  await sleep(300);
  await serviceError();
  await press("Enter");
  await sleep(600);
  now = await voice();
  check("retry: started from elsewhere", retrying(now, 2), JSON.stringify(now));
  await press("Enter");
  now = await voice();
  check(
    "retry: Enter on the focused button cancels",
    now.mic === "Start voice search" && now.requests === 2,
    JSON.stringify(now),
  );

  await click("#voice-search-btn");
  await serviceError();
  await press("Escape");
  await sleep(600);
  now = await voice();
  check(
    "retry: Escape asks for nothing more",
    now.dialog === null && now.requests === 3 &&
      now.mic === "Start voice search",
    JSON.stringify(now),
  );
}
// [tests/search-checks.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
