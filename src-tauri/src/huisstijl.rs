//! The house style of the company (issue #23): the Tauri commands around the crate `openaec-huisstijl`, after the
//! template in OpenAEC-Blueprint (docs/bedrijfshuisstijl.md). It is a folder with `brand.yaml`, for instance on the drive
//! of the company, or a trade name of a SuperCloud environment, fetched with the OpenAEC account (account.rs). The token
//! stays on this side and only goes to an environment of the user. The choice is kept in `actief.json` and shared by
//! every OpenAEC tool on this computer.
use crate::account::{away, store};
use openaec_account::{access_token, account_of, Config, Store, Tokens};
use openaec_huisstijl::{active, clear_active, default_root, open_folder, refresh, trade_names, Installed, Source, TradeName};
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

/// The address of an environment, or None when `host` is not a plain name: labels of letters, digits and `-` with dots
/// between them. It also becomes the name of a folder, so nothing that could be a path (`..`, a slash of either kind) or
/// another address: no names of devices of Windows (`con`, also as `con.example`), no IP address. Capitals make no difference
/// for a host. This computer itself, with a port, only for a cloud that runs without https too (development, tests).
fn address(config: &Config, host: &str, token: String) -> Option<Source> {
    let host = host.to_ascii_lowercase();
    let device = |label: &str| matches!(label, "con" | "prn" | "aux" | "nul") || label.len() == 4 && (label.starts_with("com") || label.starts_with("lpt")) && label.ends_with(|c: char| c.is_ascii_digit());
    // A host that ends in a number is read as an IP address, also `127.1` and `10.0.0.0x1`. A short name lives under the cloud.
    let number = |label: &str| label.chars().all(|c| c.is_ascii_digit()) || label.strip_prefix("0x").is_some_and(|n| n.chars().all(|c| c.is_ascii_hexdigit()));
    let ip = |name: &str| name.rsplit_once('.').is_some_and(|(_, last)| number(last));
    let plain = |name: &str| name.len() <= 253 && !ip(name) && !name.split('.').any(device) && name.split('.').all(|label| !label.is_empty() && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let (name, port) = host.split_once(':').map_or((host.as_str(), None), |(name, port)| (name, Some(port)));
    if matches!(name, "localhost" | "127.0.0.1") {
        let fine = config.cloud.starts_with("http://") && port.is_none_or(|p| p.parse::<u16>().is_ok_and(|n| n.to_string() == p));
        return fine.then(|| Source::new(&format!("http://{host}"), token));
    }
    (port.is_none() && plain(name)).then(|| Source::for_environment(name, &config.cloud, token))
}

/// The environment `host` with the token of the user. Only one of their own environments, as the token itself names them:
/// the web view gives the name, and may not send the token anywhere else. A token of an https cloud never goes over http.
fn source(config: &Config, store: &dyn Store, host: &str) -> Result<Source, String> {
    let token = access_token(config, store)?;
    let account = account_of(config, Some(&Tokens { access_token: token.clone(), refresh_token: None, expires_at: 0 }));
    let yours = account.environments.iter().any(|e| e.host == host);
    address(config, host, token).filter(|_| yours).ok_or_else(|| "not_your_environment".into())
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

/// The trade names in Beheer of one of the environments of the user.
#[tauri::command]
pub async fn huisstijl_trade_names(host: String) -> Result<Vec<TradeName>, String> {
    away(move || {
        let (config, store) = store();
        trade_names(&source(&config, &store, &host)?)
    })
    .await
}

/// Fetch the house style of a trade name (None for the default one) and take it as the house style of every tool.
#[tauri::command]
pub async fn huisstijl_fetch(host: String, trade_name: Option<String>) -> Result<Installed, String> {
    away(move || {
        let (config, store) = store();
        refresh(&source(&config, &store, &host)?, trade_name.as_deref(), &default_root())
    })
    .await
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
pub(crate) mod tests {
    use super::*;
    use openaec_account::MemoryStore;
    use serde_json::{json, Value};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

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

    // ── From the SuperCloud, against an imitated environment on this computer ──

    /// An access token as the cloud gives it, with the environments of the user.
    pub(crate) fn jwt(hosts: &[&str]) -> String {
        use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
        let environments: Vec<Value> = hosts.iter().map(|host| json!({ "host": host, "soort": "Lid" })).collect();
        let claims = json!({ "name": "Proef", "email": "proef@example.com", "omgevingen": environments });
        format!("eyJhbGciOiJSUzI1NiJ9.{}.handtekening", URL_SAFE_NO_PAD.encode(claims.to_string()))
    }

    type Answer = (u16, String, Vec<u8>);
    type Seen = Arc<Mutex<Vec<(String, Option<String>)>>>;

    /// A small web server: `answer` gives the status, a header line and the body for a path and its Authorization header.
    pub(crate) fn server(answer: impl Fn(&str, Option<&str>) -> Answer + Send + 'static) -> (String, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Seen::default();
        let log = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = String::new();
                let mut buf = [0u8; 4096];
                // The body too: closing a connection with something unread resets it, and the answer may be lost.
                let complete = |request: &str| {
                    request.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                        let length = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|n| n.trim().parse().ok()));
                        body.len() >= length.unwrap_or(0)
                    })
                };
                while !complete(&request) {
                    let n = stream.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    request.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                let path = request.split(' ').nth(1).unwrap_or("").to_string();
                let auth = request.lines().find(|l| l.to_ascii_lowercase().starts_with("authorization:")).map(|l| l[14..].trim().to_string());
                let (status, header, body) = answer(&path, auth.as_deref());
                log.lock().unwrap().push((path, auth));
                let _ = write!(stream, "HTTP/1.1 {status} X\r\n{header}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(&body);
            }
        });
        (base, seen)
    }

    /// An environment for one user: the house style as a member sees it, so the admin fields (kvk, IBAN) are empty.
    /// `elsewhere` is another host that the house style names. The token is known once the address of the server is.
    fn environment(elsewhere: &str) -> (Config, MemoryStore, String, Seen, Arc<Mutex<String>>) {
        let token = Arc::new(Mutex::new(String::new()));
        let (known, other) = (token.clone(), elsewhere.to_string());
        let (base, seen) = server(move |path, auth| {
            let json = |value: Value| (200, String::new(), json!({ "message": value }).to_string().into_bytes());
            if auth != Some(format!("Bearer {}", known.lock().unwrap()).as_str()) {
                (401, String::new(), b"{}".to_vec())
            } else if path == "/api/method/openaec_beheer.huisstijl.handelsnamen" {
                json(json!([{ "naam": "Voorbeeldbouw B.V.", "standaard": true, "actief": true, "bedrijf": null }, { "naam": "Voorbeeld Advies" }]))
            } else if path.starts_with("/api/method/openaec_beheer.huisstijl.get") {
                json(json!({
                    "schema": "huisstijl/1", "weergave": "lid",
                    "handelsnaam": { "naam": "Voorbeeldbouw B.V.", "kvk": null, "btw": "", "iban": null },
                    "merk": { "naam": "Voorbeeldbouw", "slug": "voorbeeldbouw" },
                    "kleuren": { "primary": { "hex": "#1f6f43" } },
                    "logos": { "main": { "png": "/files/main.png" }, "white": { "png": format!("{other}/wit.png") } },
                    "fonts": { "bestanden": { "Lato-Bold": { "url": "/doorgestuurd" } } },
                }))
            } else if path == "/files/main.png" {
                (200, String::new(), std::fs::read(example().join("logos/main.png")).unwrap())
            } else if path == "/doorgestuurd" {
                (302, format!("Location: {other}/letter.ttf\r\n"), Vec::new())
            } else {
                (404, String::new(), b"{}".to_vec())
            }
        });
        // As the claim names it: a host, without http://.
        let host = base[7..].to_string();
        *token.lock().unwrap() = jwt(&[host.as_str()]);
        let store = MemoryStore::default();
        keep(&store, &token.lock().unwrap());
        // The cloud itself is not there: the token is still good, so nothing asks it.
        (Config { cloud: "http://127.0.0.1:9".into(), client_id: "tools".into(), port: 0 }, store, host, seen, token)
    }

    fn keep(store: &MemoryStore, token: &str) {
        store.save(&Tokens { access_token: token.into(), refresh_token: None, expires_at: u64::MAX }).unwrap();
    }

    #[test]
    fn fetched_from_the_environment_of_the_user() {
        let (elsewhere, strangers) = server(|_, _| (200, String::new(), vec![0, 1, 0, 0, 9]));
        let (config, store, host, seen, token) = environment(&elsewhere);
        let root = temp_root("cloud");
        let names = trade_names(&source(&config, &store, &host).unwrap()).unwrap();
        assert_eq!(names.iter().map(|n| (n.naam.as_str(), n.standaard)).collect::<Vec<_>>(), [("Voorbeeldbouw B.V.", true), ("Voorbeeld Advies", false)]);

        let installed = refresh(&source(&config, &store, &host).unwrap(), Some("Voorbeeldbouw B.V."), &root).unwrap();
        let s = &installed.summary;
        assert_eq!((s.origin.as_str(), s.trade_name.as_str(), s.view.as_str(), s.color("primary")), ("cloud", "Voorbeeldbouw B.V.", "lid", Some("#1F6F43")));
        // Chosen for every tool, and its logo is read from the disk.
        assert_eq!(active(&root).unwrap().summary, installed.summary);
        assert!(logo(&root).unwrap().starts_with("data:image/png;base64,"));

        // The token went to the environment with every request, and nowhere else: a logo on another host is not fetched,
        // and a file that sends us to another host is followed without the token.
        let bearer = Some(format!("Bearer {}", token.lock().unwrap()));
        let seen = seen.lock().unwrap();
        assert!(seen.iter().all(|(_, auth)| *auth == bearer), "{seen:?}");
        assert!(seen.iter().any(|(path, _)| path.ends_with("?handelsnaam=Voorbeeldbouw%20B.V.")), "{seen:?}");
        assert_eq!(*strangers.lock().unwrap(), [("/letter.ttf".to_string(), None)]);
        assert!(s.skipped.iter().any(|w| w.starts_with("logo white")), "{:?}", s.skipped);
        // Nor is it written down with the house style.
        for file in ["brand.yaml", "huisstijl.json", "summary.json"] {
            assert!(!std::fs::read_to_string(installed.dir.join(file)).unwrap().contains(token.lock().unwrap().as_str()), "{file}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_wrong_token_keeps_the_house_style_that_was_there() {
        let (config, store, host, _, _) = environment("http://127.0.0.1:9");
        let root = temp_root("token");
        let before = refresh(&source(&config, &store, &host).unwrap(), None, &root).unwrap();
        keep(&store, &format!("{}-oud", jwt(&[host.as_str()])));
        let wrong = source(&config, &store, &host).unwrap();
        assert_eq!(trade_names(&wrong).unwrap_err(), "unauthorized");
        assert_eq!(refresh(&wrong, None, &root).unwrap_err(), "unauthorized");
        assert_eq!(active(&root), Some(before));
        assert!(logo(&root).is_some());
        // Signed out: nothing is asked, and the house style stays.
        store.clear().unwrap();
        assert_eq!(source(&config, &store, &host).unwrap_err(), "signed_out");
        assert!(active(&root).is_some());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_token_only_goes_to_an_environment_of_the_user() {
        let (elsewhere, strangers) = server(|_, _| (200, String::new(), Vec::new()));
        let (mut config, store, host, seen, _) = environment(&elsewhere);
        for other in [elsewhere.as_str(), "voorbeeld", "evil.example", "", &format!("{host}/"), &format!("http://{host}")] {
            assert_eq!(source(&config, &store, other).unwrap_err(), "not_your_environment", "{other}");
        }
        // A short name lives under the cloud; a full one stays as it is.
        config.cloud = "https://cloud.example".into();
        keep(&store, &jwt(&["voorbeeld", "bouw.example", "http://bouw.example"]));
        assert_eq!(source(&config, &store, "voorbeeld").unwrap().base, "https://voorbeeld.cloud.example");
        assert_eq!(source(&config, &store, "bouw.example").unwrap().base, "https://bouw.example");
        assert_eq!(source(&config, &store, "http://bouw.example").unwrap_err(), "not_your_environment");
        assert!(strangers.lock().unwrap().is_empty() && seen.lock().unwrap().is_empty());
    }

    #[test]
    fn an_environment_is_a_plain_host_name() {
        let root = std::env::temp_dir().join("huisstijl");
        let store = MemoryStore::default();
        for (cloud, dev) in [("https://cloud.example", false), ("http://localhost:8000", true)] {
            let config = Config { cloud: cloud.into(), client_id: "tools".into(), port: 0 };
            // Also when the token itself names it.
            let ask = |host: &str| {
                keep(&store, &jwt(&[host]));
                source(&config, &store, host)
            };
            for wrong in [
                "", ".", "..", "a..b", ".example", "bouw.example.", r"a\..\..\x.y", r"..\x", "a/../../x.y", "a/b", r"C:\x", "C:x", "bouw.example:443", "bouw:8000", "bouw.example@evil.example",
                "bouw.example?x", "bouw.example#x", "bouw example", "bouw.example\n", "%2e%2e", "b\u{f6}uw.example", "http://bouw.example", "https://bouw.example", "[::1]", "localhost:", "localhost:x", "localhost:80/x", "localhost:99999", "127.0.0.1:80:80",
                "con", "NUL", "aux.example", "bouw.prn.example", "com1", "LPT9.example", "10.0.0.1", "169.254.169.254", "127.1", "127.0.0.2", "10.0.0.0x1", "0x7f.0x1",
            ] {
                assert_eq!(ask(wrong).unwrap_err(), "not_your_environment", "{wrong}");
            }
            for good in ["voorbeeld", "3bm", "2025", "bouw-noord.example", "console", "com10", "lpt.example", "3bm.example", "10.0.0.1.example"] {
                let host = ask(good).unwrap().host();
                assert_eq!(root.join(&host).parent(), Some(root.as_path()), "{host}");
                assert_eq!(root.join(&host).components().count(), root.components().count() + 1, "{host}");
            }
            assert_eq!(ask("Bouw.Example").unwrap().base, "https://bouw.example");
            for loopback in ["localhost:8001", "127.0.0.1:8001", "localhost"] {
                assert_eq!(ask(loopback).map(|s| s.base).ok(), dev.then(|| format!("http://{loopback}")), "{loopback}");
            }
        }
    }
}
