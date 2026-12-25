import { canRequestIcon } from "./validators.js";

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
export function getIconUrl(url) {
  try {
    const urlObject = new URL(url);
    return `https://www.google.com/s2/favicons?sz=64&domain=${urlObject.hostname}`;
  } catch (e) {
    return "assets/icons/icon32.png";
  }
}

// The image of a custom app, tool or search engine: its uploaded icon, else
// Google's for a public address. Null: show a letter and request nothing. A
// stored Google address is not used, as it can name a local host.
export function getItemIcon({ icon, url }) {
  if (icon?.startsWith("data:image/")) return icon;
  return canRequestIcon(url) ? getIconUrl(url) : null;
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
    width: "auto",
  }));
  buttons.push({
    text: "Cancel",
    value: null,
    width: "100px",
    style: "background: var(--bg-interactive); color: var(--text-primary);",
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
    overlay.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(0,0,0,0.7); display: flex; justify-content: center;
      align-items: center; z-index: 12000; opacity: 0; transition: opacity 0.3s;
    `;

    const box = document.createElement("div");
    box.className = "modal-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.style.cssText = `
      max-width: 400px; text-align: center;
      opacity: 0; transform: scale(0.9); transition: opacity 0.3s ease, transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
    `;

    const title = document.createElement("h2");
    title.id = `ydd-modal-title-${Date.now()}`;
    box.setAttribute("aria-labelledby", title.id);
    title.style.cssText = "color: var(--accent-color); margin-bottom: 1rem;";
    if (isCelebration) {
      title.textContent = "🎉 Congratulations 🎊";
      title.style.fontSize = "1.8rem";
    } else {
      title.textContent = modalOptions?.title ||
        (isConfirm ? "Confirm Action" : "Notice");
    }

    const text = document.createElement("p");
    text.style.cssText =
      "color: var(--text-secondary); font-size: 0.95rem; margin-bottom: 1.5rem; white-space: pre-line;";

    if (isCelebration) {
      text.style.fontSize = "1.2rem";
      text.style.lineHeight = "1.6";
      box.style.maxWidth = "550px";
      box.style.padding = "2.5rem 2rem";
    }

    if (modalOptions?.italicText && message.includes(modalOptions.italicText)) {
      const [before, after] = message.split(modalOptions.italicText);
      text.append(
        document.createTextNode(before),
        Object.assign(document.createElement("em"), {
          textContent: modalOptions.italicText,
        }),
        document.createTextNode(after),
      );
    } else {
      text.textContent = message;
    }

    let checkboxInput = null;
    let checkboxRow = null;
    if (modalOptions?.checkbox) {
      checkboxRow = document.createElement("label");
      checkboxRow.className = "ydd-modal-checkbox";
      checkboxInput = document.createElement("input");
      checkboxInput.type = "checkbox";
      checkboxInput.setAttribute(
        "aria-label",
        modalOptions.checkbox.label || "Remember choice",
      );
      const checkboxLabel = document.createElement("span");
      checkboxLabel.textContent = modalOptions.checkbox.label ||
        "Remember choice";
      checkboxRow.append(checkboxInput, checkboxLabel);
    }

    const btnContainer = document.createElement("div");
    btnContainer.style.cssText =
      "display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;";

    const cleanup = (result) => {
      document.removeEventListener("keydown", dialogKeyHandler);
      overlay.style.opacity = "0";
      box.style.opacity = "0";
      box.style.transform = "scale(0.9)";
      setTimeout(() => {
        if (document.body.contains(overlay)) {
          document.body.removeChild(overlay);
        }
        resolve(result);
      }, 300);
    };

    if (customButtons && Array.isArray(customButtons)) {
      customButtons.forEach((btnData) => {
        const btn = document.createElement("button");
        btn.className = btnData.className || "settings-button";
        btn.style.width = btnData.width || "auto";
        if (btnData.style) btn.style.cssText += btnData.style;
        btn.textContent = btnData.text;
        if (btnData.value === "cancel" && checkboxInput) {
          btn.disabled = checkboxInput.checked;
          checkboxInput.addEventListener("change", () => {
            btn.disabled = checkboxInput.checked;
          });
        }
        btn.onclick = () =>
          cleanup(
            typeof btnData.value === "function"
              ? btnData.value({
                checkboxChecked: checkboxInput?.checked === true,
              })
              : btnData.value,
          );
        btnContainer.appendChild(btn);
      });
    } else {
      const okBtn = document.createElement("button");
      okBtn.className = "settings-button";
      if (isDanger) okBtn.classList.add("danger-hover");
      okBtn.style.width = "120px";
      okBtn.textContent = isConfirm ? "Yes" : "OK";
      okBtn.addEventListener("click", () => cleanup(true));
      btnContainer.appendChild(okBtn);

      if (isConfirm) {
        const cancelBtn = document.createElement("button");
        cancelBtn.className = "settings-button";
        cancelBtn.style.cssText =
          "width: 120px; background-color: var(--bg-interactive); color: var(--text-primary);";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => cleanup(false));
        btnContainer.appendChild(cancelBtn);
      }
    }

    box.appendChild(title);
    box.appendChild(text);
    if (checkboxRow) box.appendChild(checkboxRow);
    box.appendChild(btnContainer);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    playNotificationSound();

    overlay.classList.remove("hidden");
    overlay.style.display = "flex";
    void overlay.offsetWidth;
    overlay.style.opacity = "1";
    void box.offsetWidth;
    box.style.opacity = "1";
    box.style.transform = "scale(1)";
    const dialogKeyHandler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cleanup(isConfirm ? false : null);
        return;
      }
      if (event.key === "Tab") {
        const focusable = box.querySelectorAll(
          "button, input, select, textarea, a[href]",
        );
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", dialogKeyHandler);
  });
}

export function showCustomPrompt(message, defaultValue = "", options = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "hidden ydd-custom-modal-overlay";
    overlay.setAttribute("role", "presentation");
    overlay.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100%; height: 100%;
      background: rgba(0,0,0,0.7); display: flex; justify-content: center;
      align-items: center; z-index: 12000; opacity: 0; transition: opacity 0.3s;
    `;

    const box = document.createElement("div");
    box.className = "modal-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.style.cssText = `
      width: 400px; max-width: 90%; text-align: left;
      opacity: 0; transform: scale(0.9); transition: opacity 0.3s ease, transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
    `;

    const title = document.createElement("p");
    title.id = `ydd-prompt-title-${Date.now()}`;
    box.setAttribute("aria-labelledby", title.id);
    title.style.cssText =
      "color: var(--text-secondary); font-size: 0.9rem; margin-bottom: 0.8rem; font-weight: 500;";
    title.textContent = "Hello there, I'm YourDynamicDashboard";

    const text = document.createElement("p");
    text.style.cssText =
      "color: var(--text-primary); font-size: 1rem; margin-bottom: 1rem;";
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
    input.style.cssText =
      "width: 100%; box-sizing: border-box; margin-bottom: 1.5rem; padding: 10px; border-radius: 8px; border: 1px solid var(--bg-interactive); background: var(--bg-secondary); color: var(--text-primary); outline: none; transition: border-color 0.3s;";
    input.onfocus =
      () => (input.style.border = "1px solid var(--accent-color)");
    input.onblur =
      () => (input.style.border = "1px solid var(--bg-interactive)");

    const btnContainer = document.createElement("div");
    btnContainer.style.cssText =
      "display: flex; gap: 10px; justify-content: flex-end;";

    const okBtn = document.createElement("button");
    okBtn.className = "settings-button";
    okBtn.style.cssText = "width: auto; padding: 8px 24px;";
    okBtn.textContent = "OK";

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "settings-button";
    cancelBtn.style.cssText =
      "width: auto; padding: 8px 24px; background-color: var(--bg-interactive); color: var(--text-primary);";
    cancelBtn.textContent = "Cancel";

    btnContainer.appendChild(okBtn);
    btnContainer.appendChild(cancelBtn);

    box.appendChild(title);
    box.appendChild(text);
    box.appendChild(input);
    box.appendChild(btnContainer);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    playNotificationSound();

    overlay.classList.remove("hidden");
    overlay.style.display = "flex";
    void overlay.offsetWidth;
    overlay.style.opacity = "1";
    void box.offsetWidth;
    box.style.opacity = "1";
    box.style.transform = "scale(1)";

    const cleanup = (result) => {
      document.removeEventListener("keydown", promptKeyHandler);
      overlay.style.opacity = "0";
      box.style.opacity = "0";
      box.style.transform = "scale(0.9)";
      setTimeout(() => {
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
      if (e.key === "Escape") cleanup(null);
    });
    const promptKeyHandler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cleanup(null);
        return;
      }
      if (event.key === "Tab") {
        const focusable = box.querySelectorAll(
          "input, button, a[href], select, textarea",
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", promptKeyHandler);

    if (options.autoFocus === true) {
      const focusInput = () => {
        if (!document.body.contains(input)) return;
        input.focus({ preventScroll: true });
        if (options.selectAll === true && input.value) input.select();
      };
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(focusInput);
      } else {
        setTimeout(focusInput, 0);
      }
    }
  });
}

import { state } from "./state.js";

// Onboarding task helpers
export function completeDefaultTask(taskIdOrText) {
  if (!state.get("defaultTasksPinned")) return;

  let idStr = null;
  state.update("todos", (todos = []) => {
    const task = todos.find(
      (t) => t.id === taskIdOrText || t.text === taskIdOrText,
    );
    if (!task) return undefined;
    idStr = String(task.id);
    if (task.completed) return undefined;
    task.completed = true;
    return todos;
  });
  if (idStr === null) return;

  state.update(
    "completedDefaultTaskIds",
    (ids = []) => ids.includes(idStr) ? undefined : [...ids, idStr],
  );
  progressDefaultTasks();
}

export function markDefaultTaskComplete(taskIdOrText) {
  completeDefaultTask(taskIdOrText);
}

export function markDefaultTaskIncomplete(taskIdOrText) {
  if (!state.get("defaultTasksPinned")) return;
  const idStr = String(taskIdOrText);
  state.update("completedDefaultTaskIds", (ids = []) => {
    const next = ids.filter((id) => String(id) !== idStr);
    return next.length === ids.length ? undefined : next;
  });
  progressDefaultTasks();
}

export function initializeDefaultTasks() {
  if (state.get("defaultTasksPinned")) return;
  // Unreadable stored tasks are not replaced without a user action.
  if (state.holdsUnusableValue("todos")) return;
  state.update("todos", (todos = []) => {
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

  const defaultTaskSequence = ["dt-1", "dt-2", "dt-3", "dt-4", "dt-5"];

  state.update("todos", (todos = []) => {
    const remaining = todos.filter(
      (t) => defaultTaskSequence.includes(String(t.id)) && !t.completed,
    );
    let tasksToPin = 2 - remaining.filter((t) => t.pinned).length;
    if (tasksToPin <= 0 || remaining.length === 0) return undefined;
    for (const id of defaultTaskSequence) {
      if (tasksToPin <= 0) break;
      const task = todos.find((t) => String(t.id) === id);
      if (task && !task.completed && !task.pinned) {
        task.pinned = true;
        tasksToPin--;
      }
    }
    return todos;
  });

  const todos = state.get("todos") || [];
  let completedDefaultsCount = 0;
  defaultTaskSequence.forEach((id) => {
    const task = todos.find((t) => String(t.id) === id);
    if (!task || task.completed) {
      completedDefaultsCount++;
    }
  });

  const completedIds = state.get("completedDefaultTaskIds") || [];
  let validCompletions = completedIds.length;
  defaultTaskSequence.forEach((id) => {
    const task = todos.find((t) => String(t.id) === id);
    if (task && task.completed && !completedIds.includes(id)) {
      validCompletions++;
    }
  });

  const rewardShown = state.get("welcomeRewardShown");
  if (completedDefaultsCount === 5 && !rewardShown) {
    state.set("welcomeRewardShown", true);

    if (validCompletions >= 3) {
      setTimeout(() => {
        showCustomModal(
          "You have completed the Welcome Tasks. We are happy to see you are here. Feel free to give a review on Store after using YourDynamicDashboard.",
          false,
          false,
          null,
          true,
        );
      }, 500);
    }
  }
}
// [src/utils.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
