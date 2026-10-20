import { useEffect, useRef, type ReactNode } from "react";

/**
 * Full-screen stage with photo zoom that behaves the same on every platform.
 *
 *   Touch (Android, iOS):  pinch to zoom, drag to pan, double-tap to zoom in/out
 *   Mouse/trackpad (PC):   wheel or trackpad pinch, double-click, drag to pan
 *   Safari on Mac:         trackpad pinch via WebKit gesture events
 *   Keyboard:              + / - / 0
 *
 * The page itself never zooms (viewport meta + touch-action), so the app owns
 * the gesture everywhere. When not zoomed, a horizontal swipe goes to the
 * next/previous photo and a downward swipe closes the viewer.
 */
interface Props {
  children: ReactNode;
  /** Natural size of the photo; 0 while unknown (zoom disabled until loaded). */
  natW: number;
  natH: number;
  sideways: boolean;
  /** Zoom only applies to photos; videos keep their own controls. */
  zoomable: boolean;
  /** Changing this resets the zoom (new photo, rotation). */
  resetKey: string;
  onTap: () => void;
  onSwipe: (dir: 1 | -1) => void;
  onDismiss: () => void;
}

interface Z {
  s: number;
  x: number;
  y: number;
}

const DOUBLE_TAP_MS = 280;

export function ZoomStage({ children, natW, natH, sideways, zoomable, resetKey, onTap, onSwipe, onDismiss }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const z = useRef<Z>({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef<
    | null
    | { kind: "one"; id: number; sx: number; sy: number; t: number; z0: Z; moved: boolean }
    | { kind: "pinch"; d0: number; m0: { x: number; y: number }; z0: Z }
  >(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const tapTimer = useRef(0);
  const cb = useRef({ onTap, onSwipe, onDismiss });
  cb.current = { onTap, onSwipe, onDismiss };
  const geo = useRef({ natW, natH, sideways, zoomable });
  geo.current = { natW, natH, sideways, zoomable };

  /** Size of the photo as drawn at zoom 1 (object-fit: contain into the stage). */
  const fit = () => {
    const el = stage.current!;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const { natW: w0, natH: h0, sideways: sw } = geo.current;
    const w = sw ? h0 : w0;
    const h = sw ? w0 : h0;
    const k = w && h ? Math.min(vw / w, vh / h) : 1;
    return { vw, vh, w: w * k, h: h * k, k };
  };
  // Up to 1.5× the photo's real pixels, at least 3×, at most 8×.
  const maxScale = () => Math.min(8, Math.max(3, 1.5 / fit().k));

  const clamp = (s: number, x: number, y: number): Z => {
    const f = fit();
    const mx = Math.max(0, (f.w * s - f.vw) / 2);
    const my = Math.max(0, (f.h * s - f.vh) / 2);
    return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };

  const apply = (next: Z, animate = false) => {
    z.current = next;
    const el = layer.current;
    if (!el) return;
    el.style.transition = animate ? "transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
    el.style.transform = next.s === 1 && !next.x && !next.y ? "" : `translate(${next.x}px, ${next.y}px) scale(${next.s})`;
    stage.current?.classList.toggle("zoomed", next.s > 1.01);
  };

  /** Point in stage coordinates relative to its centre. */
  const local = (cx: number, cy: number) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: cx - r.left - r.width / 2, y: cy - r.top - r.height / 2 };
  };

  /** Zoom to `s2`, keeping the point (px, py) (relative to centre) under the finger/cursor. */
  const zoomAt = (s2: number, px: number, py: number, animate = false, from = z.current) => {
    const s = Math.min(maxScale(), Math.max(1, s2));
    if (s < 1.03) return apply({ s: 1, x: 0, y: 0 }, animate); // snap fully out instead of 1.01×
    const r = s / from.s;
    apply(clamp(s, px - (px - from.x) * r, py - (py - from.y) * r), animate);
  };

  const reset = (animate = false) => apply({ s: 1, x: 0, y: 0 }, animate);

  useEffect(() => reset(), [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wheel, Safari gesture events, keyboard and resize: native listeners (need passive: false).
  useEffect(() => {
    const el = stage.current!;
    const canZoom = () => geo.current.zoomable && geo.current.natW > 0;
    const onWheel = (e: WheelEvent) => {
      if (!canZoom()) return;
      e.preventDefault();
      const p = local(e.clientX, e.clientY);
      // ctrlKey = trackpad pinch on Chrome/Edge/Firefox; plain wheel zooms too, like most photo viewers.
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
      zoomAt(z.current.s * factor, p.x, p.y);
    };
    // WebKit: on Mac these carry trackpad pinches. On iPhone they duplicate the touch pinch we
    // already handle, so there we only cancel them to stop Safari zooming the page.
    const touchDevice = navigator.maxTouchPoints > 0;
    let gs: Z | null = null;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gs = { ...z.current };
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (touchDevice || !gs || !canZoom()) return;
      const ge = e as Event & { scale: number; clientX: number; clientY: number };
      const p = local(ge.clientX, ge.clientY);
      zoomAt(gs.s * ge.scale, p.x, p.y, false, gs);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!canZoom() || document.querySelector(".sheet-backdrop")) return;
      if (e.key === "+" || e.key === "=") zoomAt(z.current.s * 1.5, 0, 0, true);
      else if (e.key === "-" || e.key === "_") zoomAt(z.current.s / 1.5, 0, 0, true);
      else if (e.key === "0") reset(true);
    };
    const onResize = () => apply(clamp(z.current.s, z.current.x, z.current.y));
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startPinch = () => {
    const [a, b] = [...pts.current.values()];
    g.current = {
      kind: "pinch",
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      m0: local((a.x + b.x) / 2, (a.y + b.y) / 2),
      z0: { ...z.current },
    };
  };

  const startOne = (id: number, x: number, y: number) => {
    g.current = { kind: "one", id, sx: x, sy: y, t: performance.now(), z0: { ...z.current }, moved: false };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // Video controls need their own clicks; don't capture when the target is the video.
    if (!(e.target instanceof HTMLVideoElement)) {
      try {
        stage.current?.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
    }
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && geo.current.zoomable && geo.current.natW) startPinch();
    else if (pts.current.size === 1) startOne(e.pointerId, e.clientX, e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const cur = g.current;
    if (!cur) return;
    if (cur.kind === "pinch" && pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      // Scale around the starting midpoint, then follow the fingers as they move together.
      const s = Math.min(maxScale() * 1.15, Math.max(0.85, cur.z0.s * (d / cur.d0)));
      const r = s / cur.z0.s;
      const x = m.x - (cur.m0.x - cur.z0.x) * r;
      const y = m.y - (cur.m0.y - cur.z0.y) * r;
      // Allow a little rubber-band past the limits while the fingers are down.
      z.current = { s, x, y };
      if (layer.current) {
        layer.current.style.transition = "none";
        layer.current.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
      }
      return;
    }
    if (cur.kind === "one" && e.pointerId === cur.id) {
      const dx = e.clientX - cur.sx;
      const dy = e.clientY - cur.sy;
      if (Math.hypot(dx, dy) > 8) cur.moved = true;
      if (cur.z0.s > 1.01) apply(clamp(cur.z0.s, cur.z0.x + dx, cur.z0.y + dy)); // pan
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const cur = g.current;
    pts.current.delete(e.pointerId);
    if (cur?.kind === "pinch") {
      // Settle inside the limits, then keep panning with the finger that's still down.
      const zz = z.current;
      const s = Math.min(maxScale(), Math.max(1, zz.s));
      apply(s <= 1.01 ? { s: 1, x: 0, y: 0 } : clamp(s, zz.x, zz.y), true);
      const rest = [...pts.current.entries()][0];
      if (rest) startOne(rest[0], rest[1].x, rest[1].y);
      else g.current = null;
      if (rest && g.current?.kind === "one") g.current.moved = true; // not a tap
      return;
    }
    if (cur?.kind !== "one" || e.pointerId !== cur.id) return;
    g.current = null;
    const dx = e.clientX - cur.sx;
    const dy = e.clientY - cur.sy;
    const zoomed = z.current.s > 1.01;

    if (!cur.moved && performance.now() - cur.t < 350) {
      const now = performance.now();
      const prev = lastTap.current;
      if (prev && now - prev.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 40) {
        // Double tap / double click: zoom in to 2.5× at that point, or back out.
        clearTimeout(tapTimer.current);
        lastTap.current = null;
        if (!geo.current.zoomable || !geo.current.natW) return;
        if (zoomed) reset(true);
        else {
          const p = local(e.clientX, e.clientY);
          zoomAt(2.5, p.x, p.y, true);
        }
        return;
      }
      lastTap.current = { t: now, x: e.clientX, y: e.clientY };
      clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => cb.current.onTap(), DOUBLE_TAP_MS);
      return;
    }
    if (zoomed) return; // that was a pan
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) cb.current.onSwipe(dx < 0 ? 1 : -1);
    else if (dy > 120 && Math.abs(dy) > Math.abs(dx)) cb.current.onDismiss();
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (!pts.current.size) {
      g.current = null;
      const zz = z.current;
      if (zz.s < 1.01) reset(true);
    }
  };

  useEffect(() => () => clearTimeout(tapTimer.current), []);

  return (
    <div
      ref={stage}
      className={`viewer-stage ${zoomable ? "zoomable" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDoubleClick={(e) => e.preventDefault()}
    >
      <div ref={layer} className="zoom-layer">
        {children}
      </div>
    </div>
  );
}
