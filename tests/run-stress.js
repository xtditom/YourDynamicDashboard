// Runs tests/stress.html inside YDD loaded as a real extension, headless, with a
// throwaway profile that is deleted afterwards. Your own profiles are not used.
//
//   node tests/run-stress.js [edge|firefox] [--ops=500] [--runs=5]
//
// Set EDGE_PATH or FIREFOX_PATH if the browser is installed elsewhere.

import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const flags = Object.fromEntries(
  process.argv.slice(2).filter((arg) => arg.startsWith("--")).map((arg) =>
    arg.slice(2).split("=")
  ),
);
const ops = Number(flags.ops || 500);
const runs = Number(flags.runs || 5);
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));

// Two tabs in one window, two windows, and three pages at once.
const ARRANGEMENTS = [
  { name: "two tabs", pages: ["tab"] },
  { name: "two windows", pages: ["window"] },
  { name: "tab and window", pages: ["tab", "window"] },
];

const BROWSERS = {
  edge: {
    path: process.env.EDGE_PATH ||
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    run: runChromium,
  },
  firefox: {
    path: process.env.FIREFOX_PATH ||
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    run: runFirefox,
  },
};

async function copyExtension(directory, manifestName) {
  await mkdir(join(directory, "tests"), { recursive: true });
  for (const item of ["index.html", "src", "css", "assets"]) {
    await cp(join(root, item), join(directory, item), { recursive: true });
  }
  for (const item of ["stress.html", "stress.js"]) {
    await cp(join(root, "tests", item), join(directory, "tests", item));
  }
  return JSON.parse(await readFile(join(root, manifestName), "utf8"));
}

// A small request/response client for CDP and WebDriver BiDi.
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Cannot connect to ${url}`));
  });
  const pending = new Map();
  let lastId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) {
      request.reject(
        new Error(`${request.method}: ${JSON.stringify(message.error)} ${message.message ?? ""}`),
      );
    } else {
      request.resolve(message.result);
    }
  };
  return {
    send(method, params = {}, sessionId) {
      const id = ++lastId;
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        setTimeout(() => reject(new Error(`${method} timed out`)), 30000).unref();
      });
    },
    close: () => socket.close(),
  };
}

async function waitFor(what, probe, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// Stops only the process tree this script started.
function stop(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
  } else {
    child.kill();
  }
}

// WebDriver BiDi may not open moz-extension: pages, so in the disposable Firefox
// copy the extension opens them itself. This function becomes that copy's driver
// page: it reports the results in its own URL, which BiDi can read.
async function firefoxDriver(arrangements, query) {
  const channel = new BroadcastChannel("ydd_test_stress");
  const page = browser.runtime.getURL("tests/stress.html");
  const pause = () => new Promise((resolve) => setTimeout(resolve, 1000));
  const results = {};
  try {
    for (const { name, pages } of arrangements) {
      const ids = [];
      const open = async (url, kind) => {
        if (kind === "window") {
          const created = await browser.windows.create({ url });
          ids.push(created.tabs[0].id);
        } else {
          ids.push((await browser.tabs.create({ url })).id);
        }
      };
      for (const kind of pages) await open(page, kind);
      await pause();
      const finished = new Promise((resolve) => {
        channel.onmessage = ({ data }) => {
          if (data.type === "finished") resolve(data.result);
        };
      });
      await open(`${page}#peers=${pages.length}&${query}`, pages[0]);
      results[name] = await finished;
      await browser.tabs.remove(ids);
    }
  } catch (error) {
    results.driver = { error: String(error) };
  }
  location.hash = "done=" + encodeURIComponent(JSON.stringify(results));
}

const controllerHash = (peers) => `#peers=${peers}&ops=${ops}&runs=${runs}`;
const READ_RESULT = "JSON.stringify(window.stressResult || null)";

async function runChromium(executable, work) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await copyExtension(extension, "manifest.json");
  // A generated key gives the copy a predictable extension ID.
  const der = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
    .export({ type: "spki", format: "der" });
  manifest.key = der.toString("base64");
  const id = [...createHash("sha256").update(der).digest("hex").slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join("");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  const page = `chrome-extension://${id}/tests/stress.html`;

  const child = spawn(executable, [
    "--headless=new",
    `--user-data-dir=${profile}`,
    `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], { stdio: "ignore" });

  try {
    const portFile = join(profile, "DevToolsActivePort");
    const [port, path] = await waitFor("the debugging port", async () => {
      if (!existsSync(portFile)) return null;
      const lines = (await readFile(portFile, "utf8")).trim().split("\n");
      return lines.length === 2 ? lines : null;
    }, 30);
    const cdp = await connect(`ws://127.0.0.1:${port}${path}`);
    const results = {};
    const version = await cdp.send("Browser.getVersion");

    for (const arrangement of ARRANGEMENTS) {
      const open = async (url, kind) =>
        (await cdp.send("Target.createTarget", {
          url,
          newWindow: kind === "window",
        })).targetId;
      const targets = [];
      for (const kind of arrangement.pages) targets.push(await open(page, kind));
      await sleep(1000);
      const controller = await open(
        page + controllerHash(arrangement.pages.length),
        arrangement.pages[0],
      );
      targets.push(controller);
      const { sessionId } = await cdp.send("Target.attachToTarget", {
        targetId: controller,
        flatten: true,
      });
      results[arrangement.name] = await waitFor("the result", async () => {
        const reply = await cdp.send(
          "Runtime.evaluate",
          { expression: READ_RESULT },
          sessionId,
        );
        return JSON.parse(reply.result.value ?? "null");
      }, 600);
      for (const targetId of targets) {
        await cdp.send("Target.closeTarget", { targetId });
      }
    }
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
    return { version: version.product, results };
  } finally {
    await sleep(1000);
    stop(child);
  }
}

async function runFirefox(executable, work) {
  const extension = join(work, "extension");
  const profile = join(work, "profile");
  const manifest = await copyExtension(extension, "firefox-manifest.json");
  manifest.background = { scripts: ["driver-start.js"] };
  await writeFile(
    join(extension, "driver-start.js"),
    'browser.runtime.onInstalled.addListener(() => browser.tabs.create({ url: "driver.html" }));',
  );
  await writeFile(
    join(extension, "driver.html"),
    '<!DOCTYPE html><title>driver</title><script src="driver.js"></script>',
  );
  await writeFile(
    join(extension, "driver.js"),
    `(${firefoxDriver})(${JSON.stringify(ARRANGEMENTS)}, "ops=${ops}&runs=${runs}");`,
  );
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  const uuid = randomUUID();
  const addonId = manifest.browser_specific_settings.gecko.id;
  await mkdir(profile);
  const preferences = {
    "extensions.webextensions.uuids": JSON.stringify({ [addonId]: uuid }),
    "browser.shell.checkDefaultBrowser": false,
    "browser.startup.homepage_override.mstone": "ignore",
    "datareporting.policy.dataSubmissionEnabled": false,
    "toolkit.telemetry.reportingpolicy.firstRun": false,
  };
  await writeFile(
    join(profile, "user.js"),
    Object.entries(preferences).map(([name, value]) =>
      `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`
    ).join("\n"),
  );
  const child = spawn(executable, [
    "--headless",
    "--no-remote",
    "--wait-for-browser",
    "--profile",
    profile,
    "--remote-debugging-port",
    "0",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (data) => (output += data));
  child.stderr.on("data", (data) => (output += data));

  try {
    const address = await waitFor("WebDriver BiDi", () =>
      /WebDriver BiDi listening on (ws:\/\/[^\s]+)/.exec(output)?.[1], 60);
    const bidi = await connect(`${address}/session`);
    const session = await bidi.send("session.new", { capabilities: {} });
    await bidi.send("webExtension.install", {
      extensionData: { type: "path", path: extension },
    });
    const results = await waitFor("the results", async () => {
      const { contexts } = await bidi.send("browsingContext.getTree", {});
      const done = contexts.find((item) => item.url.includes("#done="));
      return done &&
        JSON.parse(decodeURIComponent(done.url.split("#done=")[1]));
    }, 600);
    await bidi.send("browser.close").catch(() => {});
    bidi.close();
    const { browserName, browserVersion } = session.capabilities;
    return { version: `${browserName} ${browserVersion}`, results };
  } finally {
    await sleep(2000);
    stop(child);
  }
}

let failed = false;
for (const name of wanted.length ? wanted : Object.keys(BROWSERS)) {
  const browser = BROWSERS[name];
  if (!browser || !existsSync(browser.path)) {
    console.log(`\n${name}: not available, skipped.`);
    failed = true;
    continue;
  }
  const work = await mkdtemp(join(tmpdir(), "ydd-stress-"));
  try {
    const { version, results } = await browser.run(browser.path, work);
    console.log(`\n${name}: ${version}`);
    for (const [arrangement, result] of Object.entries(results)) {
      if (result.error) {
        console.log(`  ${arrangement}: ERROR ${result.error}`);
        failed = true;
        continue;
      }
      console.log(
        `  ${arrangement}: ${result.verdict} (${result.tabs} pages, ` +
          `${result.operationsPerTab} operations each, one shared thread: ` +
          `${result.threads.allShareThisThread}, pauses ` +
          `${result.threads.longestPauseInOtherTabsMs.join("/")} ms)`,
      );
      for (const [mode, list] of Object.entries(result.modes)) {
        console.log(
          `    ${mode.padEnd(7)} lost per run: ${list.map((run) => run.lost).join(", ")}` +
            `   alternations: ${list.map((run) => run.alternations).join(", ")}`,
        );
      }
      if (result.verdict !== "PASS") failed = true;
    }
  } catch (error) {
    console.log(`\n${name}: could not run. ${error.message}`);
    failed = true;
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
      .catch((error) => console.log(`Could not delete ${work}: ${error.message}`));
  }
}
process.exitCode = failed ? 1 : 0;
// [tests/run-stress.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
