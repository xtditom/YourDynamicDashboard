import { isAllowed, isFirefox, onConsentChange } from "../consent.js";
import { state } from "../state.js";
import {
  createLetterIcon,
  getBundledIcon,
  getIconUrl,
  showCustomModal,
} from "../utils.js";
import { CONFIG } from "../config.js";
import {
  FALLBACK_ICON_PATH,
  isLocalAddress,
  isNavigableUrl,
  MIN_SHORTCUTS,
} from "../validators.js";
import { ShortcutLayout } from "./shortcutLayout.js";

export const UNSUPPORTED_LINK_NOTE = "Not supported: YDD cannot open this link.";

// Items come in one after another; from the 20th on they come together, so a
// long list takes no longer than 20.
const ENTRY_STEP_MS = 50;
const MAX_ENTRY_STEPS = 19;

const ICON_SIZE = 128;
const ICON_TARGET_LENGTH = 40 * 1024; // of the stored data URL
const WEBP_QUALITIES = [0.9, 0.8, 0.65, 0.5, 0.3];

// An uploaded icon as it is stored: 128px, the shorter of PNG and WebP, at a
// lower WebP quality if that is still large. A browser that cannot encode WebP
// answers with a PNG.
export function encodeShortcutIcon(image) {
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, ICON_SIZE, ICON_SIZE);
  let shortest = canvas.toDataURL("image/png");
  for (const quality of WEBP_QUALITIES) {
    const webp = canvas.toDataURL("image/webp", quality);
    if (!webp.startsWith("data:image/webp")) break;
    if (webp.length < shortest.length) shortest = webp;
    if (shortest.length <= ICON_TARGET_LENGTH) break;
  }
  return shortest;
}

// Google answers a host it has no icon for with a 16px globe, which loads like
// any other image. A real 16px icon is passed over too.
const PLACEHOLDER_SIZE = 16;

// Where a shortcut's icon may come from, best first; none means a letter. The
// stored `icon` address is never requested: it can name a local host.
// `browserIcon`, set for a visited site in Firefox, is the browser's own image
// of it: then nothing is requested, even when it is empty.
export function getShortcutIconSources({ url, customIcon, browserIcon }) {
  const own = customIcon ? [customIcon] : [];
  // Nothing is requested for an address YDD will not open.
  if (!isNavigableUrl(url)) return customIcon ? own : [FALLBACK_ICON_PATH];
  const bundled = getBundledIcon(url);
  if (bundled) return [...own, bundled];
  if (browserIcon !== undefined) {
    return browserIcon ? [...own, browserIcon] : own;
  }
  if (isLocalAddress(url) || !isAllowed("icons")) return own;
  return [...own, getIconUrl(url), new URL("/favicon.ico", url).href];
}

export function getShortcutIcon(shortcut) {
  return getShortcutIconSources(shortcut)[0] ?? FALLBACK_ICON_PATH;
}

// Puts the first source that works into `img`, or calls `showLetter`. A remote
// image stays out of sight until it has been accepted.
export function loadShortcutIcon(img, shortcut, showLetter) {
  const sources = getShortcutIconSources(shortcut);
  const google = getIconUrl(shortcut.url);
  let source;
  const next = () => {
    source = sources.shift();
    if (!source) {
      showLetter();
      return;
    }
    img.style.visibility = /^https?:/.test(source) ? "hidden" : "";
    img.src = source;
  };
  img.onload = () => {
    const placeholder = source === google &&
      img.naturalWidth <= PLACEHOLDER_SIZE &&
      img.naturalHeight <= PLACEHOLDER_SIZE;
    if (placeholder) next();
    else img.style.visibility = "";
  };
  img.onerror = next;
  img.referrerPolicy = "no-referrer";
  next();
}

// Browser capability detection
function isMicrosoftEdgeBrowser() {
  const userAgent = String(globalThis.navigator?.userAgent || "");
  return /(?:^|[\s;(])(?:Edg|EdgA|EdgiOS|Edge)\/\d/i.test(userAgent);
}

// Shortcut widget
export class Shortcuts {
  constructor() {
    this.container = document.getElementById("shortcuts-container");
    this.layout = this.container && new ShortcutLayout(this.container);
    this._renderId = 0;
    this._topSitesCache = null;
    this._topSitesCacheAt = 0;
    this._isEdgeBrowser = isMicrosoftEdgeBrowser();
    this.defaults = [
      { name: "YouTube", url: "https://www.youtube.com" },
      { name: "LinkedIn", url: "https://www.linkedin.com/" },
      { name: "Facebook", url: "https://www.facebook.com" },
      { name: "Reddit", url: "https://www.reddit.com" },
      { name: "Amazon", url: "https://www.amazon.com" },
    ];

    window.__shortcutsInstance = this;
    this.init();
  }

  // Shortcut initialization
  init() {
    const current = state.get("userShortcuts");

    if (
      this._isEdgeBrowser &&
      state.get("shortcutsDisplayMode") !== "shortcuts"
    ) {
      state.set("shortcutsDisplayMode", "shortcuts");
    }

    this.ensureMinimumShortcuts(current);

    this.render();

    state.subscribe((key, value, meta) => {
      if (key === "userShortcuts") {
        // The tab that changed the list has already seen to its minimum.
        if (!meta?.remote) this.ensureMinimumShortcuts();
        this.render();
      }
      if (key === "shortcutsDisplayMode") {
        this.render();
      }
      if (key === "shortcutsPosition" || key === "showShortcuts") {
        this.updateVisibility();
      }
      if (key === "linkTargets") this.updateLinkTargets();
    });

    // Website icons allowed or withdrawn, here or in another tab.
    onConsentChange((changed) => {
      if (changed.has("icons")) this.render();
    });

    this.updateVisibility();
  }

  ensureMinimumShortcuts(current = state.get("userShortcuts")) {
    const next = Array.isArray(current) ? [...current] : [];
    if (next.length >= MIN_SHORTCUTS) return true;
    const unusable = state.holdsUnusableValue("userShortcuts");

    // A stored list that cannot be read is not replaced until the user edits.
    if (unusable) {
      state.showWithoutSaving(
        "userShortcuts",
        state.normalizeValue("userShortcuts", this.addDefaults(next)),
      );
      return true;
    }
    return state.update("userShortcuts", (list = []) =>
      list.length >= MIN_SHORTCUTS ? undefined : this.addDefaults(list));
  }

  addDefaults(list) {
    const next = [...list];
    const existingUrls = new Set(next.map((shortcut) => shortcut.url));
    for (const shortcut of this.defaults) {
      if (next.length >= MIN_SHORTCUTS) break;
      if (existingUrls.has(shortcut.url)) continue;
      next.push({
        ...shortcut,
        icon: getIconUrl(shortcut.url),
      });
      existingUrls.add(shortcut.url);
    }
    return next;
  }

  _getExtensionApi() {
    if (this._isEdgeBrowser) return null;
    if (globalThis.browser?.permissions) return globalThis.browser;
    if (globalThis.chrome?.permissions) return globalThis.chrome;
    return null;
  }

  async _requestMostVisitedAccess() {
    const api = this._getExtensionApi();
    if (!api) return false;

    try {
      const permission = { permissions: ["topSites"] };
      if (api.permissions?.contains) {
        const alreadyGranted = await api.permissions.contains(permission);
        if (alreadyGranted) return true;
      }
      if (!api.permissions?.request) return Boolean(api.topSites?.get);
      return Boolean(await api.permissions.request(permission));
    } catch (error) {
      console.warn("Could not request topSites permission:", error);
      return false;
    }
  }

  // Display mode access
  async setDisplayMode(mode) {
    const validModes = ["shortcuts", "most-visited", "both"];
    if (!validModes.includes(mode)) return false;
    if (mode === "shortcuts") return state.set("shortcutsDisplayMode", mode);

    if (this._isEdgeBrowser) {
      await showCustomModal(
        "Microsoft Edge does not support the browser API required for Most Visited Sites. Your manual shortcuts will remain unchanged.",
      );
      return false;
    }

    const granted = await this._requestMostVisitedAccess();
    const api = this._getExtensionApi();
    if (!granted || !api?.topSites?.get) {
      await showCustomModal(
        "Most Visited Sites is unavailable because your browser might not support the required API or the permission was not granted. Your manual shortcuts will remain unchanged.",
      );
      return false;
    }

    return state.set("shortcutsDisplayMode", mode);
  }

  _getHostKey(url) {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) return "";
      return parsed.hostname.toLowerCase().replace(/^www\./, "");
    } catch (error) {
      return "";
    }
  }

  async _getTopSites() {
    const now = Date.now();
    if (this._topSitesCache && now - this._topSitesCacheAt < 60_000) {
      return this._topSitesCache;
    }

    const api = this._getExtensionApi();
    if (!api?.topSites?.get) return [];

    let normalized = [];
    try {
      // Firefox hands over the icons it already has, so none is asked for.
      const firefox = isFirefox();
      const sites = await (firefox
        ? api.topSites.get({ includeFavicon: true })
        : api.topSites.get());
      const seenHosts = new Set();
      normalized = (Array.isArray(sites) ? sites : [])
        .map((site) => {
          const hostKey = this._getHostKey(site?.url);
          if (!hostKey || seenHosts.has(hostKey)) return null;
          seenHosts.add(hostKey);
          let parsed;
          try {
            parsed = new URL(site.url);
          } catch (error) {
            return null;
          }
          return {
            name: String(site.title || parsed.hostname || "Website").trim(),
            url: site.url,
            icon: getIconUrl(site.url),
            source: "most-visited",
            hostKey,
            ...(firefox
              ? {
                browserIcon: String(site.favicon || "").startsWith("data:image/")
                  ? site.favicon
                  : "",
              }
              : {}),
          };
        })
        .filter(Boolean);
    } catch (error) {
      console.warn("Could not load top sites:", error);
    }
    this._topSitesCache = normalized;
    this._topSitesCacheAt = now;
    return normalized;
  }

  _getDisplayItems(shortcuts, topSites, mode) {
    const manualItems = shortcuts.map((shortcut) => ({
      ...shortcut,
      source: "shortcut",
      hostKey: this._getHostKey(shortcut.url),
    }));
    if (mode === "shortcuts") return manualItems;
    if (mode === "most-visited") return topSites.slice(0, 10);

    const manualHosts = new Set(
      manualItems.map((item) => item.hostKey).filter(Boolean),
    );
    const topLimit = Math.max(5, 10 - manualItems.length);
    const availableTopSites = topSites.filter(
      (site) => !manualHosts.has(site.hostKey),
    );
    return [...manualItems, ...availableTopSites.slice(0, topLimit)];
  }

  _linkTarget() {
    const targets = state.get("linkTargets") || CONFIG.defaults.linkTargets;
    return targets.shortcuts || "_blank";
  }

  // Only where the links open changes, so the bar is left as it is.
  updateLinkTargets() {
    const target = this._linkTarget();
    this.container?.querySelectorAll("a.shortcut-item").forEach((link) => {
      link.target = target;
    });
  }

  _renderItems(items, renderId) {
    if (!this.container) return;
    this.container.innerHTML = "";

    items.forEach((shortcut, index) => {
      const link = document.createElement("a");
      link.className = "shortcut-item";
      if (isNavigableUrl(shortcut.url)) {
        link.href = shortcut.url;
      } else {
        link.classList.add("is-unsupported");
        link.title = UNSUPPORTED_LINK_NOTE;
        link.setAttribute("aria-disabled", "true");
      }
      link.dataset.source = shortcut.source || "shortcut";
      link.target = this._linkTarget();
      link.style.transitionDelay =
        `${Math.min(index, MAX_ENTRY_STEPS) * ENTRY_STEP_MS}ms`;

      const iconDiv = document.createElement("div");
      iconDiv.className = "shortcut-icon";

      const img = document.createElement("img");
      img.className = "ydd-asset-image";
      img.alt = shortcut.name;
      loadShortcutIcon(img, shortcut, () => {
        img.style.display = "none";
        iconDiv.appendChild(
          createLetterIcon(shortcut.name, "shortcut-fallback-text"),
        );
      });

      const label = document.createElement("span");
      label.className = "shortcut-label";
      label.textContent = shortcut.name;

      iconDiv.appendChild(img);
      link.appendChild(iconDiv);
      link.appendChild(label);
      this.container.appendChild(link);
    });
    this.layout?.update();
  }

  // Shortcut rendering
  async render() {
    if (!this.container) return;
    const renderId = ++this._renderId;
    const shortcuts = state.get("userShortcuts") || [];
    const mode = state.get("shortcutsDisplayMode") || "shortcuts";
    const topSites = mode === "shortcuts" ? [] : await this._getTopSites();
    if (renderId !== this._renderId) return;
    this._renderItems(
      this._getDisplayItems(shortcuts, topSites, mode),
      renderId,
    );
  }

  // Shortcut visibility
  updateVisibility() {
    if (!this.container) return;

    let position = state.get("shortcutsPosition");
    if (!position) {
      const showLegacy = state.get("showShortcuts");
      if (showLegacy === false) {
        position = "hide";
        state.set("shortcutsPosition", "hide");
      } else {
        position = "bottom";
        state.set("shortcutsPosition", "bottom");
      }
    }

    document.body.classList.remove(
      "shortcuts-at-top",
      "shortcuts-at-bottom",
      "shortcuts-at-left",
      "shortcuts-at-right",
    );
    this.container.classList.remove(
      "position-top",
      "position-bottom",
      "position-left",
      "position-right",
    );

    if (position === "hide") {
      this.container.classList.add("hidden");
    } else {
      this.container.classList.remove("hidden");
      if (position === "top") {
        this.container.classList.add("position-top");
        document.body.classList.add("shortcuts-at-top");
      } else if (position === "left") {
        this.container.classList.add("position-left");
        document.body.classList.add("shortcuts-at-left");
      } else if (position === "right") {
        this.container.classList.add("position-right");
        document.body.classList.add("shortcuts-at-right");
      } else {
        this.container.classList.add("position-bottom");
        document.body.classList.add("shortcuts-at-bottom");
      }
    }
    this.layout?.update();
  }
}
// [src/modules/shortcuts.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
