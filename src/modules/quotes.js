import { state } from "../state.js";
import { onMotionChange, prefersReducedMotion } from "../motion.js";
import { CONFIG, QUOTES } from "../config.js";
import {
  MAX_CUSTOM_QUOTES,
  MAX_QUOTE_AUTHOR_LENGTH,
  MAX_QUOTE_LENGTH,
} from "../validators.js";

// What the Manage Quotes dialog of the full settings manages.
export const QUOTE_LIST = Object.freeze({
  key: "customQuotes",
  title: "Manage Quotes",
  noun: "quote",
  max: MAX_CUSTOM_QUOTES,
  fields: [
    {
      name: "text",
      label: "Quote",
      placeholder: "The quote, without quotation marks",
      maxLength: MAX_QUOTE_LENGTH,
      required: true,
      multiline: true,
    },
    {
      name: "author",
      label: "Author",
      placeholder: "Who said it",
      maxLength: MAX_QUOTE_AUTHOR_LENGTH,
    },
  ],
});

// What the card picks from. "Mine" with no quotes shows the built-in ones.
export function quotePool() {
  const source = state.get("quoteSource");
  if (source !== "mine" && source !== "both") return QUOTES;
  const mine = state.get("customQuotes");
  if (source === "both") return [...QUOTES, ...mine];
  return mine.length ? mine : QUOTES;
}

// Quote widget
export class QuoteWidget {
  constructor() {
    this.els = {
      widget: document.getElementById("quote-widget"),
      text: document.getElementById("quote-text"),
      author: document.getElementById("quote-author"),
      weather: document.getElementById("weather-widget"),
      search: document.getElementById("search-form"),
    };
    this._quoteTimer = null;
    this._quoteFadeTimer = null;
    this._visibilityHandler = () => this.handleVisibilityChange();
    this.init();
  }

  // Quote lifecycle
  init() {
    this.updateText();

    document.addEventListener("visibilitychange", this._visibilityHandler);

    state.subscribe((key) => {
      if (key === "quoteSource" || key === "customQuotes") this.keepQuote();
      if (key === "widgetControl") this.applyWidgetVisibility();
    });
    // A quote that is fading out is swapped now.
    onMotionChange((reduced) => {
      if (reduced && this._quoteFadeTimer) this.finishQuoteFade();
    });
    this.applyWidgetVisibility();
  }

  startQuoteTimer() {
    this.stopQuoteTimer();
    if (document.hidden || this.els.widget?.classList.contains("hidden")) {
      return;
    }
    this._quoteTimer = window.setInterval(() => this.cycleQuote(), 12500);
  }

  stopQuoteTimer() {
    clearInterval(this._quoteTimer);
    clearTimeout(this._quoteFadeTimer);
    this._quoteTimer = null;
    this._quoteFadeTimer = null;
    this.els.text?.classList.remove("quote-fading");
    this.els.author?.classList.remove("quote-fading");
  }

  handleVisibilityChange() {
    if (document.hidden) this.stopQuoteTimer();
    else this.startQuoteTimer();
  }

  // Quote rendering
  updateText() {
    const pool = quotePool();
    const random = pool[Math.floor(Math.random() * pool.length)];
    this._shown = random;
    this.els.text.textContent = `"${random.text}"`;
    this.els.author.textContent = random.author ? `- ${random.author}` : "";
  }

  // After the source or the list changed: the quote on screen stays if it is
  // still one of those to show.
  keepQuote() {
    const { text, author } = this._shown;
    const stays = quotePool().some((quote) =>
      quote.text === text && quote.author === author
    );
    if (!stays) this.updateText();
  }

  cycleQuote() {
    if (document.hidden || this.els.widget?.classList.contains("hidden")) {
      return;
    }
    if (prefersReducedMotion()) {
      this.updateText();
      return;
    }
    this.els.text.classList.add("quote-fading");
    this.els.author.classList.add("quote-fading");

    clearTimeout(this._quoteFadeTimer);
    this._quoteFadeTimer = window.setTimeout(() => this.finishQuoteFade(), 500);
  }

  finishQuoteFade() {
    clearTimeout(this._quoteFadeTimer);
    this._quoteFadeTimer = null;
    this.updateText();
    this.els.text.classList.remove("quote-fading");
    this.els.author.classList.remove("quote-fading");
  }

  // Widget visibility and animation
  applyWidgetVisibility() {
    const control = state.get("widgetControl") || "all";

    const showSearch = ["all", "search-only", "search-weather", "search-quote"]
      .includes(control);
    const showWeather = [
      "all",
      "weather-only",
      "search-weather",
      "weather-quote",
    ].includes(control);
    const showQuote = ["all", "quote-only", "search-quote", "weather-quote"]
      .includes(control);

    let weatherAnim = null, searchAnim = null, quoteAnim = null;
    let searchDelay = null;
    switch (control) {
      case "all":
        weatherAnim = "fade-down";
        searchAnim = "popup-scale-entry";
        quoteAnim = "fade-up";
        break;
      case "weather-only":
        weatherAnim = "popup-scale-entry";
        break;
      case "search-only":
        searchAnim = "popup-scale-entry";
        break;
      case "quote-only":
        quoteAnim = "popup-scale-entry";
        break;
      case "search-weather":
        searchAnim = "popup-scale-entry";
        searchDelay = "0.22s";
        weatherAnim = "popup-scale-entry";
        break;
      case "search-quote":
        searchAnim = "popup-scale-entry";
        searchDelay = "0.22s";
        quoteAnim = "popup-scale-entry";
        break;
      case "weather-quote":
        weatherAnim = "fade-down";
        quoteAnim = "fade-up";
        break;
    }

    const animate = (el, animClass, inlineDelay = null) => {
      if (!el) return;
      el.classList.remove(
        "fade-up",
        "fade-down",
        "popup-scale-entry",
        "quote-dropdown-restore",
      );
      el.style.animationDelay = inlineDelay || "";
      el.style.opacity = "";
      el.style.transform = "";
      void el.offsetWidth;
      if (animClass) el.classList.add(animClass);
    };

    if (this.els.search) {
      if (showSearch) {
        this.els.search.classList.remove("hidden");
        animate(this.els.search, searchAnim, searchDelay);
      } else {
        this.els.search.classList.add("hidden");
        this.els.search.style.animationDelay = "";
        this.els.search.classList.remove(
          "fade-up",
          "fade-down",
          "popup-scale-entry",
        );
      }
    }

    if (this.els.weather) {
      if (showWeather) {
        this.els.weather.classList.remove("hidden");
        animate(this.els.weather, weatherAnim);
      } else {
        this.els.weather.classList.add("hidden");
        this.els.weather.classList.remove(
          "fade-up",
          "fade-down",
          "popup-scale-entry",
        );
      }
    }

    if (this.els.widget) {
      if (showQuote) {
        this.els.widget.classList.remove("hidden");
        animate(this.els.widget, quoteAnim);
      } else {
        this.els.widget.classList.add("hidden");
        this.els.widget.classList.remove(
          "fade-up",
          "fade-down",
          "popup-scale-entry",
        );
      }
    }

    document.body.classList.toggle("widgets-hidden", control === "nothing");
    this.startQuoteTimer();
  }
}
// [src/modules/quotes.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
