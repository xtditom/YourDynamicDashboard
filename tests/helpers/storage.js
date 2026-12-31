// In-memory stand-in for window.localStorage. Tests never touch real browser data.

const sizeOf = (data) =>
  [...data].reduce((total, [key, value]) => total + key.length + value.length, 0);

export class MemoryStorage {
  #data = new Map();

  constructor(initial = {}) {
    for (const [key, value] of Object.entries(initial)) {
      this.#data.set(key, String(value));
    }
    // Set to true to make every write fail, as a full or blocked storage does.
    this.full = false;
    // Set to a size in characters to model a storage that runs out of room:
    // removing or shrinking values frees space again.
    this.quota = Infinity;
    // Every successful mutation, so tests can assert that reading wrote nothing.
    this.writes = [];
  }

  get size() {
    return sizeOf(this.#data);
  }

  get length() {
    return this.#data.size;
  }

  key(index) {
    return [...this.#data.keys()][index] ?? null;
  }

  getItem(key) {
    return this.#data.has(String(key)) ? this.#data.get(String(key)) : null;
  }

  setItem(key, value) {
    if (this.full) {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    const next = new Map(this.#data).set(String(key), String(value));
    if (sizeOf(next) > this.quota && sizeOf(next) > this.size) {
      throw new DOMException("Storage is full.", "QuotaExceededError");
    }
    this.#data = next;
    this.writes.push(["set", String(key)]);
  }

  removeItem(key) {
    if (this.#data.delete(String(key))) {
      this.writes.push(["remove", String(key)]);
    }
  }

  clear() {
    this.#data.clear();
    this.writes.push(["clear"]);
  }

  snapshot() {
    return Object.fromEntries(this.#data);
  }
}
// [tests/helpers/storage.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
