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

#[tauri::command]
pub fn kv_path(kv: State<Kv>) -> String {
    kv.path.display().to_string()
}

#[derive(serde::Serialize)]
pub struct Usage {
    /** (kind of key = text before the first ':', rows, bytes of keys + values) */
    groups: Vec<(String, u64, u64)>,
    /** The database file plus its WAL and shared-memory files. */
    file_bytes: u64,
}

#[tauri::command]
pub fn kv_usage(kv: State<Kv>) -> Result<Usage, String> {
    let groups = kv.with(|c| {
        let mut st = c.prepare(
            "SELECT CASE WHEN instr(key, ':') > 0 THEN substr(key, 1, instr(key, ':') - 1) ELSE key END AS kind,
                    COUNT(*), SUM(length(key) + length(value))
             FROM kv GROUP BY kind",
        )?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as u64, r.get::<_, i64>(2)? as u64)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
    })?;
    let mut file_bytes = 0;
    for suffix in ["", "-wal", "-shm"] {
        let mut p = kv.path.clone().into_os_string();
        p.push(suffix);
        if let Ok(m) = std::fs::metadata(&p) {
            file_bytes += m.len();
        }
    }
    Ok(Usage { groups, file_bytes })
}
