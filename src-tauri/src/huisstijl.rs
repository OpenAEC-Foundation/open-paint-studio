//! The house style of the company (issue #23): the Tauri commands around the crate `openaec-huisstijl`, after the
//! template in OpenAEC-Blueprint (docs/bedrijfshuisstijl.md). For now only a folder with `brand.yaml`, for instance on
//! the drive of the company; fetching it from a SuperCloud environment with the OpenAEC account comes later. The choice
//! is kept in `actief.json` and shared by every OpenAEC tool on this computer.
use openaec_huisstijl::{active, clear_active, default_root, open_folder, Installed};
use std::path::{Path, PathBuf};
use tauri_plugin_fs::FsExt;

/// A larger logo is not sent to the webview.
const MAX_LOGO: u64 = 5 * 1024 * 1024;

/// The folder of `path`, which is the folder itself or its `brand.yaml`. Only what `allowed` lets through: the folder
/// or the file the user picked in a dialog.
fn open(root: &Path, path: &Path, allowed: impl Fn(&Path) -> bool) -> Result<Installed, String> {
    if !allowed(path) {
        return Err("not_allowed".into());
    }
    let dir = if path.is_dir() {
        path
    } else if path.file_name().is_some_and(|name| name.eq_ignore_ascii_case("brand.yaml")) {
        path.parent().ok_or("not_allowed")?
    } else {
        return Err("not_brand_yaml".into());
    };
    open_folder(root, dir)
}

/// The main logo of the chosen house style as a data URL: the webview cannot read the folder itself.
fn logo(root: &Path) -> Option<String> {
    use base64::Engine;
    let installed = active(root)?;
    // A brand.yaml on a shared drive may name a file elsewhere (`../`, an absolute path, a link): only a file inside its
    // own folder. Both paths are canonicalised, so on Windows both have the `\\?\` prefix.
    let path = installed.summary.logo?.canonicalize().ok()?;
    if !path.starts_with(installed.dir.canonicalize().ok()?) {
        return None;
    }
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "jpg" | "jpeg" => "image/jpeg",
        _ => return None,
    };
    if std::fs::metadata(&path).ok()?.len() > MAX_LOGO {
        return None;
    }
    let bytes = std::fs::read(&path).ok()?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// The house style chosen in any OpenAEC tool, or None for the OpenAEC style.
#[tauri::command(async)]
pub fn huisstijl_status() -> Option<Installed> {
    active(&default_root())
}

/// Take a folder with `brand.yaml` (`path` may also be the file itself) as the house style of every tool.
#[tauri::command(async)]
pub fn huisstijl_open_folder(app: tauri::AppHandle, path: String) -> Result<Installed, String> {
    let scope = app.fs_scope();
    open(&default_root(), &PathBuf::from(path), |p| scope.is_allowed(p))
}

/// Back to the OpenAEC style; the folder itself stays.
#[tauri::command(async)]
pub fn huisstijl_clear() -> Result<(), String> {
    clear_active(&default_root())
}

#[tauri::command(async)]
pub fn huisstijl_logo() -> Option<String> {
    logo(&default_root())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/huisstijl/voorbeeld").canonicalize().unwrap()
    }

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("paint-huisstijl-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        root
    }

    fn anything(_: &Path) -> bool {
        true
    }

    /// The brand every tool sees now.
    fn brand(root: &Path) -> Option<String> {
        active(root).map(|i| i.summary.brand)
    }

    #[test]
    fn nothing_chosen_is_the_openaec_style() {
        let root = temp_root("leeg");
        assert!(active(&root).is_none());
        assert!(logo(&root).is_none());
        assert!(clear_active(&root).is_ok());
    }

    #[test]
    fn a_folder_or_its_brand_yaml_becomes_the_house_style() {
        for (name, path) in [("map", example()), ("bestand", example().join("brand.yaml"))] {
            let root = temp_root(name);
            let installed = open(&root, &path, anything).unwrap();
            let s = &installed.summary;
            assert_eq!((s.origin.as_str(), s.brand.as_str()), ("map", "Voorbeeldbouw B.V."));
            assert_eq!((s.color("primary"), s.color("secondary"), s.color("accent")), (Some("#1F6F43"), Some("#1C1917"), Some("#F08C0A")));
            assert!(s.color("text").is_none());
            assert!(s.warnings.iter().any(|w| w.contains("text")), "{:?}", s.warnings);
            assert!(s.warnings.iter().any(|w| w.contains("Lato-Bold")), "{:?}", s.warnings);
            assert_eq!(brand(&root).as_deref(), Some("Voorbeeldbouw B.V."));
            assert!(logo(&root).unwrap().starts_with("data:image/png;base64,"));

            clear_active(&root).unwrap();
            assert!(active(&root).is_none());
            assert!(logo(&root).is_none());
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[test]
    fn only_what_the_user_picked() {
        let root = temp_root("scope");
        let picked = std::env::temp_dir();
        assert_eq!(open(&root, &example(), |p| p == picked).unwrap_err(), "not_allowed");
        assert!(!root.join("actief.json").exists());
        assert_eq!(open(&root, &example().join("logos/main.png"), anything).unwrap_err(), "not_brand_yaml");
        assert!(open(&root, &example().join("ontbreekt"), anything).is_err());
        assert!(active(&root).is_none());
    }

    #[test]
    fn a_logo_outside_the_folder_is_not_read() {
        let company = temp_root("buiten");
        std::fs::create_dir_all(company.join("map/logos")).unwrap();
        let png = std::fs::read(example().join("logos/main.png")).unwrap();
        std::fs::write(company.join("buiten.png"), &png).unwrap();
        std::fs::write(company.join("map/logos/main.png"), &png).unwrap();
        let outside = company.join("buiten.png").to_string_lossy().replace('\\', "/");
        for (main, readable) in [("../buiten.png", false), (outside.as_str(), false), ("logos/main.png", true)] {
            let root = temp_root("buiten-root");
            std::fs::write(company.join("map/brand.yaml"), format!("brand:\n  name: Buiten\nlogos:\n  main: '{main}'\n")).unwrap();
            let installed = open(&root, &company.join("map"), anything).unwrap();
            // The crate keeps the logo in the summary, as it is a file; only the command refuses to read it.
            assert!(installed.summary.logo.is_some(), "{main}");
            assert_eq!(logo(&root).is_some(), readable, "{main}");
            let _ = std::fs::remove_dir_all(&root);
        }
        let _ = std::fs::remove_dir_all(&company);
    }

    #[test]
    fn a_choice_with_a_long_windows_path_still_works() {
        let root = temp_root("lang");
        let dir = example().to_string_lossy().to_string();
        let long = if cfg!(windows) && !dir.starts_with(r"\\?\") { format!(r"\\?\{dir}") } else { dir };
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("actief.json"), serde_json::to_vec(&serde_json::json!({ "dir": long })).unwrap()).unwrap();
        assert_eq!(brand(&root).as_deref(), Some("Voorbeeldbouw B.V."));
        assert!(logo(&root).unwrap().starts_with("data:image/png;base64,"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
