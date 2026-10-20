import { DeleteIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LockKind } from "../lib/vault";
import { Glass, Icon, IconButton, Sheet, type SheetItem } from "./ui";

export const MIN_PATTERN = 4;
export const MIN_PIN = 6;

interface Props {
  kind: LockKind;
  /** Line under the wordmark: "Draw your pattern", errors, lockout countdown. */
  message?: string;
  error?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** PIN length to auto-submit at (unlock). Without it the PIN pad shows an OK key. */
  pinLength?: number;
  /** Bumped by the parent to clear the input after a failed attempt. */
  resetKey?: number;
  exiting?: boolean;
  /** Tap during the unlock animation to skip it. */
  onSkipExit?: () => void;
  menu: SheetItem[];
  onSubmit: (value: string) => void;
}

/**
 * iOS-passcode-style lock: plain black, a small title and prompt, and a 3×3
 * pattern grid in the KeepSafe positions. The PIN pad puts digits 1–9 on the
 * same nine positions, with 0 and delete on a fourth row.
 */
export function LockScreen(props: Props) {
  const { kind, message, error, busy, disabled, pinLength, resetKey, exiting, onSkipExit, menu, onSubmit } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const [pin, setPin] = useState("");
  const pinRef = useRef("");
  const [shake, setShake] = useState(false);
  const [hint, setHint] = useState("");

  const setPinBoth = (v: string) => {
    pinRef.current = v;
    setPin(v);
  };

  useEffect(() => {
    setPinBoth("");
    if (error) {
      setShake(true);
      navigator.vibrate?.(60);
      const t = setTimeout(() => setShake(false), 450);
      return () => clearTimeout(t);
    }
  }, [resetKey, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const locked = busy || disabled;

  const pressDigit = (d: string) => {
    if (locked || pinRef.current.length >= 12) return;
    const next = pinRef.current + d;
    setPinBoth(next);
    if (pinLength && next.length === pinLength) setTimeout(() => onSubmit(next), 60);
  };
  const backspace = () => !locked && setPinBoth(pinRef.current.slice(0, -1));
  const submitPin = () => !locked && pinRef.current.length >= MIN_PIN && onSubmit(pinRef.current);

  useEffect(() => {
    if (kind !== "pin") return;
    const onKey = (e: KeyboardEvent) => {
      if (menuOpen) return;
      if (/^\d$/.test(e.key)) pressDigit(e.key);
      else if (e.key === "Backspace") backspace();
      else if (e.key === "Enter" && !pinLength) submitPin();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const dotCount = pinLength ?? Math.max(MIN_PIN, pin.length);

  return (
    <div className={`lock ${exiting ? "exiting" : ""}`} onPointerDown={exiting ? onSkipExit : undefined}>
      <h1 className="sr-only">KeepVault is locked</h1>
      <div className="lock-top">
        <div className="lock-menu">
          <Glass>
            <IconButton icon={EllipsisIcon} label="Unlock options" onClick={() => setMenuOpen(true)} />
          </Glass>
        </div>
        <div className="wordmark" aria-hidden="true">
          KeepVault
        </div>
        {kind === "pin" && (
          <div className={`pin-dots ${shake ? "shake" : ""}`} aria-label={`${pin.length} digits entered`}>
            {Array.from({ length: dotCount }, (_, i) => (
              <span key={i} className={i < pin.length ? "on" : ""} />
            ))}
          </div>
        )}
        <p className={`lock-message ${error ? "error" : ""}`} role="status" aria-live="polite">
          {busy ? "Unlocking…" : hint || message}
        </p>
      </div>

      <div className="lock-pad">
        {kind === "pattern" ? (
          <PatternGrid
            key={resetKey}
            disabled={locked}
            shake={shake}
            onTooShort={() => {
              setHint("Connect at least 4 dots");
              setTimeout(() => setHint(""), 1500);
            }}
            onSubmit={onSubmit}
          />
        ) : (
          <div className="pin-grid" role="group" aria-label="PIN keypad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button key={d} type="button" className="pin-key" onClick={() => pressDigit(d)} disabled={locked}>
                {d}
              </button>
            ))}
            {pinLength ? (
              <span />
            ) : (
              <button
                type="button"
                className="pin-key small"
                onClick={submitPin}
                disabled={locked || pin.length < MIN_PIN}
              >
                OK
              </button>
            )}
            <button type="button" className="pin-key" onClick={() => pressDigit("0")} disabled={locked}>
              0
            </button>
            <button type="button" className="pin-key" onClick={backspace} disabled={locked} aria-label="Delete digit">
              <Icon icon={DeleteIcon} size={28} />
            </button>
          </div>
        )}
      </div>

      {menuOpen && (
        <Sheet
          title="Unlock with"
          onClose={() => setMenuOpen(false)}
          items={menu.map((m) => ({
            ...m,
            onSelect: () => {
              setMenuOpen(false);
              m.onSelect?.();
            },
          }))}
        />
      )}
    </div>
  );
}

/** 3×3 pattern. Dots are 0–8, row-major. Also accepts keys 1–9 + Enter for keyboard users. */
function PatternGrid({
  disabled,
  shake,
  onTooShort,
  onSubmit,
}: {
  disabled?: boolean;
  shake: boolean;
  onTooShort: () => void;
  onSubmit: (value: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<number[]>([]);
  const [finger, setFinger] = useState<{ x: number; y: number } | null>(null);
  const [tooShort, setTooShort] = useState(false);
  const pathRef = useRef<number[]>([]);
  const drawing = useRef(false);

  const centers = () => {
    const el = box.current!;
    const r = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll<HTMLElement>(".pdot")).map((d) => {
      const b = d.getBoundingClientRect();
      return { x: b.left + b.width / 2 - r.left, y: b.top + b.height / 2 - r.top };
    });
  };

  const add = (i: number) => {
    const p = pathRef.current;
    if (p.includes(i)) return;
    // Crossing over an unused dot (e.g. 0 → 2) includes it, like Android's lock.
    const last = p[p.length - 1];
    if (last !== undefined) {
      const [r1, c1, r2, c2] = [Math.floor(last / 3), last % 3, Math.floor(i / 3), i % 3];
      if ((r1 + r2) % 2 === 0 && (c1 + c2) % 2 === 0) {
        const mid = ((r1 + r2) / 2) * 3 + (c1 + c2) / 2;
        if (!p.includes(mid)) p.push(mid);
      }
    }
    p.push(i);
    navigator.vibrate?.(8);
    setPath([...p]);
  };

  // Recent finger position, for the direction of motion.
  const trail = useRef<{ x: number; y: number } | null>(null);

  const hit = (x: number, y: number) => {
    const cs = centers();
    const gap = Math.abs(cs[1].x - cs[0].x);
    const p = pathRef.current;
    const prev = trail.current;
    const vx = prev ? x - prev.x : 0;
    const vy = prev ? y - prev.y : 0;
    const speed = Math.hypot(vx, vy);
    if (!prev || speed > gap * 0.06) trail.current = { x, y }; // sample every few px
    // Magnetic pull, like KeepSafe: a dot the finger is moving straight toward snaps in
    // early (58% of the gap). Others keep a 42% radius, so brushing past one on a
    // diagonal doesn't catch it.
    let best = -1;
    let bestScore = Infinity;
    cs.forEach((c, i) => {
      if (p.includes(i)) return;
      const ux = c.x - x;
      const uy = c.y - y;
      const d = Math.hypot(ux, uy);
      let radius = gap * 0.42;
      if (p.length && speed > 1 && d > 0) {
        const cos = (vx * ux + vy * uy) / (speed * d);
        if (cos > 0.9) radius = gap * 0.58; // within ~25° of the direction of travel
      }
      if (d < radius && d / radius < bestScore) {
        best = i;
        bestScore = d / radius;
      }
    });
    if (best >= 0) add(best);
  };

  const local = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const finish = () => {
    drawing.current = false;
    setFinger(null);
    const p = pathRef.current;
    if (p.length === 0) return;
    if (p.length < MIN_PATTERN) {
      setTooShort(true);
      onTooShort();
      setTimeout(() => {
        setTooShort(false);
        pathRef.current = [];
        setPath([]);
      }, 700);
      return;
    }
    onSubmit(p.join(""));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || document.querySelector(".sheet")) return;
      if (/^[1-9]$/.test(e.key)) add(Number(e.key) - 1);
      else if (e.key === "Enter") finish();
      else if (e.key === "Backspace" || e.key === "Escape") {
        pathRef.current = [];
        setPath([]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const cs = path.length && box.current ? centers() : [];
  const line = path.map((i) => cs[i]).filter(Boolean);
  if (finger && line.length) line.push(finger);

  return (
    <div
      ref={box}
      className={`pattern ${shake || tooShort ? "shake" : ""} ${tooShort ? "short" : ""}`}
      role="application"
      aria-label="Unlock pattern. Draw through at least four dots, or type their numbers 1 to 9 and press Enter. Use the options menu to unlock with a PIN."
      onPointerDown={(e) => {
        if (disabled) return;
        try {
          // Keep receiving moves even when the finger leaves the grid.
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* not capturable (e.g. synthetic events); moves still arrive while over the grid */
        }
        drawing.current = true;
        trail.current = null;
        pathRef.current = [];
        setPath([]);
        const pt = local(e);
        setFinger(pt);
        hit(pt.x, pt.y);
      }}
      onPointerMove={(e) => {
        if (!drawing.current) return;
        const pt = local(e);
        setFinger(pt);
        hit(pt.x, pt.y);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      <svg className="pattern-lines" aria-hidden="true">
        {line.length > 1 && <polyline points={line.map((p) => `${p.x},${p.y}`).join(" ")} />}
      </svg>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className="pcell">
          <span className={`pdot ${path.includes(i) ? "on" : ""}`} />
        </span>
      ))}
    </div>
  );
}
