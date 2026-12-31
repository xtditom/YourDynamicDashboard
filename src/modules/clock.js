import { state } from "../state.js";
import { onMotionChange, prefersReducedMotion } from "../motion.js";
import { startDrawing, stopDrawing } from "../frames.js";
import { formatTime, showCustomPrompt } from "../utils.js";
import { WorldClocks } from "./worldClocks.js";

// Clock content
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const DAILY_GREETING_STORAGE_KEY = "ydd_daily_greeting";
const MAX_USER_NAME_LENGTH = 12;
// At the second dot's speed, more drawings than this look the same.
const SECOND_DOT_FRAME_MS = 1000 / 20;

const GREETING_VARIANTS = Object.freeze({
  earlyMorning: [
    "Do you get up early?",
    "Up before the sun?",
    "Early start today?",
    "Morning, early bird!",
    "Quiet start, huh?",
    "Ready for a fresh start?",
  ],
  morning: [
    "Good morning",
    "G' morning!",
    "Happy {day}!",
    "How's your day?",
    "Ready for today?",
    "Morning going okay?",
  ],
  afternoon: [
    "Good afternoon",
    "How's your day going?",
    "Happy {day}!",
    "Midday check-in?",
    "Still going strong?",
    "Need a quick reset?",
  ],
  evening: [
    "Good evening",
    "How was your day?",
    "Evening check-in?",
    "Made it through okay?",
    "What feels good tonight?",
    "Take it easy tonight.",
  ],
  night: [
    "Good night",
    "Sleep well",
    "Rest easy tonight.",
    "Time to unwind?",
    "Tomorrow can wait.",
    "Ready for some rest?",
  ],
  lateNight: [
    "Are you still awake?",
    "Didn't you go to bed?",
    "Still up?",
    "One last thought?",
    "Night owl again?",
    "Time for sleep?",
  ],
});

// Greeting selection
function getLocalDateKey(date) {
  return `${date.getFullYear()}-${
    String(date.getMonth() + 1).padStart(2, "0")
  }-${String(date.getDate()).padStart(2, "0")}`;
}

function getDateFallbackGreetingIndex(date, period, variantCount) {
  const dateKey = `${getLocalDateKey(date)}:${period}`;
  let hash = 0;

  for (let index = 0; index < dateKey.length; index++) {
    hash = (hash * 31 + dateKey.charCodeAt(index)) | 0;
  }

  return (hash >>> 0) % variantCount;
}

function getDailyGreetingIndex(date, period, variantCount) {
  const dateKey = getLocalDateKey(date);

  try {
    const stored = JSON.parse(
      localStorage.getItem(DAILY_GREETING_STORAGE_KEY) || "null",
    );
    const selections = stored?.date === dateKey &&
        stored.selections &&
        typeof stored.selections === "object" &&
        !Array.isArray(stored.selections)
      ? { ...stored.selections }
      : {};
    const storedIndex = selections[period];

    if (
      Number.isInteger(storedIndex) &&
      storedIndex >= 0
    ) {
      return storedIndex % variantCount;
    }

    const selectedIndex = Math.floor(Math.random() * variantCount);
    selections[period] = selectedIndex;
    localStorage.setItem(
      DAILY_GREETING_STORAGE_KEY,
      JSON.stringify({ date: dateKey, selections }),
    );
    return selectedIndex;
  } catch {
    return getDateFallbackGreetingIndex(date, period, variantCount);
  }
}

// Clock widget
export class Clock {
  constructor() {
    this.els = {
      master: document.querySelector(".master-clock-container"),
      digital: document.getElementById("digital-clock-container"),
      analog: document.getElementById("analog-clock-container"),
      hours: document.getElementById("clock-hours"),
      minutes: document.getElementById("clock-minutes"),
      seconds: document.getElementById("clock-seconds"),
      ampm: document.getElementById("clock-ampm"),

      dateRow: document.getElementById("clock-date-row"),
      day: document.getElementById("clock-day"),
      date: document.getElementById("clock-date"),

      greeting: document.getElementById("greeting-text"),
      hourHand: document.getElementById("hour-hand"),
      minuteHand: document.getElementById("minute-hand"),
      secondDot: document.getElementById("second-dot"),
    };

    this.currentGreeting = "";
    this._secondTimer = null;
    this._settleTimer = null;
    this._secondDot = {
      draw: () => this.updateSecondDot(new Date(), false),
      every: () => SECOND_DOT_FRAME_MS,
    };
    this._greetingDelayTimer = null;
    this._greetingTypingTimer = null;
    this._visibilityHandler = () => this.handleVisibilityChange();
    this.init();
  }

  init() {
    this.worldClocks = new WorldClocks();
    this.update();
    document.addEventListener("visibilitychange", this._visibilityHandler);
    this.startSecondTimer();
    this.updateGreeting();

    this.toggleDateRow(state.get("showDate") === true);
    this.toggleGreetings(state.get("hideGreetings") === true);

    if (this.els.greeting) {
      this.els.greeting.style.cursor = "pointer";
      this.els.greeting.title = "Double-click to set your name";
      this.els.greeting.addEventListener("dblclick", () => this.setUserName());
    }

    state.subscribe((key, value) => {
      if (
        key === "clockType" || key === "clockFormat" || key === "hideSeconds"
      ) {
        this.update();
        this.syncAnalogLoop();
        if (key === "clockType" && this.els.master) {
          this.els.master.classList.remove("clock-switched");
          void this.els.master.offsetWidth;
          this.els.master.classList.add("clock-switched");
        }
      }
      if (key === "showDate") this.toggleDateRow(value);
      if (key === "hideGreetings") this.toggleGreetings(value);
      if (key === "userName") {
        this.currentGreeting = "";
        this.updateGreeting();
      }
    });

    onMotionChange((reduced) => {
      if (reduced) this.finishGreeting();
      this.syncAnalogLoop();
    });

    this.syncAnalogLoop();
  }

  // Once a second, just after the second changes.
  startSecondTimer() {
    clearTimeout(this._secondTimer);
    this._secondTimer = null;
    if (document.hidden) return;
    this._secondTimer = window.setTimeout(() => {
      this.startSecondTimer();
      this.update();
    }, 1000 - (Date.now() % 1000) + 10);
  }

  // The second dot sweeps, which needs more drawings than the once a second
  // update gives. With motion reduced it steps with the other hands.
  syncAnalogLoop() {
    stopDrawing(this._secondDot);
    if (state.get("clockType") !== "analog") {
      clearTimeout(this._settleTimer);
      this._settleTimer = null;
      this.els.master.classList.remove("hands-settled");
      return;
    }
    if (document.hidden) return;
    this.updateAnalog();
    if (!prefersReducedMotion()) startDrawing(this._secondDot);
    // The hands sweep to the time as the clock appears. After that they creep
    // too little to need a transition, and one that never ends would draw the
    // page again on every frame (css/clock.css).
    this._settleTimer ??= window.setTimeout(
      () => this.els.master.classList.add("hands-settled"),
      2000,
    );
  }

  handleVisibilityChange() {
    if (document.hidden) {
      this.startSecondTimer();
      this.syncAnalogLoop();
      this.cancelGreetingAnimation();
      return;
    }
    this.startSecondTimer();
    this.update();
    this.syncAnalogLoop();
    this.updateGreeting();
  }

  async setUserName() {
    const currentName = String(state.get("userName") || "")
      .trim()
      .slice(0, MAX_USER_NAME_LENGTH);
    const newName = await showCustomPrompt(
      "What should I call you?",
      currentName,
      {
        maxLength: MAX_USER_NAME_LENGTH,
        selectAll: currentName.length > 0,
      },
    );
    if (newName !== null) {
      const name = String(newName).trim().slice(0, MAX_USER_NAME_LENGTH);
      // Confirmed as offered: another tab may have saved a newer name since.
      if (name !== currentName) state.set("userName", name);
      import("../utils.js").then((utils) => {
        utils.completeDefaultTask("dt-3", ...(name ? ["wt-name"] : []));
      });
    }
  }

  toggleDateRow(show) {
    if (this.els.dateRow) {
      this.els.dateRow.classList.toggle("hidden", !show);
    }
  }

  toggleGreetings(hide) {
    if (this.els.greeting) {
      this.els.greeting.style.display = hide ? "none" : "";
      if (hide) this.cancelGreetingAnimation();
      else this.updateGreeting();
    }
  }

  // Clock display
  update() {
    const now = new Date();
    const type = state.get("clockType");
    const format = state.get("clockFormat");

    this.els.master.classList.toggle(
      "seconds-hidden",
      state.get("hideSeconds") === true,
    );
    this.els.master.classList.toggle("clock-24h", format !== "12");

    if (type === "analog") {
      this.els.master.classList.add("analog-active");
      this.els.master.classList.remove("digital-active");
      this.els.master.style.height = "250px";
    } else {
      this.els.master.classList.remove("analog-active");
      this.els.master.classList.add("digital-active");
      this.els.master.style.height = "140px";
    }

    let hours = now.getHours();
    if (format === "12") {
      this.els.ampm.textContent = hours >= 12 ? "PM" : "AM";
      hours = hours % 12 || 12;
    } else {
      this.els.ampm.textContent = "";
    }

    this.els.hours.textContent = formatTime(hours);
    this.els.minutes.textContent = formatTime(now.getMinutes());
    this.els.seconds.textContent = formatTime(now.getSeconds());

    const days = [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ];
    const months = [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ];

    const dayName = days[now.getDay()];
    const monthName = months[now.getMonth()];
    const dateNum = now.getDate();

    if (this.els.day) this.els.day.textContent = dayName;
    if (this.els.date) this.els.date.textContent = `${dateNum} ${monthName}`;

    this.worldClocks.update(now, format === "12");
    // Not while hidden, so that the hands still sweep to the time when seen.
    if (type === "analog" && !document.hidden) this.updateAnalog();

    if (now.getSeconds() === 0) this.updateGreeting();
  }

  updateAnalog() {
    const now = new Date();
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const secondsWithMs = now.getSeconds() + now.getMilliseconds() / 1000;
    // With motion reduced the hands step instead of sweeping.
    const reduced = prefersReducedMotion();

    const hourDegrees = ((hours % 12) + minutes / 60) * 30;
    const minuteDegrees = (minutes + (reduced ? 0 : secondsWithMs / 60)) * 6;

    this.els.hourHand.style.transform = `rotate(${hourDegrees}deg)`;
    this.els.minuteHand.style.transform = `rotate(${minuteDegrees}deg)`;
    this.updateSecondDot(now, reduced);
  }

  updateSecondDot(now, reduced) {
    const seconds = now.getSeconds() +
      (reduced ? 0 : now.getMilliseconds() / 1000);
    const radius = 85;
    const radian = (seconds * 6 - 90) * (Math.PI / 180);
    this.els.secondDot.setAttribute("cx", 100 + radius * Math.cos(radian));
    this.els.secondDot.setAttribute("cy", 100 + radius * Math.sin(radian));
  }

  // Greeting display
  updateGreeting() {
    if (!this.els.greeting) return;

    const greeting = this.getGreetingText();
    const displayedGreeting = this.els.greeting.textContent.trim();
    if (this.currentGreeting === greeting && displayedGreeting === greeting) {
      return;
    }

    this.cancelGreetingAnimation();
    this.currentGreeting = greeting;
    if (document.hidden || state.get("hideGreetings") === true) return;
    if (prefersReducedMotion()) {
      this.els.greeting.textContent = greeting;
      return;
    }
    this._greetingDelayTimer = window.setTimeout(() => {
      this._greetingDelayTimer = null;
      if (this.els.greeting.textContent.trim() !== greeting) {
        this.typewriter(this.els.greeting, greeting, 45);
      }
    }, 400);
  }

  // A greeting waiting to be typed, or being typed, is shown whole.
  finishGreeting() {
    if (!this._greetingDelayTimer && !this._greetingTypingTimer) return;
    this.cancelGreetingAnimation();
    this.els.greeting.textContent = this.currentGreeting;
  }

  getGreetingText() {
    const now = new Date();
    const hour = now.getHours();
    let period;

    if (hour >= 5 && hour < 6) period = "earlyMorning";
    else if (hour >= 6 && hour < 12) period = "morning";
    else if (hour >= 12 && hour < 18) period = "afternoon";
    else if (hour >= 18 && hour < 20) period = "evening";
    else if (hour >= 20 && hour < 24) period = "night";
    else period = "lateNight";

    const variants = GREETING_VARIANTS[period];
    const selectedGreeting =
      variants[getDailyGreetingIndex(now, period, variants.length)];
    const dayName = WEEKDAYS[now.getDay()];
    let greeting = selectedGreeting.replace("{day}", dayName);

    const cleanName = String(state.get("userName") || "")
      .trim()
      .slice(0, MAX_USER_NAME_LENGTH);
    if (cleanName) {
      const formattedName = cleanName.charAt(0).toUpperCase() +
        cleanName.slice(1);
      const ending = greeting.match(/[.!?]$/)?.[0] || "";
      const body = ending ? greeting.slice(0, -1) : greeting;
      greeting = `${body}, ${formattedName}${ending}`;
    }
    return greeting;
  }

  cancelGreetingAnimation() {
    clearTimeout(this._greetingDelayTimer);
    clearInterval(this._greetingTypingTimer);
    this._greetingDelayTimer = null;
    this._greetingTypingTimer = null;
    this.els.greeting?.classList.remove("typing-effect");
  }

  typewriter(element, text, speed = 75) {
    this.cancelGreetingAnimation();
    element.classList.add("typing-effect");
    let i = 0;
    element.textContent = "";

    this._greetingTypingTimer = window.setInterval(() => {
      if (i < text.length) {
        element.textContent += text.charAt(i);
        i++;
      } else {
        clearInterval(this._greetingTypingTimer);
        this._greetingTypingTimer = null;
        element.classList.remove("typing-effect");
      }
    }, speed);
  }
}
// [src/modules/clock.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
