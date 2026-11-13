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

