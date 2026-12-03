//! Desktop shell: local storage (SQLite), native serial ports, SSH and Telnet, debug log files.
//! All app data arrives here already encrypted by the web layer.

mod debuglog;
mod kv;
mod links;

use tauri::Manager;

/**
 * Keeps the display (and so the computer) awake while a device is connected: a console
 * session should not end because the screen went to sleep. Released when the last
 * connection closes or the app quits.
 */
#[derive(Default)]
struct Awake(std::sync::Mutex<Option<keepawake::KeepAwake>>);

#[tauri::command]
async fn keep_awake(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    // Windows ties the request to the thread that makes it: use the main thread, which lives
    // as long as the app.
    let (tx, rx) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<Awake>();
        let mut held = match state.0.lock() {
            Ok(h) => h,
            Err(e) => return drop(tx.send(Err(e.to_string()))),
        };
        let result = if !on {
            *held = None;
            Ok(())
        } else if held.is_some() {
            Ok(())
        } else {
            keepawake::Builder::default()
                .display(true)
                .idle(true)
                .reason("A network device console is connected")
                .app_name("Wise Neosco NetConfig")
                .app_reverse_domain("com.wiseneosco.netconfig")
                .create()
                .map(|k| *held = Some(k))
                .map_err(|e| e.to_string())
        };
        let _ = tx.send(result);
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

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

/// macOS menu. Tauri's default one quits on ⌘Q at once; here Quit closes the window
/// instead, so the page can log out of a connected switch console first (as when the window
/// is closed), and the app ends with its last window. Built on every platform (so it is
/// checked everywhere) but only installed on macOS, where apps have a menu bar.
fn app_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let name = app.package_info().name.clone();
    let quit = MenuItem::with_id(app, "quit", format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    // Copy, paste and select all in the page need these items on macOS.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &window])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu);
    #[cfg(not(target_os = "macos"))]
    let _ = app_menu::<tauri::Wry>; // compiled (and checked) everywhere, used on macOS
    builder
        .on_menu_event(|app, event| {
            if event.id() == "quit" {
                // Close like the window's close button: the page asks, logs out, then closes.
                match app.get_webview_window("main") {
                    Some(w) => {
                        let _ = w.close();
                    }
                    None => app.exit(0),
                }
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(kv::Kv::open(&dir.join("data.sqlite"))?);
            app.manage(links::Links::default());
            app.manage(Awake::default());
            let logs = app.path().app_log_dir().unwrap_or_else(|_| dir.join("logs"));
            app.manage(debuglog::DebugLog::new(logs.join("debug")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_file,
            keep_awake,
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
