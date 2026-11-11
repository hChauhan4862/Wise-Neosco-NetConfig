/** A byte stream to a switch CLI (serial console, SSH shell, Telnet). */
export interface Link {
  readonly kind: "serial" | "ssh" | "telnet" | "sim";
  readonly label: string;
  write(data: Uint8Array | string): Promise<void>;
  /** Subscribe to received bytes; returns an unsubscribe function. */
  onData(cb: (d: Uint8Array) => void): () => void;
  onClose(cb: (reason: string) => void): () => void;
  sendBreak?(): Promise<void>;
  close(): Promise<void>;
}

export const te = new TextEncoder();

/** Small helper for Link implementations. */
export class Emitter<T> {
  private subs = new Set<(v: T) => void>();
  on(cb: (v: T) => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
  emit(v: T) {
    for (const s of [...this.subs]) s(v);
  }
}

/** Keeps received bytes until someone subscribes, so nothing is lost after open. */
export class BufferedEmitter extends Emitter<Uint8Array> {
  private pending: Uint8Array[] = [];
  private count = 0;
  override on(cb: (v: Uint8Array) => void) {
    this.count++;
    const off = super.on(cb);
    const queued = this.pending;
    this.pending = [];
    for (const d of queued) cb(d);
    return () => {
      this.count--;
      off();
    };
  }
  override emit(v: Uint8Array) {
    if (this.count === 0) this.pending.push(v);
    else super.emit(v);
  }
}

/** Fraction of printable characters: garbage means a wrong baud rate. */
export function readableScore(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  let ok = 0;
  for (const b of bytes) if ((b >= 0x20 && b < 0x7f) || b === 10 || b === 13 || b === 9) ok++;
  return ok / bytes.length;
}

export const BAUDS = [9600, 115200, 38400, 19200, 57600];

/**
 * Open at each baud rate until the console answers with readable text.
 * `open(baud)` opens the port at that rate. Returns the link and the rate used.
 */
export async function openAutoBaud(
  open: (baud: number) => Promise<Link>,
  bauds: number[] = BAUDS,
  listenMs = 1200,
): Promise<{ link: Link; baud: number; answered: boolean }> {
  let silent: number | null = null;
  for (const baud of bauds) {
    const link = await open(baud);
    const got: number[] = [];
    const off = link.onData((d) => got.push(...d));
    try {
      await link.write("\r");
      await new Promise((r) => setTimeout(r, listenMs));
    } catch (e) {
      // Never leave a probe open: it would keep the port locked.
      off();
      await link.close();
      throw e;
    }
    off();
    const bytes = Uint8Array.from(got);
    if (bytes.length > 0 && readableScore(bytes) >= 0.85) return { link, baud, answered: true };
    // A silent console (switch still booting, or a pending prompt) at the first rate tried.
    if (bytes.length === 0 && silent === null) silent = baud;
    await link.close();
  }
  // Nothing readable: use the first silent rate, else the most common one.
  const baud = silent ?? bauds[0];
  return { link: await open(baud), baud, answered: false };
}
