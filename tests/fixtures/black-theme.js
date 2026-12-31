import { CUSTOM_LIGHT_COLORS, customThemeValues, v300Storage } from "./v3.0.0.js";

const ALL_BLACK = Object.fromEntries(
  Object.keys(CUSTOM_LIGHT_COLORS).map((name) => [name, "#000000"]),
);

// What the Firefox restore bug (#27) leaves behind: a custom theme in which all
// eight colours are black.
export function blackThemeStorage() {
  return v300Storage({
    normalThemeId: "custom",
    gradientModeActive: false,
    ...customThemeValues(ALL_BLACK),
  });
}

// A black gradient can be a deliberate choice and must never be touched.
export function blackGradientStorage() {
  return v300Storage({
    gradientModeActive: true,
    gradientColor1: "#000000",
    gradientColor2: "#000000",
  });
}
// [tests/fixtures/black-theme.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
