export function resetStorage() {
  if (typeof window === "undefined") return;

  const clearStorage = (storage: Storage | undefined) => {
    if (!storage) return;
    if (typeof storage.clear === "function") {
      storage.clear();
      return;
    }
    if (
      typeof storage.length !== "number" ||
      typeof storage.key !== "function" ||
      typeof storage.removeItem !== "function"
    ) {
      return;
    }

    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key) {
        keys.push(key);
      }
    }
    keys.forEach((key) => storage.removeItem(key));
  };

  clearStorage(window.localStorage);
  clearStorage(window.sessionStorage);
}
