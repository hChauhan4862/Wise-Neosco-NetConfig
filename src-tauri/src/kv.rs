//! Key-value storage in one SQLite file in the app data folder.

use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

pub struct Kv {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Kv {
    pub fn open(path: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=FULL;
             CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: path.to_path_buf(),
        })
    }

    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let c = self.conn.lock().map_err(|_| "storage lock poisoned".to_string())?;
        f(&c).map_err(|e| format!("Storage error: {e}"))
    }
}

#[tauri::command]
pub fn kv_get(kv: State<Kv>, key: String) -> Result<Option<String>, String> {
    kv.with(|c| {
        c.query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
            .optional()
    })
}

