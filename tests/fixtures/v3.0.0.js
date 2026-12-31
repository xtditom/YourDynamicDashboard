// Stored data as YDD v3.0.0 writes it: already normalised, each state value
// paired with a `ydd_state_version:` key. Raw keys have no version key.

export const CUSTOM_LIGHT_COLORS = Object.freeze({
  "--bg-primary": "#f4efe6",
  "--bg-secondary": "#ffffff",
  "--bg-tertiary": "#e8e0d2",
  "--accent-color": "#b4532a",
  "--text-primary": "#201a14",
  "--text-secondary": "#4d4338",
  "--text-placeholder": "#7a6f61",
  "--glow-color": "#b4532a",
});

function versioned(values) {
  const entries = {};
  for (const [key, value] of Object.entries(values)) {
    entries[key] = JSON.stringify(value);
    entries[`ydd_state_version:${key}`] = "1";
  }
  return entries;
}

export function customThemeValues(colors = CUSTOM_LIGHT_COLORS) {
  return Object.fromEntries(
    Object.entries(colors).map(([name, value]) => [`custom-${name}`, value]),
  );
}

export function v300Values() {
  return {
    userShortcuts: [1, 2, 3, 4, 5, 6].map((number) => ({
      name: `Site ${number}`,
      url: `https://site${number}.example.com/`,
      icon:
        `https://www.google.com/s2/favicons?sz=64&domain=site${number}.example.com`,
    })),
    todos: [
      { id: 1760000000000, text: "Buy milk", completed: false, pinned: true },
      { id: 1760000000001, text: "Call home", completed: false, pinned: false },
    ],
    userName: "Alex",
    normalThemeId: "custom",
    darkMode: false,
    gradientModeActive: false,
    ...customThemeValues(),
    userSavedThemes: [
      {
        id: "theme-1760000000000",
        name: "Paper",
        colors: { ...CUSTOM_LIGHT_COLORS },
        type: "light",
      },
    ],
    searchHistory: [],
  };
}

export function v300Storage(overrides = {}) {
  return {
    ...versioned({ ...v300Values(), ...overrides }),
    activeToolTab: "social",
  };
}

// The backup file format written by v3.0.0.
export function v300Backup(storage = v300Storage()) {
  const localStorage = Object.fromEntries(
    Object.entries(storage).filter(([key]) =>
      !key.startsWith("ydd_state_version:")
    ),
  );
  return {
    format: "YourDynamicDashboard",
    version: 2,
    createdAt: "2026-09-01T00:00:00.000Z",
    localStorage,
    backgroundImage: null,
  };
}
