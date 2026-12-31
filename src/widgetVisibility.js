// Which cards the Widget Control choice shows. The cards and their settings
// both follow it. Only that choice decides: a card hidden by a small window or
// by Zen Mode leaves its settings usable.

const SEARCH = ["all", "search-only", "search-weather", "search-quote"];
const WEATHER = ["all", "weather-only", "search-weather", "weather-quote"];
const QUOTE = ["all", "quote-only", "search-quote", "weather-quote"];

export function widgetVisibility(control) {
  const choice = control || "all";
  return {
    search: SEARCH.includes(choice),
    weather: WEATHER.includes(choice),
    quote: QUOTE.includes(choice),
  };
}

// The settings of a card that is off stay where they are, dimmed and inert.
// `inert` leaves each control's own `disabled` alone, so a control that is
// disabled for another reason stays so when the card comes back.
export function setCardSettings(element, on) {
  if (!element) return;
  element.inert = !on;
  element.classList.toggle("widget-off", !on);
}
// [src/widgetVisibility.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
