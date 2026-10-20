import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** A Lucide line icon, weight-matched to body text. Decorative; label the button, not the icon. */
export function Icon({
  icon: Glyph,
  size = 22,
  filled,
  className,
}: {
  icon: LucideIcon;
  size?: number;
  filled?: boolean;
  className?: string;
}) {
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      fill={filled ? "currentColor" : "none"}
      className={className}
      aria-hidden="true"
      focusable="false"
    />
  );
}

/** 44×44 minimum icon-only button. `label` is required: it's the screen-reader name and tooltip. */
export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  pressed,
  filled,
  badge,
  className,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  pressed?: boolean;
  filled?: boolean;
  badge?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn ${className ?? ""}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon icon={icon} filled={filled} />
      {badge && <span className="dot-badge" aria-hidden="true" />}
    </button>
  );
}

/** A floating glass capsule that groups related toolbar buttons (functional layer only). */
export function Glass({ children, clear, className }: { children: ReactNode; clear?: boolean; className?: string }) {
  return <div className={`glass ${clear ? "clear" : ""} ${className ?? ""}`}>{children}</div>;
}

export interface SheetItem {
  icon?: LucideIcon;
  label: string;
  value?: string; // trailing text, e.g. the current sort
  hint?: string; // shown under a disabled item to say why
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onSelect?: () => void;
  toggle?: boolean; // render a switch instead of a checkmark
}

/** Bottom sheet with a grabber; closes on backdrop tap, swipe down, Escape or Android back. */
export function Sheet({
  title,
  ariaLabel,
  items,
  onClose,
}: {
  title?: string;
  /** Screen-reader name when there is no visible title. */
  ariaLabel?: string;
  items: SheetItem[];
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    panel.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title ?? ariaLabel ?? "Options"}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => (drag.current = { y: e.touches[0].clientY, dy: 0 })}
        onTouchMove={(e) => {
          if (!drag.current || !panel.current) return;
          drag.current.dy = Math.max(0, e.touches[0].clientY - drag.current.y);
          panel.current.style.transform = `translateY(${drag.current.dy}px)`;
        }}
        onTouchEnd={() => {
          if (drag.current && drag.current.dy > 80) onClose();
          else if (panel.current) panel.current.style.transform = "";
          drag.current = null;
        }}
      >
        <div className="grabber" aria-hidden="true" />
        {title && <h2 className="sheet-title">{title}</h2>}
        <ul className="sheet-list">
          {items.map((it) => (
            <li key={it.label}>
              <button
                type="button"
                className={`sheet-item ${it.danger ? "danger" : ""}`}
                disabled={it.disabled}
                role={it.toggle ? "switch" : it.checked !== undefined ? "menuitemradio" : undefined}
                aria-checked={it.toggle || it.checked !== undefined ? !!it.checked : undefined}
                onClick={() => it.onSelect?.()}
              >
                {it.icon && <Icon icon={it.icon} className="sheet-icon" />}
                <span className="sheet-label">
                  {it.label}
                  {it.disabled && it.hint && <span className="sheet-hint">{it.hint}</span>}
                </span>
                {it.value && <span className="sheet-value">{it.value}</span>}
                {it.toggle ? (
                  <span className={`switch ${it.checked ? "on" : ""}`} aria-hidden="true" />
                ) : (
                  it.checked && <span className="sheet-check" aria-hidden="true">✓</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Small modal with one text field (new album, rename). */
export function TextDialog({
  title,
  initial = "",
  confirm,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  confirm: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <div className="sheet-backdrop center" onClick={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSubmit(value.trim());
        }}
      >
        <h2>{title}</h2>
        <input
          ref={input}
          value={value}
          maxLength={60}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
          aria-label={title}
        />
        <div className="dialog-actions">
          <button type="button" className="text-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="text-btn accent" disabled={!value.trim()}>
            {confirm}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Bottom snackbar with an optional action (Undo). Auto-hides after 5s. */
export function Snackbar({
  message,
  action,
  onAction,
  onDone,
}: {
  message: string;
  action?: string;
  onAction?: () => void;
  onDone: () => void;
}) {
  // Keep the latest callback without restarting the timer on every parent render.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current(), 5000);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <div className="snackbar" role="status">
      <span>{message}</span>
      {action && (
        <button
          type="button"
          className="text-btn accent"
          onClick={() => {
            onAction?.();
            onDone();
          }}
        >
          {action}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

// --- Confirm dialog -----------------------------------------------------------
// Native confirm() is blocked in some WebViews, so destructive actions use this.

interface ConfirmRequest {
  title: string;
  message?: string;
  confirm: string;
  resolve: (ok: boolean) => void;
}
let showConfirm: ((r: ConfirmRequest) => void) | null = null;

export function askConfirm(title: string, message: string | undefined, confirm: string): Promise<boolean> {
  return new Promise((resolve) => (showConfirm ? showConfirm({ title, message, confirm, resolve }) : resolve(false)));
}

/** Mount once near the root. */
export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    showConfirm = setReq;
    return () => {
      showConfirm = null;
    };
  }, []);
  if (!req) return null;
  const close = (ok: boolean) => {
    req.resolve(ok);
    setReq(null);
  };
  return (
    <div className="sheet-backdrop center" onClick={() => close(false)}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={req.title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && close(false)}
      >
        <h2>{req.title}</h2>
        {req.message && <p className="muted">{req.message}</p>}
        <div className="dialog-actions">
          {/* Cancel takes focus: the destructive choice is never the default (buttons.md › Role). */}
          <button type="button" className="text-btn" autoFocus onClick={() => close(false)}>
            Cancel
          </button>
          <button type="button" className="text-btn danger" onClick={() => close(true)}>
            {req.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
