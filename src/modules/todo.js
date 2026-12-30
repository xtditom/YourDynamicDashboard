import { state } from "../state.js";
import {
  indexOfItem,
  itemByRef,
  moveItem,
  newItemId,
} from "../items.js";
import {
  completeDefaultTask,
  dismissWelcomeTasks,
  isWelcomeTask,
  markDefaultTaskComplete,
  markDefaultTaskIncomplete,
} from "../utils.js";

const MAX_TASKS = 20;
const MAX_PINNED_TASKS = 5;
// The focusable controls of a row, in Tab order.
const ROW_CONTROLS = ["checkbox", "edit", "pin", "del"];
const PENCIL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L16 5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14 7l3 3"/></svg>';
const PIN_LIMIT_MESSAGE =
  `You can only pin a maximum of ${MAX_PINNED_TASKS} tasks to the dashboard.`;

function showTaskMessage(message) {
  import("../utils.js").then(({ showCustomModal }) => {
    showCustomModal(message);
  });
}

// To-do widget
export class TodoManager {
  constructor() {
    this.els = {
      btn: document.getElementById("todo-toggle-button"),
      popup: document.getElementById("todo-popup"),
      list: document.getElementById("todo-list"),
      form: document.getElementById("todo-add-form"),
      input: document.getElementById("todo-input"),
      pinnedWidget: document.getElementById("pinned-tasks-widget"),
      pinnedList: document.getElementById("pinned-tasks-list"),
      welcomeFooter: document.getElementById("welcome-tasks-footer"),
      welcomeProgress: document.getElementById("welcome-tasks-progress"),
      welcomeSkip: document.getElementById("welcome-tasks-skip"),
    };
    this.draggedItemId = null;
    this.isEditing = false;
    this.finishEdit = null;
    // The controls of each listed task, by task id.
    this.rows = new Map();

    if (!this.els.btn) return;

    this.init();
  }

  // To-do initialization
  init() {
    this.render();

    this.els.btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.els.form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.add(this.els.input.value);
      this.els.input.value = "";
    });

    document.addEventListener("click", (e) => {
      if (
        this.els.popup.classList.contains("visible") &&
        !this.els.popup.contains(e.target)
      ) {
        this.close();
      }
    });

    this.els.popup.addEventListener("click", (e) => e.stopPropagation());

    this.els.welcomeSkip?.addEventListener("click", () => {
      dismissWelcomeTasks();
      // The button goes with the card; the tasks are found here.
      this.els.btn.focus();
    });

    state.subscribe((key) => {
      if (key === "todos") {
        this.draggedItemId = null;
        // Redrawing would throw away what is being typed; it happens when the
        // edit ends. The pinned list is separate and follows at once.
        if (this.isEditing) this.renderPinned();
        else this.render();
      }
      if (key === "showTodo") this.updateVisibility();
      if (key === "welcomeRewardShown") this.renderPinned();
    });

    this.updateVisibility();
  }

  toggle() {
    this.els.popup.classList.toggle("visible");
    this.els.btn.classList.toggle("is-open");
    const visible = this.els.popup.classList.contains("visible");
    this.els.btn.setAttribute("aria-expanded", String(visible));
    this.els.popup.setAttribute("aria-hidden", String(!visible));
  }

  close() {
    this.els.popup.classList.remove("visible");
    this.els.btn.classList.remove("is-open");
    this.els.btn.setAttribute("aria-expanded", "false");
    this.els.popup.setAttribute("aria-hidden", "true");
  }

  add(text) {
    if (!text.trim()) return;
    if (text.trim().length > 50) {
      showTaskMessage("Tasks cannot exceed 50 characters.");
      return;
    }

    let full = false;
    const saved = state.update("todos", (todos = []) => {
      full = todos.length >= MAX_TASKS;
      if (full) return undefined;
      return [...todos, {
        id: newItemId(),
        text: text.trim(),
        completed: false,
        pinned: false,
      }];
    });
    if (full) {
      showTaskMessage(
        "You can only have a maximum of 20 tasks. Please delete some before adding more.",
      );
    } else if (saved) {
      completeDefaultTask("wt-todo");
    }
  }

  // Every method below takes a task's id, or its place in this tab's list, and
  // changes that task in the list as stored now.
  findTask(ref) {
    return itemByRef(this.getNormalizedTodos(), ref);
  }

  // `change` edits the task in place. Returns false if the task has been
  // deleted: it is not brought back.
  changeTask(id, change) {
    return state.update("todos", (todos = []) => {
      const task = todos[indexOfItem(todos, id)];
      if (!task || change(task, todos) === false) return undefined;
      return todos;
    });
  }

  remove(ref) {
    const task = this.findTask(ref);
    if (!task) return;
    state.update(
      "todos",
      (todos = []) =>
        todos.filter((item) => String(item.id) !== String(task.id)),
    );
  }

  // Task editing
  // Saves an edit that is under way first, which redraws the list.
  beginEdit(id) {
    this.finishEdit?.();
    const row = this.rows.get(id);
    if (row) this.startNativeEdit(id, row.text, row.item);
  }

  startNativeEdit(ref, textElement, itemElement) {
    const task = this.findTask(ref);
    if (!task) return;
    const { id, text: currentText } = task;
    this.isEditing = true;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "ydd-field ydd-field--compact todo-edit-input";
    input.maxLength = 50;
    input.value = currentText;
    input.setAttribute("aria-label", `Edit task: ${currentText}`);

    let finished = false;
    let cancelled = false;
    const saveEdit = () => {
      if (finished || cancelled) return;
      finished = true;
      this.isEditing = false;
      this.finishEdit = null;
      const newText = input.value.trim();
      if (newText !== "" && newText !== currentText) {
        if (newText.length > 50) {
          showTaskMessage("Tasks cannot exceed 50 characters.");
          input.onblur = null;
        } else {
          this.changeTask(id, (stored) => {
            stored.text = newText;
          });
        }
      }
      this.render();
    };

    // The task may have been deleted in another tab while it was being edited.
    const focusRow = (part) =>
      (this.rows.get(String(id))?.[part] || this.els.input).focus();
    this.finishEdit = saveEdit;
    input.onblur = saveEdit;
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        // A key held down since it opened the field.
        if (e.repeat) return;
        saveEdit();
        focusRow("edit");
      }
      // Saving redraws the row, so Tab is taken on from here.
      if (e.key === "Tab") {
        e.preventDefault();
        saveEdit();
        focusRow(e.shiftKey ? "checkbox" : "edit");
      }
      if (e.key === "Escape") {
        e.preventDefault();
        cancelled = true;
        finished = true;
        this.isEditing = false;
        this.finishEdit = null;
        input.onblur = null;
        this.render();
        focusRow("edit");
      }
    };

    itemElement.replaceChild(input, textElement);
    // Otherwise selecting text in the field drags the task.
    itemElement.draggable = false;
    input.focus();
    input.setSelectionRange?.(input.value.length, input.value.length);
  }

  // Task state
  // A toggle sets the opposite of what this tab showed, so that two tabs doing
  // the same thing do not undo each other.
  toggleStatus(ref) {
    const todo = this.findTask(ref);
    if (!todo) return;
    const completed = !todo.completed;
    if (completed && isWelcomeTask(todo.id)) {
      markDefaultTaskComplete(String(todo.id));
      return;
    }
    let unpinned = false;
    this.changeTask(todo.id, (stored, todos) => {
      unpinned = !completed && stored.completed && stored.pinned &&
        todos.filter((t) => t.pinned && !t.completed).length >=
          MAX_PINNED_TASKS;
      if (unpinned) stored.pinned = false;
      stored.completed = completed;
    });
    if (unpinned) showTaskMessage(PIN_LIMIT_MESSAGE);
    if (!completed && isWelcomeTask(todo.id)) {
      markDefaultTaskIncomplete(String(todo.id));
    }
  }

  togglePin(ref) {
    const todo = this.findTask(ref);
    if (!todo) return;
    const pinned = !todo.pinned;
    let full = false;
    this.changeTask(todo.id, (stored, todos) => {
      full = pinned && !stored.pinned &&
        todos.filter((t) => t.pinned && !t.completed).length >=
          MAX_PINNED_TASKS;
      if (full) return false;
      stored.pinned = pinned;
    });
    if (full) {
      showTaskMessage(PIN_LIMIT_MESSAGE);
    }
  }

  // Moves a task to where the neighbour this tab shows now is.
  move(ref, delta) {
    const shown = this.getNormalizedTodos();
    const task = itemByRef(shown, ref);
    if (!task) return;
    const neighbour = shown[indexOfItem(shown, task.id) + delta];
    if (neighbour) this.moveTo(task.id, neighbour.id);
  }

  moveTo(id, targetId) {
    state.update("todos", (todos = []) => moveItem(todos, id, targetId));
  }

  getNormalizedTodos() {
    const rawTodos = state.get("todos") || [];
    return rawTodos.map((todo) => ({
      id: todo.id,
      text: todo.text || "",
      completed: !!todo.completed,
      pinned: !!todo.pinned,
    }));
  }

  // Task rendering
  render() {
    if (this.els.list) {
      const focused = this.focusedControl();
      this.rows = new Map();
      this.els.list.innerHTML = "";
      const todos = this.getNormalizedTodos();

      todos.forEach((todo) => {
        // A string: a number would be taken for a place in the list.
        const id = String(todo.id);
        const item = document.createElement("div");
        item.className = `todo-item ${todo.completed ? "completed" : ""}`;
        // Arrow up and down move the task, from any control of its row.
        item.addEventListener("keydown", (event) => {
          // In the edit field the arrows move the caret.
          if (event.target?.classList?.contains("todo-edit-input")) return;
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            this.move(id, event.key === "ArrowUp" ? -1 : 1);
          }
        });

        // While a task is being edited, pressing a control would end the edit,
        // and the redraw would take the control away before its click.
        const keepEdit = (e) => {
          if (this.isEditing) e.preventDefault();
        };
        const press = (element, action) => {
          element.onmousedown = keepEdit;
          element.onclick = (e) => {
            e.stopPropagation();
            this.finishEdit?.();
            action(e);
          };
        };

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "todo-checkbox";
        checkbox.checked = todo.completed;
        checkbox.setAttribute("aria-label", `Complete task: ${todo.text}`);
        press(checkbox, (e) => {
          // The redraw shows what was saved.
          e.preventDefault();
          this.toggleStatus(id);
        });

        // For the pointer; the keyboard uses the checkbox.
        const text = document.createElement("span");
        text.className = "todo-text";
        text.textContent = todo.text;
        press(text, () => this.toggleStatus(id));

        const editBtn = document.createElement("button");
        editBtn.className =
          "ydd-button ydd-button--icon action-btn edit-btn";
        editBtn.appendChild(
          new DOMParser().parseFromString(PENCIL_SVG, "image/svg+xml")
            .documentElement,
        );
        editBtn.title = "Edit Task";
        editBtn.setAttribute("aria-label", `Edit task: ${todo.text}`);
        press(editBtn, () => this.beginEdit(id));

        const pinBtn = document.createElement("button");
        pinBtn.className = `ydd-button ydd-button--icon action-btn pin-btn ${
          todo.pinned ? "active" : ""
        }`;
        const pinSvgString = todo.pinned
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M16 11.2V5h1V3H7v2h1v6.2l-2 3v2h5v6l1 1 1-1v-6h5v-2z"/></svg>'
          : '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 11.2V5h1V3H7v2h1v6.2l-2 3v2h5v6l1 1 1-1v-6h5v-2z"/></svg>';
        const pinParsedSvg = new DOMParser().parseFromString(
          pinSvgString,
          "image/svg+xml",
        );
        pinBtn.appendChild(pinParsedSvg.documentElement);
        pinBtn.title = todo.pinned
          ? "Unpin from Dashboard"
          : "Pin to Dashboard";
        pinBtn.setAttribute("aria-label", `Pin to Dashboard: ${todo.text}`);
        pinBtn.setAttribute("aria-pressed", String(todo.pinned));
        press(pinBtn, () => this.togglePin(id));

        const delBtn = document.createElement("button");
        delBtn.className =
          "ydd-button ydd-button--icon ydd-button--danger-hover action-btn delete-btn";
        const delSvgString =
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9" fill="#EF4444"/><path d="M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9H20Z" stroke="#EF4444" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 6H15.375M3 6H8.625M8.625 6V4C8.625 2.89543 9.52043 2 10.625 2H13.375C14.4796 2 15.375 2.89543 15.375 4V6M8.625 6H15.375" stroke="#EF4444" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        const delParsedSvg = new DOMParser().parseFromString(
          delSvgString,
          "image/svg+xml",
        );
        delBtn.appendChild(delParsedSvg.documentElement);
        delBtn.title = "Delete Task";
        delBtn.setAttribute("aria-label", `Delete task: ${todo.text}`);
        press(delBtn, () => this.remove(id));

        item.draggable = true;
        item.ondragstart = (e) => {
          this.draggedItemId = id;
          item.classList.add("dragging");
          e.dataTransfer.effectAllowed = "move";
        };
        item.ondragend = () => {
          item.classList.remove("dragging");
          this.draggedItemId = null;
        };
        item.ondragover = (e) => {
          e.preventDefault();
          if (this.draggedItemId === id) return;
          item.classList.add("drag-over");
        };
        item.ondragleave = () => {
          item.classList.remove("drag-over");
        };
        item.ondrop = (e) => {
          e.preventDefault();
          item.classList.remove("drag-over");
          const sourceId = this.draggedItemId;
          this.draggedItemId = null;
          if (sourceId !== null) this.moveTo(sourceId, id);
        };

        const actions = document.createElement("div");
        actions.className = "todo-actions";
        actions.append(editBtn, pinBtn, delBtn);

        item.appendChild(checkbox);
        item.appendChild(text);
        item.appendChild(actions);
        this.els.list.appendChild(item);
        this.rows.set(id, {
          item,
          checkbox,
          text,
          edit: editBtn,
          pin: pinBtn,
          del: delBtn,
        });
      });
      if (todos.length > 1) {
        const footer = document.createElement("div");
        footer.className = "todo-footer";
        const footerSpan = document.createElement("span");
        footerSpan.textContent = "Drag and drop to re-order tasks";
        footer.appendChild(footerSpan);
        this.els.list.appendChild(footer);
      }
      this.restoreFocus(focused);
    }

    this.renderPinned();
  }

  // Redrawing replaces the controls; the focused one is given back.
  focusedControl() {
    const rows = [...this.rows];
    for (let index = 0; index < rows.length; index++) {
      const [id, row] = rows[index];
      const part = ROW_CONTROLS.find((name) =>
        row[name] === document.activeElement
      );
      if (part) return { id, part, index };
    }
    return null;
  }

  restoreFocus(focused) {
    if (!focused) return;
    const rows = [...this.rows.values()];
    // For a deleted task, the same control of the one now in its place.
    const row = this.rows.get(focused.id) ||
      rows[Math.min(focused.index, rows.length - 1)];
    (row ? row[focused.part] : this.els.input).focus();
  }

  // Pinned task rendering
  renderPinned() {
    if (!this.els.pinnedWidget || !this.els.pinnedList) return;

    const pinnedTasks = state.get("showTodo")
      ? this.getNormalizedTodos().filter((t) => t.pinned && !t.completed)
      : [];
    this.renderWelcomeFooter(pinnedTasks);

    if (pinnedTasks.length === 0) {
      this.els.pinnedWidget.classList.add("hidden");
    } else {
      this.els.pinnedWidget.classList.remove("hidden");
      this.els.pinnedList.innerHTML = "";
      // Tighter rows, so that a long card takes less height.
      this.els.pinnedWidget.classList.toggle("compact", pinnedTasks.length >= 4);

      pinnedTasks.forEach((todo) => {
        const li = document.createElement("li");
        li.className = "pinned-task-item";

        const dot = document.createElement("span");
        dot.className = "pinned-task-dot";

        const txt = document.createElement("span");
        txt.className = "pinned-task-text";
        txt.textContent = todo.text;

        li.appendChild(dot);
        li.appendChild(txt);
        this.els.pinnedList.appendChild(li);
      });
    }
  }

  // Under the pinned tasks while welcome tasks are among them.
  renderWelcomeFooter(pinnedTasks) {
    const { welcomeFooter, welcomeProgress } = this.els;
    if (!welcomeFooter) return;
    const offered = !state.get("welcomeRewardShown") &&
      pinnedTasks.some((task) => isWelcomeTask(task.id));
    welcomeFooter.classList.toggle("hidden", !offered);
    if (!offered) return;
    const mine = this.getNormalizedTodos()
      .filter((task) => isWelcomeTask(task.id));
    welcomeProgress.textContent = `${
      mine.filter((task) => task.completed).length
    } of ${mine.length} done`;
  }

  updateVisibility() {
    const show = state.get("showTodo");
    this.els.btn.classList.toggle("hidden", !show);
    if (!show) this.close();
    this.renderPinned();
  }
}
// [src/modules/todo.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
