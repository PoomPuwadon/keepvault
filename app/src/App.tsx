import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlbumView } from "./components/AlbumView";
import { Albums } from "./components/Albums";
import { LockScreen } from "./components/LockScreen";
import { Settings } from "./components/Settings";
import { Setup } from "./components/Setup";
import { ConfirmHost, Snackbar } from "./components/ui";
import { Viewer } from "./components/Viewer";
import { loadConfig, lockoutRemaining, recordFailedAttempt, resetAttempts, saveConfig, type DeviceConfig } from "./lib/config";
import { onBackButton, pickMedia } from "./lib/platform";
import { installPrivacyShield } from "./lib/privacy";
import { Api } from "./lib/api";
import { uploader } from "./lib/outbox";
import { syncOffline, Vault, type Item, type LockKind, type PendingItem } from "./lib/vault";

export const TRASH = "__trash__";

export type Nav = { screen: "albums" } | { screen: "album"; album: string } | { screen: "settings" };

/** A photo that isn't in the vault index yet. */
export interface Upload {
  id: string;
  name: string;
  album: string;
  progress: number; // of the current phase
  phase: "encrypting" | "uploading" | "uploaded";
  previewUrl?: string; // plaintext preview while encrypting (this session only)
  item?: Item; // once staged: has an encrypted local thumbnail
  error?: string;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function App() {
  const [cfg, setCfg] = useState<DeviceConfig | null>(loadConfig);
  const [vault, setVault] = useState<Vault | null>(null);
  const vaultRef = useRef<Vault | null>(null);
  vaultRef.current = vault;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const lock = useCallback(() => {
    vaultRef.current?.lock();
    vaultRef.current = null;
    setVault(null);
  }, []);

  // Uploads run from the encrypted outbox whether or not the vault is unlocked.
  useEffect(() => {
    if (cfg) uploader.start(new Api(cfg.apiBase, cfg.token)).catch(() => {});
  }, [cfg?.apiBase, cfg?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    installPrivacyShield({
      getAutoLockSec: () => cfgRef.current?.autoLockSec ?? 0,
      isUnlocked: () => !!vaultRef.current,
      onLock: lock,
    });
  }, [lock]);

  return (
    <>
      {!cfg ? (
        <Setup
          onReady={(v, c) => {
            setCfg(c);
            setVault(v);
          }}
        />
      ) : !vault ? (
        <Unlock cfg={cfg} setCfg={setCfg} onUnlock={setVault} />
      ) : (
        <Unlocked vault={vault} cfg={cfg} setCfg={setCfg} lock={lock} />
      )}
      <ConfirmHost />
    </>
  );
}

function Unlock({ cfg: cfgProp, setCfg, onUnlock }: { cfg: DeviceConfig; setCfg: (c: DeviceConfig) => void; onUnlock: (v: Vault) => void }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(0);
  const [exiting, setExiting] = useState(false);
  const skipRef = useRef<() => void>(() => {});
  const [wait, setWait] = useState(lockoutRemaining());
  let cfg = cfgProp;
  const kind = cfg.lockKind;

  useEffect(() => {
    if (wait <= 0) return;
    const t = setInterval(() => setWait(lockoutRemaining()), 500);
    return () => clearInterval(t);
  }, [wait]);

  const choose = (k: LockKind) => {
    const next = { ...cfg, lockKind: k };
    saveConfig(next);
    setCfg(next);
    setMessage("");
    setError(false);
  };

  return (
    <LockScreen
      kind={kind}
      message={
        wait > 0
          ? `Too many attempts. Try again in ${Math.ceil(wait / 1000)}s`
          : message || (kind === "pin" ? "Enter PIN" : "Draw pattern")
      }
      error={error || wait > 0}
      busy={busy}
      disabled={wait > 0}
      pinLength={kind === "pin" ? cfg.pinLength : undefined}
      resetKey={reset}
      exiting={exiting}
      onSkipExit={() => skipRef.current()}
      menu={[
        { label: "Pattern", checked: kind === "pattern", disabled: !cfg.keys.pattern, hint: "Set it up in Settings first", onSelect: () => choose("pattern") },
        { label: "PIN", checked: kind === "pin", disabled: !cfg.keys.pin, hint: "Set it up in Settings first", onSelect: () => choose("pin") },
      ]}
      onSubmit={async (value) => {
        setBusy(true);
        setError(false);
        setMessage("");
        try {
          const v = await Vault.unlock(cfg.apiBase, cfg.token, cfg.keys, kind, value);
          resetAttempts();
          if (kind === "pin" && cfg.pinLength !== value.length) {
            const next = { ...cfg, pinLength: value.length };
            saveConfig(next);
            setCfg(next);
            cfg = next;
          }
          v.purgeOldTrash().catch(() => {});
          // Pick up a PIN/pattern changed on another device.
          v.syncKeys(cfg.keys)
            .then((keys) => {
              if (!keys) return;
              const lockKind = keys[cfg.lockKind] ? cfg.lockKind : keys.primary;
              const samePin = JSON.stringify(keys.pin) === JSON.stringify(cfg.keys.pin);
              // A PIN changed elsewhere may have a different length: show the OK key until it's learned again.
              const next = { ...cfg, keys, lockKind, pinLength: samePin ? cfg.pinLength : undefined };
              saveConfig(next);
              setCfg(next);
            })
            .catch(() => {});
          if (reducedMotion()) return onUnlock(v);
          let done = false;
          const finish = () => !done && ((done = true), onUnlock(v));
          skipRef.current = finish;
          setExiting(true);
          setTimeout(finish, 320);
        } catch (e) {
          const msg = (e as Error).message;
          if (msg === "wrong_secret") {
            const n = recordFailedAttempt();
            setMessage(`Wrong ${kind === "pin" ? "PIN" : "pattern"}${n >= 3 ? ` (${n} attempts)` : ""}`);
            setWait(lockoutRemaining());
          } else {
            setMessage(navigator.onLine ? msg : "You're offline. Connect to unlock.");
          }
          setError(true);
          setReset((r) => r + 1);
          setBusy(false);
        }
      }}
    />
  );
}

function Unlocked({
  vault,
  cfg,
  setCfg,
  lock,
}: {
  vault: Vault;
  cfg: DeviceConfig;
  setCfg: (c: DeviceConfig) => void;
  lock: () => void;
}) {
  useSyncExternalStore(
    (fn) => vault.subscribe(fn),
    () => vault.version,
  );
  const [nav, setNav] = useState<Nav>({ screen: "albums" });
  const [viewer, setViewer] = useState<{ ids: string[]; index: number } | null>(null);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [staging, setStaging] = useState<Upload[]>([]);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [snack, setSnack] = useState<{ id: number; msg: string; undo?: () => void } | null>(null);
  const nextId = useRef(1);

  const toast = useCallback((msg: string, undo?: () => void) => setSnack({ id: Date.now(), msg, undo }), []);
  const go = (n: Nav) => {
    setSelection(null);
    setNav(n);
  };

  // Android back button: close the top-most layer.
  const state = useRef({ viewer, selection, nav });
  state.current = { viewer, selection, nav };
  useEffect(
    () =>
      onBackButton(() => {
        const s = state.current;
        if (document.querySelector(".sheet-backdrop")) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
          return true;
        }
        if (s.viewer) return setViewer(null), true;
        if (s.selection) return setSelection(null), true;
        if (s.nav.screen === "album" && s.nav.album === TRASH) return setNav({ screen: "settings" }), true;
        if (s.nav.screen !== "albums") return go({ screen: "albums" }), true;
        return false;
      }),
    [],
  );

  // Pull changes from other devices when coming back to the app.
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && vault.refresh().catch(() => {});
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [vault]);

  // Revoke plaintext previews when the vault locks/unmounts.
  const stagingRef = useRef(staging);
  stagingRef.current = staging;
  useEffect(() => () => stagingRef.current.forEach((u) => u.previewUrl && URL.revokeObjectURL(u.previewUrl)), []);

  // "Cache all photos": pick up photos added on other devices, a few seconds after changes settle.
  useEffect(() => {
    const t = setTimeout(() => syncOffline(vault), 4000);
    return () => clearTimeout(t);
  }, [vault, vault.version]);

  // Older items were dated by file time; quietly re-read their real "taken" dates.
  useEffect(() => {
    const t = setTimeout(() => vault.backfillTakenDates().catch(() => {}), 3000);
    return () => clearTimeout(t);
  }, [vault]);

  // Mirror the durable outbox, and commit finished uploads into the index.
  useEffect(() => {
    let live = true;
    let committing = false;
    const sync = async () => {
      const list = await vault.pendingItems().catch(() => [] as PendingItem[]);
      if (!live) return;
      setPending(list);
      if (list.some((p) => p.uploaded) && !committing) {
        committing = true;
        await vault.commitOutbox().catch(() => {});
        committing = false;
      }
    };
    sync();
    const unsub = uploader.subscribe(sync);
    return () => {
      live = false;
      unsub();
    };
  }, [vault]);

  const onImport = async (album: string) => {
    const files = await pickMedia();
    if (!files.length) return;
    const ids = files.map(() => `s${nextId.current++}`);
    setStaging((u) => [
      ...u,
      ...files.map((f, i) => ({
        id: ids[i],
        name: f.name,
        album,
        progress: 0,
        phase: "encrypting" as const,
        previewUrl: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined,
      })),
    ]);
    if (nav.screen !== "album" || nav.album !== album) go({ screen: "album", album });
    const done = (id: string) =>
      setStaging((u) =>
        u.filter((x) => {
          if (x.id !== id) return true;
          if (x.previewUrl) URL.revokeObjectURL(x.previewUrl);
          return false;
        }),
      );
    await vault.stageBatch(
      files,
      album,
      (i, f) => (f >= 1 ? done(ids[i]) : setStaging((u) => u.map((x) => (x.id === ids[i] ? { ...x, progress: f } : x)))),
      (i, message) => setStaging((u) => u.map((x) => (x.id === ids[i] ? { ...x, error: message } : x))),
    );
  };

  // Everything not yet in the index: still encrypting (this session) or in the outbox.
  const uploads: Upload[] = [
    ...staging,
    ...pending.map((p) => ({
      id: p.item.id,
      name: p.item.name,
      album: p.item.album,
      progress: p.progress,
      phase: (p.uploaded ? "uploaded" : "uploading") as Upload["phase"],
      item: p.item,
    })),
  ];
  const failed = staging.filter((u) => u.error);

  return (
    <div className="app-enter">
      {nav.screen === "albums" && <Albums vault={vault} go={go} uploads={uploads} onImport={onImport} />}
      {nav.screen === "album" && (
        <AlbumView
          key={nav.album}
          vault={vault}
          album={nav.album}
          go={(n) => (nav.album === TRASH && n.screen === "albums" ? go({ screen: "settings" }) : go(n))}
          openViewer={(ids, index) => setViewer({ ids, index })}
          onImport={onImport}
          uploads={uploads}
          selection={selection}
          setSelection={setSelection}
          toast={toast}
        />
      )}
      {nav.screen === "settings" && <Settings vault={vault} cfg={cfg} setCfg={setCfg} go={go} lock={lock} toast={toast} />}

      {viewer && (
        <Viewer
          vault={vault}
          ids={viewer.ids}
          start={viewer.index}
          onClose={() => setViewer(null)}
          toast={toast}
          pendingItems={pending.map((p) => p.item)}
        />
      )}

      {failed.length > 0 && !snack && (
        <Snackbar
          message={`${failed.length} item${failed.length > 1 ? "s" : ""} couldn't be added: ${failed[0].error}`}
          action="Dismiss"
          onDone={() => setStaging((u) => u.filter((x) => !x.error))}
        />
      )}
      {snack && (
        <Snackbar
          key={snack.id}
          message={snack.msg}
          action={snack.undo ? "Undo" : undefined}
          onAction={snack.undo}
          onDone={() => setSnack(null)}
        />
      )}
    </div>
  );
}
