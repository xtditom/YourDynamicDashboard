// Identity of the items in YDD's stored lists. Every change to a list names the
// item it means, so that it still means that item after another tab's change.

const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const hasId = ({ id }) =>
  (typeof id === "string" && id !== "") ||
  (typeof id === "number" && Number.isFinite(id) && id !== 0);

// FNV-1a. Only has to be the same in every tab.
function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function newItemId() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Gives an id to every item that has none, or shares another's. The id comes
// from the item's content and how many like it came before, so that all tabs
// agree on it before it is first saved.
export function assignItemIds(items, prefix, contentOf) {
  const taken = new Set();
  const kept = items.map((item) => {
    if (!isObject(item) || !hasId(item) || taken.has(String(item.id))) {
      return false;
    }
    taken.add(String(item.id));
    return true;
  });
  const next = new Map();
  return items.map((item, index) => {
    if (kept[index] || !isObject(item)) return item;
    const base = `${prefix}-${hashText(contentOf(item))}`;
    let occurrence = next.get(base) || 0;
    while (taken.has(`${base}-${occurrence}`)) occurrence += 1;
    next.set(base, occurrence + 1);
    taken.add(`${base}-${occurrence}`);
    return { ...item, id: `${base}-${occurrence}` };
  });
}

export const indexOfItem = (list, id) =>
  list.findIndex((item) => String(item?.id) === String(id));

// An editor may name an item by its id, or by its place in the list this tab has.
export function itemByRef(list, ref) {
  if (typeof ref === "number") return list[ref];
  return list[indexOfItem(list, ref)];
}

// The new list with one item taken to where `targetId` is, or undefined if
// either is gone.
export function moveItem(list, id, targetId) {
  const from = indexOfItem(list, id);
  const to = indexOfItem(list, targetId);
  if (from < 0 || to < 0 || from === to) return undefined;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
// The saved themes without one, renumbered; undefined if it is already gone.
export function withoutSavedTheme(themes, id) {
  const next = themes.filter((theme) => theme.id !== id);
  if (next.length === themes.length) return undefined;
  return next.map((theme, index) => ({
    ...theme,
    name: `Preset ${index + 1}`,
  }));
}
// [src/items.js] YourDynamicDashboard V3.0.0 (Ditom Baroi Antu - 2025-26)
