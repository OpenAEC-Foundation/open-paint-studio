mod document;
mod huisstijl;
mod launch;
mod openaec_agent;
pub mod tool;
use std::{collections::VecDeque, path::PathBuf, sync::Mutex};
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::Manager;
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
    // Started as its command line (--cli, --mcp), as an AppImage or an MCP client does: paint-cli does it.
    if let Some(code) = openaec_command::cli::hand_over(tool::APP) {
        std::process::exit(code)
    }
    let paths = launch::launch_paths(std::env::args_os().skip(1));
    tauri::Builder::default()
        .manage(OpenFiles(Mutex::new(paths.into())))
        // AI assistants and scripts in the open app: paint-cli send, mcp and serve find it here (openaec/GIDS.md, De backend).
        .manage(openaec_agent::AgentState::default())
        .invoke_handler(tauri::generate_handler![
            launch_file,
            read_launch_file,
            document::read_document,
            document::save_document,
            huisstijl::huisstijl_status,
            huisstijl::huisstijl_open_folder,
            huisstijl::huisstijl_clear,
            huisstijl::huisstijl_logo,
            openaec_agent::agent_start,
            openaec_agent::agent_reply,
            openaec_agent::agent_front,
            openaec_agent::agent_info,
            openaec_agent::agent_settings,
            openaec_agent::agent_folders,
            openaec_agent::document_read,
            openaec_agent::document_save,
            openaec_agent::host_read,
            openaec_agent::host_write,
            openaec_agent::host_call
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .build(tauri::generate_context!())
        .expect("Unable to start OpenAEC Paint Studio")
        .run(|_app, _event| {
            // The app closes: assistants find it closed, and what they send goes to paint-cli without a window.
            if let tauri::RunEvent::Exit = _event {
                _app.state::<openaec_agent::AgentState>().stop();
            }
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
