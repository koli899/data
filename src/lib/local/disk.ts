/** Larger things about local databases: copies, pasted structures and queries. They stay in this browser's IndexedDB. */
const STORE = "things";
let opened: Promise<IDBDatabase> | null = null;

const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("quarry-local", 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => { opened = null; reject(new Error("This browser doesn't let this page keep data here. A private window can be the reason.")); };
}));

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, give: (value: T) => void) => void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let result: T;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = transaction.onerror = () =>
      reject(new Error(transaction.error?.name === "QuotaExceededError" ? "This browser has no room left for it. Delete a copy you no longer need, or free some disk space." : "This browser couldn't save it."));
    work(transaction.objectStore(STORE), (value) => { result = value; });
  });
}

export const read = <T>(key: string) => run<T | undefined>("readonly", (store, give) => { const r = store.get(key); r.onsuccess = () => give(r.result as T | undefined); });
export const write = (key: string, value: unknown) => run<void>("readwrite", (store) => { store.put(value, key); });
export const remove = (key: string) => run<void>("readwrite", (store) => { store.delete(key); });
/** Reads and writes in one step, so that two tabs don't undo each other's changes. */
export const update = <T>(key: string, change: (before: T | undefined) => T) =>
  run<T>("readwrite", (store, give) => { const r = store.get(key); r.onsuccess = () => { const next = change(r.result as T | undefined); store.put(next, key); give(next); }; });
