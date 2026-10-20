import { useState } from "react";
import { saveConfig, type DeviceConfig } from "../lib/config";
import { isNative } from "../lib/platform";
import { Vault, type KeyringSet, type LockKind } from "../lib/vault";
import { LockScreen } from "./LockScreen";

type Step =
  | { kind: "server" }
  | { kind: "create"; lock: LockKind; first?: string }
  | { kind: "restore"; keys: KeyringSet; lock: LockKind };

// When the PWA is served by the Worker itself, the API is same-origin.
const defaultBase = isNative ? "" : location.origin;

export function Setup({ onReady }: { onReady: (vault: Vault, cfg: DeviceConfig) => void }) {
  const [step, setStep] = useState<Step>({ kind: "server" });
  const [apiBase, setApiBase] = useState(defaultBase);
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(0);

  const base = () => (apiBase.trim() === location.origin && !isNative ? "" : apiBase.trim());
  const fail = (msg: string) => {
    setMessage(msg);
    setError(true);
    setReset((n) => n + 1);
  };

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage("");
    setError(false);
    setBusy(true);
    try {
      const keys = await Vault.probe(base(), token.trim());
      setStep(keys ? { kind: "restore", keys, lock: keys.primary } : { kind: "create", lock: "pattern" });
    } catch (err) {
      setMessage((err as Error).message);
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const finish = (vault: Vault, keys: KeyringSet, lock: LockKind, value: string) => {
    const cfg: DeviceConfig = {
      apiBase: base(),
      token: token.trim(),
      keys,
      lockKind: lock,
      pinLength: lock === "pin" ? value.length : undefined,
      autoLockSec: 0,
    };
    saveConfig(cfg);
    onReady(vault, cfg);
  };

  if (step.kind === "server") {
    return (
      <div className="setup">
        <div className="wordmark big">KeepVault</div>
        <p className="muted">Private photos and videos, encrypted on this device and backed up to your own Cloudflare R2.</p>
        <form onSubmit={connect} className="setup-form">
          <label>
            Server URL
            <input
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="https://keepvault.you.workers.dev"
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              required
            />
          </label>
          <label>
            Access token
            <input
              type="password"
              autoComplete="off"
              placeholder="The API_TOKEN secret on your Worker"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
              minLength={16}
            />
          </label>
          {message && (
            <p className="error" role="alert">
              {message}
            </p>
          )}
          <button className="btn primary" disabled={busy}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </form>
      </div>
    );
  }

  if (step.kind === "restore") {
    return (
      <LockScreen
        kind={step.lock}
        message={message || (step.lock === "pin" ? "Enter your PIN" : "Draw your pattern")}
        error={error}
        busy={busy}
        resetKey={reset}
        menu={[
          { label: "Pattern", checked: step.lock === "pattern", disabled: !step.keys.pattern, hint: "Not set up for this vault", onSelect: () => setStep({ ...step, lock: "pattern" }) },
          { label: "PIN", checked: step.lock === "pin", disabled: !step.keys.pin, hint: "Not set up for this vault", onSelect: () => setStep({ ...step, lock: "pin" }) },
        ]}
        onSubmit={async (value) => {
          setBusy(true);
          setError(false);
          try {
            const vault = await Vault.unlock(base(), token.trim(), step.keys, step.lock, value);
            finish(vault, step.keys, step.lock, value);
          } catch (err) {
            setBusy(false);
            fail((err as Error).message === "wrong_secret" ? `Wrong ${step.lock === "pin" ? "PIN" : "pattern"}` : (err as Error).message);
          }
        }}
      />
    );
  }

  const isPin = step.lock === "pin";
  const noun = isPin ? "PIN" : "pattern";
  return (
    <LockScreen
      key={`${step.lock}-${step.first ? "confirm" : "new"}`}
      kind={step.lock}
      message={
        message ||
        (step.first
          ? `Confirm your ${noun}`
          : isPin
            ? "Create a PIN (6–12 digits)"
            : "Draw an unlock pattern")
      }
      error={error}
      busy={busy}
      resetKey={reset}
      menu={[
        { label: "Pattern", checked: !isPin, onSelect: () => setStep({ kind: "create", lock: "pattern" }) },
        { label: "PIN", checked: isPin, onSelect: () => setStep({ kind: "create", lock: "pin" }) },
      ]}
      onSubmit={async (value) => {
        setError(false);
        setMessage("");
        if (!step.first) {
          setStep({ ...step, first: value });
          setReset((n) => n + 1);
          return;
        }
        if (value !== step.first) {
          setStep({ kind: "create", lock: step.lock });
          return fail("Didn't match. Try again.");
        }
        setBusy(true);
        try {
          const { vault, keys } = await Vault.create(base(), token.trim(), step.lock, value);
          finish(vault, keys, step.lock, value);
        } catch (err) {
          setBusy(false);
          setStep({ kind: "create", lock: step.lock });
          fail((err as Error).message);
        }
      }}
    />
  );
}
