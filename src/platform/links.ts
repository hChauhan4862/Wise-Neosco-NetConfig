/**
 * Connections per platform.
 *  Browser: Web Serial (Chrome/Edge) for USB/serial consoles. No SSH/Telnet.
 *  Desktop: native serial ports (no browser dialog), SSH and Telnet via Rust.
 */
import { BufferedEmitter, Emitter, te, type Link } from "../core/cli/link";
import { invoke, isNative, listen } from "./native";
import { debugLinkEvent, debugRx, debugTx } from "./debuglog";

export interface PortInfo {
  /** Desktop: OS port name. Browser: index into granted ports. */
  id: string;
  label: string;
  detail: string;
  /** Switch's own USB console (C1300 USB-C, Cisco mini-USB): baud ignored. */
  switchUsb: boolean;
}

export const capabilities = () => ({
  native: isNative(),
  serial: isNative() || (typeof navigator !== "undefined" && "serial" in navigator),
  ssh: isNative(),
  telnet: isNative(),
});

// ------------------------------------------------------------ browser (Web Serial)

const KNOWN_USB: Record<number, { name: string; switchUsb?: boolean }> = {
  0x05a6: { name: "Cisco USB console", switchUsb: true },
  0x0525: { name: "Catalyst 1300 USB-C console", switchUsb: true },
  0x10c4: { name: "Silicon Labs CP210x cable" },
  0x0403: { name: "FTDI cable" },
  0x067b: { name: "Prolific cable" },
  0x1a86: { name: "CH340 cable" },
  0x0557: { name: "ATEN cable" },
};

function describeWebPort(p: SerialPort, i: number): PortInfo {
  const info = p.getInfo();
  const known = info.usbVendorId !== undefined ? KNOWN_USB[info.usbVendorId] : undefined;
  const id = info.usbVendorId !== undefined ? `${hex(info.usbVendorId)}:${hex(info.usbProductId ?? 0)}` : "serial";
  return {
    id: String(i),
    label: known?.name ?? (info.usbVendorId !== undefined ? "USB serial device" : "Serial port"),
    detail: id,
    switchUsb: !!known?.switchUsb,
  };
}

const hex = (n: number) => n.toString(16).padStart(4, "0");

let webPorts: SerialPort[] = [];

export async function listWebPorts(): Promise<PortInfo[]> {
  if (!("serial" in navigator)) return [];
  webPorts = await navigator.serial.getPorts();
  return webPorts.map(describeWebPort);
}

/** Browser port picker (needs a click). Returns the new list. */
export async function requestWebPort(): Promise<PortInfo[]> {
  await navigator.serial.requestPort();
  return listWebPorts();
}

export function onWebPortsChanged(cb: () => void): () => void {
  if (!("serial" in navigator)) return () => {};
  navigator.serial.addEventListener("connect", cb);
  navigator.serial.addEventListener("disconnect", cb);
  return () => {
    navigator.serial.removeEventListener("connect", cb);
    navigator.serial.removeEventListener("disconnect", cb);
  };
}

class WebSerialLink implements Link {
  readonly kind = "serial" as const;
  private data = new BufferedEmitter();
  private closed = new Emitter<string>();
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private isClosed = false;

  constructor(
    private port: SerialPort,
    readonly label: string,
  ) {}

  async open(baud: number) {
    try {
      await this.port.open({ baudRate: baud, bufferSize: 65536 });
    } catch (e) {
      const m = (e as Error).message;
      throw new Error(
        /already open/i.test(m)
          ? "This port is already open (another tab or program is using it)."
          : /failed to open/i.test(m)
            ? "The port could not be opened. Close other programs using it (PuTTY, Tera Term) and check the driver."
            : m,
      );
    }
    void this.pump();
  }

  private async pump() {
    let reason = "Disconnected";
    try {
      while (this.port.readable && !this.isClosed) {
        this.reader = this.port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value?.length) {
              debugRx(this.label, value);
              this.data.emit(value);
            }
          }
        } finally {
          this.reader.releaseLock();
          this.reader = null;
        }
      }
    } catch (e) {
      reason = (e as Error).message || reason;
    }
    if (!this.isClosed) {
      this.isClosed = true;
      debugLinkEvent(this.label, `closed: ${reason}`);
      try {
        await this.port.close();
      } catch {
        /* already gone (cable unplugged) */
      }
      this.closed.emit(reason);
    }
  }

  onData(cb: (d: Uint8Array) => void) {
    return this.data.on(cb);
  }
  onClose(cb: (r: string) => void) {
    return this.closed.on(cb);
  }

  /** Writes go out one after another: overlapping writes would lock each other out. */
  private queue: Promise<void> = Promise.resolve();
  write(d: Uint8Array | string): Promise<void> {
    debugTx(this.label, d);
    const job = this.queue.then(async () => {
      const w = this.port.writable?.getWriter();
      if (!w) throw new Error("The port is closed.");
      try {
        await w.write(typeof d === "string" ? te.encode(d) : d);
      } finally {
        w.releaseLock();
      }
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  async sendBreak() {
    await this.port.setSignals({ break: true });
    await new Promise((r) => setTimeout(r, 400));
    await this.port.setSignals({ break: false });
  }

  async close() {
    if (this.isClosed) return;
    // Let queued writes (e.g. the logout) reach the switch first.
    await Promise.race([this.queue, new Promise((r) => setTimeout(r, 1500))]);
    this.isClosed = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    // Wait for the read loop and any writer to release their locks, then close.
    for (let i = 0; i < 50 && (this.port.readable?.locked || this.port.writable?.locked); i++) await new Promise((r) => setTimeout(r, 20));
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.port.close();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    debugLinkEvent(this.label, "closed by the app");
    this.closed.emit("Closed");
  }
}

export async function openWebSerial(portId: string, baud: number): Promise<Link> {
  const port = webPorts[Number(portId)];
  if (!port) throw new Error("That port is no longer available. Pick it again.");
  const link = new WebSerialLink(port, `${describeWebPort(port, Number(portId)).label} @ ${baud}`);
  await link.open(baud);
  debugLinkEvent(link.label, "opened");
  return link;
}

// ------------------------------------------------------------ desktop (Tauri)

interface NativePort {
  name: string;
  description: string;
  chip: string | null;
  switchUsb: boolean;
}

export async function listNativePorts(): Promise<PortInfo[]> {
  const ports = await invoke<NativePort[]>("serial_list");
  return ports.map((p) => ({ id: p.name, label: p.chip ? `${p.name} – ${p.chip}` : p.name, detail: p.description, switchUsb: p.switchUsb }));
}

interface DataEvent {
  id: number;
  data: number[];
}
interface CloseEvent {
  id: number;
  reason: string;
}

class NativeLink implements Link {
  readonly data = new BufferedEmitter();
  private closed = new Emitter<string>();
  done = false;

  constructor(
    readonly kind: "serial" | "ssh" | "telnet",
    readonly label: string,
    readonly id: number,
  ) {}

  onData(cb: (d: Uint8Array) => void) {
    return this.data.on(cb);
  }
  onClose(cb: (r: string) => void) {
    return this.closed.on(cb);
  }
  ended(reason: string) {
    if (this.done) return;
    this.done = true;
    debugLinkEvent(this.label, `closed: ${reason}`);
    links.delete(this.id);
    this.closed.emit(reason);
  }
  async write(d: Uint8Array | string) {
    if (this.done) throw new Error("The connection is closed.");
    const bytes = typeof d === "string" ? te.encode(d) : d;
    debugTx(this.label, bytes);
    await invoke("link_write", { id: this.id, data: Array.from(bytes) });
  }
  async sendBreak() {
    if (this.kind === "serial") await invoke("serial_break", { id: this.id });
  }
  async close() {
    if (this.done) return;
    await invoke("link_close", { id: this.id }).catch(() => undefined);
    this.ended("Closed");
  }
}

// One global listener; events are routed by link id. Bytes for an id that has no
// link object yet (the instant after open) are kept until it exists.
const links = new Map<number, NativeLink>();
const early = new Map<number, Uint8Array[]>();
let listening: Promise<void> | null = null;

function ensureListening() {
  return (listening ??= (async () => {
    // This page has no connections yet: anything still open in the app is left over from
    // before a reload and would keep the serial port locked.
    await invoke("link_close_all").catch(() => undefined);
    await listen<DataEvent>("link-data", (p) => {
      const d = Uint8Array.from(p.data);
      const l = links.get(p.id);
      if (l) {
        debugRx(l.label, d);
        l.data.emit(d);
      }
      else early.set(p.id, [...(early.get(p.id) ?? []), d]);
    });
    await listen<CloseEvent>("link-closed", (p) => links.get(p.id)?.ended(p.reason));
  })());
}

/** Desktop: at start-up, release connections left over from before a reload. */
export function initNativeLinks(): void {
  if (isNative()) void ensureListening();
}

async function openNative(kind: "serial" | "ssh" | "telnet", label: string, opener: () => Promise<number>): Promise<NativeLink> {
  await ensureListening();
  let id: number;
  try {
    id = await opener();
  } catch (e) {
    debugLinkEvent(label, `open failed: ${(e as Error)?.message ?? String(e)}`);
    throw e;
  }
  const link = new NativeLink(kind, label, id);
  links.set(id, link);
  debugLinkEvent(label, "opened");
  for (const d of early.get(id) ?? []) {
    debugRx(label, d);
    link.data.emit(d);
  }
  early.delete(id);
  return link;
}

export function openNativeSerial(port: string, baud: number): Promise<Link> {
  return openNative("serial", `${port} @ ${baud}`, () => invoke<number>("serial_open", { port, baud }));
}

export interface SshResult {
  link: Link;
  fingerprint: string;
}

export async function openSsh(host: string, port: number, username: string, password: string, knownFingerprint: string | null): Promise<SshResult> {
  let fingerprint = "";
  const link = await openNative("ssh", `SSH ${username}@${host}`, async () => {
    const r = await invoke<{ id: number; fingerprint: string }>("ssh_open", { host, port, username, password, knownFingerprint });
    fingerprint = r.fingerprint;
    return r.id;
  });
  return { link, fingerprint };
}

export function openTelnet(host: string, port: number): Promise<Link> {
  return openNative("telnet", `Telnet ${host}`, () => invoke<number>("telnet_open", { host, port }));
}

// ------------------------------------------------------------ shared

export async function listPorts(): Promise<PortInfo[]> {
  return isNative() ? listNativePorts() : listWebPorts();
}

export function openSerial(portId: string, baud: number): Promise<Link> {
  return isNative() ? openNativeSerial(portId, baud) : openWebSerial(portId, baud);
}
