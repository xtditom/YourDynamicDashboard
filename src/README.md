# Source

This folder contains the application's core JavaScript and shared runtime services.

- `main.js` bootstraps the new-tab dashboard and initializes feature modules.
- `config.js` stores defaults, providers, shortcuts, and fixed application data.
- `state.js`, `storageKeys.js`, and `validators.js` manage validated local state and persisted data.
- `recovery.js` keeps the originals of stored data that could not be used as it was, and offers them for download.
- `themeRecovery.js` ignores colour-picker values the user did not choose, and offers a way out of an all-black theme.
- `secondStorage.js` handles larger IndexedDB-backed data such as backgrounds.
- `theme-init.js`, `keywords.js`, and `utils.js` provide startup, search, and shared utility behavior.
- `modules/` contains the individual dashboard features.

Keep persisted values behind the state and storage helpers so validation and migrations remain consistent.
