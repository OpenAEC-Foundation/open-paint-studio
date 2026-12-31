//! Sign in with the OpenAEC account (issue #23): the Tauri commands around the crate `openaec-account`, after the
//! template in OpenAEC-Blueprint (docs/openaec-account.md). The user signs in in the system browser; the tokens stay in
//! the credential store of the operating system, shared by every OpenAEC tool. Paint only uses the account to fetch the
//! house style (huisstijl.rs). The web view gets the name, the e-mail address and the environments, never a token, so
//! unlike the template there is no `account_access_token` here.
use openaec_account::{account_of, sign_in, sign_out, Account, Config, KeyringStore, Store};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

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

pub fn store() -> (Config, KeyringStore) {
    let config = Config::from_env();
    let store = KeyringStore::new(&config);
    (config, store)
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

/// A computer without a credential store (a container, a Snap without the right) hears so before the browser opens, not
/// after signing in. Nothing is lost: only an entry that cannot be read is cleared, and signing in replaces that one.
fn can_keep(store: &dyn Store) -> Result<(), String> {
    if store.load().is_none() {
        store.clear()?;
    }
    Ok(())
}

/// Who is signed in, from the credential store; no network. Without a credential store: nobody.
#[tauri::command]
pub async fn account_status() -> Result<Account, String> {
    away(|| {
        let (config, store) = store();
        Ok(account_of(&config, store.load().as_ref()))
    })
    .await
}

/// Opens the system browser and waits until the user comes back, cancels or takes longer than five minutes.
#[tauri::command]
pub async fn account_sign_in(state: tauri::State<'_, SigningIn>, language: Option<String>) -> Result<Account, String> {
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
        if cfg!(target_os = "linux") {
            can_keep(&store)?;
        }
        let browser = |url: &str| open::that_detached(url).map_err(|e| format!("browser: {e}"));
        sign_in(&config, &store, &browser, &cancel, dutch)
    })
    .await
}

#[tauri::command]
pub fn account_cancel(state: tauri::State<'_, SigningIn>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Signs out in every OpenAEC tool on this computer.
#[tauri::command]
pub async fn account_sign_out() -> Result<Account, String> {
    away(|| {
        let (config, store) = store();
        sign_out(&config, &store)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use openaec_account::{MemoryStore, Tokens};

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
        let tokens = Tokens { access_token: crate::huisstijl::tests::jwt(&["voorbeeld"]), refresh_token: Some("ververs".into()), expires_at: u64::MAX };
        let account = account_of(&Config::from_env(), Some(&tokens));
        assert!(account.signed_in && account.environments[0].host == "voorbeeld");
        let json = serde_json::to_string(&account).unwrap();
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
        assert!(!account_of(&Config::from_env(), NoKeyring.load().as_ref()).signed_in);
        assert_eq!(can_keep(&NoKeyring).map_err(code).unwrap_err(), "credential_store");
        let kept = MemoryStore::default();
        assert!(can_keep(&kept).is_ok());
        let tokens = Tokens { access_token: "a".into(), refresh_token: None, expires_at: 0 };
        kept.save(&tokens).unwrap();
        assert!(can_keep(&kept).is_ok());
        assert_eq!(kept.load(), Some(tokens));
    }
}
