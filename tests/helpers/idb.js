// Enough of IndexedDB to run src/secondStorage.js in Node: one object store per
// name, out-of-line keys, and transactions that run one at a time and are all or
// nothing. A real browser does more; tests/run-wallpaper.js covers that.

export function createIndexedDB() {
  const databases = new Map();
  let queue = Promise.resolve();
  const later = () => new Promise((resolve) => setTimeout(resolve, 0));

  const fake = {
    // Set to (operation, key) => true to make that request fail.
    fail: null,
    // The stored value, read directly.
    read(key, store = "images", name = "YDD_Storage") {
      return databases.get(name)?.get(store)?.get(key);
    },
    write(key, value, store = "images", name = "YDD_Storage") {
      if (!databases.has(name)) databases.set(name, new Map());
      if (!databases.get(name).has(store)) {
        databases.get(name).set(store, new Map());
      }
      databases.get(name).get(store).set(key, value);
    },
    open(name) {
      const request = {};
      setTimeout(() => {
        const created = !databases.has(name);
        if (created) databases.set(name, new Map());
        request.result = connection(databases.get(name));
        if (created) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      }, 0);
      return request;
    },
  };

  function connection(stores) {
    return {
      objectStoreNames: { contains: (store) => stores.has(store) },
      createObjectStore: (store) => stores.set(store, new Map()),
      close() {},
      transaction: (storeName) => transaction(stores, storeName),
    };
  }

  function transaction(stores, storeName) {
    const requests = [];
    let aborted = false;
    let staged = null;
    const make = (operation, key, run) => {
      const request = {};
      requests.push({ request, operation, key, run });
      return request;
    };
    const handle = {
      error: null,
      abort() {
        aborted = true;
      },
      objectStore: () => ({
        get: (key) => make("get", key, () => staged.get(key)),
        put: (value, key) =>
          make("put", key, () => void staged.set(key, value)),
        delete: (key) => make("delete", key, () => void staged.delete(key)),
      }),
    };

    const execute = async () => {
      // The caller attaches its handlers first.
      await later();
      if (!stores.has(storeName)) stores.set(storeName, new Map());
      staged = new Map(stores.get(storeName));
      while (requests.length && !aborted) {
        const { request, operation, key, run } = requests.shift();
        if (fake.fail?.(operation, key)) {
          request.error = new DOMException(
            `${operation} of ${key} failed`,
            "QuotaExceededError",
          );
          handle.error = request.error;
          request.onerror?.({ target: request });
          aborted = true;
          handle.onerror?.({ target: request });
          break;
        }
        request.result = run();
        request.onsuccess?.({ target: request });
      }
      if (aborted) handle.onabort?.();
      else {
        stores.set(storeName, staged);
        handle.oncomplete?.();
      }
    };
    queue = queue.then(execute).catch((error) => console.error(error));
    return handle;
  }

  return fake;
}
// [tests/helpers/idb.js] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
