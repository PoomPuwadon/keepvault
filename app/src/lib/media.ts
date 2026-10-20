// Client-side thumbnail generation (the server can't — it never sees plaintext).

const THUMB_EDGE = 480;

export interface MediaInfo {
  thumb: Blob | null;
  w?: number;
  h?: number;
  dur?: number;
}

export async function analyze(file: File): Promise<MediaInfo> {
  try {
    if (file.type.startsWith("image/")) return await imageInfo(file);
    if (file.type.startsWith("video/")) return await withTimeout(videoInfo(file), 10_000);
  } catch {
    /* unsupported codec/format (e.g. HEIC on Android) — store without a thumbnail */
  }
  return { thumb: null };
}

async function imageInfo(file: File): Promise<MediaInfo> {
  const bmp = await createImageBitmap(file);
  const info = { w: bmp.width, h: bmp.height, thumb: await toThumb(bmp, bmp.width, bmp.height) };
  bmp.close();
  return info;
}

function videoInfo(file: File): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url);
      v.removeAttribute("src");
      v.load();
      fn();
    };
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(1, (v.duration || 0) / 4);
    };
    v.onseeked = async () => {
      try {
        const thumb = await toThumb(v, v.videoWidth, v.videoHeight);
        done(() => resolve({ thumb, w: v.videoWidth, h: v.videoHeight, dur: v.duration }));
      } catch (e) {
        done(() => reject(e));
      }
    };
    v.onerror = () => done(() => reject(v.error));
    v.src = url;
  });
}

async function toThumb(src: CanvasImageSource, w: number, h: number): Promise<Blob | null> {
  if (!w || !h) return null;
  const scale = Math.min(1, THUMB_EDGE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d")!.drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.8));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function formatDuration(sec: number): string {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
