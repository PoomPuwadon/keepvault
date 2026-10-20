// Tiny IndexedDB cache for *encrypted* thumbnails, so the grid loads fast
// without re-downloading. Safe to keep on disk: it's ciphertext.

const DB = "keepvault";
const STORE = "thumbs";
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function cacheGet(key: string): Promise<ArrayBuffer | undefined> {
  try {
    return await tx("readonly", (s) => s.get(key) as IDBRequest<ArrayBuffer | undefined>);
  } catch {
    return undefined;
  }
}

export async function cachePut(key: string, value: ArrayBuffer): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put(value, key));
  } catch {
    /* cache is best-effort */
  }
}

export async function cacheDelete(key: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(key));
  } catch {
    /* ignore */
  }
}

export async function cacheClear(): Promise<void> {
  try {
    await tx("readwrite", (s) => s.clear());
  } catch {
    /* ignore */
  }
}
