// Theme preload bootstrap
try {
  var preloadObjectUrl = null;
  var preloadBackgroundEnabled = true;
  var releasePreloadObjectUrl = function () {
    if (preloadObjectUrl) {
      URL.revokeObjectURL(preloadObjectUrl);
      preloadObjectUrl = null;
      window.__yddPreloadBackgroundUrl = null;
    }
  };
  var cancelPreloadBackground = function () {
    preloadBackgroundEnabled = false;
    releasePreloadObjectUrl();
  };
  window.addEventListener("pagehide", cancelPreloadBackground, { once: true });
  window.__releaseYddPreloadBackground = cancelPreloadBackground;
  if (localStorage.getItem("zenMode") === "true") {
    document.documentElement.classList.add("zen-mode-preload");
  }
  // Reduced motion from the first paint; src/motion.js follows it from there.
  if (
    localStorage.getItem("disableAnimations") === "true" ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    document.documentElement.classList.add("disable-animations");
  }

  // Stored color readers
  var isSafeThemeColor = function (value) {
    var color = typeof value === "string" ? value.trim() : "";
    var number = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?";
    var alpha = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?";
    var hue = "[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:deg|grad|rad|turn)?";
    return (
      color.length > 0 &&
      color.length <= 128 &&
      (color === "transparent" ||
        /^#[\da-f]{3,4}$/i.test(color) ||
        /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ||
        new RegExp(
          "^rgba?\\(\\s*" +
            number +
            "\\s*,\\s*" +
            number +
            "\\s*,\\s*" +
            number +
            "(?:\\s*,\\s*" +
            alpha +
            ")?\\s*\\)$",
          "i",
        ).test(color) ||
        new RegExp(
          "^hsla?\\(\\s*" +
            hue +
            "\\s*,\\s*" +
            number +
            "\\s*,\\s*" +
            number +
            "(?:\\s*,\\s*" +
            alpha +
            ")?\\s*\\)$",
          "i",
        ).test(color))
    );
  };

  var readStoredColor = function (value) {
    if (!value || value === "null" || value === '"null"') return null;
    var parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
    }
    var color = typeof parsed === "string" ? parsed.trim() : "";
    return isSafeThemeColor(color) ? color : null;
  };

  // The page color of each built-in theme, [light, dark], as
  // modules/settings.js applies it. tests/theme-init.test.js compares them.
  var THEME_COLORS = {
    "default-light": ["#c3c3c3", "#0a0a0a"],
    "default-dark": ["#c3c3c3", "#0a0a0a"],
    "theme-1": ["#f4f4f4", "#000000"],
    "theme-2": ["#c9d378", "#000000"],
    "theme-3": ["#bebebe", "#1c2635"],
    "theme-4": ["#90c69e", "#14291d"],
    "theme-5": ["#ffa9d2ff", "#321727"],
    "theme-6": ["#b8eaea", "#0A043C"],
    "theme-7": ["#d9e2c5", "#0f0f15"],
    "theme-8": ["#ded6ff", "#211d3b"],
  };
  // The first color of each built-in gradient.
  var GRADIENT_COLORS = {
    "electric-sky": "#1580FD",
    "cotton-candy": "#eb76beff",
    "glacier": "#20e3b2",
    "bio-lime": "#42bd00ff",
    "dawn-bloom": "#ffd6a5",
    "grey": "#c9c9c9",
    "royal": "#9500ebff",
    "deep-space": "#302b63",
    "ember": "#480048",
    "forest": "#295038",
  };

  var readStoredId = function (key, fallback) {
    return (localStorage.getItem(key) || fallback).replace(/^"|"$/g, "");
  };
  // The background of a saved theme preset, or null if there is none by that id.
  var readPresetColor = function (id) {
    try {
      var presets = JSON.parse(localStorage.getItem("userSavedThemes")) || [];
      var preset = presets.find(function (item) {
        return item && item.id === id;
      });
      return preset ? readStoredColor(preset.colors["--bg-primary"]) : null;
    } catch (error) {
      return null;
    }
  };

  var dm = localStorage.getItem("darkMode");
  var gm = localStorage.getItem("gradientModeActive");
  var thId = readStoredId("normalThemeId", "default-dark");
  var pageColor;

  if (gm === "true") {
    var gradientId = readStoredId("gradientThemeId", "");
    if (!GRADIENT_COLORS.hasOwnProperty(gradientId)) {
      gradientId = "electric-sky";
    }
    document.documentElement.classList.add("gradient-mode-active");
    document.documentElement.setAttribute(
      "data-theme-id",
      "gradient-" + gradientId,
    );
    // Colors changed by the user count only for the gradient they were set on.
    var changed = readStoredId("gradientColorThemeId", "") === gradientId &&
      readStoredColor(localStorage.getItem("gradientColor2")) &&
      readStoredColor(localStorage.getItem("gradientColor1"));
    pageColor = changed || GRADIENT_COLORS[gradientId];
  } else {
    var dark = dm !== "false";
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme-id", thId);
    pageColor = THEME_COLORS.hasOwnProperty(thId)
      ? THEME_COLORS[thId][dark ? 1 : 0]
      // A saved preset or the user's own colors.
      : readPresetColor(thId) ||
        readStoredColor(localStorage.getItem("custom---bg-primary")) ||
        "#0a0a0a";
    document.documentElement.style.setProperty("--bg-primary", pageColor);
  }
  // Painted by css/layout.css on the body until the settings are applied.
  document.documentElement.style.setProperty("--ydd-prepaint-bg", pageColor);
  document.documentElement.style.backgroundColor = pageColor;

  // Background state
  var bgMode = localStorage.getItem("randomBgMode");
  var bg = localStorage.getItem("backgroundImage");
  var savedBg = localStorage.getItem("savedBgUrl");
  var randomBgSchedule = localStorage.getItem("randomBgSchedule");
  var randomBgCurrentPreview = localStorage.getItem("randomBgCurrentPreview");
  var randomBgNextPreview = localStorage.getItem("randomBgNextPreview");
  var randomBgNext = localStorage.getItem("randomBgNextUrl");
  var bgTime = localStorage.getItem("randomBgTime");
  var imgUrl = null;
  var RANDOM_BG_MAX_WIDTH = 1920;
  var RANDOM_BG_MAX_HEIGHT = 1080;

  // Stored value readers
  var readStoredUrl = function (value) {
    if (!value || value === "null" || value === '"null"') return null;
    var parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
    }
    if (typeof parsed !== "string" || !parsed) return null;
    try {
      var url = new URL(parsed, document.baseURI);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      return url.href;
    } catch (error) {
      return null;
    }
  };

  var isCompatiblePicsumUrl = function (value) {
    var parsed;
    try {
      parsed = new URL(value);
    } catch (error) {
      return true;
    }
    if (!/(^|\.)picsum\.photos$/i.test(parsed.hostname)) return true;

    var segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return true;
    var width = Number(segments[segments.length - 2]);
    var height = Number(
      segments[segments.length - 1].replace(/\.[a-z\d]+$/i, ""),
    );
    if (!Number.isInteger(width) || !Number.isInteger(height)) return true;
    return (
      width > 0 &&
      height > 0 &&
      width <= RANDOM_BG_MAX_WIDTH &&
      height <= RANDOM_BG_MAX_HEIGHT
    );
  };

  var readStoredRandomUrl = function (value) {
    var url = readStoredUrl(value);
    return url && isCompatiblePicsumUrl(url) ? url : null;
  };

  var isSafeStoredRandomEntryUrl = function (value) {
    if (typeof value !== "string" || !value) return false;
    return isCompatiblePicsumUrl(value);
  };

  var randomBgNextUrl = readStoredRandomUrl(randomBgNext);
  var readStoredString = function (value, fallback) {
    if (!value || value === "null" || value === '"null"') return fallback;
    var parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
    }
    return typeof parsed === "string" && parsed ? parsed : fallback;
  };

  var parsedRandomBgSchedule = readStoredString(randomBgSchedule, "1m");
  var randomBgCurrentPreviewUrl = (function (value) {
    var parsed = readStoredString(value, null);
    return typeof parsed === "string" && parsed.startsWith("data:image/")
      ? parsed
      : null;
  })(randomBgCurrentPreview);
  var randomBgNextPreviewUrl = (function (value) {
    if (!value || value === "null" || value === '"null"') return null;
    var parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
    }
    return typeof parsed === "string" && parsed.startsWith("data:image/")
      ? parsed
      : null;
  })(randomBgNextPreview);

  if (
    !["refresh", "30s", "1m", "1h", "6h", "day"].includes(
      parsedRandomBgSchedule,
    )
  ) {
    parsedRandomBgSchedule = "refresh";
  }
  var readStoredNumber = function (value, fallback) {
    var parsed = value;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      parsed = Number(value);
    }
    return Number.isFinite(Number(parsed)) ? Number(parsed) : fallback;
  };
  var localDateKey = function (date) {
    return `${date.getFullYear()}-${
      String(date.getMonth() + 1).padStart(2, "0")
    }-${String(date.getDate()).padStart(2, "0")}`;
  };
  var randomBgLastChangedAt = readStoredNumber(
    localStorage.getItem("randomBgLastChangedAt"),
    0,
  );
  var randomBgLastChangedDate = readStoredString(
    localStorage.getItem("randomBgLastChangedDate"),
    "",
  );
  var randomBgTimedChangeDue = false;
  if (parsedRandomBgSchedule === "day") {
    randomBgTimedChangeDue =
      randomBgLastChangedDate !== localDateKey(new Date());
  } else if (parsedRandomBgSchedule !== "refresh") {
    var randomBgIntervals = {
      "30s": 30000,
      "1m": 60000,
      "1h": 3600000,
      "6h": 21600000,
    };
    randomBgTimedChangeDue = !randomBgLastChangedAt ||
      Date.now() - randomBgLastChangedAt >=
        randomBgIntervals[parsedRandomBgSchedule];
  }

  // Background preload
  var bgBlur = localStorage.getItem("bgBlurIntensity");
  if (bgBlur) {
    var cleanBlur = bgBlur.replace(/^"|"$/g, "");
    var blurMap = { "0": 0, "10": 2, "20": 4, "30": 6, "40": 8, "50": 10 };
    var blurPx = blurMap[cleanBlur] || 0;
    document.documentElement.style.setProperty("--bg-blur", blurPx + "px");

    if (
      cleanBlur === "10" || cleanBlur === "20" || cleanBlur === "30" ||
      cleanBlur === "40" || cleanBlur === "50"
    ) {
      document.documentElement.classList.add("high-bg-blur");
    } else {
      document.documentElement.classList.remove("high-bg-blur");
    }
  }

  if (bgMode === '"freeze"') {
    // -1 is kept with Save Forever.
    if (
      bgTime === "null" || bgTime === "-1" || bgTime === '"-1"' ||
      Date.now() - parseInt(bgTime) <= 259200000
    ) {
      imgUrl = readStoredRandomUrl(savedBg) || readStoredRandomUrl(bg);
    }
  } else if (bgMode === '"random"') {
    if (parsedRandomBgSchedule === "refresh") {
      imgUrl = randomBgNextPreviewUrl ||
        randomBgNextUrl ||
        readStoredRandomUrl(savedBg) ||
        readStoredRandomUrl(bg);
    } else {
      var queuedTimedPreview = randomBgTimedChangeDue
        ? randomBgNextPreviewUrl || randomBgNextUrl
        : null;
      imgUrl = queuedTimedPreview ||
        randomBgCurrentPreviewUrl ||
        readStoredRandomUrl(savedBg) ||
        readStoredRandomUrl(bg) ||
        randomBgNextPreviewUrl ||
        randomBgNextUrl;
    }
  } else if (bg && bg !== '"null"' && bgMode !== '"random"') {
    imgUrl = readStoredUrl(bg);
  }

  // Wallpaper dim, as wallpaperDim.js resolves it: the Dim setting, or else the
  // level read from the image when it was last shown.
  var dimChoice = readStoredString(localStorage.getItem("bgDim"), "auto");
  var applyDim = function (id, size) {
    var level = 0.25;
    if (["0", "25", "40", "55", "70"].indexOf(dimChoice) >= 0) {
      level = Number(dimChoice) / 100;
    } else {
      try {
        var stored = JSON.parse(localStorage.getItem("ydd_wallpaper_dim"));
        var found = stored.find(function (item) {
          return item && item[0] === id;
        });
        if (
          found && typeof found[1] === "number" && found[1] >= 0 &&
          found[1] <= 1 && (size === undefined || found[2] === size)
        ) level = found[1];
      } catch (error) {
      }
    }
    document.documentElement.style.setProperty("--bg-dim", String(level));
  };

  if (imgUrl && imgUrl !== "null" && imgUrl !== '"null"') {
    // A preview stands for the address it was made from.
    var usesNext = bgMode === '"random"' &&
      (parsedRandomBgSchedule === "refresh" || randomBgTimedChangeDue) &&
      Boolean(randomBgNextPreviewUrl || randomBgNextUrl);
    applyDim(
      usesNext
        ? randomBgNextUrl
        : bgMode === '"random"' || bgMode === '"freeze"'
        ? readStoredRandomUrl(savedBg) || readStoredRandomUrl(bg)
        : imgUrl,
    );
    var style = document.createElement("style");
    style.id = "ydd-remote-background";
    var cssUrl = String(imgUrl)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\)/g, "\\)");
    style.textContent = 'body { background-image: url("' +
      cssUrl.replace(/^"|"$/g, "") +
      '") !important; background-size: cover !important; background-position: center !important; }';
    document.head.appendChild(style);
  }

  // An upload is on screen only when nothing else is chosen. One kept off the
  // screen is stored apart and never read here.
  var showsUpload = localStorage.getItem("has_idb_bg") === "true" &&
    bgMode !== '"random"' && bgMode !== '"freeze"';
  if (imgUrl || showsUpload) {
    document.documentElement.classList.add("ydd-custom-bg-pending");
  }
  var randomModeWithoutImage = bgMode === '"random"' && !imgUrl;
  if (showsUpload || randomModeWithoutImage) {
    var preloader = document.createElement("style");
    preloader.id = "idb-preloader";
    preloader.textContent = "body { background-color: " + pageColor +
      " !important; background-image: none !important; transition: none !important; }";
    document.head.appendChild(preloader);
  }

  // IndexedDB background preload. A frozen image is shown by its address.
  if (bgMode !== '"freeze"') {
    var request = indexedDB.open("YDD_Storage", 2);
    request.onupgradeneeded = function (event) {
      var db = event.target.result;
      if (!db.objectStoreNames.contains("images")) {
        db.createObjectStore("images");
      }
    };
    request.onsuccess = function (event) {
      var db = event.target.result;
      if (db.objectStoreNames.contains("images")) {
        var transaction = db.transaction("images", "readonly");
        var store = transaction.objectStore("images");
        var randomUsesCurrentRecord = bgMode === '"random"' &&
          parsedRandomBgSchedule !== "refresh" &&
          !(randomBgTimedChangeDue &&
            (randomBgNextPreviewUrl || randomBgNextUrl));
        var getRequest = store.get(
          randomUsesCurrentRecord ? "random_bg_current" : "current_bg",
        );
        transaction.oncomplete = function () {
          db.close();
        };
        transaction.onerror = function () {
          db.close();
        };
        transaction.onabort = function () {
          db.close();
        };

        getRequest.onsuccess = function (e) {
          var storedBackground = e.target.result;
          var storedRandomBlob =
            randomUsesCurrentRecord && storedBackground?.blob instanceof Blob &&
              isSafeStoredRandomEntryUrl(storedBackground?.url)
              ? storedBackground.blob
              : null;
          var usableBackground = randomUsesCurrentRecord
            ? storedRandomBlob
            : storedBackground instanceof Blob ? storedBackground : null;
          if (
            usableBackground && preloadBackgroundEnabled &&
            (bgMode !== '"random"' || randomUsesCurrentRecord)
          ) {
            releasePreloadObjectUrl();
            if (randomUsesCurrentRecord) applyDim(storedBackground.url);
            else applyDim("upload", usableBackground.size);
            var objectUrl = URL.createObjectURL(usableBackground);
            preloadObjectUrl = objectUrl;
            window.__yddPreloadBackgroundUrl = objectUrl;
            var style = document.createElement("style");
            style.id = "ydd-idb-background";
            style.textContent = "body { background-image: url(" + objectUrl +
              ") !important; background-size: cover !important; background-position: center !important; }";
            document.head.appendChild(style);
            if (document.body) {
              document.body.classList.add("has-custom-bg");
            } else {
              document.addEventListener("DOMContentLoaded", function () {
                document.body.classList.add("has-custom-bg");
              });
            }
          } else if (!imgUrl) {
            document.documentElement.classList.remove("ydd-custom-bg-pending");
          }
          var p = document.getElementById("idb-preloader");
          if (p) p.remove();
        };
        getRequest.onerror = function () {
          if (!imgUrl) {
            document.documentElement.classList.remove("ydd-custom-bg-pending");
          }
          var p = document.getElementById("idb-preloader");
          if (p) p.remove();
        };
      } else {
        db.close();
        var p = document.getElementById("idb-preloader");
        if (p) p.remove();
      }
    };
    request.onerror = function () {
      if (!imgUrl) {
        document.documentElement.classList.remove("ydd-custom-bg-pending");
      }
      var p = document.getElementById("idb-preloader");
      if (p) p.remove();
    };
  }
} catch (e) {
  var p = document.getElementById("idb-preloader");
  if (p) p.remove();
}
// [src/theme-init.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-26)
