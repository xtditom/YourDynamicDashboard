// Fits the shortcut bar to the window and tells the page how much room it takes.
// css/layout.css keeps the dashboard out of that room.

const MAX_PER_COLUMN = 12;
// Share of the window a bar may take before it scrolls.
const MAX_HEIGHT_SHARE = 0.3; // top and bottom
const MAX_WIDTH_SHARE = 0.22; // left and right
// What the columns need beside a side bar, as laid out by css/layout.css.
const TWO_COLUMNS_FROM = 1271;
const CARD_WIDTH = 510;
const MIN_CLOCK_WIDTH = 440;
const TWO_COLUMN_SPACE = 32 + 24 + 88; // between and on either side of them
const ONE_COLUMN_SPACE = 48;
const SCROLLBARS = 32; // of the page's content and of the bar itself
const SPACE = 8;
const EDGES = ["top", "bottom", "left", "right"];

// How many items of a size fit in a length.
const fitting = (length, size, gap) =>
  Math.max(1, Math.floor((length + gap) / (size + gap)));
const lengthOf = (count, size, gap) => count * size + (count - 1) * gap;

export class ShortcutLayout {
  constructor(container) {
    this.container = container;
    this.label = null;
    window.addEventListener("resize", () => this.update());
    // The clock's width, which side bars leave room for, depends on the font.
    document.fonts?.addEventListener?.("loadingdone", () => this.update());
    container.addEventListener("pointerover", (event) => this.showLabel(event));
    container.addEventListener("pointerout", () => this.hideLabel());
    container.addEventListener("scroll", () => this.hideLabel());
  }

  get edge() {
    return EDGES.find((edge) =>
      this.container.classList.contains(`position-${edge}`)
    );
  }

  update() {
    const { container } = this;
    const scrolled = container.scrollTop;
    this.hideLabel();
    container.classList.remove("is-scrolling");
    container.style.width = "";

    const icon = container.querySelector(".shortcut-icon");
    const edge = this.edge;
    // Nothing shown, or not laid out yet.
    if (!edge || !icon?.offsetHeight) return this.reserve(0);

    const style = getComputedStyle(container);
    const size = icon.offsetHeight;
    const gap = parseFloat(style.rowGap) || 0;
    const offset = parseFloat(style[edge]) || 0;
    const side = edge === "left" || edge === "right";
    const maxLength = side
      ? this.fitColumns(size, gap, offset)
      : this.fitRows(size, gap);
    if (maxLength) {
      container.style.setProperty("--shortcut-max-height", `${maxLength}px`);
      container.classList.add("is-scrolling");
      container.scrollTop = scrolled;
    }
    this.reserve(
      offset + (side ? container.offsetWidth : container.offsetHeight) + SPACE,
    );
  }

  // Top and bottom. Returns the height to scroll within, if it is needed.
  fitRows(size, gap) {
    const rows = Math.round(
      (this.container.offsetHeight + gap) / (size + gap),
    );
    const most = fitting(window.innerHeight * MAX_HEIGHT_SHARE, size, gap);
    return rows > most ? lengthOf(most, size, gap) : 0;
  }

  // Left and right. Sets the number in a column, keeping the bar clear of the
  // corner buttons, and the width. Returns the height to scroll within, if it is
  // needed.
  fitColumns(size, gap, offset) {
    const button = document.querySelector(".corner-button.top-left");
    const clear = button ? button.offsetTop + button.offsetHeight + SPACE : 0;
    const perColumn = Math.min(
      MAX_PER_COLUMN,
      fitting(window.innerHeight - 2 * clear, size, gap),
    );
    const width = window.innerWidth;
    const room = Math.min(
      width * MAX_WIDTH_SHARE,
      width - this.contentWidth(width) - offset - SPACE,
    );
    const columns = fitting(room, size, gap);
    const count = this.container.querySelectorAll(".shortcut-item").length;
    const needed = Math.ceil(count / perColumn);
    const scrolls = needed > columns;
    this.container.style.setProperty(
      "--shortcut-rows",
      scrolls ? Math.ceil(count / columns) : perColumn,
    );
    if (scrolls) return lengthOf(perColumn, size, gap);
    this.container.style.width = `${lengthOf(needed, size, gap)}px`;
    return 0;
  }

  contentWidth(width) {
    if (width < TWO_COLUMNS_FROM) {
      return CARD_WIDTH + ONE_COLUMN_SPACE + SCROLLBARS;
    }
    // A wide clock font makes the clock column wider.
    const clock = document.querySelector(".master-clock-container");
    return Math.max(MIN_CLOCK_WIDTH, clock?.offsetWidth || 0) + CARD_WIDTH +
      TWO_COLUMN_SPACE + SCROLLBARS;
  }

  reserve(length) {
    document.body.style.setProperty(
      "--shortcuts-extent",
      `${Math.ceil(length)}px`,
    );
  }

  showLabel(event) {
    this.hideLabel();
    if (!this.container.classList.contains("is-scrolling")) return;
    const item = event.target.closest?.(".shortcut-item");
    const text = item?.querySelector(".shortcut-label")?.textContent;
    if (!text) return;
    const label = document.createElement("span");
    label.className = "shortcut-label shortcut-floating-label";
    label.textContent = text;
    document.body.appendChild(label);
    this.label = label;

    const at = item.getBoundingClientRect();
    const own = label.getBoundingClientRect();
    const centreX = at.left + (at.width - own.width) / 2;
    const centreY = at.top + (at.height - own.height) / 2;
    const [left, top] = {
      top: [centreX, at.bottom + SPACE],
      bottom: [centreX, at.top - own.height - SPACE],
      left: [at.right + SPACE, centreY],
      right: [at.left - own.width - SPACE, centreY],
    }[this.edge];
    const within = (value, limit) =>
      Math.max(SPACE, Math.min(value, limit - SPACE));
    label.style.left = `${within(left, window.innerWidth - own.width)}px`;
    label.style.top = `${within(top, window.innerHeight - own.height)}px`;
  }

  hideLabel() {
    this.label?.remove();
    this.label = null;
  }
}
// [src/modules/shortcutLayout.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
