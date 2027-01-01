//! Sign in with the OpenAEC account (issue #23): the Tauri commands around the crate `openaec-account`, after the
//! template in OpenAEC-Blueprint (docs/openaec-account.md). The user signs in in the system browser; the tokens stay in
//! the credential store of the operating system, shared by every OpenAEC tool. Paint only uses the account to fetch the
//! house style (huisstijl.rs). The web view gets the name, the e-mail address and the environments, never a token, so
//! unlike the template there is no `account_access_token` here.
use openaec_account::{account_of, sign_in, sign_out, Account, Config, KeyringStore, Store, Tokens};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

/// The sign-in that waits for the browser, one at a time.
#[derive(Default)]
pub struct SigningIn {
    busy: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
}

/// Gives the turn back, however the sign-in ended.
struct Turn(Arc<AtomicBool>);
impl Drop for Turn {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

// ── Where Paint keeps the tokens ───────────────────────────────────────

/// Tokens that do not fit in the credential store, for as long as Paint runs. Never written to the disk.
static THIS_RUN: Mutex<Option<Tokens>> = Mutex::new(None);

/// The credential store shared by every OpenAEC tool, with a way out for tokens that are too long for it: Windows keeps at
/// most 1280 characters, and the access token names every environment of the user. Those stay in memory until Paint closes.
pub struct Keeping<S: Store> {
    shared: S,
    run: &'static Mutex<Option<Tokens>>,
    /// What this store gave out last, and whether it came from memory. Saving after that is a refresh, which used up those
    /// tokens; saving without it is a sign-in.
    given: Mutex<Option<(Tokens, bool)>>,
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Whether saving failed because the tokens do not fit. Windows Credential Manager keeps 2560 bytes, and keyring stores the
/// JSON of `openaec-account` as UTF-16; the text of keyring for it is only a second sign.
fn too_long(tokens: &Tokens, error: &str) -> bool {
    let bytes = serde_json::to_string(tokens).map_or(0, |json| json.encode_utf16().count() * 2);
    cfg!(windows) && bytes > 2560 || error.contains("'password encoded as UTF-16' is longer than platform limit")
}

/// An entry nobody can use any more: it ran out, and it cannot be refreshed.
fn dead(tokens: &Tokens) -> bool {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    tokens.refresh_token.is_none() && tokens.expires_at <= now
}

impl<S: Store> Keeping<S> {
    fn new(shared: S, run: &'static Mutex<Option<Tokens>>) -> Self {
        Self { shared, run, given: Mutex::new(None) }
    }

    fn until_closed(&self) -> bool {
        held(self.run).is_some()
    }
}

impl<S: Store> Store for Keeping<S> {
    fn load(&self) -> Option<Tokens> {
        let own = held(self.run).clone();
        let from_run = own.is_some();
        let tokens = own.or_else(|| self.shared.load());
        *held(&self.given) = tokens.clone().map(|t| (t, from_run));
        tokens
    }

    fn save(&self, tokens: &Tokens) -> Result<(), String> {
        let given = held(&self.given).clone();
        let from_run = matches!(given, Some((_, true)));
        // Whether an entry in the shared store is the sign-in that is refreshed now, by the refresh token it was done with.
        let same = |old: &Tokens| old.refresh_token.is_some() && given.as_ref().is_some_and(|(used, _)| used.refresh_token == old.refresh_token);
        // A refresh of what is only in memory: someone may have signed in in another tool meanwhile, and that entry stays.
        if !(from_run && self.shared.load().is_some_and(|old| !same(&old))) {
            match self.shared.save(tokens) {
                Ok(()) => {
                    *held(self.run) = None;
                    return Ok(());
                }
                // What came from memory goes back there, whatever is wrong with the shared store: the old tokens are used up.
                Err(error) if too_long(tokens, &error) || from_run => {
                    // The old entry is still there. When the cloud gave another refresh token, the one in it is used up, and
                    // every tool would show a sign-in that no longer works. Without another one it still works, and stays.
                    let used_up = |old: &Tokens| same(old) && old.refresh_token != tokens.refresh_token;
                    if self.shared.load().is_some_and(|old| used_up(&old) || dead(&old)) {
                        let _ = self.shared.clear();
                    }
                }
                Err(error) => return Err(error),
            }
        }
        *held(self.run) = Some(tokens.clone());
        Ok(())
    }

    /// Only what was given out last: a sign-in in memory that ran out says nothing about the entry of the other tools.
    fn clear(&self) -> Result<(), String> {
        if matches!(*held(&self.given), Some((_, true))) {
            *held(self.run) = None;
            return Ok(());
        }
        self.shared.clear()
    }
}

pub fn store() -> (Config, Keeping<KeyringStore>) {
    let config = Config::from_env();
    let shared = KeyringStore::new(&config);
    (config, Keeping::new(shared, &THIS_RUN))
}

/// The account for the web view.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    #[serde(flatten)]
    account: Account,
    /// Only Paint knows it, and only until it closes: it is not in the credential store.
    until_closed: bool,
}

fn shown<S: Store>(account: Account, store: &Keeping<S>) -> Shown {
    Shown { until_closed: account.signed_in && store.until_closed(), account }
}

fn status<S: Store>(config: &Config, store: &Keeping<S>) -> Shown {
    shown(account_of(config, store.load().as_ref()), store)
}

/// Signs out of what is in memory and of the entry every tool shares: the person asked to be signed out everywhere.
fn leave<S: Store>(config: &Config, store: &Keeping<S>) -> Result<Shown, String> {
    if store.until_closed() {
        sign_out(config, store)?;
    }
    sign_out(config, &store.shared).map(|account| shown(account, store))
}

/// What the web view hears of an error: one fixed word. The text behind it may hold an address or an answer of a server.
pub fn code(error: String) -> String {
    match error.split(':').next().unwrap_or("").trim() {
        "credential store" => "credential_store",
        word @ ("signed_out" | "cancelled" | "timeout" | "port_in_use" | "access_denied" | "browser" | "offline" | "unauthorized" | "forbidden" | "not_found" | "not_your_environment") => word,
        _ => "failed",
    }
    .into()
}

/// Away from the main thread: the credential store may ask the user something, and the network takes time.
pub async fn away<T: Send + 'static>(step: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(step).await.unwrap_or_else(|_| Err("failed".into())).map_err(code)
}

/// Whether this computer has a credential store that works, before the browser opens instead of after signing in (a container
/// has none, a Snap may not have the right). Asked with a name nothing is ever kept under: a sign-in that is there, also one
/// Paint cannot read, is not touched.
fn can_keep() -> Result<(), String> {
    KeyringStore::new(&Config { cloud: "paint-studio-check".into(), client_id: String::new(), port: 0 }).clear()
}

/// Who is signed in, from the credential store; no network. Without a credential store: nobody.
#[tauri::command]
pub async fn account_status() -> Result<Shown, String> {
    away(|| {
        let (config, store) = store();
        Ok(status(&config, &store))
    })
    .await
}

/// Opens the system browser and waits until the user comes back, cancels or takes longer than five minutes.
#[tauri::command]
pub async fn account_sign_in(state: tauri::State<'_, SigningIn>, language: Option<String>) -> Result<Shown, String> {
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("port_in_use".into());
    }
    let turn = Turn(state.busy.clone());
    let cancel = state.cancel.clone();
    cancel.store(false, Ordering::SeqCst);
    let dutch = language.is_some_and(|l| l.starts_with("nl"));
    away(move || {
        let _turn = turn;
        let (config, store) = store();
        can_keep()?;
        let browser = |url: &str| open::that_detached(url).map_err(|e| format!("browser: {e}"));
        sign_in(&config, &store, &browser, &cancel, dutch).map(|account| shown(account, &store))
    })
    .await
}

#[tauri::command]
pub fn account_cancel(state: tauri::State<'_, SigningIn>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Signs out in every OpenAEC tool on this computer.
#[tauri::command]
pub async fn account_sign_out() -> Result<Shown, String> {
    away(|| {
        let (config, store) = store();
        leave(&config, &store)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::huisstijl::tests::{jwt, server};
    use openaec_account::{access_token, MemoryStore};

    #[test]
    fn an_error_is_one_word_for_the_web_view() {
        for (error, word) in [
            ("signed_out", "signed_out"),
            ("offline: https://cloud.example/x: Connection refused", "offline"),
            ("credential store: No storage access", "credential_store"),
            ("browser: not found", "browser"),
            ("access_denied", "access_denied"),
            ("unreadable token response: invalid type: string \"secret\"", "failed"),
            ("secret", "failed"),
            ("", "failed"),
        ] {
            assert_eq!(code(error.into()), word);
        }
    }

    #[test]
    fn what_the_web_view_gets_holds_no_token() {
        let tokens = Tokens { access_token: jwt(&["voorbeeld"]), refresh_token: Some("ververs".into()), expires_at: u64::MAX };
        let store = keeping(MemoryStore::default());
        store.save(&tokens).unwrap();
        let json = serde_json::to_string(&status(&Config::from_env(), &store)).unwrap();
        assert!(json.contains(r#""signedIn":true"#) && json.contains(r#""host":"voorbeeld""#) && json.contains(r#""untilClosed":false"#), "{json}");
        assert!(!json.contains(&tokens.access_token) && !json.contains("ververs"), "{json}");
    }

    /// Like a Linux container: nothing to read, and nothing can be kept.
    struct NoKeyring;
    impl Store for NoKeyring {
        fn load(&self) -> Option<Tokens> {
            None
        }
        fn save(&self, _: &Tokens) -> Result<(), String> {
            Err("credential store: none".into())
        }
        fn clear(&self) -> Result<(), String> {
            Err("credential store: none".into())
        }
    }

    #[test]
    fn without_a_credential_store_nobody_is_signed_in() {
        let store = keeping(NoKeyring);
        assert!(!status(&Config::from_env(), &store).account.signed_in);
        // Its own message, and nothing is kept in memory behind the back of the user.
        assert_eq!(store.save(&tokens("a", "1")).map_err(code).unwrap_err(), "credential_store");
        assert!(!store.until_closed());
    }

    // ── Tokens that do not fit ──

    const LIMIT: &str = "credential store: Attribute 'password encoded as UTF-16' is longer than platform limit of 2560 chars";

    /// Like the credential store of Windows: long tokens do not fit, and saving them leaves the old entry.
    #[derive(Default)]
    struct Small(MemoryStore);
    impl Store for Small {
        fn load(&self) -> Option<Tokens> {
            self.0.load()
        }
        fn save(&self, tokens: &Tokens) -> Result<(), String> {
            if serde_json::to_string(tokens).unwrap().len() > 1280 { Err(LIMIT.into()) } else { self.0.save(tokens) }
        }
        fn clear(&self) -> Result<(), String> {
            self.0.clear()
        }
    }

    fn keeping<S: Store>(shared: S) -> Keeping<S> {
        Keeping::new(shared, Box::leak(Box::default()))
    }

    /// The next command: the same credential store and memory, and nothing given out yet.
    fn again<S: Store>(store: Keeping<S>) -> Keeping<S> {
        Keeping::new(store.shared, store.run)
    }

    fn tokens(access: &str, refresh: &str) -> Tokens {
        Tokens { access_token: access.into(), refresh_token: Some(refresh.into()), expires_at: u64::MAX }
    }

    /// Someone with so many environments that the token does not fit.
    fn long_jwt() -> String {
        let hosts: Vec<String> = (0..40).map(|n| format!("omgeving-{n}")).collect();
        jwt(&hosts.iter().map(String::as_str).collect::<Vec<_>>())
    }

    #[test]
    fn a_token_that_is_too_long_is_kept_until_paint_closes() {
        let config = Config::from_env();
        let store = keeping(Small::default());
        store.save(&tokens(&long_jwt(), "1")).unwrap();
        let store = again(store);
        let seen = status(&config, &store);
        assert!(seen.until_closed && seen.account.environments.len() == 40);
        assert_eq!(access_token(&config, &store).unwrap(), long_jwt());
        assert!(store.shared.load().is_none());
        // The next start of Paint: nobody is signed in.
        assert!(!status(&config, &keeping(store.shared)).account.signed_in);
    }

    #[test]
    fn signing_in_leaves_the_valid_entry_of_another_tool_and_clears_a_dead_one() {
        let store = keeping(Small::default());
        let other = tokens(&jwt(&["ander"]), "ander");
        store.shared.save(&other).unwrap();
        store.save(&tokens(&long_jwt(), "1")).unwrap();
        // Paint uses the new sign-in; the other tools keep theirs.
        assert_eq!(store.load().unwrap().access_token, long_jwt());
        assert_eq!(store.shared.load(), Some(other));

        let store = keeping(Small::default());
        store.shared.save(&Tokens { refresh_token: None, expires_at: 1, ..tokens(&jwt(&["ander"]), "") }).unwrap();
        store.save(&tokens(&long_jwt(), "1")).unwrap();
        assert!(store.shared.load().is_none());
    }

    /// A cloud on this computer: each refresh gives `access` and another refresh token, or refuses without it.
    fn cloud(access: Option<String>) -> Config {
        cloud_with(access, Some("2"))
    }

    fn cloud_with(access: Option<String>, refresh: Option<&'static str>) -> Config {
        let (base, _) = server(move |_, _| match &access {
            Some(access) => (200, String::new(), serde_json::json!({ "access_token": access, "refresh_token": refresh, "expires_in": 900 }).to_string().into_bytes()),
            None => (400, String::new(), br#"{"error":"invalid_grant"}"#.to_vec()),
        });
        Config { cloud: base, client_id: "tools".into(), port: 0 }
    }

    #[test]
    fn a_refresh_that_no_longer_fits_takes_the_used_up_entry_away() {
        let config = cloud(Some(long_jwt()));
        let store = keeping(Small::default());
        store.shared.save(&Tokens { expires_at: 0, ..tokens(&jwt(&["een"]), "1") }).unwrap();
        assert_eq!(access_token(&config, &store).unwrap(), long_jwt());
        assert!(store.until_closed());
        assert!(store.shared.load().is_none());
    }

    #[test]
    fn a_refresh_token_that_stays_the_same_keeps_the_entry_of_the_other_tools() {
        let old = Tokens { expires_at: 0, ..tokens(&jwt(&["een"]), "1") };
        // The cloud sends no new refresh token, or the same one: the shared entry still works for every tool.
        for refresh in [None, Some("1")] {
            let store = keeping(Small::default());
            store.shared.save(&old).unwrap();
            assert_eq!(access_token(&cloud_with(Some(long_jwt()), refresh), &store).unwrap(), long_jwt());
            assert!(store.until_closed());
            assert_eq!(store.shared.load(), Some(old.clone()));
            // Later the refresh token does change, for what Paint has in memory: then the entry is used up after all.
            let long = store.load().unwrap();
            store.save(&Tokens { refresh_token: Some("2".into()), ..long }).unwrap();
            assert!(store.until_closed() && store.shared.load().is_none());
        }
    }

    /// Kept what is in it, but takes nothing new: locked, or its service stopped.
    struct Locked(MemoryStore);
    impl Store for Locked {
        fn load(&self) -> Option<Tokens> {
            self.0.load()
        }
        fn save(&self, _: &Tokens) -> Result<(), String> {
            Err("credential store: locked".into())
        }
        fn clear(&self) -> Result<(), String> {
            Err("credential store: locked".into())
        }
    }

    #[test]
    fn a_refresh_in_memory_is_not_lost_when_the_credential_store_fails() {
        let store = keeping(Locked(MemoryStore::default()));
        *held(store.run) = Some(Tokens { expires_at: 0, ..tokens(&long_jwt(), "1") });
        assert_eq!(access_token(&cloud(Some(jwt(&["een"]))), &store).unwrap(), jwt(&["een"]));
        assert_eq!(store.load().unwrap().refresh_token.as_deref(), Some("2"));
        // A sign-in that cannot be kept still says why.
        assert_eq!(keeping(Locked(MemoryStore::default())).save(&tokens("a", "1")).map_err(code).unwrap_err(), "credential_store");
    }

    #[test]
    fn a_refresh_in_memory_does_not_touch_the_entry_of_another_tool() {
        let (fits, other) = (jwt(&["een"]), tokens(&jwt(&["ander"]), "ander"));
        for (config, answer) in [(cloud(Some(fits.clone())), Ok(fits.clone())), (cloud(None), Err("signed_out".to_string()))] {
            let store = keeping(Small::default());
            store.save(&Tokens { expires_at: 0, ..tokens(&long_jwt(), "1") }).unwrap();
            store.shared.save(&other).unwrap();
            let store = again(store);
            assert_eq!(access_token(&config, &store), answer);
            assert_eq!(store.shared.load(), Some(other.clone()));
            assert_eq!(store.until_closed(), answer.is_ok());
        }
        // Nobody else signed in, and it fits again: back to the shared store.
        let store = keeping(Small::default());
        store.save(&Tokens { expires_at: 0, ..tokens(&long_jwt(), "1") }).unwrap();
        let store = again(store);
        access_token(&cloud(Some(fits.clone())), &store).unwrap();
        assert!(!store.until_closed());
        assert_eq!(store.shared.load().unwrap().access_token, fits);
    }

    #[test]
    fn signing_out_is_everywhere() {
        let store = keeping(Small::default());
        store.save(&tokens(&long_jwt(), "1")).unwrap();
        store.shared.save(&tokens(&jwt(&["ander"]), "ander")).unwrap();
        let store = again(store);
        assert!(!leave(&cloud(None), &store).unwrap().account.signed_in);
        assert!(store.load().is_none() && store.shared.load().is_none());
    }

    #[test]
    fn too_long_is_about_the_tokens() {
        assert!(too_long(&tokens("a", "1"), LIMIT));
        for error in ["credential store: locked", "credential store: Attribute 'user' is longer than platform limit of 513 chars"] {
            assert!(!too_long(&tokens("a", "1"), error), "{error}");
        }
        // Windows: by size, whatever the error says. 2560 bytes is 1280 characters of JSON.
        let empty = serde_json::to_string(&tokens("", "1")).unwrap().len();
        for (length, over) in [(1280, false), (1281, true)] {
            assert_eq!(too_long(&tokens(&"a".repeat(length - empty), "1"), "anything"), over && cfg!(windows), "{length}");
        }
    }

    /// The real credential store refuses this before it writes anything: the size and the text both hold for keyring.
    #[cfg(windows)]
    #[test]
    fn the_credential_store_of_windows_says_that_a_token_is_too_long() {
        let config = Config { cloud: format!("paint-studio-test-{}", std::process::id()), client_id: String::new(), port: 0 };
        let shared = KeyringStore::new(&config);
        let error = shared.save(&tokens(&long_jwt(), "1")).unwrap_err();
        assert!(too_long(&tokens(&long_jwt(), "1"), &error) && too_long(&tokens("a", "1"), &error), "{error}");
        assert!(shared.load().is_none());
        assert!(can_keep().is_ok());
    }
}
