// Modal dialogs, in the order they opened. Only the newest one answers the
// keyboard: Escape dismisses it, Tab stays inside it, and the dashboard's
// shortcuts are off. A dialog registers here, moves focus into itself, and
// calls the returned function when it closes; focus then goes back.

const layers = [];
// Where focus last was, from that element outwards. A dialog returns there when
// its trigger was disabled, hidden or removed and so dropped focus on the page.
let lastPath = [];
// A held Enter that opened or closed a dialog must not also press whatever has
// focus next.
let enterDown = false;
let enterSpent = false;

const CONTROLS = "a[href], button, input, select, textarea, [tabindex]";

function canFocus(element) {
  return element.isConnected && !element.disabled &&
    !element.closest("[inert]") && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden";
}

// What Tab stops at. A radio group is one stop, at its checked choice.
function tabStops(root) {
  return Array.from(root.querySelectorAll(CONTROLS)).filter((element) =>
    element.tabIndex >= 0 && canFocus(element) &&
    !(element.type === "radio" && !element.checked &&
      root.querySelector(`input[type="radio"][name="${element.name}"]:checked`))
  );
}

function pathOf(element) {
  const path = [];
  for (let node = element; node; node = node.parentElement) {
    if (node !== document.body && node !== document.documentElement) {
      path.push(node);
    }
  }
  return path;
}

function originPath() {
  const active = document.activeElement;
  if (active && active !== document.body) return pathOf(active);
  const [last] = lastPath;
  return last && !canFocus(last) ? lastPath : [];
}

// The trigger, or failing that the first control around where it was, or the
// button that opens the panel it was in.
function returnFocus(path) {
  for (const node of path) {
    if (!node.isConnected) continue;
    const opener = node.id &&
      document.querySelector(`[aria-controls="${node.id}"]`);
    for (const target of [node, tabStops(node)[0], opener]) {
      if (!target || !canFocus(target)) continue;
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return true;
    }
  }
  return false;
}

// Call before moving focus into the dialog. `dismiss` is what Escape does.
// `shortcuts` names the dashboard shortcuts that still work over this dialog.
export function openModalLayer(root, { dismiss, shortcuts = [] }) {
  const origin = originPath();
  const layer = { root, dismiss, shortcuts };
  layers.push(layer);
  enterSpent = enterDown;

  return () => {
    const index = layers.indexOf(layer);
    if (index === -1) return;
    layers.splice(index, 1);
    enterSpent = enterDown;
    // A dialog above this one keeps the keyboard, and so does anything the
    // closing action has moved focus to.
    const active = document.activeElement;
    if (index !== layers.length) return;
    if (active && active !== document.body && !root.contains(active)) return;
    if (!returnFocus(origin)) active?.blur?.();
    // What the answer leads to can remove or disable what focus went back to.
    setTimeout(() => {
      const now = document.activeElement;
      if (layers.length !== index) return;
      if (now && now !== document.body && canFocus(now)) return;
      returnFocus(origin);
    });
  };
}

// Null with no dialog open: every dashboard shortcut works then.
export const modalShortcuts = () => layers.at(-1)?.shortcuts ?? null;

function keepTabInside(root, event) {
  const back = event.shiftKey;
  // Node.DOCUMENT_POSITION_PRECEDING and _FOLLOWING.
  const side = back ? 2 : 4;
  const stops = tabStops(root);
  if (back) stops.reverse();
  const active = document.activeElement;
  const next = stops.find((stop) =>
    stop !== active && active?.compareDocumentPosition?.(stop) & side
  );
  // From one control of the dialog to the next, the browser moves focus.
  if (next && stops.includes(active)) return;
  event.preventDefault();
  (next ?? stops[0] ?? root).focus();
}

function onKeyDown(event) {
  if (event.key === "Enter") {
    enterDown = true;
    if (event.repeat && enterSpent) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
  }
  const layer = layers.at(-1);
  if (!layer) return;
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) layer.dismiss();
  } else if (event.key === "Tab") keepTabInside(layer.root, event);
}

function onKeyUp(event) {
  if (event.key === "Enter") enterDown = enterSpent = false;
}

document.addEventListener("keydown", onKeyDown, true);
document.addEventListener("keyup", onKeyUp, true);
document.addEventListener(
  "focusin",
  (event) => (lastPath = pathOf(event.target)),
  true,
);
// [src/modalLayers.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
