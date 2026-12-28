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
