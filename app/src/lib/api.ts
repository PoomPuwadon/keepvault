// Client for the KeepVault Worker (see worker/src/index.ts).

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class PreconditionFailed extends ApiError {
  constructor() {
    super(412, "precondition_failed");
  }
}

/**
 * A stalled connection (flaky mobile data, captive portal) must fail rather than
 * hang: the uploader retries on failure, but waits forever on a hung request.
 */
function timeoutSignal(ms: number, outer?: AbortSignal): AbortSignal {
  // Hand-rolled so it also works before iOS 17.4 (no AbortSignal.any there).
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new DOMException("The request timed out.", "TimeoutError")), ms);
  ac.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  if (outer) {
    if (outer.aborted) ac.abort(outer.reason);
    else outer.addEventListener("abort", () => ac.abort(outer.reason), { once: true });
  }
  return ac.signal;
}
const SHORT = 20_000; // small requests
const TRANSFER = 120_000; // a 4 MB chunk on a slow connection

export class Api {
  private base: string;

  constructor(
    base: string,
    private token: string,
  ) {
    this.base = base.replace(/\/+$/, "");
  }

  private url(path: string) {
    return `${this.base}/api/${path}`;
  }

  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${this.token}`, ...extra };
  }

  private async fail(res: Response): Promise<never> {
    if (res.status === 412) throw new PreconditionFailed();
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }

  async health(): Promise<boolean> {
    const res = await fetch(this.url("health"), { signal: timeoutSignal(SHORT) });
    return res.ok;
  }

  /** Returns null when the object doesn't exist. */
  async get(key: string, signal?: AbortSignal): Promise<{ data: ArrayBuffer; etag: string } | null> {
    const res = await fetch(this.url(`obj/${key}`), {
      headers: this.headers(),
      signal: timeoutSignal(TRANSFER, signal),
      cache: "no-store",
    });
    if (res.status === 404) return null;
    if (!res.ok) await this.fail(res);
    return { data: await res.arrayBuffer(), etag: res.headers.get("ETag") ?? "" };
  }

  async put(
    key: string,
    data: Uint8Array<ArrayBuffer>,
    opts: { ifMatch?: string; createOnly?: boolean } = {},
  ): Promise<string> {
    const h: Record<string, string> = { "Content-Type": "application/octet-stream" };
    if (opts.ifMatch) h["If-Match"] = opts.ifMatch;
    if (opts.createOnly) h["If-None-Match"] = "*";
    const res = await fetch(this.url(`obj/${key}`), {
      method: "PUT",
      headers: this.headers(h),
      body: data,
      signal: timeoutSignal(TRANSFER),
    });
    if (!res.ok) await this.fail(res);
    return res.headers.get("ETag") ?? ((await res.json()) as { etag: string }).etag;
  }

  async delete(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      const res = await fetch(this.url("delete"), {
        method: "POST",
        headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ keys: keys.slice(i, i + 1000) }),
        signal: timeoutSignal(SHORT),
      });
      if (!res.ok) await this.fail(res);
    }
  }

  async usage(): Promise<{ objects: number; bytes: number }> {
    const res = await fetch(this.url("usage"), { headers: this.headers(), signal: timeoutSignal(SHORT) });
    if (!res.ok) await this.fail(res);
    return res.json();
  }
}
