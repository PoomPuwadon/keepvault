// When a photo or video was actually taken, read from its own metadata.
//
// File "last modified" times are unreliable for this: Android's picker often
// reports when the file was copied or downloaded. So:
//   photos (JPEG, HEIC, PNG, WebP, TIFF): EXIF DateTimeOriginal, then CreateDate
//   videos (MP4, MOV, 3GP): the movie header's creation_time
// Everything here reads through a byte-range callback, so it works both on a
// picked File and on an encrypted, chunked item that is decrypted on demand.

export type ReadAt = (offset: number, length: number) => Promise<ArrayBuffer>;

const MIN = Date.UTC(1990, 0, 1);
const plausible = (t: number) => Number.isFinite(t) && t > MIN && t < Date.now() + 86_400_000;

/** Milliseconds since epoch, or null if the file doesn't say. */
export async function takenDate(mime: string, size: number, readAt: ReadAt): Promise<number | null> {
  try {
    if (mime.startsWith("image/")) return await photoDate(size, readAt);
    if (mime.startsWith("video/")) return await videoDate(size, readAt);
  } catch (e) {
    // Unreadable metadata: the caller falls back to the file time.
    console.warn("takenDate: couldn't read metadata", e);
  }
  return null;
}

export const fileReader =
  (file: Blob): ReadAt =>
  (offset, length) =>
    file.slice(offset, offset + length).arrayBuffer();

async function photoDate(size: number, readAt: ReadAt): Promise<number | null> {
  const { parse } = await import("exifr");
  // EXIF sits near the start of JPEG/HEIC/PNG/WebP; the first 512 KB is plenty.
  const head = await readAt(0, Math.min(size, 512 * 1024));
  const tags = (await parse(head, { pick: ["DateTimeOriginal", "CreateDate", "DateTimeDigitized"] })) as
    | Record<string, unknown>
    | undefined;
  for (const k of ["DateTimeOriginal", "CreateDate", "DateTimeDigitized"]) {
    const v = tags?.[k];
    const t = v instanceof Date ? v.getTime() : typeof v === "string" ? Date.parse(v) : NaN;
    if (plausible(t)) return t;
  }
  return null;
}

/** ISO base media (MP4/MOV): walk the top-level boxes to moov → mvhd → creation_time. */
async function videoDate(size: number, readAt: ReadAt): Promise<number | null> {
  const box = async (at: number) => {
    const h = new DataView(await readAt(at, 16));
    let len = h.getUint32(0);
    const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    let header = 8;
    if (len === 1) {
      len = Number(h.getBigUint64(8));
      header = 16;
    } else if (len === 0) len = size - at;
    return { type, len, header };
  };

  // Top level: moov is often at the end (camera files), so jump box to box.
  let at = 0;
  for (let i = 0; i < 64 && at + 8 <= size; i++) {
    const b = await box(at);
    if (b.len < 8) return null;
    if (b.type === "moov") {
      // Inside moov, mvhd is normally the first child.
      let c = at + b.header;
      const end = at + b.len;
      for (let j = 0; j < 32 && c + 8 <= end; j++) {
        const cb = await box(c);
        if (cb.len < 8) return null;
        if (cb.type === "mvhd") {
          const d = new DataView(await readAt(c + cb.header, 12));
          const version = d.getUint8(0);
          const secs = version === 1 ? Number(d.getBigUint64(4)) : d.getUint32(4);
          if (!secs) return null; // many apps leave it 0
          const t = (secs - 2_082_844_800) * 1000; // seconds since 1904 → Unix ms
          return plausible(t) ? t : null;
        }
        c += cb.len;
      }
      return null;
    }
    at += b.len;
  }
  return null;
}

/**
 * A date written into the filename, used when the file itself has none:
 *   IMG_20190714_183205.jpg, PXL_20210302_102030123.jpg, Screenshot_2023-01-02-10-20-30.png,
 *   2019-07-14 18.32.05.webp, IMG-20190714-WA0001.jpg (date only), 1690000000000.webp (Unix ms).
 * Read as local time, like the phone that named it.
 */
export function dateFromName(name: string): number | null {
  const base = name.replace(/\.[^.]+$/, "");
  // Year, month, day with one consistent separator (or none), then optionally a time.
  const dt =
    /(?<!\d)((?:19|20)\d{2})([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?:[ _T.-]?([01]\d|2[0-3])([-_.:]?)([0-5]\d)\6([0-5]\d))?(?!\d{1,3}(?:\D|$)\d)/.exec(
      base,
    );
  if (dt) {
    const [, y, , mo, d, h, , mi, s] = dt;
    const t = new Date(+y, +mo - 1, +d, h ? +h : 12, h ? +mi : 0, h ? +s : 0).getTime();
    // Reject impossible dates like 2023-02-31 that Date would roll over.
    const check = new Date(t);
    if (check.getFullYear() === +y && check.getMonth() === +mo - 1 && check.getDate() === +d && plausible(t)) return t;
  }
  // 13-digit Unix milliseconds (common for saved web images).
  const ms = /(?<!\d)(1\d{12})(?!\d)/.exec(base);
  if (ms && plausible(+ms[1])) return +ms[1];
  return null;
}
