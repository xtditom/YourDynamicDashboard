# Source

This folder contains the application's core JavaScript and shared runtime services.

- `main.js` bootstraps the new-tab dashboard and initializes feature modules.
- `background.js` is the only background script. It notes that the browser has just updated an installed copy, and `updateNotice.js` keeps that until `modules/whatsNew.js` has shown it. A development copy is never told.
- `config.js` stores defaults, providers, shortcuts, and fixed application data.
- `state.js`, `storageKeys.js`, and `validators.js` manage validated local state and persisted data.
- `items.js` gives list items (shortcuts, tasks) stable ids and holds the small list operations.
- `widgetVisibility.js` says which cards Widget Control shows, and dims and disables the settings of the others.
- `appearance.js` names the stored keys that make up the theme and background.
- `fields.js` keeps an editor from redrawing, or saving a field, that the user has not finished with or never typed in.
- `recovery.js` keeps the originals of stored data that could not be used as it was, and offers them for download.
- `themeRecovery.js` ignores colour-picker values the user did not choose, and offers a way out of an all-black theme.
- `secondStorage.js` handles larger IndexedDB-backed data such as backgrounds.
- `wallpaperDim.js` decides how much a wallpaper is darkened behind the dashboard.
- `consent.js` holds which data categories the user allows (location, website icons, online suggestions). Ask `isAllowed()` before any request in one of them, and ask the user with `modules/consentPrompt.js`, straight from a click or key press.
- `controls.js` adds what CSS cannot to the shared controls: the segmented choice and the mouse-opened dropdown mark.
- `modalLayers.js` gives the newest open dialog the keyboard. A new dialog registers with it instead of handling Escape and Tab itself.
- `motion.js` follows the Reduce Motion choice and builds the stepped easing that timed animations use.
- `frames.js` draws what scripts move continuously from one timer, in shared frames. Register with it instead of running a `requestAnimationFrame` loop, and draw no more often than the eye needs.
- `theme-init.js`, `keywords.js`, and `utils.js` provide startup, search, and shared utility behavior.
- `policyNav.js` belongs to `privacy-policy.html`, not to the dashboard: it marks the section being read in the contents list, or on a narrow screen the one last chosen.
- `modules/` contains the individual dashboard features.

Keep persisted values behind the state and storage helpers so validation and migrations remain consistent.

Several new tab pages can be open at once. Change a list or map with `state.update(key, mutator)`, never by editing a copy read earlier and writing it back. Name items by id, not by position. Code that reacts to another tab's change (`meta.remote` in a subscriber) must not write.
