// Just enough DOM to call YDD's event handlers in Node. It renders nothing and
// is not a browser: layout, focus rules and real events must be checked in one.

class FakeClassList {
  #names = new Set();

  add(...names) {
    names.forEach((name) => this.#names.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.#names.delete(name));
  }

  contains(name) {
    return this.#names.has(name);
  }

  toggle(name, force = !this.#names.has(name)) {
    if (force) this.#names.add(name);
    else this.#names.delete(name);
    return force;
  }
}

export class FakeElement {
  #listeners = new Map();
  #attributes = new Map();

  constructor(tagName = "div", id = "") {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.children = [];
    this.classList = new FakeClassList();
    this.dataset = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.innerHTML = "";
    this.textContent = "";
    const properties = new Map();
    this.style = {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: (name) => properties.delete(name),
      getPropertyValue: (name) => properties.get(name) ?? "",
    };
  }

  set className(value) {
    String(value).split(/\s+/).filter(Boolean).forEach((name) =>
      this.classList.add(name)
    );
  }

  addEventListener(type, listener) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, []);
    this.#listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this.#listeners.get(type) || [];
    this.#listeners.set(type, list.filter((item) => item !== listener));
  }

  listenerCount(type) {
    return (this.#listeners.get(type) || []).length;
  }

  // Calls the listeners of this element with an event aimed at `target`.
  fire(type, { target = this, ...rest } = {}) {
    const event = {
      type,
      target,
      currentTarget: this,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...rest,
    };
    (this.#listeners.get(type) || []).forEach((listener) => listener(event));
  }

  setAttribute(name, value) {
    this.#attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.#attributes.get(name) ?? null;
  }

  removeAttribute(name) {
    this.#attributes.delete(name);
  }

  hasAttribute(name) {
    return this.#attributes.has(name);
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  append(...children) {
    this.children.push(...children);
  }

  prepend(...children) {
    this.children.unshift(...children);
  }

  removeChild(child) {
    this.children = this.children.filter((item) => item !== child);
    return child;
  }

  replaceChild(next, previous) {
    const index = this.children.indexOf(previous);
    if (index === -1) this.children.push(next);
    else this.children[index] = next;
    return previous;
  }

  replaceChildren(...children) {
    this.children = children;
  }

  querySelector() {
    return null;
  }

  querySelectorAll() {
    return [];
  }

  closest() {
    return null;
  }

  contains(node) {
    return node === this || this.children.includes(node);
  }

  remove() {}
  focus() {}
  blur() {}
  select() {}
  click() {
    this.fire("click");
  }
}

export function createDocument() {
  const byId = new Map();
  const document = new FakeElement("#document");
  document.body = new FakeElement("body");
  document.documentElement = new FakeElement("html");
  document.head = new FakeElement("head");
  document.createElement = (tag) => new FakeElement(tag);
  document.createElementNS = (_namespace, tag) => new FakeElement(tag);
  document.getElementById = (id) => {
    if (!byId.has(id)) byId.set(id, new FakeElement("div", id));
    return byId.get(id);
  };
  return document;
}

// An `els` object in which every element exists and is created on first use.
export function lazyElements(preset = {}) {
  return new Proxy(preset, {
    get(target, name) {
      if (!(name in target) && typeof name === "string") {
        target[name] = new FakeElement("div", name);
      }
      return target[name];
    },
  });
}
// [tests/helpers/dom.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
