import { Capacitor } from "@capacitor/core";
import { resumeAutoLock, suspendAutoLock } from "./privacy";

export const isNative = Capacitor.isNativePlatform();

export const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const isStandalonePWA =
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Open the system picker for photos/videos without tripping auto-lock. */
export function pickMedia(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,video/*";
    input.multiple = true;
    input.style.display = "none";
    document.body.appendChild(input);
    // The picker is closed once either event fires; re-arm auto-lock shortly after
    // (the focus/visibility events that follow the picker can trail by a moment).
    const done = (files: File[]) => {
      resolve(files);
      input.remove();
      setTimeout(resumeAutoLock, 1500);
    };
    input.addEventListener("change", () => done(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => done([]));
    suspendAutoLock();
    input.click();
  });
}

/** Hand a decrypted file back to the OS (save to Photos/Files, share). */
export async function exportFile(blob: Blob, name: string): Promise<void> {
  suspendAutoLock(5 * 60 * 1000);
  try {
    await exportFileInner(blob, name);
  } finally {
    setTimeout(resumeAutoLock, 1500);
  }
}

async function exportFileInner(blob: Blob, name: string): Promise<void> {
  if (isNative) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const path = `export/${Date.now()}-${name.replace(/[^\w.\-]+/g, "_")}`;
    const written = await Filesystem.writeFile({
      path,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({ files: [written.uri], dialogTitle: "Save or share" });
    } finally {
      // The share target has its own copy by now; don't leave plaintext in the cache.
      setTimeout(() => Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {}), 60_000);
    }
    return;
  }

  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Android hardware back button. Returns an unsubscribe function. */
export function onBackButton(fn: () => boolean): () => void {
  if (!isNative) return () => {};
  let remove = () => {};
  import("@capacitor/app").then(({ App }) => {
    const h = App.addListener("backButton", () => {
      if (!fn()) App.minimizeApp();
    });
    remove = () => void h.then((x) => x.remove());
  });
  return () => remove();
}
