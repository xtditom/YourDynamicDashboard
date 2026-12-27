// A dialog that manages a stored list of the user's own items: a row per item
// with Edit and Delete, and one form that adds or edits, shown only then. Items
// are named by id and every change goes through state.update, so it keeps other
// tabs' changes. The limits apply to adding and changing: what is already stored
// is shown as it is.

import { indexOfItem, newItemId } from "../items.js";
import { state } from "../state.js";
import { createEl } from "../utils.js";

// One line of text, whatever was typed or pasted.
const oneLine = (value) =>
  String(value).replace(/\s*[\r\n]+\s*/g, " ").trim();

function problemWith({ label, maxLength, required }, value) {
  if (required && !value) return `${label} cannot be empty.`;
  if (value.length > maxLength) {
    return `${label} can be up to ${maxLength} characters.`;
  }
  return "";
}

const button = (className, text) => {
  const element = createEl("button", className, text);
  element.type = "button";
  return element;
};

// A field is { name, label, placeholder, maxLength, required, multiline }. A row
// shows the first field, and below it the second, or what `describe` returns.
// `addFields` and `makeItem` are for a list whose add form asks for something
// else than its rows show. `makeItem` may be async and returns null to add
// nothing; it gets a `signal`, aborted when the form is left, and `fail` to say
// why. `addAction` names the add form's button, `busyText` it while waiting.
export function openListModal({
  key,
  title,
  noun,
  max,
  fields,
  addFields = fields,
  makeItem = (values) => values,
  describe,
  addAction = "Save",
  busyText,
  editIcon,
  deleteIcon,
  onClose,
}) {
  const Noun = `${noun[0].toUpperCase()}${noun.slice(1)}`;
  const limitMessage =
    `You can have up to ${max} ${noun}s. Delete one to add another.`;
  const items = () => state.get(key) || [];

  // Structure
  const overlay = createEl("div", "ydd-add-tool-overlay ydd-list-overlay");
  overlay.setAttribute("role", "presentation");
  const dialog = createEl("section", "ydd-add-tool-modal ydd-list-modal");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "ydd-list-title");
  dialog.setAttribute("tabindex", "-1");

  const header = createEl("div", "ydd-list-header");
  const heading = createEl("h2");
  heading.id = "ydd-list-title";
  const count = createEl("span", "ydd-add-tool-count");
  header.append(heading, count);

  const listView = createEl("div", "ydd-list-view");
  const list = createEl("ul", "ydd-list");
  const empty = createEl("p", "ydd-list-note", `No ${noun}s yet.`);
  const limitNote = createEl("p", "ydd-list-note", limitMessage);
  const listActions = createEl("div", "ydd-add-tool-actions");
  const closeButton = button("ydd-button ydd-add-tool-cancel", "Close");
  const addButton = button("ydd-button ydd-button--primary", `Add ${Noun}`);
  listActions.append(closeButton, addButton);
  listView.append(list, empty, limitNote, listActions);

  const form = createEl("form", "ydd-list-form");
  form.noValidate = true;
  const fieldBox = createEl("div");
  const formError = createEl("span", "ydd-add-tool-form-error");
  formError.setAttribute("aria-live", "polite");
  const formActions = createEl("div", "ydd-add-tool-actions");
  const cancelButton = button("ydd-button ydd-add-tool-cancel", "Cancel");
  const saveButton = createEl(
    "button",
    "ydd-button ydd-button--primary",
    "Save",
  );
  saveButton.type = "submit";
  formActions.append(cancelButton, saveButton);
  form.append(fieldBox, formError, formActions);
  form.hidden = true;

  dialog.append(header, listView, form);
  overlay.appendChild(dialog);

  // The list
  function row(item, index) {
    const number = `${noun} ${index + 1}`;
    const element = createEl("li", "ydd-list-item");
    const text = createEl("div", "ydd-list-text");
    const [main, detail] = fields;
    const primary = createEl("p", "ydd-list-primary", item[main.name]);
    primary.title = item[main.name];
    text.appendChild(primary);
    const below = describe ? describe(item) : detail && item[detail.name];
    if (below) {
      text.appendChild(createEl("span", "ydd-list-secondary", below));
    }

    const action = (label, icon, act, variant = "") => {
      const control = button(
        `ydd-button ydd-button--icon ydd-list-action${variant}`,
      );
      control.title = label;
      control.setAttribute("aria-label", `${label} ${number}`);
      if (icon) control.appendChild(icon());
      else control.textContent = label;
      control.addEventListener("click", act);
      return control;
    };
    element.itemId = item.id;
    element.editButton = action("Edit", editIcon, () => showForm(item));
    element.deleteButton = action(
      "Delete",
      deleteIcon,
      () => remove(item.id, index),
      " ydd-button--danger-hover",
    );
    element.append(text, element.editButton, element.deleteButton);
    return element;
  }

  function render() {
    const current = items();
    count.textContent = `${current.length} of ${max}`;
    list.replaceChildren(...current.map(row));
    list.hidden = !current.length;
    empty.hidden = current.length > 0;
    limitNote.hidden = current.length < max;
    addButton.disabled = current.length >= max;
  }

  // Focus stays in the dialog, on the row at `index` if there is one.
  function focusRow(index) {
    const rows = list.children;
    const target = rows[Math.min(index, rows.length - 1)]?.editButton ??
      (addButton.disabled ? closeButton : addButton);
    target.focus();
  }

  function remove(id, index) {
    state.update(key, (current) => {
      const next = current.filter((item) => String(item.id) !== String(id));
      return next.length === current.length ? undefined : next;
    });
    render();
    focusRow(index);
  }

  // The form
  let editing = null; // The item as it was when its form opened.
  let controls = [];
  let listScroll = 0;
  let waiting = null; // Aborts what the add form is waiting for.

  function setBusy(busy) {
    if (!busyText) return;
    saveButton.disabled = busy;
    saveButton.textContent = busy ? busyText : addAction;
  }

  function stopWaiting() {
    waiting?.abort();
    waiting = null;
    setBusy(false);
  }

  const setError = ({ input, error }, message) => {
    input.classList.toggle("is-invalid", Boolean(message));
    input.setAttribute("aria-invalid", String(Boolean(message)));
    error.textContent = message;
  };

  function control(field, value) {
    const wrapper = createEl("label", "ydd-add-tool-field");
    const labelRow = createEl("div", "ydd-add-tool-label-row");
    const length = createEl("span", "ydd-add-tool-count");
    labelRow.append(
      createEl(
        "span",
        "",
        field.required ? field.label : `${field.label} (optional)`,
      ),
      length,
    );
    const input = createEl(field.multiline ? "textarea" : "input");
    if (field.multiline) input.setAttribute("rows", "4");
    else input.type = "text";
    input.className = "ydd-field";
    // Firefox then keeps no value of these with the tab (#27).
    input.setAttribute("autocomplete", "off");
    input.setAttribute("maxlength", String(field.maxLength));
    input.setAttribute("placeholder", field.placeholder || "");
    input.setAttribute("aria-label", field.label);
    input.value = value;
    const error = createEl("span", "ydd-add-tool-error");
    error.id = `ydd-list-${field.name}-error`;
    error.setAttribute("role", "alert");
    input.setAttribute("aria-describedby", error.id);
    wrapper.append(labelRow, input, error);

    const result = { field, wrapper, input, error };
    const measure = () => {
      length.textContent = `${input.value.length}/${field.maxLength}`;
      length.classList.toggle(
        "is-over-limit",
        input.value.length > field.maxLength,
      );
    };
    measure();
    input.addEventListener("input", () => {
      measure();
      setError(result, "");
      formError.textContent = "";
    });
    // Enter in a text area would start a new line; here it saves.
    if (field.multiline) {
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        void submit();
      });
    }
    return result;
  }

  function showForm(item) {
    stopWaiting();
    saveButton.textContent = item ? "Save" : addAction;
    listScroll = list.scrollTop;
    editing = item;
    heading.textContent = item ? `Edit ${Noun}` : `Add ${Noun}`;
    controls = (item ? fields : addFields).map((field) =>
      control(field, item?.[field.name] ?? "")
    );
    fieldBox.replaceChildren(...controls.map(({ wrapper }) => wrapper));
    formError.textContent = "";
    listView.hidden = true;
    count.hidden = true;
    form.hidden = false;
    controls[0].input.focus();
  }

  // Back to the list, where it was scrolled. `id` names the row to focus.
  function showList(id) {
    stopWaiting();
    editing = null;
    controls = [];
    fieldBox.replaceChildren();
    heading.textContent = title;
    form.hidden = true;
    listView.hidden = false;
    count.hidden = false;
    render();
    list.scrollTop = listScroll;
    if (id === undefined) {
      (addButton.disabled ? closeButton : addButton).focus();
    } else focusRow(Math.max(0, indexOfItem(items(), id)));
  }

  // Writes only the fields that were changed, so the others keep what is stored
  // now, however long it is.
  function saveEdit() {
    const before = editing;
    const changed = controls.filter(({ field, input }) =>
      oneLine(input.value) !== oneLine(before[field.name] ?? "")
    );
    const problems = changed.map((each) => {
      const problem = problemWith(each.field, oneLine(each.input.value));
      setError(each, problem);
      return problem;
    });
    if (problems.some(Boolean)) return;
    if (changed.length) {
      let gone = false;
      const saved = state.update(key, (current) => {
        const index = indexOfItem(current, before.id);
        gone = index < 0;
        if (gone) return undefined;
        const values = changed.map(({ field, input }) => [
          field.name,
          oneLine(input.value),
        ]);
        current[index] = { ...current[index], ...Object.fromEntries(values) };
        return current;
      });
      if (gone) {
        formError.textContent = `This ${noun} was deleted in another tab.`;
        return;
      }
      if (!saved) {
        formError.textContent = `The ${noun} could not be saved.`;
        return;
      }
    }
    showList(before.id);
  }

  async function saveNew() {
    const values = {};
    const problems = controls.map((each) => {
      values[each.field.name] = oneLine(each.input.value);
      const problem = problemWith(each.field, values[each.field.name]);
      setError(each, problem);
      return problem;
    });
    if (problems.some(Boolean)) return;
    if (items().length >= max) {
      formError.textContent = limitMessage;
      return;
    }
    const opened = controls;
    const request = new AbortController();
    waiting = request;
    formError.textContent = "";
    setBusy(true);
    let item;
    try {
      item = await makeItem(values, {
        signal: request.signal,
        fail: (message) => {
          if (opened === controls) formError.textContent = message;
        },
      });
    } finally {
      if (waiting === request) {
        waiting = null;
        setBusy(false);
      }
    }
    // Nothing is added for a form that was closed while waiting.
    if (opened !== controls) return;
    if (!item) {
      if (busyText) controls[0].input.focus();
      return;
    }
    let full = false;
    const saved = state.update(key, (current) => {
      full = current.length >= max;
      return full ? undefined : [...current, { ...item, id: newItemId() }];
    });
    if (full || !saved) {
      formError.textContent = full
        ? limitMessage
        : `The ${noun} could not be saved.`;
      return;
    }
    listScroll = Number.MAX_SAFE_INTEGER;
    showList();
  }

  let saving = false;
  async function submit() {
    if (saving || form.hidden) return;
    saving = true;
    try {
      if (editing) saveEdit();
      else await saveNew();
    } finally {
      saving = false;
    }
  }

  const leaveForm = () => showList(editing?.id);

  // Lifecycle
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    stopWaiting();
    controls = [];
    document.removeEventListener("keydown", onKeyDown, true);
    overlay.classList.remove("is-open");
    window.setTimeout(() => overlay.remove(), 220);
    onClose?.();
  }

  function onKeyDown(event) {
    // A notice on top of this dialog answers first.
    if (document.querySelector(".ydd-custom-modal-overlay")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (form.hidden) close();
      else leaveForm();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialog.querySelectorAll("button:not([disabled]), input, textarea"),
    ).filter((element) => element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const outside = active === dialog || !dialog.contains(active);
    if (event.shiftKey && (outside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (outside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  addButton.addEventListener("click", () => showForm(null));
  closeButton.addEventListener("click", close);
  cancelButton.addEventListener("click", leaveForm);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });
  // Typing here is not a keyboard shortcut of the dashboard.
  overlay.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
  });
  // A click beside the list closes it; beside the form it does nothing, so that
  // typed text is not lost.
  let pressedOutside = false;
  overlay.addEventListener("mousedown", (event) => {
    pressedOutside = event.target === overlay;
    if (pressedOutside) event.preventDefault();
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressedOutside && form.hidden) close();
  });

  heading.textContent = title;
  render();
  document.body.appendChild(overlay);
  document.addEventListener("keydown", onKeyDown, true);
  void overlay.offsetWidth;
  overlay.classList.add("is-open");
  (addButton.disabled ? closeButton : addButton).focus();

  return {
    overlay,
    list,
    form,
    addButton,
    closeButton,
    cancelButton,
    formError,
    get controls() {
      return controls;
    },
    submit,
    close,
    // After another tab's change. A form that is open is left as it is.
    refresh() {
      const rows = Array.from(list.children);
      const active = document.activeElement;
      const index = rows.findIndex((each) =>
        each.editButton === active || each.deleteButton === active
      );
      const scroll = list.scrollTop;
      render();
      list.scrollTop = scroll;
      if (index < 0) return;
      const now = Array.from(list.children).findIndex((each) =>
        each.itemId === rows[index].itemId
      );
      focusRow(now < 0 ? index : now);
    },
  };
}
// [src/modules/listModal.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
