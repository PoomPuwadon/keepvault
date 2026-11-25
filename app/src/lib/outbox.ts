// Durable upload outbox.
//
// Picked photos are encrypted immediately and written here (IndexedDB) as the
// exact ciphertext objects that go to R2. The uploader only needs the API
// token, so it keeps going while the vault is locked and resumes after the
// app is closed. Adding the finished items to the encrypted index needs the
// vault key, so that "commit" step happens on the next unlock
// (Vault.commitOutbox).

import type { Api } from "./api";
import { markCached, putCachedChunk } from "./filecache";
import { cachePut } from "./idb";

export interface OutboxRecord {
  id: string;
  /** R2 keys still waiting to upload. Empty = uploaded, waiting to be committed. */
  keys: string[];
  total: number;
  /** Encrypted Item JSON; AAD is `outbox/<id>`. */
  meta: ArrayBuffer;
  /** false while still encrypting; such records are discarded on the next launch. */
  ready: boolean;
  hasThumb?: boolean;
  /** Bytes of chunk ciphertext copied into the file cache as they upload. */
  cachedBytes?: number;
  created: number;
}

const DB = "keepvault-outbox";
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("records", { keyPath: "id" });
      req.result.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function run<T>(store: "records" | "blobs", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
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

export const putBlob = (key: string, data: ArrayBuffer) => run("blobs", "readwrite", (s) => s.put(data, key));
export const getBlob = (key: string) => run<ArrayBuffer | undefined>("blobs", "readonly", (s) => s.get(key));
export const deleteBlob = (key: string) => run("blobs", "readwrite", (s) => s.delete(key));
export const putRecord = (r: OutboxRecord) => run("records", "readwrite", (s) => s.put(r));
export const listRecords = () => run<OutboxRecord[]>("records", "readonly", (s) => s.getAll());
export const deleteRecord = (id: string) => run("records", "readwrite", (s) => s.delete(id));

export async function clearOutbox() {
  await run("records", "readwrite", (s) => s.clear());
  await run("blobs", "readwrite", (s) => s.clear());
}

// --- uploader -----------------------------------------------------------------

type Listener = () => void;

class Uploader {
  private api: Api | null = null;
  private running = false;
  private retryTimer = 0;
  private backoff = 10_000;
  private listeners = new Set<Listener>();
  /** Bumped on every change so React can re-read the outbox. */
  version = 0;
  lastError = "";

  /** Call once per launch with the device's API client. Safe to call again. */
  async start(api: Api) {
    const first = !this.api;
    this.api = api;
    if (first) {
      await this.discardIncomplete();
      window.addEventListener("online", () => this.kick());
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && this.kick());
    }
    this.kick();
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  changed() {
    this.emit();
  }

  /** Records left half-written by an app that closed mid-encryption can never finish. */
  private async discardIncomplete() {
    for (const r of await listRecords()) {
      if (r.ready) continue;
      for (const k of r.keys) await deleteBlob(k);
      await deleteRecord(r.id);
    }
  }

  kick() {
    clearTimeout(this.retryTimer);
    void this.drain();
  }

  private async drain() {
    if (this.running || !this.api) return;
    this.running = true;
    try {
      for (;;) {
        const todo = (await listRecords()).filter((r) => r.ready && r.keys.length).sort((a, b) => a.created - b.created);
        if (!todo.length) break;
        for (const rec of todo) {
          while (rec.keys.length) {
            const key = rec.keys[0];
            const blob = await getBlob(key);
            if (blob) {
              await this.api.put(key, new Uint8Array(blob));
              // Keep the uploaded ciphertext so this photo opens instantly on this device.
              if (key.startsWith("v1/f/")) {
                await putCachedChunk(key, blob);
                rec.cachedBytes = (rec.cachedBytes ?? 0) + blob.byteLength;
              } else if (key.startsWith("v1/t/")) await cachePut(key, blob);
            }
            await deleteBlob(key);
            rec.keys.shift();
            await putRecord(rec);
            this.emit();
          }
          const chunks = rec.total - (rec.hasThumb ? 1 : 0);
          if (chunks > 0) await markCached(rec.id, rec.cachedBytes ?? 0, chunks);
        }
      }
      this.lastError = "";
      this.backoff = 10_000;
    } catch (e) {
      // Offline or server error: keep everything and try again later.
      this.lastError = (e as Error).message;
      this.retryTimer = window.setTimeout(() => this.kick(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 5 * 60_000);
    } finally {
      this.running = false;
      this.emit();
    }
  }
}

export const uploader = new Uploader();
