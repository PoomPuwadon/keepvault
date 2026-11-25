// On-device cache of opened files, so a photo you've already viewed opens
// instantly instead of being downloaded again (like KeepSafe).
//
// Stores the exact *encrypted* chunks from R2, so nothing readable is written
// to disk. Bounded by a size cap; the least recently viewed files go first.

import type { Api } from "./api";
import { cacheGet, cachePut } from "./idb";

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
  if (keepAll()) return; // "Keep all photos on this device": never trim
  const entries = (await run<Entry[]>("entries", "readonly", (s) => s.getAll())).sort((a, b) => b.used - a.used);
  let total = 0;
  for (const e of entries) {
    total += e.bytes;
    if (total > CACHE_CAP) await dropFile(e.id, e.chunks);
  }
}

/** Record a file whose chunks are already cached (e.g. just uploaded from this device). */
export async function markCached(id: string, bytes: number, chunks: number): Promise<void> {
  await touchFile(id, bytes, chunks);
}

export async function isCached(id: string): Promise<boolean> {
  try {
    return !!(await run<Entry | undefined>("entries", "readonly", (s) => s.get(id)));
  } catch {
    return false;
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

// --- "Keep all photos on this device" -------------------------------------------

const KEEP_ALL = "keepvault.keep-all.v1";

export function keepAll(): boolean {
  return localStorage.getItem(KEEP_ALL) === "1";
}

export async function setKeepAll(on: boolean) {
  if (on) {
    localStorage.setItem(KEEP_ALL, "1");
    // Ask the browser not to clear this storage when the phone runs low.
    await navigator.storage?.persist?.().catch(() => false);
  } else {
    localStorage.removeItem(KEEP_ALL);
    offliner.stop();
    await evict(); // back to the normal 1 GB of recent photos
  }
}

export interface OfflineFile {
  id: string;
  size: number;
  chunks: number;
  thumb: boolean;
}

/**
 * Downloads every file's encrypted chunks (and thumbnail) into the cache.
 * Needs only the API token, so it keeps going while the vault is locked.
 */
class Offliner {
  state = { running: false, done: 0, total: 0, bytesDone: 0, bytesTotal: 0, error: "" };
  private listeners = new Set<() => void>();
  private stopped = false;
  private queued: { api: Api; files: OfflineFile[] } | null = null;

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.state = { ...this.state };
    this.listeners.forEach((l) => l());
  }

  stop() {
    this.stopped = true;
  }

  /** Bring the cache up to date with `files`. Safe to call repeatedly. */
  async sync(api: Api, files: OfflineFile[]) {
    if (this.state.running) {
      this.queued = { api, files }; // run again with the latest list when this pass ends
      return;
    }
    this.stopped = false;
    const missing: OfflineFile[] = [];
    for (const f of files) if (!(await isCached(f.id))) missing.push(f);
    this.state = {
      running: missing.length > 0,
      done: 0,
      total: missing.length,
      bytesDone: 0,
      bytesTotal: missing.reduce((n, f) => n + f.size, 0),
      error: "",
    };
    this.emit();
    try {
      for (const f of missing) {
        if (this.stopped || !keepAll()) break;
        if (f.thumb) {
          const tk = `v1/t/${f.id}`;
          if (!(await cacheGet(tk))) {
            const got = await api.get(tk);
            if (got) await cachePut(tk, got.data);
          }
        }
        for (let n = 0; n < f.chunks; n++) {
          const k = `v1/f/${f.id}/${n}`;
          if (await getCachedChunk(k)) continue;
          const got = await api.get(k);
          if (!got) throw new Error("A file is missing on the server");
          await putCachedChunk(k, got.data);
        }
        await run("entries", "readwrite", (s) => s.put({ id: f.id, bytes: f.size, chunks: f.chunks, used: Date.now() } satisfies Entry));
        this.state.done++;
        this.state.bytesDone += f.size;
        this.emit();
      }
    } catch (e) {
      this.state.error = (e as Error).message;
    } finally {
      this.state.running = false;
      this.emit();
    }
    const next = this.queued;
    this.queued = null;
    if (next && keepAll() && !this.stopped) await this.sync(next.api, next.files);
  }
}

export const offliner = new Offliner();
