import type { Keyring } from "./crypto";
import { toKeyringSet, type KeyringSet, type LockKind } from "./vault";

// Device-local settings. Nothing here decrypts the vault without the PIN/pattern.
export interface DeviceConfig {
  apiBase: string; // "" = same origin (PWA served by the Worker)
  token: string;
  keys: KeyringSet;
  lockKind: LockKind; // which input the lock screen shows
  pinLength?: number; // lets the PIN pad unlock without an OK press
  autoLockSec: number; // 0 = lock the moment the app leaves the foreground
}

const KEY = "keepvault.config.v1";
const ATTEMPTS = "keepvault.attempts.v1";

type LegacyConfig = Omit<DeviceConfig, "keys" | "lockKind"> & { keyring?: Keyring; keys?: KeyringSet; lockKind?: LockKind };

export function loadConfig(): DeviceConfig | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw) as LegacyConfig;
    // v1 stored a single PIN keyring.
    const keys = cfg.keys ?? toKeyringSet(cfg.keyring!);
    const { keyring: _legacy, ...rest } = cfg;
    return { ...rest, keys, lockKind: cfg.lockKind ?? keys.primary };
  } catch {
    return null;
  }
}

export function saveConfig(cfg: DeviceConfig) {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

export function clearConfig() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(ATTEMPTS);
}

// --- unlock attempt throttling ---------------------------------------------

interface Attempts {
  failed: number;
  until: number;
}

function readAttempts(): Attempts {
  try {
    return JSON.parse(localStorage.getItem(ATTEMPTS) ?? "") as Attempts;
  } catch {
    return { failed: 0, until: 0 };
  }
}

/** Milliseconds the user must still wait before the next attempt. */
export function lockoutRemaining(): number {
  return Math.max(0, readAttempts().until - Date.now());
}

export function recordFailedAttempt(): number {
  const a = readAttempts();
  a.failed++;
  // 5 free tries, then 30s, 60s, 120s ... capped at 1h.
  if (a.failed >= 5) a.until = Date.now() + Math.min(3600, 30 * 2 ** (a.failed - 5)) * 1000;
  localStorage.setItem(ATTEMPTS, JSON.stringify(a));
  return a.failed;
}

export function resetAttempts() {
  localStorage.removeItem(ATTEMPTS);
}
