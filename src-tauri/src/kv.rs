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

#[tauri::command]
pub fn kv_set(kv: State<Kv>, key: String, value: String) -> Result<(), String> {
    kv.with(|c| {
        c.execute(
            "INSERT INTO kv (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map(|_| ())
    })
}

#[tauri::command]
pub fn kv_del(kv: State<Kv>, key: String) -> Result<(), String> {
    kv.with(|c| c.execute("DELETE FROM kv WHERE key = ?1", [key]).map(|_| ()))
}

#[tauri::command]
pub fn kv_keys(kv: State<Kv>, prefix: String) -> Result<Vec<String>, String> {
    kv.with(|c| {
        // Range scan instead of LIKE: keys may contain % or _.
        let mut st = c.prepare("SELECT key FROM kv WHERE key >= ?1 AND key < ?2 ORDER BY key")?;
        let upper = format!("{prefix}\u{10ffff}");
        let rows = st.query_map(params![prefix, upper], |r| r.get::<_, String>(0))?;
        rows.collect()
    })
}

#[tauri::command]
pub fn kv_clear(kv: State<Kv>) -> Result<(), String> {
    kv.with(|c| c.execute_batch("DELETE FROM kv; VACUUM;"))
}

