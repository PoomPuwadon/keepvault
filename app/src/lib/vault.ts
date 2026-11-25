import { Api, ApiError, PreconditionFailed } from "./api";
import {
  createVaultKey,
  decrypt,
  decryptJson,
  encrypt,
  encryptJson,
  randomId,
  unwrapVaultKey,
  wrapVaultKey,
  type Keyring,
} from "./crypto";
import { cacheClear, cacheDelete, cacheGet, cachePut } from "./idb";
import { dateFromName, fileReader, takenDate, type ReadAt } from "./dates";
import { clearFileCache, dropFile, getCachedChunk, keepAll, offliner, putCachedChunk, touchFile } from "./filecache";
import { analyze } from "./media";
import { deleteBlob, deleteRecord, getBlob, listRecords, putBlob, putRecord, uploader, type OutboxRecord } from "./outbox";

// R2 layout (everything except the keyring is AES-GCM ciphertext):
//   v1/keyring.json    wrapped vault key + KDF params, one per unlock method (PIN, pattern)
//   v1/index           encrypted JSON: albums + item metadata
//   v1/t/<id>          encrypted thumbnail (JPEG)
//   v1/f/<id>/<n>      encrypted file chunk n
const P = "v1/";
const KEYRING = `${P}keyring.json`;
const INDEX = `${P}index`;
const thumbKey = (id: string) => `${P}t/${id}`;
const chunkKey = (id: string, n: number) => `${P}f/${id}/${n}`;

export const CHUNK_SIZE = 4 * 1024 * 1024;
const PARALLEL = 3; // parallel chunk downloads in the viewer
const RECENT_FILES = 6; // decrypted files kept in memory for instant back-and-forth
const PREFETCH_MAX = 40 * 1024 * 1024; // don't prefetch big videos

export type LockKind = "pin" | "pattern";

/** The vault key, wrapped once per unlock method. Stored in R2 and on each device. */
export interface KeyringSet {
  v: 2;
  primary: LockKind;
  pin?: Keyring;
  pattern?: Keyring;
}

/** Upgrade a v1 single-PIN keyring. */
export function toKeyringSet(raw: Keyring | KeyringSet): KeyringSet {
  return "wrapped" in raw ? { v: 2, primary: "pin", pin: raw } : raw;
}

/** The secret fed to the KDF. Prefixing patterns keeps PIN "1234" and pattern 1-2-3-4 distinct. */
export function lockSecret(kind: LockKind, value: string): string {
  return kind === "pattern" ? `pattern:${value}` : value;
}

export type SortMode = "added" | "created" | "custom";
export type GroupMode = "none" | "day" | "month";

export interface Album {
  id: string;
  name: string;
  created: number;
  cover?: string; // item id; default is the first item in the album's sort order
  sort?: SortMode; // default "added"
  group?: GroupMode; // default "none"
  order?: string[]; // item ids, used when sort === "custom"
}

export interface Item {
  id: string;
  name: string;
  mime: string;
  size: number;
  album: string;
  taken: number; // when it was taken (EXIF / video header), else the file's lastModified
  added: number;
  chunks: number;
  thumb: boolean;
  w?: number;
  h?: number;
  dur?: number;
  trashed?: number;
  fav?: boolean;
  rot?: number; // clockwise degrees: 0, 90, 180, 270 (non-destructive)
  /** Where `taken` came from: the file's metadata, a date in its filename, or neither (file time kept). */
  dated?: "meta" | "name" | "none";
}

export interface VaultIndex {
  v: 1;
  albums: Album[];
  items: Item[];
}

export const MAIN_ALBUM = "main";

export interface PendingItem {
  item: Item;
  progress: number; // 0..1 uploaded
  uploaded: boolean; // in R2, waiting for commitOutbox()
}

const outboxAad = (id: string) => `outbox/${id}`;

function emptyIndex(): VaultIndex {
  return { v: 1, albums: [{ id: MAIN_ALBUM, name: "Main Album", created: Date.now() }], items: [] };
}

const te = new TextEncoder();
const td = new TextDecoder();

export class Vault {
  index: VaultIndex = emptyIndex();
  private confirmed: VaultIndex = emptyIndex();
  private pending: { fn: (idx: VaultIndex) => void; resolve: () => void; reject: (e: unknown) => void }[] = [];
  private saving = false;
  private refreshAfterSave = false;
  private etag = "";
  private listeners = new Set<() => void>();
  private thumbUrls = new Map<string, Promise<string | null>>();
  private recent = new Map<string, { promise: Promise<Blob>; progress: number; listeners: Set<(f: number) => void> }>();
  version = 0;

  private constructor(
    readonly api: Api,
    private key: CryptoKey,
    private token: string,
  ) {}

  // --- lifecycle ------------------------------------------------------------

  /** Checks the server and reports whether a vault already exists there. */
  static async probe(apiBase: string, token: string): Promise<KeyringSet | null> {
    const api = new Api(apiBase, token);
    if (!(await api.health().catch(() => false))) throw new Error("Can't reach the server. Check the URL.");
    try {
      const got = await api.get(KEYRING);
      return got ? toKeyringSet(JSON.parse(td.decode(got.data))) : null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw new Error("The access token was rejected.");
      throw e;
    }
  }

  static async create(
    apiBase: string,
    token: string,
    kind: LockKind,
    value: string,
  ): Promise<{ vault: Vault; keys: KeyringSet }> {
    const api = new Api(apiBase, token);
    const key = await createVaultKey();
    const keys: KeyringSet = { v: 2, primary: kind, [kind]: await wrapVaultKey(key, lockSecret(kind, value), token) };
    try {
      await api.put(KEYRING, te.encode(JSON.stringify(keys)), { createOnly: true });
    } catch (e) {
      if (e instanceof PreconditionFailed) throw new Error("A vault already exists on this server.");
      throw e;
    }
    const vault = new Vault(api, key, token);
    vault.etag = await api.put(INDEX, await encryptJson(key, vault.confirmed, INDEX));
    return { vault, keys };
  }

  /** Throws "wrong_secret" when the PIN/pattern doesn't unwrap the keyring. */
  static async unlock(apiBase: string, token: string, keys: KeyringSet, kind: LockKind, value: string): Promise<Vault> {
    const ring = keys[kind];
    if (!ring) throw new Error("wrong_secret");
    let key: CryptoKey;
    try {
      key = await unwrapVaultKey(ring, lockSecret(kind, value), token);
    } catch {
      throw new Error("wrong_secret");
    }
    const vault = new Vault(new Api(apiBase, token), key, token);
    await vault.refresh();
    return vault;
  }

  /** Set or replace one unlock method. The other method keeps working. */
  async setLock(keys: KeyringSet, kind: LockKind, value: string, makePrimary = false): Promise<KeyringSet> {
    const next: KeyringSet = {
      ...keys,
      [kind]: await wrapVaultKey(this.key, lockSecret(kind, value), this.token),
      primary: makePrimary ? kind : keys.primary,
    };
    await this.api.put(KEYRING, te.encode(JSON.stringify(next)));
    return next;
  }

  /** The server's keyring, if another device changed it. Call after unlocking. */
  async syncKeys(local: KeyringSet): Promise<KeyringSet | null> {
    const got = await this.api.get(KEYRING);
    if (!got) return null;
    const remote = toKeyringSet(JSON.parse(td.decode(got.data)));
    return JSON.stringify(remote) === JSON.stringify(local) ? null : remote;
  }

  /** Remove an unlock method; at least one must remain. */
  async removeLock(keys: KeyringSet, kind: LockKind): Promise<KeyringSet> {
    const other: LockKind = kind === "pin" ? "pattern" : "pin";
    if (!keys[other]) throw new Error("Set up another way to unlock first.");
    const next: KeyringSet = { ...keys, primary: other };
    delete next[kind];
    await this.api.put(KEYRING, te.encode(JSON.stringify(next)));
    return next;
  }

  /** Forget the key and every decrypted object URL. */
  lock() {
    for (const p of this.thumbUrls.values()) p.then((u) => u && URL.revokeObjectURL(u));
    this.thumbUrls.clear();
    this.recent.clear(); // decrypted files in memory
    this.listeners.clear();
    // Drop the reference; GC takes care of the CryptoKey.
    (this as unknown as { key: CryptoKey | null }).key = null;
  }

  async changePin(newPin: string): Promise<Keyring> {
    const keyring = await wrapVaultKey(this.key, newPin, this.token);
    await this.api.put(KEYRING, te.encode(JSON.stringify(keyring)));
    return keyring;
  }

  // --- index ----------------------------------------------------------------

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /**
   * The index is optimistic: `confirmed` is what R2 has, and `index` (what the
   * UI reads) is confirmed + the changes still being saved. Edits show up
   * instantly instead of after an encrypt-and-upload round trip.
   */
  private recompute() {
    const view = structuredClone(this.confirmed);
    for (const p of this.pending) p.fn(view);
    this.index = view;
    this.emit();
  }

  private async loadConfirmed() {
    const got = await this.api.get(INDEX);
    if (!got) {
      this.confirmed = emptyIndex();
      this.etag = await this.api.put(INDEX, await encryptJson(this.key, this.confirmed, INDEX), { createOnly: true });
    } else {
      this.confirmed = await decryptJson<VaultIndex>(this.key, got.data, INDEX);
      this.etag = got.etag;
    }
  }

  async refresh() {
    // A save in flight will land a newer index than the one we'd fetch; refresh after it.
    if (this.saving) {
      this.refreshAfterSave = true;
      return;
    }
    await this.loadConfirmed();
    this.recompute();
  }

  /**
   * Change the index. `fn` must only edit the index it's given: it runs once for
   * the on-screen copy and again for each save attempt.
   * The change is visible immediately; the returned promise
   * settles once it's saved to R2. Saves run one at a time; if another device
   * wrote in between (412), re-read and re-apply. If saving fails, the change
   * is rolled back and the promise rejects.
   */
  mutate(fn: (idx: VaultIndex) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.push({ fn, resolve, reject });
      this.recompute();
      void this.flush();
    });
  }

  private async flush() {
    if (this.saving) return;
    this.saving = true;
    // Captured so a change made just before auto-lock still gets saved.
    const key = this.key;
    try {
      while (this.pending.length) {
        const job = this.pending[0];
        for (let attempt = 1; ; attempt++) {
          const next = structuredClone(this.confirmed);
          job.fn(next);
          try {
            this.etag = await this.api.put(INDEX, await encryptJson(key, next, INDEX), { ifMatch: this.etag });
            this.confirmed = next;
            this.pending.shift();
            job.resolve();
            break;
          } catch (e) {
            if (e instanceof PreconditionFailed && attempt < 5) {
              await this.loadConfirmed();
              continue;
            }
            this.pending.shift();
            this.recompute(); // roll back the optimistic change
            job.reject(e instanceof PreconditionFailed ? new Error("The vault is busy on another device. Try again.") : e);
            break;
          }
        }
      }
    } finally {
      this.saving = false;
      this.recompute();
    }
    if (this.refreshAfterSave) {
      this.refreshAfterSave = false;
      await this.refresh().catch(() => {});
    }
  }

  // --- albums ---------------------------------------------------------------

  createAlbum(name: string) {
    const album: Album = { id: randomId(), name: name.trim() || "Untitled", created: Date.now() };
    return this.mutate((idx) => idx.albums.push(album)).then(() => album);
  }

  renameAlbum(id: string, name: string) {
    return this.mutate((idx) => {
      const a = idx.albums.find((x) => x.id === id);
      if (a) a.name = name.trim() || a.name;
    });
  }

  /** Albums can only be deleted once they're empty (trashed items don't count). */
  deleteAlbum(id: string) {
    if (id === MAIN_ALBUM) return Promise.reject(new Error("The main album can't be deleted."));
    if (albumItems(this.index, id).length) return Promise.reject(new Error("Move or delete its photos first."));
    return this.mutate((idx) => {
      idx.albums = idx.albums.filter((a) => a.id !== id);
      for (const it of idx.items) if (it.album === id) it.album = MAIN_ALBUM; // trashed leftovers
    });
  }

  setCover(albumId: string, itemId: string) {
    return this.updateAlbum(albumId, (a) => (a.cover = itemId));
  }

  setSort(albumId: string, sort: SortMode) {
    return this.updateAlbum(albumId, (a, idx) => {
      // Seed the custom order from what the person is looking at right now.
      if (sort === "custom" && !a.order?.length) a.order = sortItems(albumItems(idx, a.id), a).map((i) => i.id);
      a.sort = sort;
    });
  }

  setGroup(albumId: string, group: GroupMode) {
    return this.updateAlbum(albumId, (a) => (a.group = group));
  }

  /** Move `id` to position `to` in the album's custom order. */
  reorder(albumId: string, id: string, to: number) {
    return this.updateAlbum(albumId, (a, idx) => {
      const ids = sortItems(albumItems(idx, a.id), { ...a, sort: "custom" }).map((i) => i.id);
      const from = ids.indexOf(id);
      if (from < 0) return;
      ids.splice(from, 1);
      ids.splice(Math.max(0, Math.min(to, ids.length)), 0, id);
      a.order = ids;
      a.sort = "custom";
    });
  }

  private updateAlbum(id: string, fn: (a: Album, idx: VaultIndex) => void) {
    return this.mutate((idx) => {
      const a = idx.albums.find((x) => x.id === id);
      if (a) fn(a, idx);
    });
  }

  // --- items ----------------------------------------------------------------

  toggleFavorite(id: string) {
    return this.mutate((idx) => {
      const it = idx.items.find((i) => i.id === id);
      if (it) it.fav = !it.fav;
    });
  }

  /** Rotate 90° counter-clockwise, like the viewer's rotate button. Non-destructive. */
  rotate(id: string) {
    return this.mutate((idx) => {
      const it = idx.items.find((i) => i.id === id);
      if (it) it.rot = ((((it.rot ?? 0) - 90) % 360) + 360) % 360;
    });
  }

  /**
   * Encrypt a picked file into the durable outbox (see outbox.ts). Once this
   * resolves the photo survives closing the app; the uploader sends it to R2
   * and commitOutbox() adds it to the index.
   *
   * The key is captured up front so a file that's mid-encryption still
   * finishes if the vault auto-locks; otherwise the picked file would be lost.
   */
  /** Stage a whole pick, one file at a time, with the key captured once for the batch. */
  async stageBatch(
    files: File[],
    album: string,
    onProgress: (index: number, fraction: number) => void,
    onError: (index: number, message: string) => void,
  ) {
    const key = this.key;
    for (let i = 0; i < files.length; i++) {
      try {
        await this.stageFile(files[i], album, (f) => onProgress(i, f), key);
        onProgress(i, 1);
      } catch (e) {
        onError(i, (e as Error).message);
      }
    }
  }

  async stageFile(file: File, album: string, onProgress?: (fraction: number) => void, key = this.key): Promise<Item> {
    const id = randomId();
    const chunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const keys: string[] = [];
    const rec: OutboxRecord = { id, keys, total: 0, meta: new ArrayBuffer(0), ready: false, created: Date.now() };
    await putRecord(rec);

    const info = await analyze(file);
    if (info.thumb) {
      const k = thumbKey(id);
      const enc = await encrypt(key, await info.thumb.arrayBuffer(), k);
      keys.push(k);
      await putRecord({ ...rec, keys: [...keys] }); // so an interrupted stage can be cleaned up
      await putBlob(k, enc.buffer);
      cachePut(k, enc.buffer); // the grid can show it right away, before upload
    }
    for (let n = 0; n < chunks; n++) {
      const k = chunkKey(id, n);
      const plain = await file.slice(n * CHUNK_SIZE, (n + 1) * CHUNK_SIZE).arrayBuffer();
      keys.push(k);
      await putRecord({ ...rec, keys: [...keys] });
      await putBlob(k, (await encrypt(key, plain, k)).buffer);
      onProgress?.((n + 1) / chunks);
    }

    const mime = file.type || "application/octet-stream";
    const meta = await takenDate(mime, file.size, fileReader(file));
    const fromName = meta ? null : dateFromName(file.name);
    const shot = meta ?? fromName;
    const item: Item = {
      id,
      name: file.name || "untitled",
      mime,
      size: file.size,
      album,
      taken: shot ?? (file.lastModified || Date.now()),
      dated: meta ? "meta" : fromName ? "name" : "none",
      added: Date.now(),
      chunks,
      thumb: !!info.thumb,
      w: info.w,
      h: info.h,
      dur: Number.isFinite(info.dur) ? info.dur : undefined,
    };
    await putRecord({
      ...rec,
      keys: [...keys],
      total: keys.length,
      hasThumb: !!info.thumb,
      meta: (await encryptJson(key, item, outboxAad(id))).buffer,
      ready: true,
    });
    uploader.changed();
    uploader.kick();
    return item;
  }

  /** Photos staged on this device that aren't in the index yet, with upload progress. */
  async pendingItems(): Promise<PendingItem[]> {
    const out: PendingItem[] = [];
    for (const r of await listRecords()) {
      if (!r.ready) continue;
      try {
        const item = await decryptJson<Item>(this.key, r.meta, outboxAad(r.id));
        out.push({ item, progress: r.total ? 1 - r.keys.length / r.total : 0, uploaded: r.keys.length === 0 });
      } catch {
        /* staged under a different vault key (device was reconnected); ignore */
      }
    }
    return out;
  }

  /** Random-access reader over an item's encrypted chunks (local outbox copy first). */
  private chunkReader(item: Item): ReadAt {
    const cache = new Map<number, Promise<ArrayBuffer>>();
    const chunk = (n: number) => {
      let p = cache.get(n);
      if (!p) {
        const k = chunkKey(item.id, n);
        p = (async () => {
          const local = await getBlob(k);
          const enc = local ?? (await this.api.get(k))?.data;
          if (!enc) throw new Error("missing chunk");
          return decrypt(this.key, enc, k);
        })();
        cache.set(n, p);
      }
      return p;
    };
    return async (offset, length) => {
      const end = Math.min(item.size, offset + length);
      const out = new Uint8Array(Math.max(0, end - offset));
      for (let pos = offset; pos < end; ) {
        const n = Math.floor(pos / CHUNK_SIZE);
        const buf = new Uint8Array(await chunk(n));
        const from = pos - n * CHUNK_SIZE;
        const take = Math.min(buf.length - from, end - pos);
        out.set(buf.subarray(from, from + take), pos - offset);
        pos += take;
      }
      return out.buffer;
    };
  }

  /**
   * One-off fix for items imported before dates were read from metadata:
   * re-read the real "taken" date and save in batches. Stops quietly on lock.
   */
  async backfillTakenDates(): Promise<number> {
    let fixed = 0;
    // 1. Free: items with no metadata date but a date in the filename (no download needed).
    const named = this.index.items
      .filter((i) => i.dated === "none" && dateFromName(i.name))
      .map((i) => i.id);
    if (named.length) {
      await this.mutate((idx) => {
        for (const it of idx.items) {
          if (!named.includes(it.id) || it.dated !== "none") continue;
          it.taken = dateFromName(it.name)!;
          it.dated = "name";
        }
      });
      fixed += named.length; // counted here: mutate() may run its function more than once
    }
    // 2. Items never checked: read their metadata (decrypting just the chunks that hold it).
    const todo = this.index.items.filter((i) => !i.dated && (i.mime.startsWith("image/") || i.mime.startsWith("video/")));
    for (let i = 0; i < todo.length; i += 10) {
      const results: [string, number | null][] = [];
      for (const it of todo.slice(i, i + 10)) {
        if (!this.key) return fixed; // locked
        results.push([it.id, await takenDate(it.mime, it.size, this.chunkReader(it))]);
      }
      await this.mutate((idx) => {
        for (const [id, t] of results) {
          const it = idx.items.find((x) => x.id === id);
          if (!it || it.dated) continue;
          const fromName = t ? null : dateFromName(it.name);
          if (t || fromName) {
            it.taken = (t ?? fromName)!;
            it.dated = t ? "meta" : "name";
          } else it.dated = "none";
        }
      });
      fixed += results.filter(([id, t]) => t || dateFromName(todo.find((x) => x.id === id)!.name)).length;
    }
    return fixed;
  }

  /** Drop a photo that isn't backed up yet: removes it from the outbox (and R2, if partly sent). */
  async cancelPending(id: string) {
    const rec = (await listRecords()).find((r) => r.id === id);
    if (!rec) return;
    await deleteRecord(id);
    for (const k of rec.keys) await deleteBlob(k);
    const sent: string[] = [thumbKey(id)];
    for (let n = 0; n < (rec.total || 1); n++) sent.push(chunkKey(id, n));
    this.api.delete(sent).catch(() => {}); // anything already uploaded; best effort
    cacheDelete(thumbKey(id));
    uploader.changed();
  }

  /** Add every fully uploaded outbox item to the index in one write. */
  async commitOutbox(): Promise<number> {
    const done = (await listRecords()).filter((r) => r.ready && r.keys.length === 0);
    if (!done.length) return 0;
    const items: Item[] = [];
    for (const r of done) {
      try {
        items.push(await decryptJson<Item>(this.key, r.meta, outboxAad(r.id)));
      } catch {
        /* not ours */
      }
    }
    await this.mutate((idx) => {
      const have = new Set(idx.items.map((i) => i.id));
      for (const it of items) {
        if (have.has(it.id)) continue;
        if (!idx.albums.some((a) => a.id === it.album)) it.album = MAIN_ALBUM;
        idx.items.push(it);
      }
    });
    for (const r of done) await deleteRecord(r.id);
    uploader.changed();
    return items.length;
  }

  thumbUrl(item: Item): Promise<string | null> {
    if (!item.thumb) return Promise.resolve(null);
    let p = this.thumbUrls.get(item.id);
    if (!p) {
      p = (async () => {
        const k = thumbKey(item.id);
        let enc = await cacheGet(k);
        if (!enc) {
          const got = await this.api.get(k);
          if (!got) return null;
          enc = got.data;
          cachePut(k, enc);
        }
        const plain = await decrypt(this.key, enc, k);
        return URL.createObjectURL(new Blob([plain], { type: "image/jpeg" }));
      })().catch(() => null);
      this.thumbUrls.set(item.id, p);
    }
    return p;
  }

  /**
   * The decrypted file. Fast paths first: recently opened files are kept in
   * memory (cleared on lock), and every opened file's encrypted chunks are kept
   * on the device (filecache.ts), so reopening never waits for the network.
   * The work isn't tied to one caller, so a prefetch and the viewer share it
   * and switching photos doesn't throw away a half-finished download.
   */
  fileBlob(item: Item, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Blob> {
    let job = this.recent.get(item.id);
    if (job) {
      this.recent.delete(item.id); // re-insert = most recently used
      this.recent.set(item.id, job);
    } else {
      job = { listeners: new Set(), progress: 0, promise: Promise.resolve(new Blob()) };
      const j = job;
      j.promise = this.loadFile(item, (f) => {
        j.progress = f;
        j.listeners.forEach((l) => l(f));
      });
      j.promise.catch(() => this.recent.get(item.id) === j && this.recent.delete(item.id));
      this.recent.set(item.id, j);
      // Keep only a handful of decrypted files in memory.
      while (this.recent.size > RECENT_FILES) this.recent.delete(this.recent.keys().next().value!);
    }
    if (onProgress) {
      const l = onProgress;
      onProgress(job.progress);
      job.listeners.add(l);
      job.promise.finally(() => job!.listeners.delete(l));
      signal?.addEventListener("abort", () => job!.listeners.delete(l), { once: true });
    }
    return job.promise;
  }

  /** Warm the next/previous photo while one is on screen. */
  prefetch(item: Item | undefined) {
    if (!item || item.size > PREFETCH_MAX || this.recent.has(item.id)) return;
    this.fileBlob(item).catch(() => {});
  }

  private async loadFile(item: Item, onProgress: (fraction: number) => void): Promise<Blob> {
    const key = this.key;
    const parts: ArrayBuffer[] = new Array(item.chunks);
    let done = 0;
    await pool(item.chunks, PARALLEL, async (n) => {
      const k = chunkKey(item.id, n);
      let enc = (await getBlob(k)) ?? (await getCachedChunk(k));
      if (!enc) {
        const got = await this.api.get(k);
        if (!got) throw new Error("A part of this file is missing on the server.");
        enc = got.data;
        void putCachedChunk(k, enc); // ciphertext only
      }
      parts[n] = await decrypt(key, enc, k);
      done++;
      onProgress(done / item.chunks);
    });
    void touchFile(item.id, item.size, item.chunks);
    return new Blob(parts, { type: item.mime });
  }

  trash(ids: string[]) {
    const set = new Set(ids);
    const now = Date.now();
    return this.mutate((idx) => idx.items.forEach((it) => set.has(it.id) && (it.trashed = now)));
  }

  restore(ids: string[]) {
    const set = new Set(ids);
    return this.mutate((idx) =>
      idx.items.forEach((it) => {
        if (!set.has(it.id)) return;
        delete it.trashed;
        if (!idx.albums.some((a) => a.id === it.album)) it.album = MAIN_ALBUM;
      }),
    );
  }

  move(ids: string[], album: string) {
    const set = new Set(ids);
    return this.mutate((idx) => idx.items.forEach((it) => set.has(it.id) && (it.album = album)));
  }

  async deleteForever(ids: string[]) {
    const set = new Set(ids);
    const doomed = this.index.items.filter((it) => set.has(it.id));
    // Drop from the index first so a crash can only leave orphaned ciphertext, never broken entries.
    await this.mutate((idx) => (idx.items = idx.items.filter((it) => !set.has(it.id))));
    const keys: string[] = [];
    for (const it of doomed) {
      for (let n = 0; n < it.chunks; n++) keys.push(chunkKey(it.id, n));
      if (it.thumb) {
        keys.push(thumbKey(it.id));
        cacheDelete(thumbKey(it.id));
      }
      void dropFile(it.id, it.chunks);
      this.recent.delete(it.id);
      this.thumbUrls.get(it.id)?.then((u) => u && URL.revokeObjectURL(u));
      this.thumbUrls.delete(it.id);
    }
    if (keys.length) await this.api.delete(keys);
  }

  /** Items trashed more than 30 days ago are purged on unlock. */
  async purgeOldTrash() {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    const old = this.index.items.filter((it) => it.trashed && it.trashed < cutoff).map((it) => it.id);
    if (old.length) await this.deleteForever(old);
  }

  static async clearLocalCache() {
    await cacheClear();
    await clearFileCache();
  }
}

async function pool(count: number, width: number, fn: (i: number) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(width, count) }, async () => {
    while (next < count) await fn(next++);
  });
  await Promise.all(workers);
}

/** Keep the "Cache all photos" copy up to date with the vault (no-op when that's off). */
export function syncOffline(vault: Vault) {
  if (!keepAll()) return;
  const files = vault.index.items
    .filter((i) => !i.trashed)
    .map((i) => ({ id: i.id, size: i.size, chunks: i.chunks, thumb: i.thumb }));
  void offliner.sync(vault.api, files);
}

// --- queries shared by the UI ----------------------------------------------

export function albumItems(idx: VaultIndex, albumId: string): Item[] {
  return idx.items.filter((i) => !i.trashed && i.album === albumId);
}

export function sortItems(items: Item[], album: Pick<Album, "sort" | "order">): Item[] {
  const list = [...items];
  switch (album.sort ?? "added") {
    case "created":
      return list.sort((a, b) => b.taken - a.taken);
    case "custom": {
      const pos = new Map((album.order ?? []).map((id, i) => [id, i]));
      // Items not placed yet (new imports) come first, newest first.
      const key = (i: Item) => pos.get(i.id) ?? -i.added;
      return list.sort((a, b) => key(a) - key(b));
    }
    default:
      return list.sort((a, b) => b.added - a.added);
  }
}

export function albumCover(idx: VaultIndex, album: Album): Item | undefined {
  const items = albumItems(idx, album.id);
  return items.find((i) => i.id === album.cover) ?? sortItems(items, album)[0];
}
