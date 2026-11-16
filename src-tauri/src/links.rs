//! Byte links to switch CLIs. Received bytes are sent to the UI as `link-data`
//! events; the end of a link as `link-closed`.

use russh::client::{self, AuthResult};
use russh::keys::{HashAlg, PublicKeyOrCertificate};
use russh::ChannelMsg;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc;

enum Handle {
    Serial {
        port: Box<dyn serialport::SerialPort>,
        stop: Arc<AtomicBool>,
        /** Device path, to find a stale handle for the same port. */
        path: String,
        /** Receives once the reader thread has ended (its copy of the port is closed). */
        ended: std::sync::mpsc::Receiver<()>,
    },
    Tcp {
        stream: TcpStream,
        stop: Arc<AtomicBool>,
    },
    Ssh {
        tx: mpsc::UnboundedSender<SshCmd>,
    },
}

enum SshCmd {
    Data(Vec<u8>),
    Close,
}

#[derive(Default)]
pub struct Links {
    map: Mutex<HashMap<u64, Handle>>,
    next: AtomicU64,
}

impl Links {
    fn add(&self, h: Handle) -> u64 {
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        self.map.lock().unwrap().insert(id, h);
        id
    }
    fn reserve(&self) -> u64 {
        self.next.fetch_add(1, Ordering::SeqCst) + 1
    }
}

#[derive(Clone, Serialize)]
struct DataEvent {
    id: u64,
    data: Vec<u8>,
}

#[derive(Clone, Serialize)]
struct CloseEvent {
    id: u64,
    reason: String,
}

fn emit_data(app: &AppHandle, id: u64, data: &[u8]) {
    let _ = app.emit(
        "link-data",
        DataEvent {
            id,
            data: data.to_vec(),
        },
    );
}

fn emit_closed(app: &AppHandle, id: u64, reason: String) {
    if let Some(links) = app.try_state::<Links>() {
        links.map.lock().unwrap().remove(&id);
    }
    let _ = app.emit("link-closed", CloseEvent { id, reason });
}

// ------------------------------------------------------------------ serial

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    name: String,
    description: String,
    chip: Option<String>,
    switch_usb: bool,
}

/// Known USB console chips: (vendor id, name, the switch's own USB console?).
const KNOWN: &[(u16, &str, bool)] = &[
    (0x05a6, "Cisco USB console", true),
    (0x0525, "Catalyst 1300 USB-C console", true),
    (0x10c4, "Silicon Labs CP210x cable", false),
    (0x0403, "FTDI cable", false),
    (0x067b, "Prolific cable", false),
    (0x1a86, "CH340 cable", false),
    (0x0557, "ATEN cable", false),
];

#[tauri::command]
pub fn serial_list() -> Vec<PortInfo> {
    let mut out: Vec<PortInfo> = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            let (description, chip, switch_usb) = match &p.port_type {
                serialport::SerialPortType::UsbPort(u) => {
                    let known = KNOWN.iter().find(|k| k.0 == u.vid);
                    (
                        format!(
                            "USB {:04x}:{:04x} {} {}",
                            u.vid,
                            u.pid,
                            u.manufacturer.clone().unwrap_or_default(),
                            u.product.clone().unwrap_or_default()
                        )
                        .trim()
                        .to_string(),
                        Some(known.map_or("USB serial", |k| k.1).to_string()),
                        known.is_some_and(|k| k.2),
                    )
                }
                serialport::SerialPortType::PciPort => ("PCI serial port".into(), None, false),
                serialport::SerialPortType::BluetoothPort => ("Bluetooth".into(), None, false),
                serialport::SerialPortType::Unknown => ("Serial port".into(), None, false),
            };
            PortInfo {
                name: p.port_name,
                description,
                chip,
                switch_usb,
            }
        })
        .collect();
    // macOS lists each device twice (cu.* and tty.*); cu.* is the one to use.
    if cfg!(target_os = "macos") {
        out.retain(|p| !p.name.starts_with("/dev/tty."));
    }
    out.sort_by_key(|p| (!p.switch_usb, p.chip.is_none(), p.name.clone()));
    out
}

/// Close a serial port completely and wait until the reader thread has dropped its copy.
/// macOS (and Linux) keep the exclusive lock (TIOCEXCL) while ANY copy of the file is open,
/// so returning earlier makes an immediate re-open fail with "busy".
fn close_serial(port: Box<dyn serialport::SerialPort>, stop: Arc<AtomicBool>, ended: std::sync::mpsc::Receiver<()>) {
    stop.store(true, Ordering::SeqCst);
    // Unsent output can make close() wait for the line to drain: throw it away.
    let _ = port.clear(serialport::ClearBuffer::All);
    drop(port);
    // The reader wakes at least every 100 ms (read timeout).
    let _ = ended.recv_timeout(Duration::from_secs(2));
}

/// Remove and close handles; returns how many were closed.
fn close_where(links: &Links, pick: impl Fn(&Handle) -> bool) -> usize {
    let stale: Vec<Handle> = {
        let mut map = links.map.lock().unwrap();
        let ids: Vec<u64> = map.iter().filter(|(_, h)| pick(h)).map(|(id, _)| *id).collect();
        ids.into_iter().filter_map(|id| map.remove(&id)).collect()
    };
    let n = stale.len();
    for h in stale {
        close_handle(h);
    }
    n
}

fn close_handle(h: Handle) {
    match h {
        Handle::Serial { port, stop, ended, .. } => close_serial(port, stop, ended),
        Handle::Tcp { stream, stop } => {
            stop.store(true, Ordering::SeqCst);
            let _ = stream.shutdown(std::net::Shutdown::Both);
        }
        Handle::Ssh { tx } => {
            let _ = tx.send(SshCmd::Close);
        }
    }
}

