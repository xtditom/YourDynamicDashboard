import { state } from "../state.js";
import { modalShortcuts } from "../modalLayers.js";
import { COMMAND_PALETTE_SHORTCUT_USE_LIMIT } from "../config.js";
import { isNavigableUrl } from "../validators.js";

// Keyboard manager
export class KeyboardManager {
  constructor() {
    this.init();
  }

  init() {
    document.addEventListener("keydown", (e) => this.handleKey(e));
  }

  // Shortcut dispatch
  handleKey(e) {
    if (e.repeat) return;

    const key = e.key.toLowerCase();
    // With a dialog open, only the shortcuts it names still work.
    const allowed = modalShortcuts();

    if ((e.ctrlKey || e.metaKey) && key === "k") {
      e.preventDefault();
      if (allowed && !allowed.includes("palette")) return;
      if (window.YD_CommandPalette) {
        if (window.YD_CommandPalette.isOpen) {
          window.YD_CommandPalette.close();
        } else {
          window.YD_CommandPalette.open();
          this.recordCommandPaletteShortcutUse();
        }
      }
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.target.isContentEditable) {
      if (e.key === "Escape") {
        // Escape leaves a text field first. A switch or a slider has nothing
        // to leave, so there it closes the popup.
        const control = tag === "INPUT" &&
          ["checkbox", "radio", "range", "color", "button"].includes(
            e.target.type,
          );
        if (control) this.closeAllPopups();
        else e.target.blur();
      }
      return;
    }
    // A dropdown takes letters to pick an option, so they are not shortcuts.
    if (tag === "SELECT") {
      if (e.key === "Escape") this.closeAllPopups();
      return;
    }

    const map = state.get("keyMap");

    const isEnabled = (action) =>
      map && map[action] && map[action].enabled && map[action].key === key;

    const isActionEnabled = (action) =>
      map && map[action] ? map[action].enabled : true;

    if (allowed && !allowed.some(isEnabled)) return;

    if (state.get("zenMode") && key === "z") {
      if (isActionEnabled("zen")) {
        e.preventDefault();
        state.set("zenMode", false);
      }
      return;
    }

    if (isEnabled("search")) {
      e.preventDefault();
      this.focusSearchInput();
      return;
    } else if (isEnabled("todo")) this.clickButton("todo-toggle-button");
    else if (isEnabled("ai")) this.clickButton("ai-tools-toggle-button");
    else if (isEnabled("apps")) this.clickButton("apps-toggle-button");
    else if (isEnabled("settings")) {
      if (this.openFullSettings()) this.recordSettingsShortcutUse("settings");
    } else if (isEnabled("miniSettings")) {
      if (this.openMiniSettings()) {
        this.recordSettingsShortcutUse("miniSettings");
      }
    } else if (isEnabled("clock")) {
      const current = state.get("clockType");
      state.set("clockType", current === "analog" ? "digital" : "analog");
    } else if (isEnabled("date")) {
      const current = state.get("showDate");
      state.set("showDate", !current);
    } else if (isEnabled("autoTheme")) {
      if (document.body.classList.contains("has-custom-bg")) return;
      const current = state.get("autoTheme");
      state.set("autoTheme", !current);
    } else if (isEnabled("tempDisplay")) {
      const current = state.get("tempDisplayMode");
      state.set("tempDisplayMode", !current);
    } else if (isEnabled("hideGreetings")) {
      const current = state.get("hideGreetings");
      state.set("hideGreetings", !current);
    } else if (isEnabled("showEditableText")) {
      const current = state.get("showEditableText");
      state.set("showEditableText", !current);
    } else if (key === "z") {
      if (isActionEnabled("zen")) state.set("zenMode", true);
    } else if (key === "v") {
      if (isActionEnabled("voice")) {
        this.clickButton("voice-search-btn");
      }
    } else if (e.key === "Escape") this.closeAllPopups();
    else if (key >= "1" && key <= "9") {
      if (isActionEnabled("numKeys")) {
        this.launchShortcut(parseInt(key) - 1);
      }
    }
  }

  // Usage tracking
  recordCommandPaletteShortcutUse() {
    const current = Math.max(
      0,
      Number(state.get("commandPaletteShortcutUseCount")) || 0,
    );
    if (current >= COMMAND_PALETTE_SHORTCUT_USE_LIMIT) return;
    state.set(
      "commandPaletteShortcutUseCount",
      Math.min(current + 1, COMMAND_PALETTE_SHORTCUT_USE_LIMIT),
    );
  }

  focusSearchInput() {
    const input = window.YD_Search?.els?.input ||
      document.getElementById("search-input");
    if (!input || input.disabled) return false;
    input.focus({ preventScroll: true });
    return true;
  }

  clickButton(id) {
    if (
      state.get("zenMode") &&
      [
        "todo-toggle-button",
        "ai-tools-toggle-button",
        "apps-toggle-button",
        "settings-toggle-button",
      ].includes(id)
    ) {
      return;
    }
    const btn = document.getElementById(id);
    const style = btn ? window.getComputedStyle(btn) : null;
    if (
      btn &&
      !btn.disabled &&
      !btn.hidden &&
      !btn.classList.contains("hidden") &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    ) {
      btn.click();
      btn.classList.add("active-press");
      setTimeout(() => btn.classList.remove("active-press"), 200);
    }
  }

  recordSettingsShortcutUse(action) {
    const key = action === "miniSettings"
      ? "miniSettingsShortcutUseCount"
      : "settingsShortcutUseCount";
    if ((Number(state.get(key)) || 0) < 1) state.set(key, 1);
  }

  // Shortcut actions
  launchShortcut(index) {
    if (state.get("zenMode")) return;
    const shortcuts = state.get("userShortcuts");
    if (isNavigableUrl(shortcuts?.[index]?.url)) {
      const targets = state.get("linkTargets") || {};
      window.open(shortcuts[index].url, targets.shortcuts || "_blank");
    }
  }

  openFullSettings() {
    const fullModal = window.__fullSettingsModalInstance;
    if (fullModal?.isOpen) {
      fullModal.close();
      return true;
    }
    if (!fullModal) return false;
    fullModal.open();
    return true;
  }

  openMiniSettings() {
    if (state.get("zenMode")) return false;
    const fullModal = window.__fullSettingsModalInstance;
    const miniPopup = document.getElementById("settings-popup");
    const miniButton = document.getElementById("settings-toggle-button");
    if (miniPopup?.classList.contains("visible")) {
      miniPopup.classList.remove("visible");
      miniPopup.setAttribute("aria-hidden", "true");
      miniButton?.setAttribute("aria-expanded", "false");
      state.set("lastSettingsView", "mini");
      return true;
    }
    if (fullModal?.isOpen) fullModal.close();
    if (!miniPopup) return false;
    miniPopup.classList.add("visible");
    miniPopup.setAttribute("aria-hidden", "false");
    miniButton?.setAttribute("aria-expanded", "true");
    state.set("lastSettingsView", "mini");
    window.__settingsManagerInstance?.handleMiniSettingsOpened?.();
    return true;
  }

  // Popup cleanup
  closeAllPopups() {
    const popups = document.querySelectorAll(".popup-container.visible");
    const focused = document.activeElement;
    // Focus inside a closing popup goes back to the button that opens it.
    let returnTo = null;
    popups.forEach((p) => {
      const button = document.querySelector(`[aria-controls="${p.id}"]`);
      if (button && (button === focused || p.contains(focused))) {
        returnTo = button;
      }
      p.classList.remove("visible");
      p.setAttribute("aria-hidden", "true");
      button?.setAttribute("aria-expanded", "false");
    });

    const openBtns = document.querySelectorAll(".corner-button.is-open");
    openBtns.forEach((b) => b.classList.remove("is-open"));

    const searchDrop = document.getElementById("search-dropdown");
    if (searchDrop) searchDrop.classList.add("hidden");

    window.__settingsManagerInstance?.closeInfoModal?.();

    if (returnTo) returnTo.focus();
    else document.activeElement?.blur();
  }
}
// [src/modules/keyboard.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
