// On-device cache of opened files, so a photo you've already viewed opens
// instantly instead of being downloaded again (like KeepSafe).
//
// Stores the exact *encrypted* chunks from R2, so nothing readable is written
// to disk. Bounded by a size cap; the least recently viewed files go first.

const DB = "keepvault-files";
export const CACHE_CAP = 1024 * 1024 * 1024; // 1 GB

interface Entry {
  id: string; // item id
  bytes: number;
  used: number; // last opened (ms)
  chunks: number;
}

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("chunks");
      req.result.createObjectStore("entries", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function run<T>(store: "chunks" | "entries", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function getCachedChunk(key: string): Promise<ArrayBuffer | undefined> {
  try {
    return await run<ArrayBuffer | undefined>("chunks", "readonly", (s) => s.get(key));
  } catch {
    return undefined;
  }
}

export async function putCachedChunk(key: string, data: ArrayBuffer): Promise<void> {
  try {
    await run("chunks", "readwrite", (s) => s.put(data, key));
  } catch {
    /* quota or private mode: caching is best-effort */
  }
}

const chunkKeys = (id: string, chunks: number) => Array.from({ length: chunks }, (_, n) => `v1/f/${id}/${n}`);

/** Mark a fully cached file as just used, then trim the cache to the cap. */
export async function touchFile(id: string, bytes: number, chunks: number): Promise<void> {
  try {
    await run("entries", "readwrite", (s) => s.put({ id, bytes, chunks, used: Date.now() } satisfies Entry));
    await evict();
  } catch {
    /* best-effort */
  }
}

async function evict() {
  const entries = (await run<Entry[]>("entries", "readonly", (s) => s.getAll())).sort((a, b) => b.used - a.used);
  let total = 0;
  for (const e of entries) {
    total += e.bytes;
    if (total > CACHE_CAP) await dropFile(e.id, e.chunks);
  }
}

export async function dropFile(id: string, chunks: number): Promise<void> {
  try {
    for (const k of chunkKeys(id, chunks)) await run("chunks", "readwrite", (s) => s.delete(k));
    await run("entries", "readwrite", (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

export async function fileCacheSize(): Promise<{ files: number; bytes: number }> {
  try {
    const entries = await run<Entry[]>("entries", "readonly", (s) => s.getAll());
    return { files: entries.length, bytes: entries.reduce((n, e) => n + e.bytes, 0) };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

export async function clearFileCache(): Promise<void> {
  try {
    await run("chunks", "readwrite", (s) => s.clear());
    await run("entries", "readwrite", (s) => s.clear());
  } catch {
    /* ignore */
  }
}
