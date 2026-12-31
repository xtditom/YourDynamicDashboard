// Stored data holding every kind of value that loading must not destroy: more
// than 20 shortcuts, non-web links, an unreadable value, values a newer version
// wrote, and values that fail validation.

import { shortcuts27 } from "./v2.2.0.js";
import { CUSTOM_LIGHT_COLORS, v300Storage } from "./v3.0.0.js";

export const UNREADABLE_TODOS = '[{"id":1,"text":"Half written';

export function troubledStorage() {
  const storage = v300Storage({
    userShortcuts: shortcuts27(),
    userSavedThemes: [
      { id: "theme-1", name: "Paper", colors: { ...CUSTOM_LIGHT_COLORS } },
      { id: "theme-2", name: "Half done", colors: { "--bg-primary": "#fff" } },
    ],
    "custom---bg-primary": "parchment",
    newsPosition: "sideways",
  });
  storage.todos = UNREADABLE_TODOS;
  storage["ydd_state_version:userName"] = "2";
  return storage;
}
// [tests/fixtures/troubled.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
