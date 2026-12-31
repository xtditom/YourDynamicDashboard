// The stored settings that make up the theme and background. Another tab's
// change to them is not applied as it happens: see refreshAppearance() in
// modules/settings.js.

const APPEARANCE_KEYS = new Set([
  "backgroundImage",
  "bgBlurIntensity",
  "bgDim",
  "darkMode",
  "glowEffect",
  "gradientColor1",
  "gradientColor2",
  "gradientColorThemeId",
  "gradientModeActive",
  "gradientThemeId",
  "grayscaleActive",
  "has_idb_bg",
  "has_kept_bg",
  "lowResBg",
  "normalThemeId",
  "randomBgMode",
  "savedBgUrl",
  "transparencyActive",
]);

export const isAppearanceKey = (key) =>
  APPEARANCE_KEYS.has(key) || key.startsWith("custom-");
// [src/appearance.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
