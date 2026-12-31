// Runs inside YDD's real new tab page. run-gate.js adds it to a disposable copy
// of index.html; it is never part of the shipped extension. It imports the page's
// own state module (the instance main.js uses) and fills one list through
// state.update while other open new tab pages do the same.
//
// Modes:
//   sync    state.update once per task. This is how YDD works.
//   burst   the same, all operations in one task.
//   control reads, yields, then writes. It MUST lose entries; if it does not,
//           the test cannot detect a loss.

import { state } from "./src/state.js";

const KEY = "ydd_test_gate_list";
const MARKER = "ydd_test_gate_marker";
const MODES = ["sync", "burst", "control"];
const PROBE_BLOCK_MS = 300;
const pageId = Math.random().toString(36).slice(2, 8);
const channel = new BroadcastChannel("ydd_test_gate");
const root = document.documentElement;
const now = () => performance.timeOrigin + performance.now();

// What the driver needs to know about how this page came to be.
const info = {
  pageId,
  href: location.href,
  isYdd: Boolean(document.getElementById("shortcuts-container")),
  // Survives a session restore and a discarded tab's reload, not a new tab.
  marker: sessionStorage.getItem(MARKER),
  wasDiscarded: document.wasDiscarded ?? null,
};

// MessageChannel tasks are not slowed down in background tabs, unlike timers.
const pump = new MessageChannel();
const waiting = [];
pump.port1.onmessage = () => waiting.shift()();
const nextTask = () =>
  new Promise((resolve) => {
    waiting.push(resolve);
    pump.port2.postMessage(0);
  });
const until = async (time) => {
  while (now() < time) await nextTask();
};

async function operate(mode, count) {
  let refused = 0;
  for (let index = 0; index < count; index += 1) {
    const entry = `${pageId}:${index}`;
    if (mode === "control") {
      const list = JSON.parse(localStorage.getItem(KEY) || "[]");
      list.push(entry);
      await nextTask();
      localStorage.setItem(KEY, JSON.stringify(list));
    } else if (!state.update(KEY, (list = []) => [...list, entry])) {
      refused += 1;
    }
    if (mode !== "burst") await nextTask();
  }
  return refused;
}

// The longest pause in this page's event loop around a moment when the
// controlling page keeps its own thread busy.
async function measureGap(blockAt) {
  await until(blockAt - 100);
  let last = now();
  let longest = 0;
  while (last < blockAt + PROBE_BLOCK_MS + 100) {
    await nextTask();
    const time = now();
    longest = Math.max(longest, time - last);
    last = time;
  }
  return Math.round(longest);
}

const replies = new Map();
const expectReplies = (id, count) =>
  new Promise((resolve, reject) => {
    const received = [];
    const timer = setTimeout(
      () => reject(new Error(`Only ${received.length}/${count} pages replied.`)),
      60000,
    );
    replies.set(id, (message) => {
      received.push(message);
      if (received.length === count) {
        clearTimeout(timer);
        replies.delete(id);
        resolve(received);
      }
    });
  });

channel.onmessage = async ({ data }) => {
  if (data.type === "who") {
    channel.postMessage({ type: "here", id: data.id, pageId });
  } else if (data.type === "run") {
    await until(data.startAt);
    const refused = await operate(data.mode, data.ops);
    channel.postMessage({ type: "done", id: data.id, pageId, refused });
  } else if (data.type === "probe") {
    const gap = await measureGap(data.blockAt);
    channel.postMessage({ type: "gap", id: data.id, pageId, gap });
  } else {
    replies.get(data.id)?.(data);
  }
};

async function findPeers(minimum) {
  const found = new Set();
  const id = `who-${pageId}-${now()}`;
  replies.set(id, (message) => found.add(message.pageId));
  const deadline = now() + 30000;
  do {
    channel.postMessage({ type: "who", id });
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (found.size < minimum && now() < deadline);
  replies.delete(id);
  return found.size;
}

async function probeThreads(peers) {
  const id = `probe-${pageId}-${now()}`;
  const blockAt = now() + 500;
  const gaps = expectReplies(id, peers);
  channel.postMessage({ type: "probe", id, blockAt });
  await until(blockAt);
  while (now() < blockAt + PROBE_BLOCK_MS) { /* deliberately busy */ }
  const longest = (await gaps).map((message) => message.gap);
  return {
    pauses: longest,
    shared: longest.every((gap) => gap >= PROBE_BLOCK_MS * 0.9),
  };
}

async function runOnce(mode, run, ops, peers) {
  localStorage.removeItem(KEY);
  state.clearCache(KEY);
  const id = `run-${pageId}-${mode}-${run}`;
  const startAt = now() + 400;
  const done = expectReplies(id, peers);
  channel.postMessage({ type: "run", id, mode, ops, startAt });
  await until(startAt);
  let refused = await operate(mode, ops);
  refused += (await done).reduce((total, reply) => total + reply.refused, 0);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const list = JSON.parse(localStorage.getItem(KEY) || "[]");
  const expected = ops * (peers + 1);
  const owner = (entry) => entry.split(":")[0];
  return {
    expected,
    lost: expected - new Set(list).size,
    refused,
    // How often the writer changed between neighbouring entries. 1 or less
    // means the pages took turns and were never really concurrent.
    alternations: list.filter((entry, index) =>
      index > 0 && owner(entry) !== owner(list[index - 1])
    ).length,
  };
}

async function runAll({ ops, runs, peers: minimum }) {
  const peers = await findPeers(minimum);
  if (peers !== minimum) {
    throw new Error(`Expected ${minimum} other pages, found ${peers}.`);
  }
  const result = {
    pages: peers + 1,
    threads: await probeThreads(peers),
    modes: {},
  };
  for (const mode of MODES) {
    result.modes[mode] = [];
    for (let run = 1; run <= runs; run += 1) {
      const started = now();
      result.modes[mode].push(await runOnce(mode, run, ops, peers));
      root.dataset.gateProgress = `${root.dataset.gateProgress || ""}` +
        `${mode} ${run}: ${Math.round(now() - started)} ms; `;
    }
  }
  localStorage.removeItem(KEY);
  localStorage.removeItem(`ydd_state_version:${KEY}`);

  const every = (mode, test) => result.modes[mode].every(test);
  if (
    !every("sync", (run) => !run.lost && !run.refused) ||
    !every("burst", (run) => !run.lost && !run.refused)
  ) result.verdict = "FAIL: entries lost";
  else if (!result.threads.shared) result.verdict = "FAIL: not one thread";
  else if (
    !every("sync", (run) => run.alternations > 1) ||
    !every("control", (run) => run.lost > 0)
  ) result.verdict = "INCONCLUSIVE";
  else result.verdict = "PASS";
  return result;
}

// The driver talks through attributes on <html>, which every browser lets it
// read and write.
document.addEventListener("ydd-gate-command", () => {
  const command = JSON.parse(root.dataset.gateCommand);
  if (command.type === "mark") {
    sessionStorage.setItem(MARKER, command.value);
    return;
  }
  delete root.dataset.gateResult;
  delete root.dataset.gateProgress;
  runAll(command).catch((error) => ({ verdict: `ERROR: ${error.message}` }))
    .then((result) => (root.dataset.gateResult = JSON.stringify(result)));
});
root.dataset.gateInfo = JSON.stringify(info);
// [tests/gate-probe.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
