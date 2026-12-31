# YourDynamicDashboard - Release Notes

All notable changes to this project will be documented in this file.

---

## [3.1.0] - Release date pending (NEW YEAR UPDATE)

The **New Year Update** adds world clocks, your own quotes and room for many
more shortcuts. It asks before sending anything for weather, website icons or
suggestions, works your computer less, and fixes a long list of problems.

### ⚠️ Before You Update

- **Make a backup first:** In Full Settings, open **Extras**, then **Backup & Restore**.
- **Some features ask again:** After updating, a card lists the ones you were using. Until you allow them, the forecast is not updated, your own links show letters and search suggestions stay local. Your settings are kept.
- **Default search:** If you never picked a search engine, searches now go to your browser's default engine instead of Google. An engine you picked is kept.
- **Manual (Developer Mode) installs:** Put the new files in the same folder, then press **Reload** on your browser's extensions page. A different folder starts empty, so you would need to restore your backup there.

**Going back to 3.0.0 can lose data:**

- Opening 3.0.0 over your 3.1.0 data **permanently deletes every shortcut after the 20th**.
- A 3.1.0 backup restored in 3.0.0 brings back only the first 20 web shortcuts, without your custom quotes, world clocks, hidden seconds or a saved wallpaper that was not on screen.
- Restoring an older backup in 3.1.0 **removes your custom quotes and world clocks** and returns the other new settings to their defaults.
- 3.0.0 switches a **Brave** search choice to Perplexity and an **Ecosia** choice to Google.
- A saved wallpaper that is not on screen stays stored under 3.0.0, and **3.0.0's Reset does not delete it**. To delete it, use **Delete** or **Reset All** in 3.1.0 before going back.

### ✨ New Features

- **World Clocks:** Show up to 4 cities under the date. Finding a city needs the internet; the times then work offline and follow summer time.
- **Custom Quotes:** Show the built-in quotes, your own, or both. Keep up to 100 quotes of 150 characters, each with an optional author.
- **Browser Default Search:** The search box can use your browser's own default engine.
- **Brave and Ecosia:** Two more search engines, with the shortcuts `!br` and `!eco`. If 3.0.0 moved your Brave choice to Perplexity, pick Brave again.
- **More Room:** Up to 60 shortcuts (was 20) and 5 pinned tasks (was 3).
- **Hide Seconds:** Hide them on the digital or analog clock.
- **Your Wallpaper Is Kept:** **New wallpaper** and themes no longer delete the image you uploaded. **Use my wallpaper** brings it back, **Delete** removes it, and backups include it.
- **What's New Notice:** After an update, a small card names the new version and links to these notes. It stays until you close it and contacts nothing unless you open the link. Developer Mode installs do not show it.

### 🚀 Improvements

- **Easier to Read:** Clearer text on wallpapers, gradients and light themes, with a new **Dim** setting for wallpapers.
- **Small and Zoomed Windows:** Content scrolls instead of being cut off, and the news feed no longer covers cards or shortcuts.
- **New Controls:** Switches, buttons, dropdowns and fields now share one look everywhere.
- **Keyboard Use:** An open dialog keeps the keyboard: Tab stays inside it and Escape closes only the top one. To-Do works from the keyboard too.
- **To-Do:** Click a task or its checkbox to complete it, and use the new pencil button to edit it.
- **Reduce Motion:** Replaces "Disable Animations/Transitions" and also follows your system's reduced motion setting.
- **Several Tabs:** Changes made in one tab appear in the others, and an older tab no longer overwrites newer changes.
- **Weather Offline:** The last forecast stays on screen, with its age, for up to 24 hours.
- **Website Icons:** When Google has no icon for a public site, YDD tries the site's own, then shows a letter.
- **Welcome Tasks:** New users get six short tasks that can be skipped. Existing task lists are kept.

### ⚡ Performance

- An open new tab redraws its animations much less often, so it asks less of your processor and graphics card.
- A tab in the background draws nothing.
- Settings, keyboard shortcuts and the command palette no longer wait for the weather or the background.
- Newly uploaded shortcut icons take less storage.

### 🔒 Privacy

- **You are asked first:** Weather and city search, website icons and online suggestions send nothing until you allow each one. You can turn them off again under **Privacy**, on the **Extras** tab. Backups never carry these choices.
- **Less is sent:** Your location is rounded to about 1 km, built-in shortcuts have their own icons, and Chrome and Edge load images, icons and fonts without cookies.
- **Local addresses:** No icons are requested for IP addresses, `localhost`, single-word names or names such as `.local` and `.lan`. Upload your own icon, or a letter is shown.
- **Website icons:** If Google has no icon for a public shortcut, your browser asks that website for its `/favicon.ico`.
- **Voice Search** tells you once where your audio goes.
- **New permission:** Search, used only for Browser Default.
- The privacy policy covers all of this, on a redesigned page.

### 🔧 Fixes

- Shortcuts and settings that YDD cannot use are no longer deleted. They are kept, and you can download them under **Backup & Restore**.
- A failed restore leaves your data as it was, and a theme is no longer half saved when storage is full.
- Firefox: restoring a closed tab no longer turns the theme black ([#27](https://github.com/xtditom/YourDynamicDashboard/issues/27)). If your theme is already all black, YDD offers to switch to the default.
- Fixed clipped layouts and weather text running out of its card ([#23](https://github.com/xtditom/YourDynamicDashboard/issues/23)).
- Turning off To-Do now hides the pinned card ([#21](https://github.com/xtditom/YourDynamicDashboard/issues/21)).
- Escape in a dialog no longer closes Full Settings underneath it.
- With Google AI Search on, **Open** now goes to Google AI Mode, where Google offers it. The **Open** button also comes back after switching with a shortcut such as `!g`.
- Voice search messages are no longer typed over, and **Try again** now tries again.
- A scheduled wallpaper change no longer overrides a newer choice of yours, and a saved random wallpaper appears as soon as a tab opens.
- Turning animations back on no longer replays the page, and the welcome message is no longer invisible with them off.
- A site opened from YDD can no longer send your dashboard tab to another address.

### 👀 Things That Look Different

- "Custom BG", "Random BG" and "New BG" are now **Wallpaper**, **Random Wallpaper** and **New wallpaper**.
- "Analog Clock" is now **Clock Style**, and some on/off switches are now two named choices.
- The NEW and UPDATED badges are gone.
- A shortcut without an icon shows a letter instead of a grey globe. Local shortcuts, custom apps, AI tools, social links and search engines no longer get an automatic icon.
- The separate reset arrows for keyboard shortcuts and link directions are gone. **Reset Keyboard Shortcuts** still restores all shortcuts.

Thanks to [@jamesx0416](https://github.com/jamesx0416) for contributions to tab synchronization, layout and To-Do fixes.

---

## [3.0.0] - 2026-09-01 (THE BIGGEST UPDATE EVER)

YourDynamicDashboard 3.0.0 turns the new-tab dashboard into a faster,
more capable command center while keeping customization and privacy controls
at the center of the experience.

### ✨ New Features

- **Command Palette:** Press `Ctrl+K` or `Cmd+K` to open a keyboard-driven action panel for dashboard controls, settings, tools, themes, and search.
- **Bang Search Shortcuts:** Route searches instantly with shortcuts such as `!g`, `!yt`, `!sp`, and `/w` across supported engines and platforms.
- **Separated Settings:** Use Mini Settings for common controls and Full Settings for the complete configuration experience.
- **Expanded Search:** Added Perplexity Search, Google AI Search, optional online suggestions, and support for user-defined search engines.
- **Custom Integrations:** Add custom AI tools, social links, search engines, and apps to the dashboard and Command Palette.
- **News Feeds:** Added an optional News widget with selectable publishers, news categories, refresh intervals, card counts, headline controls, and direct RSS/RDF or publisher API retrieval.
- **Theme Generator:** Generate custom themes with advanced color controls and gradient support; also added the Lavender Mist and Dawn Bloom presets.
- **Enhanced Backup & Restore:** Backups now include the active background data alongside the rest of the local dashboard configuration.
- **Optional Most-Visited Shortcuts:** Use the browser’s most-visited sites as shortcut entries when the optional browser permission is granted.

### 🚀 Improvements

- **Performance:** Reduced unnecessary CPU and memory work, improved startup behavior, and moved active/random background handling into serialized IndexedDB storage for faster, safer loading.
- **Theme System:** Expanded the dark-mode theme flow, improved gradient and custom-background contrast, and refined theme-dependent control states.
- **Location Selection:** Manual location search now provides matching city choices to make weather setup clearer and more accurate.
- **Settings & Navigation:** Added more controls to the popup settings, improved Tab-key navigation and focus behavior, and introduced clearer contextual guidance messages.
- **Dashboard Experience:** Refined Zen Mode feedback, greeting presentation, modal in/out animations, and NEW/UPDATED feature badges.
- **Integrated Services:** Added Mistral and TikTok, expanded the Google Apps collection, and refreshed service icon presentation.
- **Motion Controls:** Added an option to disable animations and transitions for a calmer or more accessible interface.

### 🔧 Fixes

- **Shortcut Handling:** Corrected modifier-key event handling so configurable shortcuts do not interfere with browser commands, while `Ctrl+K`/`Cmd+K` remains dedicated to the Command Palette.
- **Theme Readability:** Resolved color conflicts that could make controls or text difficult to read across dark, light, gradient, and custom-background states.
- **Background and Reset Cleanup:** Improved background state cleanup and ensured Reset All also clears the online suggestion cache.
- **Backup Import Hardening:** Strengthened validation for imported background URLs, theme values, icon fields, and other stored values before applying them; invalid imports are rejected without silently accepting unsafe local state.

---

## [2.2.0] - 2026-03-08 (PERFORMANCE & SCALING UPDATE)

The **Performance & Scaling Update** is here. We rebuilt the mobile-responsive engine, integrated a proper database for heavy storage, and introduced a highly requested, privacy-focused Search History system.

### ✨ New Features

* **Local Search History:** Implemented a powerful, native-feeling search history system with real-time filtering, and customizable auto-delete timeframes. 100% locally stored for absolute privacy.
* **Custom Shortcut Icons:** You can now upload and set your own custom image icons for individual web shortcuts via the settings.
* **Background Blur Control:** Added a dedicated setting to adjust the blur intensity of custom background images, allowing for perfect text and widget readability.
* **UI Visibility Toggles:** You can now hide the main Greeting and the Editable Text elements directly from the settings menu. Both features can also be mapped to custom keyboard shortcuts for instant toggling.

### 🚀 Improvements

* **IndexedDB Integration:** Upgraded the backend storage architecture. High-resolution custom background images are now safely routed to IndexedDB, permanently preventing `localStorage` quota crashes.
* **Mobile Scaling Engine:** Ripped out the old fixed-width constraints and implemented a master CSS fluid-scaling system. The dashboard now adapts in a better way for extreme mobile and small-screen environments without overlapping.
* **Layout Flexibility:** Added a new setting to dock the Shortcuts bar to either the Top or Bottom of the screen.
* **Widget Control Expansion:** Expanded the widget visibility settings with more granular combinations (e.g., Search Only, Search & Quote, Weather & Quote, etc).
* **Gradient UI Refinement:** Recalculated transparency and blur logic to provide more visual clarity and text contrast when using gradient themes.

### 🔧 Fixes

* **FOUC Eradicated:** Solved the "Flash Of Unstyled Content" (FOUC) bug. The dashboard now pre-loads styling correctly, eliminating the jarring visual jump on startup (Still may show for 0.01s in some cases).
* **Advanced Colors Logic:** Fixed the UI state logic that was allowing the Advanced Colors editor to improperly conflict with Gradient and BG active modes.
* **Animation & Stability Polish:** Cleaned up overlapping transition delays, removed conflicting CSS constraints, and squashed minor layout bugs across various popups and modals.

---

## [2.1.0] - 2026-02-24 (**MASSIVE UPDATE**)

The **Polish, Privacy & Productivity Update** is here! We rebuilt the UI interactions, squashed critical storage bugs, and added massive customization features to give you total control over your dashboard.

### ✨ New Features

* 📌 **Advanced To-Do List:** Upgraded the task manager with a new Pinning feature to keep high-priority items at the Dashboard.
* 🖱️ **Drag & Drop Engine:** Fully interactive reordering enabled for To-Do tasks, AI Tools, Socials, and Google Apps.
* 🎲 **Random Backgrounds:** Fetch random wallpapers automatically, featuring a new 'Freeze' option to lock in ones you like.
* 👋 **Interactive Onboarding:** Built a reactive Welcome Task system to guide new users through features.
* 🌟 **Glow Control:** Added a dedicated Glow Effect toggle in the Appearance settings.
* 🌡️ **Weather Expansion:** The weather widget now displays daily minimum and maximum temperatures.
* 🔗 **Link Direction:** Added a new setting to control exactly how and where your Shortcuts, AI, Google Apps, etc., open.
* 🎨 **Toxic Palettes:** Added new 'Radioactive' and 'Phosphor' color schemes to the Theme Presets.

### 🚀 Improvements

* **Privacy First:** Hardened the extension's architecture for an even stricter **Privacy-Focused Experience**.
* **Custom Modals:** Completely ripped out ugly native JavaScript alert boxes and replaced them with sleek, theme-matched Custom Modals.
* **SVG Overhaul:** Replaced outdated graphics with crisp, new SVG icons across the UI.
* **Fluid Animations:** Added a new suite of animations to make dashboard interactions feel significantly smoother.
* **Gradient Clarity:** Recalculated Gradient Themes to provide much higher visual clarity and text contrast.
* **Shortcut Expansion:** Added new keyboard shortcuts and improved the responsiveness of the existing hotkeys.
* **Platform Refresh:** Updated the default lineup of AI Tools and Social Media platforms to reflect current trends.
* **Date Formatting:** Upgraded the Day-Date widget to display the full month name for better readability.
* **Core Logic:** Restructured backend execution logic to deliver the **Ultimate User Experience**.

### 🔧 Fixes

* Solved the `localStorage` crash caused by massive Custom Backgrounds by implementing an auto-compression engine.
* Fixed the Voice Search silent failure issue by adding graceful error handling for privacy browsers (like Brave).
* Fixed icon visibility issues for Grok, ChatGPT, X (Twitter), and NotebookLM when used against dark backgrounds.
* Executed a massive sweep of minor UI misalignments and UX friction points.

---

## [2.0.2] - 2026-02-13

This version fixes some common issues.

### 🔧 Fixes

- updated for 2026.
- removed unnecessary files that takes unnecessary storage.
- common bug fixes.

---

## [2.0.1] - 2026-01-16

This version fixes a little bug or issue.

### 🔧 Fixes

- removed unnecessary permission "storage".

---

## [2.0.0] - 2025-12-07 (**MAJOR UPDATE**)

**The Productivity Update** is here! This major release transforms YourDynamicDashboard into a powerful, privacy-first command center with voice controls, instant weather, and deep personalization.

### ✨ New Features

* **🎙️ Voice Search:** Hands-free browsing! Click the microphone icon or press `V` to search using your voice.
* **🧘 Zen Mode:** Overwhelmed? Press `Z` to instantly hide all widgets and focus purely on the clock and wallpaper.
* **☁️ Instant Weather:** No API keys required! We switched to Open-Meteo for privacy-friendly, zero-setup local weather.
* **⌨️ God Mode (Shortcuts):** Navigate without a mouse. Use keys `1-9` for apps, `T` for To-Do, `S` for Settings, and more.
* **🎨 Auto Theme Shuffle:** Automatically cycles through fresh color palettes and gradients on every new tab.
* **👋 Personal Greeting:** Double-click the "Good Morning" text to set your custom nickname.
* **❝ Daily Quotes:** A new motivational quote greets you every time you open a tab.
* **💾 Save Presets:** Created the perfect color combo? Save it as a custom preset.
* **📅 Date & Day:** Added a toggleable display for the current date and day below the clock.

### 🚀 Improvements

* **Smart Search:** Direct "Open" buttons for platforms like YouTube to visit sites without searching.
* **Gradient Themes:** Added a collection of stunning, animated gradient backgrounds.
* **Info Button:** Added a quick-access info button in settings for tips and help.
* **UI/UX Polish:** Significant improvements to animations, button states, and overall smoothness.

### 🔧 Fixes

* **Google Apps Icons:** Fixed sizing inconsistencies where some icons appeared too large or small.
* **Duplicate Contacts:** Resolved a bug where "Google Contacts" appeared twice in the apps menu.
* **Greeting Position:** Corrected the alignment of the greeting text to prevent overlapping.
* **Dark Mode Logic:** Fixed issues where Dark Mode would desync with custom themes.
* **General Stability:** Addressed various reported bugs and performance issues.

---

## [1.1.0] - 2025-08-21

This new version 1.1.0 comes with two new features.

### ✨ New Features

- Added Theme Presets with Colorful Gradient Theme Presets for easy theme choosing.
- Added Social Media along with AI Tools with custom option to select them.

### 🔧 Fixes

- General UI fixes with some minor adjustments.

---

## [1.0.1] - 2025-08-02

This version fixes some issues with new features.

### ✨ New Features

- Added a button in the setting to check for updates.
- Added **Privacy Policy**.

### 🔧 Fixes

- Search result will show in the same tab instead of a new tab (same goes for shortcut open)

---

## [1.0.0] - 2025-08-01

This is the first official stable release of YourDynamicDashboard!

### ✨ New Features

- Dual Clock Modes: Analog and Digital clocks with glow effects.
- Live Weather Widget with geolocation support.
- Fully customizable search with engine and platform switching.
- To-Do List, AI Tools, and Google Apps quick-access panels.
- Personalized shortcuts bar with full add/edit/delete functionality.
- Deep Theming: Dark/Light modes and advanced color pickers for full customization.
- Custom background wallpaper support.
- Settings Backup, Restore, and Reset functionality.

### 🎨 Improvements

- Clean, modern user interface with dynamic effects and animations.
- Optimized for a smooth and responsive user experience.
- Added a one-time welcome popup for new users.
- Included a detailed guide on acquiring a free weather API key.

---

## Development & Beta History

The following notes are from the pre-release development cycle.

### [0.7.0] - _Unreleased_

- **fix:** Addressed overall visual and functional issues and glitches.
- **fix:** Resolved almost all leftover bugs for stability.

### [0.6.0] - _Unreleased_

- **feat:** Added search engines and platforms with a Weather API key input system.
- **fix:** Corrected bugs and some critical errors.

### [0.5.0] - _Unreleased_

- **feat:** Added backup/restore and shortcuts editing features in the settings panel.
- **fix:** Improved overall visual experience with compact and comfort views.
- **docs:** Created all necessary documentation and project files.

### [0.4.0] - _Unreleased_

- **feat:** Added dark/light modes with an Advanced Colors feature.
- **feat:** Implemented a fully functional weather widget and analog clock.
- **fix:** Refined dynamic animations and effects.

### [0.3.0] - _Unreleased_

- **feat:** Implemented the settings panel with basic options.
- **fix:** Corrected display issues with the digital clock on different screen sizes.
- **fix:** Stabilized the extension by fixing critical code errors.

### [0.2.0] - _Unreleased_

- **feat:** Added AI Tools, To-Do-List, and Google Apps panels.
- **feat:** Developed the advanced color picker system for theming.

### [0.1.0] - _Unreleased_

- **chore:** Initial project setup.
- **feat:** Core implementation of the digital clock, greeting text, basic search bar, and a non-functional weather widget placeholder.
