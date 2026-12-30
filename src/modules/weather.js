import { setBusy } from "../controls.js";
import { isAllowed, onConsentChange } from "../consent.js";
import { ensureConsent } from "./consentPrompt.js";
import { state } from "../state.js";
import { widgetVisibility } from "../widgetVisibility.js";
import { WEATHER_CACHE_KEY } from "../storageKeys.js";
import {
  chooseGeocodingResult,
  fetchJson,
  GEOCODING_TIMEOUT_MS,
  getGeocodingResults,
  isValidCoordinate,
  roundCoordinate,
  showCustomModal,
} from "../utils.js";
import { SettingsManager } from "./settings.js";

// Weather configuration
const WEATHER_FETCH_TIMEOUT_MS = 12000;
// A forecast this recent is shown without asking for a new one.
const FORECAST_REUSE_MS = 15 * 60 * 1000;
// An older forecast than this is not shown as the weather, not even with its age.
const FORECAST_EXPIRY_MS = 24 * 60 * 60 * 1000;

// Forecasts
//
// A forecast belongs to the coordinates it was fetched for and is never shown
// for any others.
function isSamePlace(left, right) {
  return Boolean(left && right) &&
    left.latitude === right.latitude &&
    left.longitude === right.longitude;
}

// The values the widget shows, taken from a response or from the cache. Null if
// any of them is missing or out of range.
function readForecast(data) {
  const current = data?.current;
  const min = data?.daily?.temperature_2m_min;
  const max = data?.daily?.temperature_2m_max;
  const valid = current &&
    Number.isFinite(Number(current.temperature_2m)) &&
    Number.isFinite(Number(current.relative_humidity_2m)) &&
    Number(current.relative_humidity_2m) >= 0 &&
    Number(current.relative_humidity_2m) <= 100 &&
    Number.isFinite(Number(current.apparent_temperature)) &&
    Number.isInteger(Number(current.weather_code)) &&
    Number(current.weather_code) >= 0 &&
    Array.isArray(min) &&
    Array.isArray(max) &&
    Number.isFinite(Number(min[0])) &&
    Number.isFinite(Number(max[0]));
  if (!valid) return null;
  return {
    current: {
      temperature_2m: current.temperature_2m,
      relative_humidity_2m: current.relative_humidity_2m,
      apparent_temperature: current.apparent_temperature,
      weather_code: current.weather_code,
    },
    daily: { temperature_2m_min: [min[0]], temperature_2m_max: [max[0]] },
  };
}

function readCachedForecast() {
  try {
    const cached = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY));
    const values = readForecast(cached);
    if (!values || !Number.isFinite(cached.fetchedAt)) return null;
    const { latitude, longitude, fetchedAt } = cached;
    return { latitude, longitude, fetchedAt, ...values };
  } catch {
    return null;
  }
}

function isFresh(forecast) {
  const age = Date.now() - forecast.fetchedAt;
  return age >= 0 && age < FORECAST_REUSE_MS;
}

// Either way round, so that a clock set back does not keep one for ever.
function isExpired(forecast) {
  return Math.abs(Date.now() - forecast.fetchedAt) > FORECAST_EXPIRY_MS;
}

function updatedNote(fetchedAt) {
  const minutes = Math.floor((Date.now() - fetchedAt) / 60000);
  if (minutes < 1) return "Updated earlier";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return `Updated ${Math.floor(minutes / 60)} h ago`;
}

// Weather widget
export class Weather {
  constructor() {
    this.els = {
      setupUI: document.getElementById("weather-setup-ui"),
      locInput: document.getElementById("widget-location-input"),
      saveBtn: document.getElementById("widget-save-btn"),
      gpsBtn: document.getElementById("widget-gps-btn"),
      detailsUI: document.querySelector("#weather-widget .weather-details"),
      currentUI: document.querySelector("#weather-widget .weather-current"),
      condition: document.getElementById("weather-condition"),
      humidity: document.getElementById("humidity-value"),
      bar: document.getElementById("humidity-bar"),
      temp: document.getElementById("current-temp"),
      feelsLike: document.getElementById("feels-like-temp"),
      location: document.getElementById("location"),
      icon: document.getElementById("weather-icon"),
      updated: document.getElementById("weather-updated"),
      allowBtn: document.getElementById("weather-consent-btn"),
    };
    this._weatherRequestId = 0;
    this._weatherController = null;
    // The last forecast fetched here, the place being requested and the place
    // the card shows.
    this._forecast = null;
    this._pending = null;
    this._shownPlace = null;
    this._shownOff = false;
    this._showsFigures = false;
    this._searchRequestId = 0;
    this._searchController = null;
    this._refreshTimer = null;
    this.ready = Promise.resolve();
    this._visibilityHandler = () => this.handleVisibilityChange();
    this._onlineHandler = () => this.handleOnline();
    this.init();
  }

  init() {
    if (this.els.locInput) {
      this.els.locInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          this.searchLocation(this.els.locInput.value.trim());
        }
      });
    }
    if (this.els.saveBtn) {
      this.els.saveBtn.addEventListener("click", () => {
        if (this.els.locInput) {
          this.searchLocation(this.els.locInput.value.trim());
        }
      });
    }
    if (this.els.gpsBtn) {
      this.els.gpsBtn.addEventListener("click", () => this.detectLocation());
    }
    this.els.allowBtn?.addEventListener(
      "click",
      () => void ensureConsent("location"),
    );
    // Withdrawn: what is under way is stopped. Allowed: the forecast is asked
    // for.
    onConsentChange((changed) => {
      if (!changed.has("location")) return;
      this.cancelRequest();
      if (!isAllowed("location")) this._searchController?.abort();
      void this.fetchData();
    });

    document.addEventListener("visibilitychange", this._visibilityHandler);
    window.addEventListener("online", this._onlineHandler);
    this.ready = this.fetchData();
    this.syncRefreshTimer();

    state.subscribe((key) => {
      if (key === "tempUnit") {
        if (!document.hidden) this.renderCachedData();
      } else if (key === "tempDisplayMode") {
        if (!document.hidden) this.renderCachedData();
      } else if (key === "locationUpdate") {
        if (!document.hidden) this.fetchData();
      }
      if (key === "widgetControl") {
        this.syncRefreshTimer();
        if (!document.hidden && this.isWeatherVisible()) {
          void this.fetchData();
        }
      }
    });
  }

  isWeatherVisible() {
    return widgetVisibility(state.get("widgetControl")).weather;
  }

  syncRefreshTimer() {
    clearInterval(this._refreshTimer);
    this._refreshTimer = null;
    if (document.hidden || !this.isWeatherVisible()) return;
    this._refreshTimer = window.setInterval(() => this.fetchData(), 1800000);
  }

  handleVisibilityChange() {
    if (document.hidden) {
      this.cancelRequest();
      this.syncRefreshTimer();
      return;
    }
    this.syncRefreshTimer();
    this.fetchData();
  }

  // A request made before the connection returned may never finish.
  handleOnline() {
    this.cancelRequest();
    void this.fetchData();
  }

  cancelRequest() {
    this._weatherController?.abort();
    this._weatherController = null;
    this._pending = null;
    this._weatherRequestId++;
  }

  // Location services
  async searchLocation(city) {
    // One search at a time. The field and button stay usable while busy, so
    // that neither loses the keyboard.
    if (!city || this.els.locInput?.readOnly) return;
    if (!isAllowed("location") && !(await ensureConsent("location"))) return;
    const requestId = ++this._searchRequestId;
    this._searchController?.abort();
    const controller = new AbortController();
    this._searchController = controller;
    this.showSearching(true);
    try {
      const results = getGeocodingResults(
        await fetchJson(
          `https://geocoding-api.open-meteo.com/v1/search?name=${
            encodeURIComponent(city)
          }&count=5&language=en&format=json`,
          { signal: controller.signal, timeoutMs: GEOCODING_TIMEOUT_MS },
        ),
      );
      if (requestId !== this._searchRequestId) return;
      if (results.length === 0) {
        showCustomModal(`Could not find city: "${city}".`);
        return;
      }
      const loc = await chooseGeocodingResult(results, city);
      if (requestId !== this._searchRequestId || !loc) return;
      state.set("yd_city", loc.name);
      state.set("yd_lat", Number(loc.latitude));
      state.set("yd_lon", Number(loc.longitude));
      state.set("locationUpdate", Date.now());
      if (this.els.locInput) this.els.locInput.value = "";
    } catch (e) {
      if (e?.name !== "AbortError" && requestId === this._searchRequestId) {
        console.error("Geocoding Error:", e);
        showCustomModal(
          "Could not look up that location. Check your connection and try again.",
        );
      }
    } finally {
      if (requestId === this._searchRequestId) this.showSearching(false);
    }
  }

  showSearching(busy) {
    setBusy(this.els.locInput, busy);
    setBusy(this.els.saveBtn, busy);
    if (this.els.saveBtn) this.els.saveBtn.textContent = busy ? "..." : "Save";
  }

  async detectLocation() {
    if (window.__settingsManagerInstance) {
      window.__settingsManagerInstance.detectLocation();
    } else {
      new SettingsManager().detectLocation();
    }
  }

  // Location state
  //
  // Read from storage, not this tab's cache: another tab may have just moved.
  getLocation() {
    const city = state.load("yd_city").value;
    const lat = state.load("yd_lat").value;
    const lon = state.load("yd_lon").value;

    if (
      typeof city === "string" &&
      city.trim() &&
      isValidCoordinate(lat, -90, 90) &&
      isValidCoordinate(lon, -180, 180)
    ) {
      return {
        latitude: Number(lat),
        longitude: Number(lon),
        city: city.trim(),
      };
    }

    return null;
  }

  // Forecast cache
  forecastFor(place) {
    const forecasts = [this._forecast, readCachedForecast()]
      .filter((forecast) =>
        isSamePlace(forecast, place) && !isExpired(forecast)
      );
    forecasts.sort((left, right) => right.fetchedAt - left.fetchedAt);
    return forecasts[0] || null;
  }

  keepForecast(forecast) {
    this._forecast = forecast;
    // After a restore or reset elsewhere this tab must not save anything.
    if (state.expired()) return;
    try {
      localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(forecast));
    } catch (error) {
      console.warn("The forecast could not be cached:", error);
    }
  }

  // Weather data fetching
  async fetchData() {
    if (document.hidden || !this.isWeatherVisible()) return;
    const place = this.getLocation();

    if (!place) {
      this.cancelRequest();
      this._shownPlace = null;
      this.showNote("");
      this.els.allowBtn?.classList.add("hidden");
      if (this.els.setupUI) this.els.setupUI.classList.remove("hidden");
      if (this.els.detailsUI) this.els.detailsUI.style.display = "none";
      if (this.els.currentUI) this.els.currentUI.style.display = "none";
      return;
    }

    if (this.els.setupUI) this.els.setupUI.classList.add("hidden");
    if (this.els.detailsUI) this.els.detailsUI.style.display = "";
    if (this.els.currentUI) this.els.currentUI.style.display = "";

    const forecast = this.showSaved(place);
    // Without consent the saved forecast stays and nothing is asked for.
    if (!isAllowed("location") || (forecast && isFresh(forecast))) {
      this.cancelRequest();
      return;
    }
    // One request for a place is enough.
    if (isSamePlace(this._pending, place)) return;

    this.cancelRequest();
    const requestId = this._weatherRequestId;
    const controller = new AbortController();
    this._weatherController = controller;
    this._pending = place;
    // Going to another page makes the browser drop the request, which then
    // looks like a failed one. Listened for only while a request is out, as
    // Firefox may not keep a page with this listener for Back.
    let leaving = false;
    const noteLeaving = () => (leaving = true);
    window.addEventListener("beforeunload", noteLeaving);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${
      roundCoordinate(place.latitude)
    }&longitude=${roundCoordinate(place.longitude)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min&temperature_unit=celsius&timezone=auto`;

    try {
      const values = readForecast(
        await fetchJson(url, {
          signal: controller.signal,
          timeoutMs: WEATHER_FETCH_TIMEOUT_MS,
        }),
      );
      if (!values) throw new TypeError("Invalid weather response");
      if (requestId !== this._weatherRequestId) return;
      this._pending = null;
      // The location may have changed while waiting.
      if (!isSamePlace(this.getLocation(), place)) return this.fetchData();
      const { latitude, longitude } = place;
      this.keepForecast({
        latitude,
        longitude,
        fetchedAt: Date.now(),
        ...values,
      });
      this.showSaved(this.getLocation());
    } catch (error) {
      if (requestId !== this._weatherRequestId) return;
      this._pending = null;
      // Neither of the two expected ones is a fault: they are noted, not warned
      // about. The `online` event asks again when a connection returns.
      const expected = leaving
        ? "the tab is leaving"
        : navigator.onLine === false
        ? "offline"
        : "";
      if (expected) console.info(`No forecast, ${expected}:`, error);
      else console.warn("Weather Error:", error);
      const current = this.getLocation();
      if (!isSamePlace(current, place)) return this.fetchData();
      if (!this.showSaved(current) && this.els.condition) {
        this.els.condition.textContent = "Weather Unavailable";
      }
    } finally {
      window.removeEventListener("beforeunload", noteLeaving);
    }
  }

  // Weather rendering

  // Shows what is known about a place without any request, and returns the
  // forecast used. Nothing shown for another place is left on the card.
  showSaved(place) {
    const forecast = this.forecastFor(place);
    const off = !isAllowed("location");
    if (forecast) {
      this.render(forecast.current, forecast.daily, place);
      // With updates off, the button says why the figures age.
      this.showNote(
        off || isFresh(forecast) ? "" : updatedNote(forecast.fetchedAt),
      );
    } else {
      // Figures of another place, or ones that have since expired, are cleared.
      if (
        this._showsFigures || off !== this._shownOff ||
        !isSamePlace(this._shownPlace, place)
      ) {
        this.showPlaceholders(off);
      }
      this.showCity(place.city);
      this.showNote("");
    }
    this.els.allowBtn?.classList.toggle("hidden", !off);
    this._shownPlace = place;
    this._shownOff = off;
    return forecast;
  }

  showPlaceholders(off = false) {
    this._showsFigures = false;
    if (this.els.condition) {
      this.els.condition.textContent = off
        ? "Weather is off"
        : "Loading Weather...";
    }
    if (this.els.humidity) this.els.humidity.textContent = "--%";
    if (this.els.bar) this.els.bar.style.width = "0%";
    if (this.els.temp) this.els.temp.textContent = "--°";
    if (this.els.feelsLike) this.els.feelsLike.textContent = "Feels like --°";
    if (this.els.icon) this.els.icon.innerHTML = "";
  }

  showNote(text) {
    if (!this.els.updated) return;
    this.els.updated.textContent = text;
    this.els.updated.classList.toggle("hidden", !text);
  }

  renderCachedData() {
    const place = this.getLocation();
    if (!place) return;
    const hadFigures = this._showsFigures;
    // If what was on the card has expired, ask again.
    if (!this.showSaved(place) && hadFigures) void this.fetchData();
  }

  toDisplayTemperature(value) {
    const celsius = Number(value);
    if (!Number.isFinite(celsius)) return value;
    return state.get("tempUnit") === "imperial"
      ? (celsius * 9) / 5 + 32
      : celsius;
  }

  render(current, daily, coords) {
    if (!current) return;
    this._showsFigures = true;
    const code = current.weather_code;
    const wmo = this.getWmo(code);
    const unitSym = state.get("tempUnit") === "imperial" ? "°F" : "°C";
    const currentTemperature = this.toDisplayTemperature(
      current.temperature_2m,
    );
    const apparentTemperature = this.toDisplayTemperature(
      current.apparent_temperature,
    );
    const minTemperature = this.toDisplayTemperature(
      daily?.temperature_2m_min?.[0],
    );
    const maxTemperature = this.toDisplayTemperature(
      daily?.temperature_2m_max?.[0],
    );

    if (this.els.condition) this.els.condition.textContent = wmo.desc;
    if (this.els.humidity) {
      this.els.humidity.textContent = `${current.relative_humidity_2m}%`;
    }
    if (this.els.bar) {
      this.els.bar.style.width = `${current.relative_humidity_2m}%`;
    }
    if (this.els.temp) {
      this.els.temp.textContent = `${Math.round(currentTemperature)}°`;
    }

    if (this.els.feelsLike) {
      if (
        state.get("tempDisplayMode") &&
        daily &&
        daily.temperature_2m_max &&
        daily.temperature_2m_min
      ) {
        this.els.feelsLike.textContent = `Min: ${
          Math.round(minTemperature)
        }° | Max: ${Math.round(maxTemperature)}°`;
      } else {
        this.els.feelsLike.textContent = `Feels like ${
          Math.round(apparentTemperature)
        }${unitSym}`;
      }
    }

    if (this.els.icon) {
      this.els.icon.innerHTML = "";
      const span = document.createElement("span");
      span.style.fontSize = "42px";
      span.textContent = wmo.icon;
      this.els.icon.appendChild(span);
    }

    this.showCity(coords.city);
  }

  // The card may shorten a long name.
  showCity(city) {
    if (!this.els.location) return;
    this.els.location.textContent = city;
    this.els.location.title = city;
  }

  getWmo(code) {
    const map = {
      0: { desc: "Clear Sky", icon: "☀️" },
      1: { desc: "Mainly Clear", icon: "🌤️" },
      2: { desc: "Partly Cloudy", icon: "⛅" },
      3: { desc: "Overcast", icon: "☁️" },
      45: { desc: "Fog", icon: "🌫️" },
      48: { desc: "Rime Fog", icon: "🌫️" },
      51: { desc: "Light Drizzle", icon: "🌦️" },
      53: { desc: "Moderate Drizzle", icon: "🌦️" },
      55: { desc: "Dense Drizzle", icon: "🌧️" },
      56: { desc: "Light Freezing Drizzle", icon: "🌧️" },
      57: { desc: "Dense Freezing Drizzle", icon: "🌧️" },
      61: { desc: "Light Rain", icon: "🌦️" },
      63: { desc: "Moderate Rain", icon: "🌧️" },
      65: { desc: "Heavy Rain", icon: "🌧️" },
      66: { desc: "Light Freezing Rain", icon: "🌧️" },
      67: { desc: "Heavy Freezing Rain", icon: "🌧️" },
      71: { desc: "Light Snow", icon: "🌨️" },
      73: { desc: "Moderate Snow", icon: "🌨️" },
      75: { desc: "Heavy Snow", icon: "❄️" },
      77: { desc: "Snow Grains", icon: "❄️" },
      80: { desc: "Light Rain Showers", icon: "🌦️" },
      81: { desc: "Moderate Rain Showers", icon: "🌧️" },
      82: { desc: "Violent Rain Showers", icon: "⛈️" },
      85: { desc: "Light Snow Showers", icon: "🌨️" },
      86: { desc: "Heavy Snow Showers", icon: "❄️" },
      95: { desc: "Thunderstorm", icon: "⛈️" },
      96: { desc: "Thunderstorm with Light Hail", icon: "⛈️" },
      99: { desc: "Thunderstorm with Heavy Hail", icon: "⛈️" },
    };
    return map[code] || { desc: "Unknown", icon: "❓" };
  }
}
// [src/modules/weather.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
