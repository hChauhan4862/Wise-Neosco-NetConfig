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

#[tauri::command]
pub async fn serial_open(app: AppHandle, port: String, baud: u32) -> Result<u64, String> {
    // Off the main thread: releasing a stale handle can take a moment.
    tauri::async_runtime::spawn_blocking(move || open_serial(app, port, baud))
        .await
        .map_err(|e| e.to_string())?
}

fn open_serial(app: AppHandle, port: String, baud: u32) -> Result<u64, String> {
    let links = app.state::<Links>();
    // A handle for this port left over from before (e.g. the window was reloaded while
    // connected) still holds the exclusive lock: release it first.
    close_where(&links, |h| matches!(h, Handle::Serial { path, .. } if *path == port));
    let p = serialport::new(&port, baud)
        .timeout(Duration::from_millis(100))
        .open()
        .map_err(|e| serial_hint(&port, &e))?;
    let mut reader = p.try_clone().map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let (ended_tx, ended) = std::sync::mpsc::channel();
    let id = links.add(Handle::Serial {
        port: p,
        stop: stop.clone(),
        path: port.clone(),
        ended,
    });
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let reason = loop {
            if stop.load(Ordering::SeqCst) {
                break "Closed".to_string();
            }
            match reader.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => emit_data(&app, id, &buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => break format!("The port stopped: {e} (cable unplugged?)"),
            }
        };
        drop(reader);
        let _ = ended_tx.send(());
        emit_closed(&app, id, reason);
    });
    Ok(id)
}

fn serial_hint(port: &str, e: &serialport::Error) -> String {
    let m = e.to_string();
    let lower = m.to_lowercase();
    if lower.contains("permission") || lower.contains("access is denied") {
        if cfg!(target_os = "linux") {
            return format!("No permission to open {port}. Add your user to the dialout group (sudo usermod -aG dialout $USER) and log in again.");
        }
        return format!("{port} is in use by another program (PuTTY, Tera Term…) or access was denied. Close it and try again.");
    }
    if lower.contains("busy") || lower.contains("in use") {
        return format!("{port} is in use by another program. Close it and try again.");
    }
    format!("Could not open {port}: {m}")
}

#[tauri::command]
pub fn serial_break(links: State<Links>, id: u64) -> Result<(), String> {
    let mut map = links.map.lock().unwrap();
    match map.get_mut(&id) {
        Some(Handle::Serial { port, .. }) => {
            port.set_break().map_err(|e| e.to_string())?;
            std::thread::sleep(Duration::from_millis(400));
            port.clear_break().map_err(|e| e.to_string())
        }
        _ => Err("Break works on serial consoles only.".into()),
    }
}

// ------------------------------------------------------------------ telnet

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;
const OPT_ECHO: u8 = 1;
const OPT_SGA: u8 = 3;

#[tauri::command]
pub async fn telnet_open(app: AppHandle, host: String, port: u16) -> Result<u64, String> {
    let links = app.state::<Links>();
    let addr = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|e| format!("Unknown host {host}: {e}"))?
        .next()
        .ok_or_else(|| format!("Unknown host {host}"))?;
    let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(8))
        .map_err(|e| format!("Cannot reach {host}:{port}: {e}"))?;
    stream
        .set_read_timeout(Some(Duration::from_millis(200)))
        .map_err(|e| e.to_string())?;
    let mut reader = stream.try_clone().map_err(|e| e.to_string())?;
    let mut replies = stream.try_clone().map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let id = links.add(Handle::Tcp {
        stream,
        stop: stop.clone(),
    });
    let app2 = app.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut state = Telnet::default();
        let reason = loop {
            if stop.load(Ordering::SeqCst) {
                break "Closed".to_string();
            }
            match reader.read(&mut buf) {
                Ok(0) => break "The switch closed the Telnet session.".to_string(),
                Ok(n) => {
                    let (data, reply) = state.feed(&buf[..n]);
                    if !reply.is_empty() {
                        let _ = replies.write_all(&reply);
                    }
                    if !data.is_empty() {
                        emit_data(&app2, id, &data);
                    }
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted
                    ) => {}
                Err(e) => break format!("Telnet connection lost: {e}"),
            }
        };
        emit_closed(&app2, id, reason);
    });
    Ok(id)
}

/// Minimal Telnet client: accept the server's ECHO and SGA, refuse everything else.
#[derive(Default)]
struct Telnet {
    state: u8, // 0 data, 1 after IAC, 2 after WILL/WONT/DO/DONT, 3 in SB, 4 SB after IAC
    verb: u8,
}

impl Telnet {
    fn feed(&mut self, input: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let mut data = Vec::with_capacity(input.len());
        let mut reply = Vec::new();
        for &b in input {
            match self.state {
                0 if b == IAC => self.state = 1,
                0 => data.push(b),
                1 => match b {
                    IAC => {
                        data.push(IAC);
                        self.state = 0;
                    }
                    WILL | WONT | DO | DONT => {
                        self.verb = b;
                        self.state = 2;
                    }
                    SB => self.state = 3,
                    _ => self.state = 0,
                },
                2 => {
                    match self.verb {
                        WILL if b == OPT_ECHO || b == OPT_SGA => reply.extend([IAC, DO, b]),
                        WILL => reply.extend([IAC, DONT, b]),
                        DO if b == OPT_SGA => reply.extend([IAC, WILL, b]),
                        DO => reply.extend([IAC, WONT, b]),
                        _ => {}
                    }
                    self.state = 0;
                }
                3 if b == IAC => self.state = 4,
                3 => {}
                4 if b == SE => self.state = 0,
                4 => self.state = 3,
                _ => self.state = 0,
            }
        }
        (data, reply)
    }
}

// ------------------------------------------------------------------ ssh

struct SshHandler {
    expected: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl client::Handler for SshHandler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let fp = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
            PublicKeyOrCertificate::Certificate(c) => c.public_key().fingerprint(HashAlg::Sha256).to_string(),
        };
        *self.seen.lock().unwrap() = Some(fp.clone());
        Ok(self.expected.as_deref().is_none_or(|e| e == fp))
    }
}

#[derive(Serialize)]
pub struct SshOpened {
    id: u64,
    fingerprint: String,
}

#[tauri::command]
pub async fn ssh_open(
    app: AppHandle,
    host: String,
    port: u16,
    username: String,
    password: String,
    known_fingerprint: Option<String>,
) -> Result<SshOpened, String> {
    let seen = Arc::new(Mutex::new(None));
    let handler = SshHandler {
        expected: known_fingerprint.clone(),
        seen: seen.clone(),
    };
    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(20)),
        ..Default::default()
    });
    let addr = format!("{host}:{port}");
    let mut session = match tokio::time::timeout(Duration::from_secs(10), client::connect(config, addr.as_str(), handler)).await {
        Err(_) => return Err(format!("Cannot reach {host}:{port}: timed out. Is this computer on the switch's network?")),
        Ok(Err(e)) => {
            let s = seen.lock().unwrap().clone();
            if let (Some(exp), Some(s)) = (known_fingerprint.as_deref(), s) {
                if exp != s {
                    return Err(format!(
                        "The SSH host key of {host} changed (was {exp}, now {s}). If the switch was replaced or reset, forget the stored key in Settings and connect again."
                    ));
                }
            }
            return Err(format!("Cannot connect to {host}:{port}: {e}"));
        }
        Ok(Ok(s)) => s,
    };
    let fingerprint = seen.lock().unwrap().clone().unwrap_or_default();
    let auth = session
        .authenticate_password(&username, &password)
        .await
        .map_err(|e| format!("SSH error: {e}"))?;
    if !matches!(auth, AuthResult::Success) {
        return Err(format!("SSH login to {host} as {username} was rejected (wrong username or password)."));
    }
    let mut channel = session.channel_open_session().await.map_err(|e| e.to_string())?;
    channel
        .request_pty(false, "xterm", 200, 50, 0, 0, &[])
        .await
        .map_err(|e| e.to_string())?;
    channel.request_shell(false).await.map_err(|e| e.to_string())?;

    let links = app.state::<Links>();
    let (tx, mut rx) = mpsc::unbounded_channel::<SshCmd>();
    let id = links.reserve();
    links.map.lock().unwrap().insert(id, Handle::Ssh { tx });
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let _session = session; // keep the connection alive
        let reason = loop {
            tokio::select! {
                msg = channel.wait() => match msg {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => emit_data(&app2, id, &data),
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break "The switch closed the SSH session.".to_string(),
                    _ => {}
                },
                cmd = rx.recv() => match cmd {
                    Some(SshCmd::Data(bytes)) => {
                        if channel.data(&bytes[..]).await.is_err() {
                            break "SSH connection lost.".to_string();
                        }
                    }
                    Some(SshCmd::Close) | None => {
                        let _ = channel.close().await;
                        break "Closed".to_string();
                    }
                },
            }
        };
        emit_closed(&app2, id, reason);
    });
    Ok(SshOpened { id, fingerprint })
}

// ------------------------------------------------------------------ shared

#[tauri::command]
pub fn link_write(links: State<Links>, id: u64, data: Vec<u8>) -> Result<(), String> {
    let mut map = links.map.lock().unwrap();
    match map.get_mut(&id) {
        Some(Handle::Serial { port, .. }) => port.write_all(&data).map_err(|e| e.to_string()),
        Some(Handle::Tcp { stream, .. }) => {
            // Escape IAC bytes in Telnet data.
            let mut out = Vec::with_capacity(data.len());
            for b in data {
                out.push(b);
                if b == IAC {
                    out.push(IAC);
                }
            }
            stream.write_all(&out).map_err(|e| e.to_string())
        }
        Some(Handle::Ssh { tx }) => tx
            .send(SshCmd::Data(data))
            .map_err(|_| "The SSH session is closed.".to_string()),
        None => Err("The connection is closed.".into()),
    }
}

#[tauri::command]
pub async fn link_close(app: AppHandle, id: u64) {
    // Off the main thread: closing waits for the reader to let go of the port.
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let h = app.state::<Links>().map.lock().unwrap().remove(&id);
        if let Some(h) = h {
            close_handle(h);
        }
    })
    .await;
}

/// Close every connection. The page calls this when it starts: a fresh page has no
/// connections, so anything still open is left over from before a reload.
#[tauri::command]
pub async fn link_close_all(app: AppHandle) -> usize {
    tauri::async_runtime::spawn_blocking(move || close_where(&app.state::<Links>(), |_| true))
        .await
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telnet_negotiation() {
        let mut t = Telnet::default();
        let (data, reply) = t.feed(&[IAC, WILL, OPT_ECHO, b'h', IAC, DO, 24, b'i', IAC, IAC, IAC, SB, 24, 1, IAC, SE, b'!']);
        assert_eq!(data, vec![b'h', b'i', IAC, b'!']);
        assert_eq!(reply, vec![IAC, DO, OPT_ECHO, IAC, WONT, 24]);
    }
}
