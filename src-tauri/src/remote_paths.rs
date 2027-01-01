//! An assistant gives no path to another computer. Windows connects to `\\server\share` as soon as a program looks at such a
//! path, and gives the server the hash of the user's password (NTLM). The folder check of the kit (openaec-command,
//! folders.rs) looks at the disk first, so this refuses those paths by their text alone, before anything touches the disk:
//! in paint-cli (src/headless.rs) and in the app (the file commands of the web view below). Only for what an assistant asks;
//! the person's own command line (`--in`, `--read-root`) and the person in the app are not limited. A folder the person
//! allowed on a share stays allowed: a path that is in it by its text.
use std::path::PathBuf;

/// The path the way Windows reads it: either slash, lower case, without a slash at the end.
fn plain(path: &str) -> String {
    path.trim().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// A path to another computer, or into the device namespace through which one can be reached: every path that starts
/// with two slashes of either kind (`\\server\share`, `//server/share`, `\\?\UNC\…`, `\\.\…`, `//?/…`) and `\??\…`.
/// Only `\\?\C:\…`, written with backslashes, is a local path: Windows takes it as it is. `//?/C:/../UNC/…` it does not:
/// it reads the `..` and so ends up in `\\?\UNC\…`.
pub fn remote(path: &str) -> bool {
    let path = path.trim_start();
    let slash = |at: usize| path.as_bytes().get(at).is_some_and(|c| matches!(c, b'/' | b'\\'));
    if slash(0) && path.get(1..3) == Some("??") && slash(3) {
        return true;
    }
    if !(slash(0) && slash(1)) {
        return false;
    }
    let drive = path.strip_prefix(r"\\?\").map(str::as_bytes);
    !drive.is_some_and(|d| d.len() >= 3 && d[0].is_ascii_alphabetic() && d[1] == b':' && d[2] == b'\\')
}

/// Whether the path goes up a folder: `..` between slashes of either kind, also as Windows reads `.. ` or `...`, of which
/// it drops the dots and spaces at the end. An assistant gives the whole path, so it never needs it.
pub fn climbs(path: &str) -> bool {
    path.split(['/', '\\']).any(|part| part.matches('.').count() >= 2 && part.chars().all(|c| c == '.' || c == ' '))
}

/// Whether `path`, which does not climb, is in one of `roots` by its text alone.
fn within(path: &str, roots: &[PathBuf]) -> bool {
    let path = plain(path);
    roots.iter().map(|root| plain(&root.to_string_lossy())).any(|root| !root.is_empty() && path.starts_with(&format!("{root}\\")))
}

/// Refuse a path to another computer, unless it is in a folder on a share that the person allowed.
pub fn check(path: &str, roots: &[PathBuf]) -> Result<(), String> {
    if climbs(path) {
        return Err(format!("{}: an assistant gives the whole path, without `..`, in the folders the person allowed.", path.trim()));
    }
    if remote(path) && !within(path, roots) {
        return Err(format!("{}: an assistant may not use a path to another computer or a device. Give a path in the folders the person allowed.", path.trim()));
    }
    Ok(())
}

/// Every path in the parameters of a command: a text under a name with path, file, folder, dir or root in it, at any depth.
pub fn check_params(params: &serde_json::Value, roots: &[PathBuf]) -> Result<(), String> {
    use serde_json::Value;
    fn walk(value: &Value, named: bool, roots: &[PathBuf]) -> Result<(), String> {
        match value {
            Value::String(text) if named => check(text, roots),
            Value::Array(items) => items.iter().try_for_each(|item| walk(item, named, roots)),
            Value::Object(fields) => fields.iter().try_for_each(|(name, value)| {
                let name = name.to_lowercase();
                walk(value, ["path", "file", "folder", "dir", "root"].iter().any(|word| name.contains(word)), roots)
            }),
            _ => Ok(()),
        }
    }
    walk(params, false, roots)
}

/// The file commands of the web view (src/openaec-kit/file.ts, carried out by src/openaec_agent.rs): with this check first
/// when an assistant asks. Around the handler of the app, because the kit's commands keep their names.
pub(crate) fn guard<R: tauri::Runtime>(handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if let tauri::ipc::InvokeBody::Json(args) = invoke.message.payload() {
            if let Err(error) = refused(invoke.message.command(), args, roots) {
                invoke.resolver.reject(error);
                return true;
            }
        }
        handler(invoke)
    }
}

/// The folders the person allowed; without them only paths on this computer.
fn roots() -> Vec<PathBuf> {
    let Some(dir) = openaec_command::settings_dir(crate::tool::APP) else { return vec![] };
    let folders = openaec_command::link::Choice::now(&dir).settings.folders();
    folders.read.into_iter().chain(folders.write).collect()
}

fn refused(command: &str, args: &serde_json::Value, roots: impl FnOnce() -> Vec<PathBuf>) -> Result<(), String> {
    if !matches!(command, "document_read" | "document_save" | "host_read" | "host_write") || args["assistant"] != true {
        return Ok(());
    }
    let path = args["path"].as_str().unwrap_or_default();
    // The file the person opened, saved where it is: that may be on a share. Exactly that path, and one that does not climb.
    let own = command == "document_save" && args["chosen"] == true && !climbs(path) && args["opened"]["path"].as_str() == Some(path);
    if own { Ok(()) } else { check(path, &roots()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_path_to_another_computer_is_known_by_its_text() {
        for path in [
            r"\\server\share\x.png",
            "//server/share/x.png",
            r"\/server\share\x.png",
            r"/\server/share",
            r"\\?\UNC\server\share\x.png",
            r"\\?\unc\server\share",
            r"\\.\pipe\x",
            r"//./C:/x.png",
            r"\??\UNC\server\share",
            r"\\?\GLOBALROOT\Device\Mup\server\share",
            r"  \\server\share",
            // Windows reads `..` in these, from C: into the device namespace.
            "//?/C:/../UNC/srv/share/x.png",
            r"/\?\C:\..\UNC\srv\share\x.png",
            r"\/?/c:/x/../../UNC/srv/share",
            "//?/C:/x.png",
            r"\\?\C:",
            r"\\?\C:/x.png",
            "/??/C:/x",
        ] {
            assert!(remote(path), "{path}");
            assert!(check(path, &[]).is_err(), "{path}");
        }
        for path in [r"C:\Users\a\x.png", "C:/Users/a/x.png", r"\\?\C:\Users\a\x.png", "/home/a/x.png", r"\Users\a", "x.png", "", "a..b.png", ".hidden/x.png", r"C:\a\.\x.png"] {
            assert!(!remote(path) && !climbs(path), "{path}");
            assert!(check(path, &[]).is_ok(), "{path}");
        }
    }

    #[test]
    fn an_assistant_does_not_climb() {
        for path in [r"C:\a\..\x.png", "C:/a/../x.png", r"C:\a/..\x.png", r"C:\a\.. \x.png", r"C:\a\...\x.png", r"C:\a\. .\x.png", "/home/a/../../etc/x", r"\\?\C:\a\..\x.png", "..", r"C:\a\..  "] {
            assert!(climbs(path), "{path}");
            assert!(check(path, &[PathBuf::from(r"C:\")]).unwrap_err().contains("folders"), "{path}");
        }
    }

    #[test]
    fn a_share_the_person_allowed_stays_allowed() {
        let roots = [PathBuf::from(r"\\nas\drawings\"), PathBuf::from(r"C:\Users\a\Documents")];
        assert!(check(r"\\nas\drawings\plan.png", &roots).is_ok());
        assert!(check("//NAS/Drawings/sub/plan.png", &roots).is_ok());
        for path in [r"\\nas\drawings", r"\\nas\drawings2\plan.png", r"\\nas\drawings\..\secret\x.png", r"\\nas\drawings\.. \secret\x.png", "//nas/drawings/x/../../other/x.png", r"\\evil\drawings\x.png", r"\\?\UNC\nas\drawings\x.png"] {
            assert!(check(path, &roots).is_err(), "{path}");
        }
    }

    #[test]
    fn every_path_of_a_command_is_looked_at() {
        let bad = r"\\server\share\x.png";
        for params in [
            json!({ "path": bad }),
            json!({ "format": "png", "path": bad }),
            json!({ "readFolder": bad }),
            json!({ "files": [bad] }),
            json!({ "commands": [{ "command": "file.open", "params": { "path": bad } }] }),
        ] {
            assert!(check_params(&params, &[]).is_err(), "{params}");
        }
        // Text that is not a path may say anything.
        assert!(check_params(&json!({ "shapes": [{ "kind": "text", "text": bad }], "name": bad }), &[]).is_ok());
        assert!(check_params(&json!({ "path": r"C:\x.png", "direction": "right" }), &[]).is_ok());
    }

    #[test]
    fn the_app_refuses_it_for_an_assistant_only() {
        let none = Vec::new;
        let bad = r"\\server\share\x.ifcx";
        for command in ["document_read", "document_save", "host_read", "host_write"] {
            assert!(refused(command, &json!({ "path": bad, "assistant": true }), none).is_err(), "{command}");
            assert!(refused(command, &json!({ "path": bad, "assistant": false }), none).is_ok(), "{command}: the person");
        }
        assert!(refused("huisstijl_logo", &json!({ "path": bad, "assistant": true }), none).is_ok());
        // The person opened it on the share: an assistant may save it there, not elsewhere on it.
        let own = json!({ "path": bad, "assistant": true, "chosen": true, "opened": { "path": bad } });
        assert!(refused("document_save", &own, none).is_ok());
        assert!(refused("document_save", &json!({ "path": r"\\server\share\y.ifcx", "assistant": true, "chosen": true, "opened": { "path": bad } }), none).is_err());
        assert!(refused("document_save", &json!({ "path": bad, "assistant": true, "chosen": false, "opened": { "path": bad } }), none).is_err());
        // Another spelling of the same file is not the same path; one that climbs never is.
        assert!(refused("document_save", &json!({ "path": "//server/share/x.ifcx", "assistant": true, "chosen": true, "opened": { "path": bad } }), none).is_err());
        let around = "//?/C:/../UNC/server/share/x.ifcx";
        assert!(refused("document_save", &json!({ "path": around, "assistant": true, "chosen": true, "opened": { "path": around } }), none).is_err());
        for path in [around, r"C:\a\..\x.png"] {
            assert!(refused("host_write", &json!({ "path": path, "assistant": true }), || vec![PathBuf::from(r"C:\")]).is_err(), "{path}");
        }
        assert!(refused("host_read", &json!({ "path": bad, "assistant": true }), || vec![PathBuf::from(r"\\server\share")]).is_ok());
    }
}
