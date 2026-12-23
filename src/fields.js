// Fields that show stored values while other tabs may change them.

// Tells whether the user has typed in a field since it was last saved. Only that
// is saved, so a field left unchanged never undoes another tab's change. A value
// the browser puts back while restoring a tab fires `input` too, but on a field
// that is not focused.
export function trackUserInput(field) {
  let edited = false;
  field.addEventListener("input", () => {
    if (document.activeElement === field) edited = true;
  });
  return {
    get edited() {
      return edited;
    },
    reset() {
      edited = false;
    },
  };
}

const isBeingTyped = (container, element) =>
  element?.tagName === "INPUT" &&
  !["checkbox", "file", "radio"].includes(element.type) &&
  container.contains(element);

// Redraws an editor, but not while one of its text fields is in use.
export function redrawWhenUnused(container, redraw) {
  if (!container) return;
  if (!isBeingTyped(container, document.activeElement)) {
    redraw();
    return;
  }
  if (container.dataset.redrawPending) return;
  container.dataset.redrawPending = "true";
  const onLeave = () => {
    container.removeEventListener("focusout", onLeave);
    // After the field has saved, and the next field has the focus.
    setTimeout(() => {
      delete container.dataset.redrawPending;
      redrawWhenUnused(container, redraw);
    }, 0);
  };
  container.addEventListener("focusout", onLeave);
}
// [src/fields.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
