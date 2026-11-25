import { HardDriveDownloadIcon, ChevronLeftIcon, ChevronRightIcon, CloudIcon, GripIcon, HashIcon, ImageOffIcon, LockIcon, LogOutIcon, ServerIcon, TimerIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { TRASH, type Nav } from "../App";
import { clearConfig, saveConfig, type DeviceConfig } from "../lib/config";
import { formatBytes } from "../lib/media";
import { fileCacheSize, keepAll, offliner, setKeepAll } from "../lib/filecache";
import { clearOutbox, listRecords } from "../lib/outbox";
import { isIOS, isNative, isStandalonePWA } from "../lib/platform";
import { syncOffline, Vault, type LockKind } from "../lib/vault";
import { LockScreen } from "./LockScreen";
import { askConfirm, Glass, Icon, IconButton, Sheet, type SheetItem } from "./ui";

interface Props {
  vault: Vault;
  cfg: DeviceConfig;
  setCfg: (c: DeviceConfig) => void;
  go: (n: Nav) => void;
  lock: () => void;
  toast: (msg: string) => void;
}

const LOCK_OPTIONS: [number, string][] = [
  [0, "Immediately"],
  [30, "After 30 seconds"],
  [60, "After 1 minute"],
  [300, "After 5 minutes"],
];
const NOUN: Record<LockKind, string> = { pin: "PIN", pattern: "pattern" };

export function Settings({ vault, cfg, setCfg, go, lock, toast }: Props) {
  const [usage, setUsage] = useState("…");
  const [cached, setCached] = useState<{ files: number; bytes: number } | null>(null);
  const [cacheAll, setCacheAll] = useState(keepAll());
  const off = useSyncExternalStore(
    (fn) => offliner.subscribe(fn),
    () => offliner.state,
  );
  useEffect(() => {
    fileCacheSize().then(setCached);
  }, [off.done, off.running]);
  const [panel, setPanel] = useState<null | "autolock" | "method">(null);
  const [editing, setEditing] = useState<null | { kind: LockKind; first?: string }>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(0);

  useEffect(() => {
    vault.api
      .usage()
      .then((u) => setUsage(`${formatBytes(u.bytes)} · ${u.objects} objects`))
      .catch(() => setUsage("Unavailable"));
  }, [vault]);

  const update = (patch: Partial<DeviceConfig>) => {
    const next = { ...cfg, ...patch };
    saveConfig(next);
    setCfg(next);
  };

  if (editing) {
    const noun = NOUN[editing.kind];
    return (
      <LockScreen
        key={`${editing.kind}-${editing.first ? "confirm" : "new"}`}
        kind={editing.kind}
        message={msg || (editing.first ? `Confirm your new ${noun}` : editing.kind === "pin" ? "New PIN (6–12 digits)" : "Draw a new pattern")}
        error={err}
        busy={busy}
        resetKey={reset}
        menu={[{ label: "Cancel", onSelect: () => setEditing(null) }]}
        onSubmit={async (value) => {
          setErr(false);
          setMsg("");
          if (!editing.first) {
            setEditing({ ...editing, first: value });
            return;
          }
          if (value !== editing.first) {
            setEditing({ kind: editing.kind });
            setMsg("Didn't match. Try again.");
            setErr(true);
            setReset((n) => n + 1);
            return;
          }
          setBusy(true);
          try {
            const keys = await vault.setLock(cfg.keys, editing.kind, value, true);
            update({ keys, lockKind: editing.kind, ...(editing.kind === "pin" ? { pinLength: value.length } : {}) });
            setEditing(null);
            toast(`${noun[0].toUpperCase()}${noun.slice(1)} saved. Your other devices switch to it the next time they unlock.`);
          } catch (e) {
            setMsg((e as Error).message);
            setErr(true);
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  const trashed = vault.index.items.filter((i) => i.trashed).length;
  const total = vault.index.items.reduce((s, i) => s + i.size, 0);
  const both = !!cfg.keys.pin && !!cfg.keys.pattern;

  const leaveNote =
    cfg.autoLockSec === 0
      ? "Leaving KeepVault for another app, tab or window locks it at once."
      : "KeepVault is covered as soon as you leave it, and locks after the delay above.";
  const privacyNote = isNative
    ? `${leaveNote} The Recents preview is hidden; screenshots still work.`
    : isIOS && !isStandalonePWA
      ? "Add KeepVault to your Home Screen (Share → Add to Home Screen) for the full app."
      : `${leaveNote} The app switcher shows a blank card.`;

  return (
    <div className="screen">
      <header className="top-bar">
        <Glass>
          <IconButton icon={ChevronLeftIcon} label="Back to albums" onClick={() => go({ screen: "albums" })} />
        </Glass>
      </header>
      <h1 className="page-title">Settings</h1>

      <main className="settings">
        <h2 className="list-header">Security</h2>
        <ul className="list">
          <Row
            icon={cfg.lockKind === "pin" ? HashIcon : GripIcon}
            label="Unlock with"
            value={cfg.lockKind === "pin" ? "PIN" : "Pattern"}
            onClick={() => (both ? setPanel("method") : setEditing({ kind: cfg.lockKind === "pin" ? "pattern" : "pin" }))}
            hint={both ? undefined : `Set up a ${cfg.lockKind === "pin" ? "pattern" : "PIN"} to switch`}
          />
          <Row icon={GripIcon} label={cfg.keys.pattern ? "Change pattern" : "Set up pattern"} onClick={() => setEditing({ kind: "pattern" })} />
          <Row icon={HashIcon} label={cfg.keys.pin ? "Change PIN" : "Set up PIN"} onClick={() => setEditing({ kind: "pin" })} />
          <Row
            icon={TimerIcon}
            label="Auto-lock"
            value={LOCK_OPTIONS.find(([v]) => v === cfg.autoLockSec)?.[1]}
            onClick={() => setPanel("autolock")}
          />
          <Row icon={LockIcon} label="Lock now" onClick={lock} />
        </ul>
        <p className="list-note">{privacyNote}</p>

        <h2 className="list-header">Library</h2>
        <ul className="list">
          <Row icon={Trash2Icon} label="Trash" value={String(trashed)} onClick={() => go({ screen: "album", album: TRASH })} chevron />
        </ul>

        <h2 className="list-header">Backup</h2>
        <ul className="list">
          <Row icon={CloudIcon} label="In your vault" value={`${vault.index.items.length} · ${formatBytes(total)}`} />
          <Row icon={ServerIcon} label="R2 bucket" value={usage} />
          <Row icon={ServerIcon} label="Server" value={cfg.apiBase || location.host} />
        </ul>

        <h2 className="list-header">This device</h2>
        <ul className="list">
          <Row
            icon={HardDriveDownloadIcon}
            label="Cache all photos"
            hint={
              off.running
                ? `Caching ${off.done} of ${off.total} · ${formatBytes(off.bytesDone)} of ${formatBytes(off.bytesTotal)}`
                : off.error && cacheAll
                  ? `Paused: ${off.error}. It resumes next time you open the app.`
                  : cacheAll
                    ? "Every photo is kept here, encrypted, so it opens instantly"
                    : "Download every photo now so even the first open is instant"
            }
            toggle={cacheAll}
            onClick={async () => {
              if (cacheAll) {
                await setKeepAll(false);
                setCacheAll(false);
                toast("Off. Only recently viewed photos stay cached (up to 1 GB).");
                return;
              }
              const live = vault.index.items.filter((i) => !i.trashed);
              const need = live.reduce((n, i) => n + i.size, 0);
              const est = await navigator.storage?.estimate?.().catch(() => undefined);
              const free = est?.quota !== undefined && est.usage !== undefined ? est.quota - est.usage : undefined;
              const ok = await askConfirm(
                "Cache all photos?",
                `This downloads ${live.length} items (${formatBytes(need)}) into KeepVault's private storage, still encrypted. ` +
                  (free !== undefined ? `About ${formatBytes(free)} is available. ` : "") +
                  "Use Wi-Fi if your data is limited.",
                "Cache all",
              );
              if (!ok) return;
              await setKeepAll(true);
              setCacheAll(true);
              syncOffline(vault);
            }}
          />
          <Row
            icon={ImageOffIcon}
            label="Clear photos saved on this device"
            hint={
              cacheAll
                ? "Also turns off Cache all photos"
                : "Viewed photos are kept here, encrypted, so they open instantly (up to 1 GB)"
            }
            value={cached ? `${cached.files} · ${formatBytes(cached.bytes)}` : undefined}
            onClick={async () => {
              await setKeepAll(false);
              setCacheAll(false);
              await Vault.clearLocalCache();
              setCached({ files: 0, bytes: 0 });
              toast("Cleared. Photos will download again when opened.");
            }}
          />
          <Row
            icon={LogOutIcon}
            label="Disconnect this device"
            danger
            onClick={async () => {
              const waiting = (await listRecords()).filter((r) => r.ready).length;
              const ok = await askConfirm(
                "Disconnect this device?",
                (waiting
                  ? `${waiting} item${waiting > 1 ? "s" : ""} on this device ${waiting > 1 ? "aren't" : "isn't"} backed up yet and will be lost. `
                  : "Your files stay safe in R2. ") +
                  "To reconnect you'll need the server URL, the token and your PIN or pattern.",
                "Disconnect",
              );
              if (!ok) return;
              await clearOutbox();
              await Vault.clearLocalCache();
              clearConfig();
              location.reload();
            }}
          />
        </ul>
        <p className="list-note center">KeepVault · end-to-end encrypted (AES-256-GCM)</p>
      </main>

      {panel === "autolock" && (
        <Sheet
          title="Auto-lock"
          onClose={() => setPanel(null)}
          items={LOCK_OPTIONS.map(([v, l]) => ({
            label: l,
            checked: cfg.autoLockSec === v,
            onSelect: () => {
              update({ autoLockSec: v });
              setPanel(null);
            },
          }))}
        />
      )}
      {panel === "method" && (
        <Sheet
          title="Unlock with"
          onClose={() => setPanel(null)}
          items={(["pattern", "pin"] as LockKind[]).map((k): SheetItem => ({
            icon: k === "pin" ? HashIcon : GripIcon,
            label: k === "pin" ? "PIN" : "Pattern",
            checked: cfg.lockKind === k,
            onSelect: () => {
              update({ lockKind: k });
              setPanel(null);
            },
          })).concat(
            both
              ? [
                  {
                    icon: Trash2Icon,
                    label: `Remove ${cfg.lockKind === "pin" ? "pattern" : "PIN"}`,
                    onSelect: async () => {
                      setPanel(null);
                      const drop: LockKind = cfg.lockKind === "pin" ? "pattern" : "pin";
                      const keys = await vault.removeLock(cfg.keys, drop);
                      update({ keys, lockKind: keys.primary, ...(drop === "pin" ? { pinLength: undefined } : {}) });
                      toast(`${drop === "pin" ? "PIN" : "Pattern"} removed`);
                    },
                  },
                ]
              : [],
          )}
        />
      )}
    </div>
  );
}

function Row(p: {
  icon: LucideIcon;
  label: string;
  value?: string;
  hint?: string;
  danger?: boolean;
  chevron?: boolean;
  toggle?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <Icon icon={p.icon} className="row-icon" />
      <span className="row-label">
        {p.label}
        {p.hint && <span className="row-hint">{p.hint}</span>}
      </span>
      {p.value && <span className="row-value">{p.value}</span>}
      {p.chevron && <Icon icon={ChevronRightIcon} className="row-chevron" />}
      {p.toggle !== undefined && <span className={`switch ${p.toggle ? "on" : ""}`} aria-hidden="true" />}
    </>
  );
  return (
    <li>
      {p.onClick ? (
        <button
          type="button"
          className={`row ${p.danger ? "danger" : ""}`}
          role={p.toggle !== undefined ? "switch" : undefined}
          aria-checked={p.toggle}
          onClick={p.onClick}
        >
          {body}
        </button>
      ) : (
        <div className="row">{body}</div>
      )}
    </li>
  );
}
