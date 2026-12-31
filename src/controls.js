// Behaviour of the shared controls (css/controls.css) that CSS alone cannot give.

// Two or three choices side by side, as radio buttons: Tab reaches the chosen
// one and the arrow keys change it. The group takes `value` and `disabled` and
// receives `change` like a dropdown, so the same code can drive either.
function likeDropdown(group, inputs) {
  // Firefox keeps a radio button with a closed tab, despite autocomplete="off",
  // if it differs from its default, and puts it back over the stored setting.
  // So the default follows the choice, and there is nothing to keep (#27).
  const followChoice = () => {
    for (const input of inputs) input.defaultChecked = input.checked;
  };
  group.addEventListener("change", followChoice);
  Object.defineProperties(group, {
    value: {
      get: () => inputs.find((input) => input.checked)?.value ?? "",
      set: (value) => {
        inputs.forEach((input) => {
          input.checked = input.value === value;
        });
        followChoice();
      },
    },
    disabled: {
      get: () => inputs.every((input) => input.disabled),
      set: (off) => {
        inputs.forEach((input) => {
          input.disabled = Boolean(off);
        });
      },
    },
  });
  return group;
}

// Marks a field or button as busy without disabling it, which would drop
// keyboard focus. It stays usable, so the caller refuses a second submission.
export function setBusy(control, busy) {
  if (!control) return;
  control.setAttribute("aria-busy", String(busy));
  if (control.tagName === "INPUT") control.readOnly = busy;
  else control.setAttribute("aria-disabled", String(busy));
}

// For a group that is already in the page.
export function bindSegmented(group) {
  return likeDropdown(group, [...group.querySelectorAll("input")]);
}

export function createSegmented(id, options) {
  const group = document.createElement("div");
  group.id = id;
  group.className = "ydd-segmented";
  group.setAttribute("role", "radiogroup");

  const inputs = options.map(([value, text]) => {
    const input = document.createElement("input");
    // As on every setting control (#27). Radio buttons need the above too.
    input.setAttribute("autocomplete", "off");
    input.type = "radio";
    input.name = id;
    input.id = `${id}-${value}`;
    input.value = value;
    const shown = document.createElement("span");
    shown.textContent = text;
    const label = document.createElement("label");
    label.append(input, shown);
    group.append(label);
    return input;
  });

  return likeDropdown(group, inputs);
}

// A dropdown gets no focus ring when the mouse opens it (css/controls.css).
// CSS cannot tell how a dropdown was reached, so this notes it: a pointer press
// marks it, and any key or leaving it takes the mark away. It does not follow
// whether the list is open. Without this script the ring simply shows.
//
// While a list is open the page gets no `keydown`, but it does get the `keyup`
// of the Enter or Escape that closes it, so both are watched.
export function trackDropdownFocus(root = document) {
  const listen = (type, act) =>
    root.addEventListener(type, (event) => {
      const select = event.target;
      if (select?.classList?.contains("ydd-select")) act(select);
    }, true);

  listen("pointerdown", (select) => {
    delete select.dataset.keys;
    select.dataset.pointer = "";
  });
  const byKey = (select) => {
    delete select.dataset.pointer;
    select.dataset.keys = "";
  };
  listen("keydown", byKey);
  listen("keyup", byKey);
  listen("blur", (select) => {
    // Another window taking the focus leaves the dropdown the active element:
    // it has not been left.
    if (document.activeElement === select) return;
    delete select.dataset.pointer;
    delete select.dataset.keys;
  });
}
// [src/controls.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
