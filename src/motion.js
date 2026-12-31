// Reduce Motion: YDD's own switch (stored as disableAnimations, its name before
// v3.1.0) or the system's "reduce motion" setting. The page shows either one as
// the class disable-animations on <html>, which css/animations.css reads;
// theme-init.js sets it before the first paint.

import { state } from "./state.js";

const QUERY = "(prefers-reduced-motion: reduce)";
const listeners = [];

export function prefersReducedMotion() {
  return state.get("disableAnimations") === true ||
    Boolean(window.matchMedia?.(QUERY).matches);
}

// The control points of the CSS easings the gradient may use.
const EASINGS = {
  ease: [0.25, 0.1, 0.25, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
  linear: [0, 0, 1, 1],
};

// An easing in flat steps, as a CSS linear() value. An animation timed with it
// changes once a step, and only then is the page drawn again, so a long one
// costs much less than one drawn on every frame of the screen.
export function steppedEasing(name, steps) {
  const [x1, y1, x2, y2] = EASINGS[name];
  const curve = (first, second, t) =>
    3 * first * t * (1 - t) ** 2 + 3 * second * t * t * (1 - t) + t ** 3;
  const round = (value) => Number(value.toFixed(3));
  const stops = [];
  for (let step = 0; step < steps; step++) {
    // The curve's value at this part of the time.
    let low = 0;
    let high = 1;
    for (let halving = 0; halving < 20; halving++) {
      const middle = (low + high) / 2;
      if (curve(x1, x2, middle) < step / steps) low = middle;
      else high = middle;
    }
    stops.push(
      `${round(step ? curve(y1, y2, low) : 0)} ${round(step / steps * 100)}% ${
        round((step + 1) / steps * 100)
      }%`,
    );
  }
  stops.push("1 100%");
  return `linear(${stops.join(", ")})`;
}

// Called after the preference changes, for what scripts move themselves.
export function onMotionChange(listener) {
  listeners.push(listener);
}

// A one-off animation keeps its start time, so one given back its full length
// would carry on from part way, or start over. Finishing those on the page, at
// whichever length they now have, leaves each in its final state. Countdown
// bars keep their own time.
function finishOneOffAnimations() {
  for (const animation of document.getAnimations?.() ?? []) {
    if (
      animation.animationName &&
      !animation.animationName.endsWith("-countdown") &&
      Number.isFinite(animation.effect.getComputedTiming().endTime)
    ) animation.finish();
  }
}

function apply() {
  const reduced = prefersReducedMotion();
  const root = document.documentElement;
  if (root.classList.contains("disable-animations") === reduced) return;
  root.classList.toggle("disable-animations", reduced);
  finishOneOffAnimations();
  for (const listener of listeners) listener(reduced);
}

// Called once, before any module subscribes to the state, so that the class is
// up to date when they are told of a change.
export function followMotionPreference() {
  state.subscribe((key) => {
    if (key === "disableAnimations") apply();
  });
  window.matchMedia?.(QUERY).addEventListener("change", apply);
  apply();
}
// [src/motion.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
