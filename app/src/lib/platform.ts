import { Capacitor, registerPlugin } from "@capacitor/core";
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

export interface ExportResult {
  /** What happened, for a confirmation toast. Null when the person cancelled. */
  message: string | null;
}

interface GalleryPlugin {
  save(opts: { path: string; name: string; mime: string; taken?: number }): Promise<{ uri: string; folder: string }>;
}
const Gallery = registerPlugin<GalleryPlugin>("Gallery");

/**
 * Export a decrypted file out of the vault:
 *   Android app  → saved straight into the gallery (Pictures/ or Movies/KeepVault)
 *   iPhone       → the share sheet: a web app's only way into Photos ("Save Image")
 *   PC / other   → a normal download
 */
export async function exportFile(blob: Blob, name: string, taken?: number): Promise<ExportResult> {
  suspendAutoLock(5 * 60 * 1000);
  try {
    return await exportFileInner(blob, name, taken);
  } finally {
    setTimeout(resumeAutoLock, 1500);
  }
}

async function exportFileInner(blob: Blob, name: string, taken?: number): Promise<ExportResult> {
  const mime = blob.type || "application/octet-stream";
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
    const cleanup = () => Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
    try {
      const saved = await Gallery.save({ path: written.uri, name, mime, taken });
      await cleanup(); // the gallery has its own copy; no plaintext left in the cache
      return { message: `Saved to ${saved.folder}` };
    } catch (e) {
      if ((e as { code?: string }).code !== "UNSUPPORTED") {
        await cleanup();
        throw e;
      }
      // Android 9 and older: hand it over through the share sheet instead.
      try {
        await Share.share({ files: [written.uri], dialogTitle: "Save to…" });
        return { message: null };
      } finally {
        setTimeout(cleanup, 60_000);
      }
    }
  }

  if (isIOS) {
    const file = new File([blob], name, { type: mime });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if ((e as Error).name !== "AbortError") throw e;
      }
      return { message: null };
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return { message: `Downloaded ${name}` };
}

// --- Share ------------------------------------------------------------------

export interface ShareTarget {
  id: string; // "package/activity"
  label: string;
  icon: string; // data: URL
}

interface ShareTargetsPlugin {
  list(opts: { mime: string }): Promise<{ targets: ShareTarget[] }>;
  send(opts: { path: string; mime: string; target?: string }): Promise<void>;
}
const ShareTargets = registerPlugin<ShareTargetsPlugin>("ShareTargets");

/** The direct-share app row exists only in the Android app. */
export const hasShareTargets = isNative;
/** iPhone / PC: one "Share…" entry backed by the system share sheet, where available. */
export const canWebShare = !isNative && typeof navigator.canShare === "function";

const USAGE = "keepvault.share-usage.v1";
const usage = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(USAGE) ?? "{}");
  } catch {
    return {};
  }
};

/** Apps that accept this file type, the ones you share to most often first. */
export async function listShareTargets(mime: string): Promise<ShareTarget[]> {
  if (!hasShareTargets) return [];
  const { targets } = await ShareTargets.list({ mime });
  const u = usage();
  return targets
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (u[b.t.id] ?? 0) - (u[a.t.id] ?? 0) || a.i - b.i)
    .map((x) => x.t);
}

/** Send a decrypted file to one app (`target`), or open the full system share menu. */
export async function shareFile(blob: Blob, name: string, target?: ShareTarget): Promise<void> {
  const mime = blob.type || "application/octet-stream";
  // Handing off to another app backgrounds us; don't lock mid-share.
  suspendAutoLock(5 * 60 * 1000);
  if (isNative) {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const path = `share/${Date.now()}-${name.replace(/[^\w.\-]+/g, "_")}`;
    const written = await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
    try {
      await ShareTargets.send({ path: written.uri, mime, target: target?.id });
      if (target) {
        const u = usage();
        u[target.id] = (u[target.id] ?? 0) + 1;
        localStorage.setItem(USAGE, JSON.stringify(u));
      }
    } finally {
      // The receiving app reads the file after we return; give it time, then remove the plaintext.
      setTimeout(() => Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {}), 2 * 60_000);
    }
    return;
  }
  try {
    await navigator.share({ files: [new File([blob], name, { type: mime })] });
  } catch (e) {
    if ((e as Error).name !== "AbortError") throw e;
  } finally {
    setTimeout(resumeAutoLock, 1500);
  }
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
