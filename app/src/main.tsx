import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { isIOS, isNative } from "./lib/platform";
import "./styles.css";

// Material decisions differ per platform (glass on iOS/web, opaque bars on Android).
document.documentElement.classList.add(
  isNative || /Android/i.test(navigator.userAgent) ? "platform-android" : isIOS ? "platform-ios" : "platform-web",
);

// iOS Safari ignores user-scalable=no: block page pinch-zoom so only the photo viewer zooms
// (it handles its own gestures). touch-action: manipulation in CSS blocks double-tap zoom.
document.addEventListener("gesturestart", (e) => e.preventDefault());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The service worker only caches the app shell (never vault data).
if (!isNative && "serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
