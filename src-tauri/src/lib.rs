//! Desktop shell: local storage (SQLite), native serial ports, SSH and Telnet, debug log files.
//! All app data arrives here already encrypted by the web layer.

mod debuglog;
mod kv;
mod links;

use tauri::Manager;

#[tauri::command]
async fn save_file(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let ext = name.rsplit('.').next().unwrap_or("xlsx").to_string();
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(kv::Kv::open(&dir.join("data.sqlite"))?);
            app.manage(links::Links::default());
            let logs = app.path().app_log_dir().unwrap_or_else(|_| dir.join("logs"));
            app.manage(debuglog::DebugLog::new(logs.join("debug")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_file,
            kv::kv_get,
            kv::kv_set,
            kv::kv_del,
            kv::kv_keys,
            kv::kv_clear,
            kv::kv_path,
            kv::kv_usage,
            links::serial_list,
            links::serial_open,
            links::serial_break,
            links::ssh_open,
            links::telnet_open,
            links::link_write,
            links::link_close,
            links::link_close_all,
            debuglog::debuglog_append,
            debuglog::debuglog_usage,
            debuglog::debuglog_clear,
            debuglog::debuglog_export,
            debuglog::debuglog_open_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
