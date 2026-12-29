// How much a wallpaper is darkened behind the dashboard. "Automatic" reads the
// level from the image's bright areas, once per image. theme-init.js applies the
// stored level before the first paint, and tests/wallpaper-dim.test.js keeps the
// two in step.

export const WALLPAPER_DIM_KEY = "ydd_wallpaper_dim";
export const DIM_CHOICES = Object.freeze(["auto", "0", "25", "40", "55", "70"]);
export const DEFAULT_DIM = 0.25;
export const MAX_AUTO_DIM = 0.55;

// The brightest gray, as shown, that white text still reads on at 4.5:1.
const READABLE_GRAY = 0.4653;
// The share of the image that is at most as bright as the level taken from it.
const BRIGHT_PERCENTILE = 0.9;
const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 36;
// The current image, the next one and a few before them.
const MAX_REMEMBERED = 6;

const toLinear = (value) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toShown = (value) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

// The gray with the luminance of the image's bright areas, from RGBA pixels.
export function brightGray(pixels) {
  const levels = [];
  for (let index = 0; index < pixels.length; index += 4) {
    levels.push(
      0.2126 * toLinear(pixels[index] / 255) +
        0.7152 * toLinear(pixels[index + 1] / 255) +
        0.0722 * toLinear(pixels[index + 2] / 255),
    );
  }
  if (!levels.length) return 0;
  levels.sort((a, b) => a - b);
  return toShown(
    levels[Math.floor((levels.length - 1) * BRIGHT_PERCENTILE)],
  );
}

export function dimForGray(gray) {
  // Rounded up to a whole percent, so the text never falls just short.
  const needed = gray > 0 ? Math.ceil((1 - READABLE_GRAY / gray) * 100) : 0;
  return Math.min(
    MAX_AUTO_DIM,
    Math.max(DEFAULT_DIM, needed / 100),
  );
}

// Reads a level from a Blob or an image address. Null if it cannot be read.
export async function measureDim(source) {
  if (!source) return null;
  let image = null;
  try {
    if (source instanceof Blob) {
      image = await createImageBitmap(source);
    } else {
      image = new Image();
      image.crossOrigin = "anonymous";
      image.referrerPolicy = "no-referrer";
      image.src = source;
      await image.decode();
    }
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return dimForGray(
      brightGray(
        context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data,
      ),
    );
  } catch {
    return null;
  } finally {
    image?.close?.();
  }
}

const isLevel = (value) =>
  typeof value === "number" && value >= 0 && value <= 1;

function readLevels() {
  try {
    const stored = JSON.parse(localStorage.getItem(WALLPAPER_DIM_KEY));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

// Images are named by their address, and the uploaded one "upload". Its size
// is kept too, so that a level is not taken for a different upload.
export function rememberedDim(id, size) {
  const found = readLevels().find((entry) => entry?.[0] === id);
  if (!isLevel(found?.[1])) return null;
  return size === undefined || found[2] === size ? found[1] : null;
}

function writeLevels(levels) {
  try {
    localStorage.setItem(WALLPAPER_DIM_KEY, JSON.stringify(levels));
  } catch (error) {
    console.warn("The wallpaper dim level could not be saved:", error);
  }
}

export function rememberDim(id, level, size) {
  if (!id || !isLevel(level)) return;
  const entry = size === undefined ? [id, level] : [id, level, size];
  writeLevels(
    [entry, ...readLevels().filter((other) => other?.[0] !== id)]
      .slice(0, MAX_REMEMBERED),
  );
}

export function forgetDim(id) {
  writeLevels(readLevels().filter((entry) => entry?.[0] !== id));
}

export const dimChoice = (value) =>
  DIM_CHOICES.includes(value) ? value : "auto";

export function resolveDim(choice, id) {
  if (dimChoice(choice) !== "auto") return Number(choice) / 100;
  return rememberedDim(id) ?? DEFAULT_DIM;
}

export function applyDim(level) {
  document.documentElement.style.setProperty("--bg-dim", String(level));
}
// [src/wallpaperDim.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
