//! OpenAEC Linux: the streamed environment of the OpenAEC SuperCloud, which starts the extracted AppImage in a container
//! (OpenAEC-Blueprint#61). It tells the app what it needs in environment variables; the README lists them. Those work on
//! every system, and without them nothing changes. The settings for drawing without a graphics card and SIGTERM are only
//! for Linux.
use std::path::PathBuf;

/// The value of a variable; one that is empty counts as not set.
fn variable(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|value| value.trim().to_string()).filter(|value| !value.is_empty())
}

fn is_on(value: Option<&str>) -> bool {
    value.is_some_and(|value| ["1", "true", "yes", "on"].iter().any(|on| value.eq_ignore_ascii_case(on)))
}

/// `OPENAEC_BEHEERD=1`: someone else manages this copy of the app and decides which version it is.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))] // only Linux asks so far
pub fn managed() -> bool {
    is_on(variable("OPENAEC_BEHEERD").as_deref())
}

/// The one question for everything that looks for, announces or downloads a new version: in a managed environment the
/// answer is no. The app has no updater yet. One that comes registers its plugin only when this is true, and its commands
/// answer "no newer version" when it is not.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))] // only Linux asks so far
pub fn updates_allowed() -> bool {
    !managed()
}

fn folder(value: Option<String>) -> Option<PathBuf> {
    value.map(PathBuf::from).filter(|path| path.is_absolute() && path.is_dir())
}

/// `OPENAEC_MAP`: the folder with the files of the user, where the dialogs start.
pub fn work_folder() -> Option<PathBuf> {
    folder(variable("OPENAEC_MAP"))
}

/// Where a relative start argument may be. The AppImage moves to its own folder before the app starts (WebKit looks for
/// its helpers from there), so there the folder the user was in comes from `OWD` (the AppImage) or `PWD` (the shell). None
/// at all when nothing says so, as with a start by systemd.
pub fn start_folders() -> Vec<PathBuf> {
    folders_for(|name| folder(variable(name)), variable("APPDIR").is_some())
}

fn folders_for(folder: impl Fn(&str) -> Option<PathBuf>, appimage: bool) -> Vec<PathBuf> {
    // An empty path leaves the argument as it is: seen from the folder of the process.
    let user: Vec<PathBuf> = if appimage { ["OWD", "PWD"].into_iter().filter_map(&folder).collect() } else { vec![PathBuf::new()] };
    user.into_iter().chain(folder("OPENAEC_MAP")).collect()
}

/// What WebKit needs to draw without a graphics card. Its fast ways to draw need one, and leave the window empty without.
/// Only for the AppImage and in a managed environment, and never over a value that is already there.
#[cfg(any(target_os = "linux", test))]
fn without_gpu(is_set: impl Fn(&str) -> bool, has_gpu: bool) -> Vec<&'static str> {
    if has_gpu || !(is_set("APPDIR") || is_set("OPENAEC_BEHEERD")) { return vec![]; }
    ["WEBKIT_DISABLE_DMABUF_RENDERER", "WEBKIT_DISABLE_COMPOSITING_MODE", "LIBGL_ALWAYS_SOFTWARE"].into_iter().filter(|name| !is_set(name)).collect()
}

/// Before anything else: GTK and WebKit read their settings when they start. scripts/check-appimage.sh reads these lines.
pub fn prepare() {
    #[cfg(target_os = "linux")]
    {
        let has_gpu = std::fs::read_dir("/dev/dri").is_ok_and(|found| found.flatten().any(|entry| entry.file_name().to_string_lossy().starts_with("renderD")));
        let settings = without_gpu(|name| std::env::var_os(name).is_some(), has_gpu);
        for name in &settings { std::env::set_var(name, "1"); }
        eprintln!("[openaec] managed={} updates={} gpu={has_gpu} folder={}", managed(), updates_allowed(), work_folder().unwrap_or_default().display());
    }
}

/// Gives the page the work folder (src/storage.ts reads it).
fn page_script(folder: &str) -> String {
    // Every character as \uXXXX: whatever is in the name, it stays text.
    let text: String = folder.encode_utf16().map(|unit| format!("\\u{unit:04x}")).collect();
    format!("Object.defineProperty(window, '__PAINT_WORK_FOLDER__', {{ value: '{text}' }});")
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let mut plugin = tauri::plugin::Builder::new("paint-environment");
    if let Some(folder) = work_folder() { plugin = plugin.js_init_script(page_script(&folder.to_string_lossy())); }
    #[cfg(target_os = "linux")]
    { plugin = plugin.setup(|app, _| { shutdown::on_sigterm(app.clone()); Ok(()) }); }
    plugin.build()
}

/// SIGTERM ends the app when the user logs out of the SuperCloud, with `docker stop`, and when a Linux computer shuts down.
/// Without this the app is gone at once. The drafts of the drawings go to disk within half a second of a change, but one
/// that still waits, or is being written by the network process of WebKit, would be lost.
#[cfg(any(target_os = "linux", test))]
mod shutdown {
    use std::{sync::mpsc::Receiver, time::Duration};

    /// `docker stop` gives ten seconds in all.
    #[cfg(target_os = "linux")]
    const LIMIT: Duration = Duration::from_secs(5);

    /// Asks the page to write, and waits until it has or the time is over.
    pub fn finish(ask: impl FnOnce() -> Result<(), String>, written: &Receiver<bool>, limit: Duration) -> &'static str {
        if ask().is_err() { return "the page could not be asked"; }
        match written.recv_timeout(limit) {
            Ok(true) => "the drafts are on disk",
            Ok(false) => "the page could not write",
            Err(_) => "the page did not answer in time",
        }
    }

    #[cfg(target_os = "linux")]
    pub fn on_sigterm(app: tauri::AppHandle) {
        const SIGTERM: i32 = 15;
        let mut stopping = false;
        // GLib calls this from the main loop, not from inside the signal. It keeps listening: a second signal while the
        // page is writing would otherwise end the app after all.
        glib::source::unix_signal_add(SIGTERM, move || {
            if !std::mem::replace(&mut stopping, true) {
                let app = app.clone();
                // Not on this thread: it has to keep the page going.
                std::thread::spawn(move || stop(app));
            }
            glib::ControlFlow::Continue
        });
    }

    #[cfg(target_os = "linux")]
    fn stop(app: tauri::AppHandle) {
        use tauri::{Listener, Manager};
        // No assistant changes a drawing any more while its draft is written.
        app.state::<crate::openaec_agent::AgentState>().stop();
        eprintln!("[openaec] SIGTERM: finishing the drafts");
        let (send, written) = std::sync::mpsc::channel();
        app.listen_any("paint-drafts-written", move |event| { let _ = send.send(event.payload() == "true"); });
        let ask = || -> Result<(), String> {
            let window = app.get_webview_window("main").ok_or("no window")?;
            window.eval(include_str!("finish-drafts.js")).map_err(|error| error.to_string())
        };
        eprintln!("[openaec] SIGTERM: {}", finish(ask, &written, LIMIT));
        app.exit(0);
        // A main loop that hangs does not hear that.
        std::thread::sleep(Duration::from_secs(2));
        std::process::exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc::channel, time::Duration};

    #[test]
    fn managed_only_with_a_value_that_means_yes() {
        for on in ["1", "true", "YES", "on"] { assert!(is_on(Some(on)), "{on}"); }
        for off in [None, Some("0"), Some("false"), Some("no"), Some("")] { assert!(!is_on(off), "{off:?}"); }
    }

    #[test]
    fn the_work_folder_exists_and_is_absolute() {
        let here = std::env::temp_dir();
        assert_eq!(folder(Some(here.to_string_lossy().into_owned())), Some(here.clone()));
        for wrong in [None, Some(".".to_string()), Some(here.join("no such paint folder").to_string_lossy().into_owned())] { assert_eq!(folder(wrong), None); }
    }

    #[test]
    fn a_start_argument_is_seen_from_the_folder_of_the_user() {
        let all = |name: &str| Some(PathBuf::from(format!("/{name}")));
        assert_eq!(folders_for(all, true), ["/OWD", "/PWD", "/OPENAEC_MAP"].map(PathBuf::from));
        assert_eq!(folders_for(all, false), ["", "/OPENAEC_MAP"].map(PathBuf::from));
        assert_eq!(folders_for(|_| None, false), [PathBuf::new()], "an ordinary computer: as it was");
        assert!(folders_for(|_| None, true).is_empty(), "launch_paths handles that");
    }

    #[test]
    fn software_rendering_only_without_a_gpu_and_only_in_the_appimage() {
        let set = |names: &'static [&'static str]| move |name: &str| names.contains(&name);
        assert_eq!(without_gpu(set(&["APPDIR"]), false).len(), 3);
        assert_eq!(without_gpu(set(&["OPENAEC_BEHEERD", "LIBGL_ALWAYS_SOFTWARE"]), false), ["WEBKIT_DISABLE_DMABUF_RENDERER", "WEBKIT_DISABLE_COMPOSITING_MODE"]);
        assert!(without_gpu(set(&["APPDIR"]), true).is_empty());
        assert!(without_gpu(set(&[]), false).is_empty(), "the DEB and the Snap stay as they were");
    }

    #[test]
    fn the_folder_stays_text_in_the_page() {
        assert_eq!(page_script("/a'"), r"Object.defineProperty(window, '__PAINT_WORK_FOLDER__', { value: '\u002f\u0061\u0027' });");
    }

    #[test]
    fn stopping_waits_for_the_page_but_not_for_ever() {
        let (send, written) = channel();
        let limit = Duration::from_millis(30);
        assert_eq!(shutdown::finish(|| { send.send(true).unwrap(); Ok(()) }, &written, Duration::from_secs(30)), "the drafts are on disk");
        assert_eq!(shutdown::finish(|| { send.send(false).unwrap(); Ok(()) }, &written, limit), "the page could not write");
        assert_eq!(shutdown::finish(|| Ok(()), &written, limit), "the page did not answer in time");
        assert_eq!(shutdown::finish(|| Err("gone".into()), &written, limit), "the page could not be asked");
    }
}
