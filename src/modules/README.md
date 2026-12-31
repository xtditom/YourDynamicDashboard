# Feature Modules

This folder contains the feature-level ES modules used by the dashboard. Each module owns a focused area such as search, settings, weather, news, shortcuts, tasks, the command palette, or theme-related UI.

Modules are initialized by `src/main.js` and share application data through `src/state.js`. Keep DOM event handling near the feature it controls, reuse shared utilities, and avoid writing directly to persisted storage outside the state and storage helpers.

`listModal.js` is the dialog that manages a stored list of the user's own items; the full settings open it for custom quotes and world clocks.

`worldClocks.js` draws the world clocks under the date and searches cities for them; it has no timer of its own and is driven by `clock.js`.

`shortcutLayout.js` sizes the shortcut bar and reports the room it takes; `css/layout.css` keeps the dashboard out of it.

`whatsNew.js` shows the card that says YDD was updated, in one tab at a time, until it is closed.
