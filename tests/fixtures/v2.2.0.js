// Stored data as YDD v2.2.0 left it: JSON values, no state version keys, no
// shortcut limit. Its backup file was simply a dump of all of localStorage.

const favicon = (url) =>
  `https://www.google.com/s2/favicons?sz=64&domain=${new URL(url).hostname}`;

export function webShortcuts(count) {
  return Array.from({ length: count }, (_, index) => {
    const url = `https://site${index + 1}.example.com/`;
    return { name: `Site ${index + 1}`, url, icon: favicon(url) };
  });
}

// 27 shortcuts, including two that are not web links, placed within the first 20
// so that their loss is separate from the loss caused by the limit of 20.
export function shortcuts27() {
  const list = webShortcuts(27);
  list[2] = {
    name: "Browser bookmarks",
    url: "chrome://bookmarks/",
    icon: "assets/icons/icon32.png",
  };
  list[6] = {
    name: "Local notes",
    url: "file:///C:/Users/example/notes.html",
    icon: "assets/icons/icon32.png",
  };
  return list;
}

export function v220Storage(shortcuts = shortcuts27()) {
  return {
    userShortcuts: JSON.stringify(shortcuts),
    todos: JSON.stringify([
      { id: 1735689600000, text: "Buy milk", completed: false, pinned: true },
      { id: 1735689600001, text: "Call home", completed: true, pinned: false },
    ]),
    userName: JSON.stringify("Alex"),
    shortcutsPosition: JSON.stringify("left"),
    searchProvider: JSON.stringify({ id: "google", type: "engines" }),
    activeToolTab: "ai",
    hideGpsConsent: "true",
  };
}
