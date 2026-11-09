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

