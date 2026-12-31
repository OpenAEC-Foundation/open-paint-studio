mod account;
mod document;
mod environment;
mod huisstijl;
mod launch;
use std::{collections::VecDeque, path::PathBuf, sync::Mutex};
#[cfg(target_os = "macos")]
use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;

struct OpenFiles(Mutex<VecDeque<PathBuf>>);

#[tauri::command]
fn launch_file(files: tauri::State<'_, OpenFiles>) -> Option<PathBuf> {
    files.0.lock().ok()?.front().cloned()
}

#[tauri::command]
fn read_launch_file(app: tauri::AppHandle, files: tauri::State<'_, OpenFiles>) -> Result<tauri::ipc::Response, String> {
    let path = files.0.lock().map_err(|error| error.to_string())?.pop_front().ok_or("No file to open")?;
    // The user opened this file with Paint, so Paint may save it.
    let _ = app.fs_scope().allow_file(&path);
    launch::read_launch_file(&path).map(tauri::ipc::Response::new)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    environment::prepare();
    let paths = launch::launch_paths(std::env::args_os().skip(1), &environment::start_folders());
    tauri::Builder::default()
        .manage(OpenFiles(Mutex::new(paths.into())))
        .manage(account::SigningIn::default())
        .invoke_handler(tauri::generate_handler![launch_file, read_launch_file, document::read_document, document::save_document, huisstijl::huisstijl_status, huisstijl::huisstijl_open_folder, huisstijl::huisstijl_clear, huisstijl::huisstijl_logo,
            account::account_status, account::account_sign_in, account::account_cancel, account::account_sign_out, huisstijl::huisstijl_trade_names, huisstijl::huisstijl_fetch])
        .plugin(environment::plugin())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .build(tauri::generate_context!())
        .expect("Unable to start OpenAEC Paint Studio")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let state = _app.state::<OpenFiles>();
                if let Ok(mut paths) = state.0.lock() {
                    paths.extend(urls.into_iter().filter_map(|url| url.to_file_path().ok()).filter(|path| path.is_file()));
                }
                let _ = _app.emit("paint-open-files", ());
            }
        });
}
