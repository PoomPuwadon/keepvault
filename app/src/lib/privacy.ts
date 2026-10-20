// Privacy shield + auto-lock.
//
// Android (native): MainActivity sets FLAG_SECURE, so the OS shows a blank card
//   in Recents and blocks screenshots/screen recording. This file adds auto-lock.
// iOS (PWA): there's no FLAG_SECURE for web apps. We cover the UI with an opaque
//   screen the instant the page loses focus or visibility, so the snapshot iOS
//   takes for the app switcher shows the cover instead of your photos.
//
// "Immediately" means the vault locks the moment the app stops being the thing
// you're looking at: another tab or window, the app switcher, Control Center,
// the notification shade. Only our own system hand-offs (file picker, share
// sheet, fullscreen video) are exempt, via suspendAutoLock().

type Handler = () => void;

let suspendedUntil = 0;
let awayAt = 0;
let installed = false;

/**
 * Opening the system file picker or share sheet takes focus from the app.
 * Call this first so that doesn't lock the vault.
 */
export function suspendAutoLock(ms = 10 * 60 * 1000) {
  suspendedUntil = Date.now() + ms;
}

export function resumeAutoLock() {
  suspendedUntil = 0;
}

const suspended = () => Date.now() <= suspendedUntil;

export function installPrivacyShield(opts: {
  getAutoLockSec: () => number;
  isUnlocked: () => boolean;
  onLock: Handler;
}) {
  if (installed) return;
  installed = true;
  const cover = document.getElementById("privacy-cover")!;
  const show = () => cover.classList.add("on");
  const hide = () => cover.classList.remove("on");

  const leaving = () => {
    if (suspended()) return;
    show();
    if (!awayAt) awayAt = Date.now();
    if (opts.isUnlocked() && opts.getAutoLockSec() === 0) opts.onLock();
  };

  const returning = (e?: Event) => {
    // Back only when we're both visible and focused (a focus event is proof of focus).
    if (document.visibilityState !== "visible") return;
    if (e?.type !== "focus" && !document.hasFocus()) return;
    if (suspended()) {
      // Give the picker's change event a moment to land before re-arming.
      setTimeout(resumeAutoLock, 1500);
    } else if (awayAt && opts.isUnlocked()) {
      const away = (Date.now() - awayAt) / 1000;
      if (away >= opts.getAutoLockSec()) opts.onLock();
    }
    awayAt = 0;
    hide();
  };

  document.addEventListener("visibilitychange", () =>
    document.visibilityState === "hidden" ? leaving() : returning(),
  );
  window.addEventListener("pagehide", leaving);
  // blur covers window/app switches where the page stays "visible" (desktop alt-tab,
  // a second window on top, iOS's app-switcher gesture, Control Center).
  window.addEventListener("blur", leaving);
  window.addEventListener("focus", returning);
  window.addEventListener("pageshow", returning);
}
