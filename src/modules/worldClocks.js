// World clocks: the time in the user's cities, under the date. The times come
// from the browser's own time zone data, summer time included, so only adding
// a city sends anything over the network. The clock's timer drives them.

import { isAllowed } from "../consent.js";
import { state } from "../state.js";
import { ensureConsent } from "./consentPrompt.js";
import {
  chooseGeocodingResult,
  createEl,
  fetchJson,
  formatTime,
  GEOCODING_TIMEOUT_MS,
  getGeocodingResults,
} from "../utils.js";
import { MAX_CLOCK_LABEL_LENGTH, MAX_WORLD_CLOCKS } from "../validators.js";

// Time zones
const formatters = new Map();

// Null for a time zone this browser does not know.
function formatterFor(timeZone) {
  if (!formatters.has(timeZone)) {
    let formatter = null;
    try {
      formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
      });
    } catch {
    }
    formatters.set(timeZone, formatter);
  }
  return formatters.get(timeZone);
}

// The time in a zone at `now`, and how many days its date is from the date here.
// Null for an unknown zone.
export function timeInZone(timeZone, now) {
  const formatter = formatterFor(timeZone);
  if (!formatter) return null;
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map(({ type, value }) => [type, Number(value)]),
  );
  const there = Date.UTC(parts.year, parts.month - 1, parts.day);
  const here = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return {
    hours: parts.hour % 24,
    minutes: parts.minute,
    dayOffset: Math.round((there - here) / 86400000),
  };
}

export function dayLabel(offset) {
  if (!offset) return "";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";
  return `${offset > 0 ? "+" : "−"}${Math.abs(offset)} days`;
}

// City search
//
// Adds nothing, and says why through `fail`, unless a place with a known time
// zone was found and chosen. `signal` aborts when the form is left.
async function findCity({ city }, { signal, fail }) {
  if (!isAllowed("location") && !(await ensureConsent("location"))) {
    fail("City search needs Location & City Search to be allowed.");
    return null;
  }
  if (signal.aborted) return null;
  try {
    const results = getGeocodingResults(
      await fetchJson(
        `https://geocoding-api.open-meteo.com/v1/search?name=${
          encodeURIComponent(city)
        }&count=5&language=en&format=json`,
        { signal, timeoutMs: GEOCODING_TIMEOUT_MS },
      ),
    );
    if (signal.aborted) return null;
    if (!results.length) {
      fail(`Could not find city: "${city}".`);
      return null;
    }
    const place = await chooseGeocodingResult(results, city, "Choose a City");
    if (!place || signal.aborted) return null;
    const timeZone = place.timezone;
    if (typeof timeZone !== "string" || !formatterFor(timeZone)) {
      fail(`No time zone is known for ${place.name}.`);
      return null;
    }
    return {
      label: place.name.trim().slice(0, MAX_CLOCK_LABEL_LENGTH).trim(),
      timeZone,
    };
  } catch (error) {
    if (!signal.aborted) {
      console.warn("City search failed:", error);
      fail("Could not look up that city. Check your connection and try again.");
    }
    return null;
  }
}

// What the Manage World Clocks dialog of the full settings manages.
export const WORLD_CLOCK_LIST = Object.freeze({
  key: "worldClocks",
  title: "Manage World Clocks",
  noun: "clock",
  max: MAX_WORLD_CLOCKS,
  fields: [
    {
      name: "label",
      label: "City name",
      placeholder: "The name shown under the date",
      maxLength: MAX_CLOCK_LABEL_LENGTH,
      required: true,
    },
  ],
  addFields: [
    {
      name: "city",
      label: "City",
      placeholder: "Type a city, for example London",
      maxLength: 60,
      required: true,
    },
  ],
  describe: (clock) => clock.timeZone.replace(/_/g, " "),
  addAction: "Search",
  busyText: "Searching…",
  makeItem: findCity,
});

// The clocks on the dashboard
export class WorldClocks {
  constructor() {
    this.list = document.getElementById("world-clocks");
    this._drawn = "";
    state.subscribe((key) => {
      if (key !== "worldClocks") return;
      this._drawn = "";
      this.update();
    });
  }

  // Draws again only when the minute or the hour format has changed.
  update(now = new Date(), hour12 = state.get("clockFormat") === "12") {
    const drawing = `${Math.floor(now.getTime() / 60000)} ${hour12}`;
    if (drawing === this._drawn) return;
    this._drawn = drawing;
    const clocks = state.get("worldClocks") || [];
    this.list.hidden = !clocks.length;
    this.list.replaceChildren(
      ...clocks.map((clock) => this._item(clock, now, hour12)),
    );
  }

  _item({ label, timeZone }, now, hour12) {
    const item = createEl("li", "world-clock");
    const city = createEl("span", "world-clock-city", label);
    city.title = label;
    const time = createEl("span", "world-clock-time");
    item.append(city, time);

    const there = timeInZone(timeZone, now);
    if (!there) {
      time.textContent = "—";
      time.title = "This browser does not know the time zone.";
      return item;
    }
    const hours = hour12 ? there.hours % 12 || 12 : there.hours;
    time.textContent = `${formatTime(hours)}:${formatTime(there.minutes)}`;
    if (hour12) {
      time.appendChild(createEl("small", "", there.hours >= 12 ? "PM" : "AM"));
    }
    const day = dayLabel(there.dayOffset);
    if (day) item.appendChild(createEl("span", "world-clock-day", day));
    return item;
  }
}
// [src/modules/worldClocks.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
