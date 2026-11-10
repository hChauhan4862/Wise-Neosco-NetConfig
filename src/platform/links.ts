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

