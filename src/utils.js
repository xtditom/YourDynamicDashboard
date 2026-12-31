import { openModalLayer } from "./modalLayers.js";
import { canRequestIcon } from "./validators.js";
import { isAllowed } from "./consent.js";
import {
  LEGACY_WELCOME_TASKS,
  OLD_ENGINE_TASK_TEXT,
  WELCOME_TASKS,
} from "./config.js";

// Notifications
const NOTIFICATION_SOUND_URL =
  new URL("../assets/sounds/ding.mp3", import.meta.url).href;
let notificationAudio = null;

export function playNotificationSound() {
  if (typeof Audio !== "function") return;

  try {
    if (!notificationAudio) {
      notificationAudio = new Audio(NOTIFICATION_SOUND_URL);
      notificationAudio.preload = "auto";
      notificationAudio.volume = 0.45;
    }

    notificationAudio.pause();
    notificationAudio.currentTime = 0;
    const playback = notificationAudio.play();
    playback?.catch?.(() => {});
  } catch {
  }
}

export function formatTime(number) {
  return String(number).padStart(2, "0");
}

// Timer helpers
export function createHoverPauseTimer(
  element,
  duration,
  onExpire,
  timerSelector = "",
) {
  if (!element || typeof onExpire !== "function") {
    return { cancel() {} };
  }

  const totalDuration = Math.max(0, Number(duration) || 0);
  const timerElement = timerSelector
    ? element.querySelector(timerSelector)
    : null;
  const getNow = () =>
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  const originalPlayState =
    timerElement?.style.getPropertyValue("animation-play-state") || "";
  const originalPlayStatePriority =
    timerElement?.style.getPropertyPriority("animation-play-state") || "";

  let remaining = totalDuration;
  let startedAt = getNow();
  let timeoutId = null;
  let isPaused = false;
  let isSettled = false;

  const clearScheduledTimeout = () => {
    if (timeoutId === null) return;
    window.clearTimeout(timeoutId);
    timeoutId = null;
  };

  const restoreTimerPlayState = () => {
    if (!timerElement) return;
    if (originalPlayState) {
      timerElement.style.setProperty(
        "animation-play-state",
        originalPlayState,
        originalPlayStatePriority,
      );
    } else {
      timerElement.style.removeProperty("animation-play-state");
    }
  };

  function cleanup() {
    if (isSettled) return;
    isSettled = true;
    clearScheduledTimeout();
    element.removeEventListener("pointerenter", pause);
    element.removeEventListener("pointerleave", resume);
    restoreTimerPlayState();
  }

  function expire() {
    if (isSettled) return;
    cleanup();
    onExpire();
  }

  function pause() {
    if (isSettled || isPaused) return;
    isPaused = true;
    remaining = Math.max(0, remaining - (getNow() - startedAt));
    clearScheduledTimeout();
    timerElement?.style.setProperty("animation-play-state", "paused");
  }

  function resume() {
    if (isSettled || !isPaused) return;
    isPaused = false;
    timerElement?.style.setProperty("animation-play-state", "running");
    if (remaining <= 0) {
      expire();
      return;
    }
    startedAt = getNow();
    timeoutId = window.setTimeout(expire, remaining);
  }

  element.addEventListener("pointerenter", pause);
  element.addEventListener("pointerleave", resume);
  timeoutId = window.setTimeout(expire, remaining);

  return {
    cancel: cleanup,
  };
}

// URL and interaction helpers
// Opens an address in the chosen link target. The opened page gets no link back
// to the dashboard, which it could otherwise send to another address.
export function openLink(url, target) {
  window.open(url, target || "_blank", "noopener");
}

export function getIconUrl(url) {
  try {
    const urlObject = new URL(url);
    return `https://www.google.com/s2/favicons?sz=64&domain=${urlObject.hostname}`;
  } catch (e) {
    return "assets/icons/icon32.png";
  }
}

// Icons of the built-in shortcuts, which need no request.
const BUNDLED_ICONS = Object.freeze({
  "youtube.com": "assets/shortcuts/youtube.png",
  "linkedin.com": "assets/shortcuts/linkedin.png",
  "facebook.com": "assets/shortcuts/facebook.png",
  "reddit.com": "assets/shortcuts/reddit.png",
  "amazon.com": "assets/shortcuts/amazon.png",
});

export function getBundledIcon(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== "https:" && protocol !== "http:") return null;
    const host = hostname.replace(/^www\./, "");
    return Object.hasOwn(BUNDLED_ICONS, host) ? BUNDLED_ICONS[host] : null;
  } catch {
    return null;
  }
}

// The image of a custom app, tool or search engine: its uploaded icon, else a
// bundled one, else Google's for a public address if website icons are allowed.
// Null: show a letter and request nothing. A stored Google address is not used,
// as it can name a local host.
export function getItemIcon({ icon, url }) {
  if (icon?.startsWith("data:image/")) return icon;
  const bundled = getBundledIcon(url);
  if (bundled) return bundled;
  return canRequestIcon(url) && isAllowed("icons") ? getIconUrl(url) : null;
}

// Hands a query to the browser, which searches with the engine set in its own
// settings and shows the results in this tab. YDD changes no browser setting.
export async function searchWithBrowser(query) {
  const api = globalThis.browser?.search?.query
    ? globalThis.browser
    : globalThis.chrome;
  if (!api?.search?.query) throw new Error("This browser has no search API.");
  await api.search.query({ text: query, disposition: "CURRENT_TAB" });
}

export function createLetterIcon(name, className) {
  const first = Array.from(String(name || "").trim())[0] || "";
  const letter = createEl("span", className, first.toUpperCase());
  letter.setAttribute("aria-hidden", "true");
  return letter;
}

export function makeKeyboardInteractive(element, handler, label) {
  if (!element) return element;
  element.setAttribute("role", "button");
  element.tabIndex = 0;
  if (label) element.setAttribute("aria-label", label);
  element.addEventListener("keydown", (event) => {
    // A control inside the element keeps its own Enter and Space.
    if (event.target !== element) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    handler(event);
  });
  return element;
}

// A tab list is one stop for Tab: the selected tab.
export function syncTabStops(tabs) {
  tabs.forEach((tab) => {
    tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
  });
}

// Arrow, Home and End keys move along a tab list and select. Call this after
// the click handlers that do the selecting are in place.
export function bindTabKeys(tabs) {
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => syncTabStops(tabs));
    tab.addEventListener("keydown", (event) => {
      const next = {
        ArrowLeft: index - 1,
        ArrowRight: index + 1,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      target.focus();
      target.click();
    });
  });
  syncTabStops(tabs);
}

// Geocoding helpers
// About 1 km. A location is rounded before it is sent; what is stored is not.
export function roundCoordinate(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function isValidCoordinate(value, min, max) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (typeof value === "string" && !value.trim()) ||
    typeof value === "boolean"
  ) {
    return false;
  }
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= min && number <= max;
}

export function getGeocodingResults(payload) {
  if (!payload || !Array.isArray(payload.results)) return [];
  return payload.results.filter(
    (result) =>
      result &&
      typeof result.name === "string" &&
      isValidCoordinate(result.latitude, -90, 90) &&
      isValidCoordinate(result.longitude, -180, 180),
  );
}

// Network
export const GEOCODING_TIMEOUT_MS = 10000;

// Fetches JSON and gives up after `timeoutMs`, the body included. A timeout
// rejects with a TimeoutError; only an abort through `signal` (a newer request
// replacing this one) rejects with an AbortError.
export async function fetchJson(url, { signal, timeoutMs }) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return await response.json();
  } catch (error) {
    if (!timedOut) throw error;
    const timeout = new Error("The request timed out.");
    timeout.name = "TimeoutError";
    throw timeout;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function formatLocationResult(result) {
  return [result.name, result.admin1, result.country]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(", ");
}

export async function chooseGeocodingResult(results, query, title) {
  if (results.length === 1) return results[0];
  const buttons = results.slice(0, 5).map((result, index) => ({
    text: `${index + 1}. ${formatLocationResult(result)}`,
    value: index,
    focus: index === 0,
  }));
  buttons.push({
    text: "Cancel",
    value: null,
    width: "100px",
  });
  const choice = await showCustomModal(
    `Several places match "${query}". Choose the location to use:`,
    false,
    false,
    buttons,
    false,
    title ? { title } : null,
  );
  return Number.isInteger(choice) ? results[choice] || null : null;
}

// DOM and modal helpers
export function createEl(tag, className, text = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

const dialogButtonClass = (variant) =>
  variant ? `ydd-button ydd-button--${variant}` : "ydd-button";

export function showCustomModal(
  message,
  isConfirm = false,
  isDanger = false,
  customButtons = null,
  isCelebration = false,
  modalOptions = null,
) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "hidden ydd-custom-modal-overlay";
    overlay.setAttribute("role", "presentation");

    const box = document.createElement("div");
    box.className = isCelebration
      ? "modal-box ydd-dialog ydd-dialog--celebration"
      : "modal-box ydd-dialog";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");

    const title = document.createElement("h2");
    title.id = `ydd-modal-title-${Date.now()}`;
    box.setAttribute("aria-labelledby", title.id);
    if (isCelebration) {
      title.textContent = modalOptions?.title || "You're all set";
    } else {
      title.textContent = modalOptions?.title ||
        (isConfirm ? "Confirm Action" : "Notice");
    }

    const text = document.createElement("p");
    text.className = "ydd-dialog-text";
    text.textContent = message;

    let checkboxInput = null;
    let checkboxRow = null;
    if (modalOptions?.checkbox) {
      checkboxRow = document.createElement("label");
      checkboxRow.className = "ydd-modal-checkbox";
      checkboxInput = document.createElement("input");
      checkboxInput.type = "checkbox";
      checkboxInput.className = "ydd-check";
      checkboxInput.setAttribute(
        "aria-label",
        modalOptions.checkbox.label || "Remember choice",
      );
      const checkboxLabel = document.createElement("span");
      checkboxLabel.textContent = modalOptions.checkbox.label ||
        "Remember choice";
      checkboxRow.append(checkboxInput, checkboxLabel);
    }

    // Several independent choices, none of them on to begin with.
    const choiceInputs = [];
    let choiceList = null;
    if (modalOptions?.choices) {
      choiceList = createEl("div", "ydd-modal-choices");
      modalOptions.choices.forEach(({ id, label, detail }) => {
        const row = createEl("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.className = "ydd-check";
        input.value = id;
        const words = createEl("span");
        words.append(
          createEl("strong", "", label),
          createEl("small", "", detail),
        );
        row.append(input, words);
        choiceList.appendChild(row);
        choiceInputs.push(input);
      });
    }
    const chosen = () =>
      choiceInputs.filter((input) => input.checked).map((input) => input.value);

    const btnContainer = document.createElement("div");
    btnContainer.className = "ydd-dialog-actions";

    // The first answer counts: the dialog still takes clicks while it fades.
    let closed = false;
    const cleanup = (result) => {
      if (closed) return;
      closed = true;
      overlay.style.opacity = "0";
      box.style.opacity = "0";
      box.style.transform = "scale(0.9)";
      setTimeout(() => {
        // Before the caller goes on, since it may open the next dialog at once.
        release();
        if (document.body.contains(overlay)) {
          document.body.removeChild(overlay);
        }
        resolve(result);
      }, 300);
    };

    // Focus starts on an answer that is safe to give by accident: Cancel, or
    // the button marked `focus`. With neither, it starts on the dialog itself.
    let startOn = null;

    if (customButtons && Array.isArray(customButtons)) {
      customButtons.forEach((btnData) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = dialogButtonClass(btnData.variant);
        if (btnData.width) btn.style.width = btnData.width;
        btn.textContent = btnData.text;
        if (btnData.focus || btnData.value === "cancel") startOn ??= btn;
        // Waits for at least one choice.
        if (btnData.needsChoice) {
          btn.disabled = true;
          choiceInputs.forEach((input) =>
            input.addEventListener("change", () => {
              btn.disabled = !chosen().length;
            })
          );
        }
        btn.onclick = () =>
          cleanup(
            typeof btnData.value === "function"
              ? btnData.value({
                checkboxChecked: checkboxInput?.checked === true,
                chosen: chosen(),
              })
              : btnData.value,
          );
        btnContainer.appendChild(btn);
      });
    } else {
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      // A destructive answer turns red under the pointer instead.
      okBtn.className = dialogButtonClass(
        isDanger ? "danger-hover" : "primary",
      );
      okBtn.style.width = "120px";
      okBtn.textContent = isConfirm ? "Yes" : "OK";
      okBtn.addEventListener("click", () => cleanup(true));
      btnContainer.appendChild(okBtn);
      startOn = okBtn;

      if (isConfirm) {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = dialogButtonClass();
        cancelBtn.style.width = "120px";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => cleanup(false));
        btnContainer.appendChild(cancelBtn);
        startOn = cancelBtn;
      }
    }

    box.appendChild(title);
    box.appendChild(text);
    if (checkboxRow) box.appendChild(checkboxRow);
    if (choiceList) box.appendChild(choiceList);
    if (modalOptions?.note || modalOptions?.link) {
      const line = createEl(
        "p",
        "ydd-dialog-note",
        modalOptions.note ? `${modalOptions.note} ` : "",
      );
      if (modalOptions.link) {
        // In a new tab, so that the question stays open.
        const link = createEl("a", "ydd-dialog-link", modalOptions.link.text);
        link.href = modalOptions.link.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        line.appendChild(link);
      }
      box.appendChild(line);
    }
    box.appendChild(btnContainer);
    overlay.appendChild(box);
    const release = openModalLayer(box, {
      dismiss: () => cleanup(isConfirm ? false : null),
    });
    // Closed from outside: the question was answered somewhere else.
    modalOptions?.signal?.addEventListener("abort", () => cleanup(null), {
      once: true,
    });
    document.body.appendChild(overlay);
    playNotificationSound();

    overlay.classList.remove("hidden");
    overlay.style.display = "flex";
    void overlay.offsetWidth;
    overlay.style.opacity = "1";
    void box.offsetWidth;
    box.style.opacity = "1";
    box.style.transform = "scale(1)";
    if (!startOn) box.tabIndex = -1;
    (startOn ?? box).focus({ preventScroll: true });
  });
}

export function showCustomPrompt(message, defaultValue = "", options = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "hidden ydd-custom-modal-overlay";
    overlay.setAttribute("role", "presentation");

    const box = document.createElement("div");
    box.className = "modal-box ydd-dialog ydd-dialog--prompt";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");

    const title = document.createElement("p");
    title.id = `ydd-prompt-title-${Date.now()}`;
    box.setAttribute("aria-labelledby", title.id);
    title.className = "ydd-dialog-eyebrow";
    title.textContent = "Hello there, I'm YourDynamicDashboard";

    const text = document.createElement("p");
    text.className = "ydd-dialog-question";
    text.textContent = message;

    const input = document.createElement("input");
    input.type = "text";
    const maxLength =
      Number.isInteger(options.maxLength) && options.maxLength > 0
        ? options.maxLength
        : null;
    input.value = maxLength
      ? String(defaultValue).slice(0, maxLength)
      : defaultValue;
    if (maxLength) input.maxLength = maxLength;
    input.setAttribute("aria-label", "Your answer");
    input.className = "ydd-field";

    const btnContainer = document.createElement("div");
    btnContainer.className = "ydd-dialog-actions ydd-dialog-actions--end";

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = dialogButtonClass("primary");
    okBtn.textContent = "OK";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = dialogButtonClass();
    cancelBtn.textContent = "Cancel";

    btnContainer.appendChild(okBtn);
    btnContainer.appendChild(cancelBtn);

    box.appendChild(title);
    box.appendChild(text);
    box.appendChild(input);
    box.appendChild(btnContainer);
    overlay.appendChild(box);
    const release = openModalLayer(box, { dismiss: () => cleanup(null) });
    document.body.appendChild(overlay);
    playNotificationSound();

    overlay.classList.remove("hidden");
    overlay.style.display = "flex";
    void overlay.offsetWidth;
    overlay.style.opacity = "1";
    void box.offsetWidth;
    box.style.opacity = "1";
    box.style.transform = "scale(1)";

    let closed = false;
    const cleanup = (result) => {
      if (closed) return;
      closed = true;
      overlay.style.opacity = "0";
      box.style.opacity = "0";
      box.style.transform = "scale(0.9)";
      setTimeout(() => {
        release();
        if (document.body.contains(overlay)) {
          document.body.removeChild(overlay);
        }
        resolve(result);
      }, 300);
    };

    okBtn.addEventListener("click", () => cleanup(input.value));
    cancelBtn.addEventListener("click", () => cleanup(null));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") cleanup(input.value);
    });

    const focusInput = () => {
      if (closed || !document.body.contains(input)) return;
      input.focus({ preventScroll: true });
      if (options.selectAll === true && input.value) input.select();
    };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(focusInput);
    } else {
      setTimeout(focusInput, 0);
    }
  });
}

import { state } from "./state.js";

// Welcome tasks
//
// A short list of things to try, two of them pinned to the dashboard at a time.
// `welcomeRewardShown` says it is finished with: completed or skipped.
const welcomeTexts = new Map(
  [...WELCOME_TASKS, ...LEGACY_WELCOME_TASKS].map((task) => [task.id, task.text]),
);

export function isWelcomeTask(id) {
  return welcomeTexts.has(String(id));
}

// The list a person has: the old one if any of its tasks is known.
function welcomeList(todos, completedIds) {
  const known = [...todos.map((task) => task.id), ...completedIds].map(String);
  return LEGACY_WELCOME_TASKS.some((task) => known.includes(task.id))
    ? LEGACY_WELCOME_TASKS
    : WELCOME_TASKS;
}

// Takes every id the action may stand for, in either list.
export function completeDefaultTask(...taskIds) {
  if (!state.get("defaultTasksPinned")) return;

  const found = [];
  state.update("todos", (todos = []) => {
    let changed = false;
    todos.forEach((task) => {
      if (!taskIds.includes(String(task.id))) return;
      found.push(String(task.id));
      if (!task.completed) changed = task.completed = true;
    });
    return changed ? todos : undefined;
  });
  if (!found.length) return;

  state.update("completedDefaultTaskIds", (ids = []) => {
    const added = found.filter((id) => !ids.includes(id));
    return added.length ? [...ids, ...added] : undefined;
  });
  progressDefaultTasks();
}

export function markDefaultTaskComplete(taskId) {
  completeDefaultTask(taskId);
}

export function markDefaultTaskIncomplete(taskId) {
  if (!state.get("defaultTasksPinned")) return;
  const idStr = String(taskId);
  state.update("completedDefaultTaskIds", (ids = []) => {
    const next = ids.filter((id) => String(id) !== idStr);
    return next.length === ids.length ? undefined : next;
  });
  progressDefaultTasks();
}

// Browser Default took Google's place in the search box, so these words no
// longer describe it. Only the untouched text is changed.
function rewordEngineTask() {
  state.update("todos", (todos = []) => {
    const task = todos.find(
      (item) => item.id === "dt-4" && item.text === OLD_ENGINE_TASK_TEXT,
    );
    if (!task) return undefined;
    task.text = welcomeTexts.get("dt-4");
    return todos;
  });
}

export function initializeDefaultTasks() {
  // Unreadable stored tasks are not replaced without a user action.
  if (state.holdsUnusableValue("todos")) return;
  rewordEngineTask();
  if (state.get("defaultTasksPinned")) return;

  // Nothing stored: a new user. Anyone else keeps the list they have.
  const isNew = localStorage.getItem("todos") === null;
  state.update("todos", (todos = []) => {
    if (isNew) {
      return WELCOME_TASKS.map((task, index) => ({
        ...task,
        completed: false,
        pinned: index < 2,
      }));
    }
    let slots = 2;
    todos.forEach((task) => {
      if (
        slots > 0 &&
        ["dt-1", "dt-2"].includes(String(task.id)) &&
        !task.completed
      ) {
        task.pinned = true;
        slots -= 1;
      }
    });
    return todos;
  });
  state.set("defaultTasksPinned", true);
  progressDefaultTasks();
}

export function progressDefaultTasks() {
  if (!state.get("defaultTasksPinned")) return;
  if (state.get("welcomeRewardShown")) return;

  const completedIds = state.get("completedDefaultTaskIds") || [];
  const ids = welcomeList(state.get("todos") || [], completedIds)
    .map((task) => task.id);

  state.update("todos", (todos = []) => {
    const open = ids
      .map((id) => todos.find((task) => String(task.id) === id))
      .filter((task) => task && !task.completed);
    const next = open
      .filter((task) => !task.pinned)
      .slice(0, Math.max(0, 2 - open.filter((task) => task.pinned).length));
    if (!next.length) return undefined;
    next.forEach((task) => (task.pinned = true));
    return todos;
  });

  const todos = state.get("todos") || [];
  const stored = (id) => todos.find((task) => String(task.id) === id);
  // A deleted task counts as dealt with, not as completed.
  if (!ids.every((id) => !stored(id) || stored(id).completed)) return;
  state.set("welcomeRewardShown", true);

  const completed = ids.filter((id) =>
    completedIds.includes(id) || stored(id)?.completed
  );
  if (completed.length >= Math.ceil(ids.length / 2)) {
    setTimeout(showWelcomeDone, 500);
  }
}

function showWelcomeDone() {
  showCustomModal(
    "You've finished the welcome tasks. Enjoy your new tab!",
    false,
    false,
    [{
      text: "Done",
      value: true,
      variant: "primary",
      width: "120px",
      focus: true,
    }],
    true,
  );
}

// Skipping removes the welcome tasks that still say what YDD wrote. One whose
// words were changed is the person's own now.
export function dismissWelcomeTasks() {
  if (!state.set("welcomeRewardShown", true)) return;
  state.update("todos", (todos = []) => {
    const kept = todos.filter((task) =>
      !isWelcomeTask(task.id) || task.text !== welcomeTexts.get(String(task.id))
    );
    return kept.length === todos.length ? undefined : kept;
  });
}
// [src/utils.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
