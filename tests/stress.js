// Can several open extension pages update one localStorage list without losing
// entries?
//
// Modes:
//   sync    read, change and write with no await, one operation per task.
//           This is how YDD works.
//   burst   the same, all operations in one task. Tabs running on separate
//           threads overlap here and lose entries.
//   control yields between read and write. It MUST lose entries; if it does
//           not, the test is not able to detect a loss.
// A separate probe checks whether the pages share one thread.

(() => {
  "use strict";

  const KEY = "ydd_test_stress_list";
  const MODES = ["sync", "burst", "control"];
  const PROBE_BLOCK_MS = 300;
  const tabId = Math.random().toString(36).slice(2, 8);
  const channel = new BroadcastChannel("ydd_test_stress");
  const $ = (id) => document.getElementById(id);
  const now = () => performance.timeOrigin + performance.now();
  const isExtensionPage = /^(chrome|moz)-extension:$/.test(location.protocol);

  $("warning").hidden = isExtensionPage;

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

  const read = () => JSON.parse(localStorage.getItem(KEY) || "[]");
  const write = (list) => localStorage.setItem(KEY, JSON.stringify(list));

  async function operate(mode, count) {
    for (let index = 0; index < count; index += 1) {
      const list = read();
      list.push(`${tabId}:${index}`);
      if (mode === "control") await nextTask();
      write(list);
      if (mode !== "burst") await nextTask();
    }
  }

  // Records the longest pause in this page's event loop around a moment when
  // the controlling page keeps its own thread busy.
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
        () => reject(new Error(`Only ${received.length}/${count} tabs replied.`)),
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
      channel.postMessage({ type: "here", id: data.id, tabId });
    } else if (data.type === "run") {
      $("status").textContent = `Running ${data.mode}, run ${data.run}.`;
      await until(data.startAt);
      await operate(data.mode, data.ops);
      channel.postMessage({ type: "done", id: data.id, tabId });
    } else if (data.type === "probe") {
      const gap = await measureGap(data.blockAt);
      channel.postMessage({ type: "gap", id: data.id, tabId, gap });
    } else if (data.type === "finished") {
      $("status").textContent = "Finished. Results are in the tab that started.";
    } else if (replies.has(data.id)) {
      replies.get(data.id)(data);
    }
  };

  async function findPeers(minimum) {
    const found = new Set();
    const id = `who-${tabId}-${now()}`;
    replies.set(id, (message) => found.add(message.tabId));
    const deadline = now() + 30000;
    do {
      channel.postMessage({ type: "who", id });
      await new Promise((resolve) => setTimeout(resolve, 500));
    } while (found.size < minimum && now() < deadline);
    replies.delete(id);
    return found.size;
  }

  async function probeThreads(peers) {
    const id = `probe-${tabId}-${now()}`;
    const blockAt = now() + 500;
    const gaps = expectReplies(id, peers);
    channel.postMessage({ type: "probe", id, blockAt });
    await until(blockAt);
    while (now() < blockAt + PROBE_BLOCK_MS) { /* deliberately busy */ }
    const longest = (await gaps).map((message) => message.gap);
    return {
      busyMs: PROBE_BLOCK_MS,
      longestPauseInOtherTabsMs: longest,
      allShareThisThread: longest.every((gap) => gap >= PROBE_BLOCK_MS * 0.9),
    };
  }

  async function runOnce(mode, run, ops, peers) {
    localStorage.removeItem(KEY);
    const id = `run-${tabId}-${mode}-${run}`;
    const startAt = now() + 400;
    const done = expectReplies(id, peers);
    channel.postMessage({ type: "run", id, mode, run, ops, startAt });
    await until(startAt);
    await operate(mode, ops);
    await done;
    await new Promise((resolve) => setTimeout(resolve, 250));
    const list = read();
    const expected = ops * (peers + 1);
    const owner = (entry) => entry.split(":")[0];
    return {
      run,
      expected,
      lost: expected - new Set(list).size,
      // How often the writer changed between neighbouring entries. 1 or less
      // means the tabs took turns and were never really concurrent.
      alternations: list.filter((entry, index) =>
        index > 0 && owner(entry) !== owner(list[index - 1])
      ).length,
    };
  }

  async function runAll({ ops, runs, minimumPeers = 1 }) {
    $("run").disabled = true;
    $("result").textContent = "";
    const peers = await findPeers(minimumPeers);
    if (peers < minimumPeers) {
      throw new Error("Open this page in at least one more tab or window.");
    }
    const result = {
      userAgent: navigator.userAgent,
      isExtensionPage,
      tabs: peers + 1,
      operationsPerTab: ops,
      threads: await probeThreads(peers),
      modes: {},
    };
    for (const mode of MODES) {
      result.modes[mode] = [];
      for (let run = 1; run <= runs; run += 1) {
        $("status").textContent = `Running ${mode}, run ${run} of ${runs}.`;
        result.modes[mode].push(await runOnce(mode, run, ops, peers));
      }
    }
    localStorage.removeItem(KEY);

    const lost = (mode) =>
      result.modes[mode].reduce((total, run) => total + run.lost, 0);
    const interleaved = result.modes.sync.every((run) => run.alternations > 1);
    const detects = result.modes.control.every((run) => run.lost > 0);
    if (lost("sync") + lost("burst") > 0) result.verdict = "FAIL: entries lost";
    else if (!interleaved || !detects) result.verdict = "INCONCLUSIVE";
    else if (!isExtensionPage) result.verdict = "NOT AN EXTENSION PAGE";
    else result.verdict = "PASS";

    channel.postMessage({ type: "finished", result });
    $("status").textContent = result.verdict;
    $("result").textContent = JSON.stringify(result, null, 2);
    $("run").disabled = false;
    return result;
  }

  function start(options) {
    runAll(options).then(
      (result) => (window.stressResult = result),
      (error) => {
        window.stressResult = { verdict: "ERROR", error: String(error) };
        $("status").textContent = String(error);
        $("run").disabled = false;
      },
    );
  }

  $("run").addEventListener("click", () =>
    start({ ops: Number($("ops").value), runs: Number($("runs").value) }));

  // For tests/run-stress.js: stress.html#peers=1&ops=500&runs=5
  const automatic = new URLSearchParams(location.hash.slice(1));
  if (automatic.has("peers")) {
    start({
      ops: Number(automatic.get("ops")),
      runs: Number(automatic.get("runs")),
      minimumPeers: Number(automatic.get("peers")),
    });
  }
})();
// [tests/stress.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
