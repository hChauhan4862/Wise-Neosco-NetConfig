/**
 * Connections per platform.
 *  Browser: Web Serial (Chrome/Edge) for USB/serial consoles. No SSH/Telnet.
 *  Desktop: native serial ports (no browser dialog), SSH and Telnet via Rust.
 */
import { BufferedEmitter, Emitter, te, type Link } from "../core/cli/link";
import { invoke, isNative, listen } from "./native";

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

