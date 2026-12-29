//! Reading and writing the file of a drawing. Saving goes through the library every OpenAEC tool shares: what someone else
//! put in the file stays, also when they saved it while it was open here (docs/IFCX.md).
use crate::launch;
use openaec_file::{Opened, Refused, Saved};
use std::path::{Path, PathBuf};
use tauri_plugin_fs::FsExt;

/// Only files the user chose in a dialog, or opened Paint with.
fn allowed(app: &tauri::AppHandle, path: &Path) -> bool {
    app.fs_scope().is_allowed(path)
}

#[tauri::command(async)]
pub fn read_document(app: tauri::AppHandle, path: PathBuf) -> Result<tauri::ipc::Response, String> {
    if !allowed(&app, &path) { return Err("not_allowed".into()); }
    launch::read_launch_file(&path).map(tauri::ipc::Response::new)
}

#[tauri::command(async)]
pub fn save_document(app: tauri::AppHandle, path: PathBuf, opened: Option<Opened>, ours: String, overwrite: bool) -> Result<Saved, Refused> {
    // After a restart the user chooses the place once more.
    if !allowed(&app, &path) { return Err(Refused { why: "not_allowed".into(), clash: false }); }
    // The same file under another spelling is still the file it came from: then nothing is written over.
    let own = opened.as_ref().is_some_and(|o| openaec_file::same(&o.path, &path));
    openaec_file::save(&path, opened.as_ref(), ours, &[], overwrite && !own)
}
