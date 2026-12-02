//! Debug log files (only written while debug logging is on in Settings).
//! `debug-<unix ms>.log` in the app's log folder: a new file every 100 MB, and the
//! oldest files are deleted when all of them together pass 5 GB.

use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub const FILE_LIMIT: u64 = 100 * 1024 * 1024;
pub const TOTAL_LIMIT: u64 = 5 * 1024 * 1024 * 1024;

pub struct DebugLog {
    dir: PathBuf,
    file_limit: u64,
    total_limit: u64,
    /// The file being written and its size.
    cur: Mutex<Option<(PathBuf, File, u64)>>,
}

impl DebugLog {
    pub fn new(dir: PathBuf) -> Self {
        Self::with_limits(dir, FILE_LIMIT, TOTAL_LIMIT)
    }

    pub fn with_limits(dir: PathBuf, file_limit: u64, total_limit: u64) -> Self {
        Self {
            dir,
            file_limit,
            total_limit,
            cur: Mutex::new(None),
        }
    }

    /// Log files, oldest first (the names sort by time).
    fn files(&self) -> Vec<(PathBuf, u64)> {
        let mut v: Vec<(PathBuf, u64)> = fs::read_dir(&self.dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .filter(|e| {
                        let n = e.file_name().to_string_lossy().to_string();
                        n.starts_with("debug-") && n.ends_with(".log")
                    })
                    .map(|e| (e.path(), e.metadata().map(|m| m.len()).unwrap_or(0)))
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    }

    fn new_file(&self) -> Result<(PathBuf, File, u64), String> {
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        // Never reuse a name (two files within one millisecond).
        let mut n = 0;
        let path = loop {
            let p = self.dir.join(format!("debug-{ms:015}-{n:03}.log"));
            if !p.exists() {
                break p;
            }
            n += 1;
        };
        let f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| e.to_string())?;
        Ok((path, f, 0))
    }

    /// Delete the oldest files (never the current one) until the total fits.
    fn prune(&self, keep: Option<&Path>) {
        let files = self.files();
        let mut total: u64 = files.iter().map(|(_, n)| n).sum();
        for (p, n) in files {
            if total <= self.total_limit {
                break;
            }
            if Some(p.as_path()) == keep {
                continue;
            }
            if fs::remove_file(&p).is_ok() {
                total -= n;
            }
        }
    }

    pub fn append(&self, text: &str) -> Result<(), String> {
        let mut cur = self.cur.lock().map_err(|_| "log lock poisoned")?;
        if cur.is_none() {
            // Continue the newest file when it still has room.
            *cur = match self.files().pop() {
                Some((p, n)) if n < self.file_limit => {
                    let f = OpenOptions::new()
                        .append(true)
                        .open(&p)
                        .map_err(|e| e.to_string())?;
                    Some((p, f, n))
                }
                _ => Some(self.new_file()?),
            };
            let keep = cur.as_ref().map(|c| c.0.clone());
            self.prune(keep.as_deref());
        }
        let (path, file, size) = cur.as_mut().unwrap();
        if !path.exists() {
            // Deleted from outside (or cleared): start a new file.
            let (p, f, n) = self.new_file()?;
            *path = p;
            *file = f;
            *size = n;
        }
        file.write_all(text.as_bytes())
            .map_err(|e| format!("Could not write the debug log: {e}"))?;
        *size += text.len() as u64;
        if *size >= self.file_limit {
            let _ = file.flush();
            *cur = Some(self.new_file()?);
            let keep = cur.as_ref().map(|c| c.0.clone());
            self.prune(keep.as_deref());
        }
        Ok(())
    }

    pub fn usage(&self) -> (u64, usize) {
        let f = self.files();
        (f.iter().map(|(_, n)| n).sum(), f.len())
    }

    pub fn clear(&self) -> Result<(), String> {
        let mut cur = self.cur.lock().map_err(|_| "log lock poisoned")?;
        *cur = None;
        for (p, _) in self.files() {
            fs::remove_file(&p).map_err(|e| format!("Could not delete {}: {e}", p.display()))?;
        }
        Ok(())
    }

    /// All files, oldest first, into one file.
    pub fn export_to(&self, dest: &Path) -> Result<(), String> {
        if let Ok(mut cur) = self.cur.lock() {
            if let Some((_, f, _)) = cur.as_mut() {
                let _ = f.flush();
            }
        }
        let mut out = File::create(dest).map_err(|e| format!("Could not write {}: {e}", dest.display()))?;
        for (p, _) in self.files() {
            let mut f = File::open(&p).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut out).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct Usage {
    bytes: u64,
    files: usize,
    folder: String,
}

#[tauri::command]
pub fn debuglog_append(log: State<DebugLog>, text: String) -> Result<(), String> {
    log.append(&text)
}

#[tauri::command]
pub fn debuglog_usage(log: State<DebugLog>) -> Usage {
    let (bytes, files) = log.usage();
    Usage {
        bytes,
        files,
        folder: log.dir.display().to_string(),
    }
}

#[tauri::command]
pub fn debuglog_clear(log: State<DebugLog>) -> Result<(), String> {
    log.clear()
}

#[tauri::command]
pub async fn debuglog_export(app: tauri::AppHandle, log: State<'_, DebugLog>, name: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter("Log", &["log", "txt"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    log.export_to(&path)?;
    Ok(true)
}

#[tauri::command]
pub fn debuglog_open_folder(log: State<DebugLog>) -> Result<(), String> {
    fs::create_dir_all(&log.dir).map_err(|e| e.to_string())?;
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(opener)
        .arg(&log.dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wise-neosco-debuglog-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn rotates_and_prunes() {
        let dir = tmp("rotate");
        let log = DebugLog::with_limits(dir.clone(), 100, 350);
        let line = "x".repeat(60);
        for _ in 0..20 {
            log.append(&line).unwrap();
        }
        let files = log.files();
        // Every file but the current one reached the limit; the total stays under it (plus one file).
        assert!(files.len() >= 2);
        assert!(files.iter().all(|(_, n)| *n <= 120));
        assert!(log.usage().0 <= 350 + 120);
        let out = dir.join("export.txt");
        log.export_to(&out).unwrap();
        assert_eq!(fs::metadata(&out).unwrap().len(), log.usage().0);
        log.clear().unwrap();
        assert_eq!(log.usage(), (0, 0));
        log.append("after clear").unwrap();
        assert_eq!(log.usage().1, 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
