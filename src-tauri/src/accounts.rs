//! A document must see its own Janitor profile before it can open any data.
//! Each command takes an immutable snapshot of the profile. A late operation
//! cannot follow the active user into a different directory.
use crate::{attachments, browser, config, media::MediaStore, tabs::Session, web, Lens};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    ops::Deref,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{CommandArg, CommandItem, InvokeError},
    AppHandle, Manager, Webview, Wry,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use uuid::Uuid;

const LOCKED: &str = "Wait for your Janitor profile.";
const ERROR: &str = "Could not open the local account. Existing data has been preserved.";
const ORIGINAL: &str = "original";
const INDEX: &str = "accounts.json";

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Index {
    spaces: BTreeMap<String, String>,
}

fn valid_id(id: &str) -> bool {
    (id.len() <= 20
        && !id.is_empty()
        && !id.starts_with('0')
        && id.bytes().all(|b| b.is_ascii_digit()))
        || Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id && !u.is_nil())
}
impl Index {
    fn load(root: &Path) -> Result<Self, String> {
        let bytes = match std::fs::read(root.join(INDEX)) {
            Ok(data) => data,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(_) => return Err(ERROR.into()),
        };
        let data: Self = serde_json::from_slice(&bytes).map_err(|_| ERROR)?;
        let mut used = BTreeSet::new();
        for (id, slot) in &data.spaces {
            if !valid_id(id)
                || !used.insert(slot)
                || (slot != ORIGINAL
                    && !Uuid::parse_str(slot).is_ok_and(|u| u.to_string() == *slot))
            {
                return Err(ERROR.into());
            }
        }
        Ok(data)
    }
    fn unclaimed(&self, root: &Path, preferences: bool) -> bool {
        !self.spaces.values().any(|s| s == ORIGINAL)
            && (preferences
                || [
                    "images/.attachments.json",
                    "trackers.sqlite3",
                    "illustration-settings.json",
                    "illustration-presets.json",
                    "illustration-library.sqlite3",
                ]
                .iter()
                .any(|name| root.join(name).exists())
                || root
                    .join("images")
                    .read_dir()
                    .is_ok_and(|mut entries| entries.next().is_some())
                || crate::tabs::SavedTabs::load(&root.join("tabs.json"))
                    .paths
                    .iter()
                    .any(|p| p != "/"))
    }
    fn assign(root: &Path, id: &str, use_original: bool) -> Result<String, String> {
        // The prompt is asynchronous. Another process may have claimed the old
        // directory while it was open. Read the decision again under a file lock.
        let lock = std::fs::File::options()
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join(".accounts.lock"))
            .map_err(|_| ERROR)?;
        lock.lock().map_err(|_| ERROR)?;
        let mut latest = Self::load(root)?;
        latest.allocate(root, id, use_original)
    }
    fn allocate(&mut self, root: &Path, id: &str, use_original: bool) -> Result<String, String> {
        if !valid_id(id) {
            return Err(LOCKED.into());
        }
        if let Some(slot) = self.spaces.get(id) {
            return Ok(slot.clone());
        }
        let slot = if use_original {
            if self.spaces.values().any(|s| s == ORIGINAL) {
                return Err(ERROR.into());
            }
            ORIGINAL.to_owned()
        } else {
            Uuid::new_v4().to_string()
        };
        // No data is moved or overwritten. Old single-profile files keep
        // their paths and can only be assigned once, with native consent.
        self.spaces.insert(id.to_owned(), slot.clone());
        config::write_json(&root.join(INDEX), self).map_err(|_| ERROR)?;
        Ok(slot)
    }
}

#[derive(Clone, Serialize)]
pub struct Binding {
    space: String,
    original: bool,
}
pub struct Data {
    pub path: PathBuf,
    pub media: MediaStore,
    pub storage: tokio::sync::RwLock<BTreeSet<String>>,
    pub preference_ids: tokio::sync::Mutex<BTreeSet<String>>,
    pub web: Mutex<web::Cache>,
    providers: std::sync::OnceLock<crate::providers::Providers>,
    binding: Binding,
    id: String,
}

#[derive(Clone)]
pub struct Profile(Arc<Data>);
impl Deref for Profile {
    type Target = Data;
    fn deref(&self) -> &Data {
        &self.0
    }
}

impl Profile {
    fn open(root: &Path, id: String, space: String) -> Result<Self, String> {
        let original = space == ORIGINAL;
        let dir = if original {
            root.to_owned()
        } else {
            root.join("accounts").join(&space)
        };
        std::fs::create_dir_all(&dir).map_err(|_| ERROR)?;
        Ok(Self(Arc::new(Data {
            path: dir.join(INDEX),
            media: MediaStore::new(dir.join("images")),
            storage: Default::default(),
            preference_ids: Default::default(),
            web: Default::default(),
            providers: Default::default(),
            id,
            binding: Binding { space, original },
        })))
    }
    pub fn providers(&self, app: &AppHandle) -> &crate::providers::Providers {
        self.providers
            .get_or_init(|| crate::providers::Providers::new(app.clone()))
    }
    pub fn bound(&self, view: &Webview) -> bool {
        view.state::<Accounts>()
            .get(view.label())
            .is_some_and(|p| Arc::ptr_eq(&p.0, &self.0))
    }
}

#[derive(Default)]
struct Active {
    profile: Option<Profile>,
    pages: BTreeMap<String, String>,
    documents: BTreeMap<String, String>,
}
#[derive(Default)]
pub struct Accounts {
    state: Mutex<Active>,
    changes: tokio::sync::Mutex<()>,
}

impl Accounts {
    fn state(&self) -> std::sync::MutexGuard<'_, Active> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn current(&self, label: &str, page: &str) -> bool {
        self.state().documents.get(label).is_some_and(|p| p == page)
    }
    pub fn get(&self, label: &str) -> Option<Profile> {
        let active = self.state();
        active
            .pages
            .contains_key(label)
            .then(|| active.profile.clone())
            .flatten()
    }
    pub fn cache(&self, source: &Profile) -> Result<(), String> {
        let mut active = self.state();
        if !active
            .profile
            .as_ref()
            .is_some_and(|p| Arc::ptr_eq(&p.0, &source.0))
        {
            return Err(LOCKED.into());
        }
        active.pages.insert("cache".into(), String::new());
        Ok(())
    }
    pub fn revoke(&self, label: &str) {
        let mut active = self.state();
        active.pages.remove(label);
        active.documents.remove(label);
        if let Some(p) = &active.profile {
            p.media.discard(label, None)
        }
    }
    fn reset(&self, keep: &str) {
        let mut active = self.state();
        active.profile = None;
        active.pages.clear();
        active.documents.retain(|k, _| k == keep);
    }
    pub fn tabs_file(&self) -> Option<PathBuf> {
        let active = self.state();
        if !active.pages.keys().any(|k| browser::is_tab(k)) {
            return None;
        }
        Some(active.profile.as_ref()?.path.with_file_name("tabs.json"))
    }
}

impl<'de> CommandArg<'de, Wry> for Profile {
    fn from_command(command: CommandItem<'de, Wry>) -> Result<Self, InvokeError> {
        let view = command.message.webview_ref();
        view.state::<Accounts>()
            .get(view.label())
            .ok_or_else(|| LOCKED.into())
    }
}

async fn ask(app: &AppHandle, id: &str) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let ru = crate::locale::ru();
    let text = if ru {
        format!("Данные предыдущей версии Lens принадлежат только этому аккаунту Janitor?\n\nID аккаунта  {id}\n\nПривязка откроет все прежние чаты, файлы, память, настройки и референсы этому аккаунту. Если устройством пользовались несколько человек или вы не уверены, выберите отдельный профиль. Старые данные останутся на диске.")
    } else {
        format!("Did only this Janitor account use the previous version of Lens?\n\nAccount ID  {id}\n\nLinking gives this account access to all previous chats, files, memory, settings and references. If unsure or multiple people used this device, start separately. Existing data stays on disk.")
    };
    let (title, yes, no) = if ru {
        (
            "Локальные данные Lens",
            "Привязать данные",
            "Начать отдельно",
        )
    } else {
        ("Local Lens data", "Link previous data", "Start separately")
    };
    app.dialog()
        .message(text)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
        .show(move |yes| {
            let _ = tx.send(yes);
        });
    rx.await.unwrap_or(false)
}

pub fn close_workspace(app: &AppHandle, keep: &str) {
    app.state::<Accounts>().reset(keep);
    app.state::<crate::bridge::Pending>().cancel_all();
    if let Ok(mut last) = app.state::<Lens>().activity.write() {
        *last = None;
    }
    if let Some(cache) = app.get_webview_window("cache") {
        let _ = cache.close();
    }
}
fn end(app: &AppHandle, keep: &str) {
    close_workspace(app, keep);
    let other = app.state::<Session>().edit(|tabs| {
        let labels: Vec<_> = tabs
            .pages()
            .into_iter()
            .map(|p| p.id)
            .filter(|id| id != keep)
            .collect();
        for id in &labels {
            tabs.close(id);
        }
        tabs.rename(keep, "JanitorAI".into());
        labels
    });
    for label in other {
        if let Some(view) = app.get_webview(&label) {
            let _ = view.close();
        }
    }
    crate::sidebar::refresh(app);
}

pub fn navigation(view: &Webview, url: &url::Url) {
    let state = view.state::<Accounts>();
    state.revoke(view.label());
    if browser::site_url(url)
        && matches!(
            browser::site_path(url.path()).split('/').nth(1),
            Some("login" | "sign-in" | "sign-up" | "auth")
        )
        && view
            .state::<Session>()
            .edit(|s| s.active().as_deref() == Some(view.label()))
        && state.state().profile.is_some()
    {
        end(view.app_handle(), view.label());
    }
}

#[tauri::command]
pub async fn lens_document(webview: Webview, observer: String, page: String) -> Result<(), String> {
    if !attachments::verified_observer(&webview, &observer)
        || Uuid::parse_str(&page).is_err()
        || !webview.url().is_ok_and(|u| browser::site_url(&u))
    {
        return Err(LOCKED.into());
    }
    let profiles = webview.state::<Accounts>();
    let mut active = profiles.state();
    if active
        .documents
        .get(webview.label())
        .is_some_and(|p| p != &page)
    {
        return Err(LOCKED.into());
    }
    active.documents.insert(webview.label().into(), page);
    Ok(())
}

// Only bind a response to the document that requested it. Pages restored
// behind the active one cannot change the identity of the whole workspace.
#[tauri::command]
pub async fn lens_profile(
    webview: Webview,
    observer: String,
    page: String,
    id: Option<String>,
    legacy: bool,
) -> Result<Option<Binding>, String> {
    let app = webview.app_handle();
    if !attachments::verified_observer(&webview, &observer)
        || Uuid::parse_str(&page).is_err()
        || !webview.url().is_ok_and(|u| browser::site_url(&u))
    {
        return Err(LOCKED.into());
    }
    let profiles = app.state::<Accounts>();
    let _serial = profiles.changes.lock().await;
    let label = webview.label();
    if !profiles.current(label, &page) {
        return Err(LOCKED.into());
    }
    let front = || {
        app.state::<Session>()
            .edit(|s| s.active().as_deref() == Some(label))
    };
    let current = profiles.state().profile.clone();
    let Some(id) = id else {
        if front() {
            end(app, label);
        } else {
            profiles.revoke(label);
        }
        return Ok(None);
    };
    if !valid_id(&id) {
        return Err(LOCKED.into());
    }
    let same = current.as_ref().is_some_and(|p| p.id == id);
    let profile = if same {
        current.ok_or(LOCKED)?
    } else {
        if !front() {
            return Err(LOCKED.into());
        }
        if current.is_some() {
            end(app, label);
            if !webview
                .url()
                .is_ok_and(|url| browser::site_path(url.path()) == "/")
            {
                webview
                    .navigate("https://janitorai.com/".parse().unwrap())
                    .map_err(|_| LOCKED)?;
                return Ok(None);
            }
        }
        let lens = app.state::<Lens>();
        let root = lens.path.parent().ok_or(ERROR)?;
        let index = Index::load(root)?;
        let use_original =
            !index.spaces.contains_key(&id) && index.unclaimed(root, legacy) && ask(app, &id).await;
        if !profiles.current(label, &page)
            || !front()
            || !webview.url().is_ok_and(|u| browser::site_url(&u))
        {
            return Err(LOCKED.into());
        }
        let slot = Index::assign(root, &id, use_original)?;
        let p = Profile::open(root, id, slot)?;
        if attachments::recover(app, &p).await.is_err() {
            eprintln!("Could not finish local cleanup. Reopen Storage to retry.");
        }
        p
    };
    let saved = if !same {
        crate::tabs::SavedTabs::load(&profile.path.with_file_name("tabs.json"))
    } else {
        Default::default()
    };
    {
        let mut active = profiles.state();
        if active.documents.get(label) != Some(&page) {
            return Err(LOCKED.into());
        }
        active.profile = Some(profile.clone());
        active.pages.insert(label.into(), page);
    }

    if !same
        && !saved.paths.is_empty()
        && app.state::<Session>().edit(|s| s.len() == 1)
        && webview
            .url()
            .is_ok_and(|u| browser::site_path(u.path()) == "/")
    {
        let handle = app.clone();
        let original = webview.clone();
        let owner = profile.clone();
        let _ = app.run_on_main_thread(move || {
            if owner.bound(&original) {
                let _ = browser::restore(&handle, &original, saved);
            }
        });
    } else {
        app.state::<Session>().save(app);
    }
    Ok(Some(profile.binding.clone()))
}

// Dispatch outstanding preference removals only after the JS storage view
// knows its prefix. Otherwise a missing key might just mean it is locked.
#[tauri::command]
pub fn profile_ready(
    webview: Webview,
    profile: Profile,
    page: String,
    observer: String,
) -> Result<(), String> {
    if !attachments::verified_observer(&webview, &observer)
        || !webview.state::<Accounts>().current(webview.label(), &page)
        || !profile.bound(&webview)
    {
        return Err(LOCKED.into());
    }
    attachments::resume_preferences(webview.app_handle().clone(), profile);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{cache::Chat, media::TextFile};

    struct Directory(PathBuf);
    impl Directory {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }
        fn profile(&self, id: &str, legacy: bool) -> Profile {
            let slot = Index::assign(&self.0, id, legacy).unwrap();
            Profile::open(&self.0, id.into(), slot).unwrap()
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn old_history_requires_a_choice_and_a_second_process_cannot_claim_it_again() {
        let dir = Directory::new();
        let root = &dir.0;
        let old = root.join("trackers.sqlite3");
        std::fs::write(&old, b"previous database").unwrap();
        assert!(Index::load(root).unwrap().unclaimed(root, false));
        let separate = dir.profile("17", false);
        assert_ne!(separate.path.parent().unwrap(), root);
        assert!(Index::load(root).unwrap().unclaimed(root, false));
        let linked = dir.profile("18", true);
        assert_eq!(linked.path.parent().unwrap(), root);
        assert!(!Index::load(root).unwrap().unclaimed(root, true));
        assert!(Index::assign(root, "19", true).is_err());
        assert_eq!(dir.profile("18", false).path, linked.path);
        assert_eq!(dir.profile("17", false).path, separate.path);
        assert_eq!(std::fs::read(old).unwrap(), b"previous database");
    }

    #[test]
    fn invalid_shared_or_traversing_profile_slots_never_fall_back_to_old_data() {
        let dir = Directory::new();
        for id in ["", ".", "../../", "me", "012", "user", "0"] {
            assert!(Index::assign(&dir.0, id, false).is_err());
        }
        for bytes in [
            r#"{"spaces":{"12":"original","15":"original"}}"#,
            r#"{"spaces":{"13":"../"}}"#,
            "bad index",
        ] {
            std::fs::write(dir.0.join(INDEX), bytes).unwrap();
            assert!(Index::assign(&dir.0, "42", false).is_err());
            assert_eq!(std::fs::read_to_string(dir.0.join(INDEX)).unwrap(), bytes);
        }
    }

    #[test]
    fn logout_drops_cache_bindings_and_unbound_tabs_cannot_save_session_paths() {
        let dir = Directory::new();
        let a = dir.profile("4", false);
        let b = dir.profile("5", false);
        let accounts = Accounts::default();
        {
            let mut state = accounts.state();
            state.profile = Some(a.clone());
            state.pages.insert("janitor".into(), "doc".into());
            state.documents.insert("janitor".into(), "doc".into());
        }
        assert!(accounts.cache(&b).is_err());
        accounts.cache(&a).unwrap();
        assert_eq!(
            accounts.tabs_file().unwrap(),
            a.path.with_file_name("tabs.json")
        );
        accounts.revoke("janitor");
        assert!(!accounts.current("janitor", "doc"));
        assert!(accounts.tabs_file().is_none());
        accounts.reset("");
        assert!(accounts.get("cache").is_none());
        assert!(accounts.cache(&a).is_err());
        assert!(accounts.get("janitor").is_none());
    }

    #[tokio::test]
    async fn same_chat_same_tab_different_accounts_never_share_files_or_late_commits() {
        let dir = Directory::new();
        let a = dir.profile("4", true);
        let b = dir.profile("5", false);
        let store = |p: &Profile| {
            p.media.for_tab(
                Some(Chat {
                    id: "42".into(),
                    title: "Assistant".into(),
                }),
                "janitor",
            )
        };
        let old = store(&a);
        let new = store(&b);
        let file = |msg: &str| TextFile {
            name: "story.txt".into(),
            text: msg.into(),
        };
        let first = old.stage_text("janitor", file("first")).await.unwrap();
        let second = new.stage_text("janitor", file("second")).await.unwrap();
        new.commit(std::slice::from_ref(&second)).await.unwrap();
        old.commit(std::slice::from_ref(&first)).await.unwrap();
        assert!(new.read_text(&first).await.is_err());
        assert!(old.read_text(&second).await.is_err());
        a.media.catalog().clear(Some("42")).await.unwrap();
        assert!(old.read_text(&first).await.is_err());
        assert_eq!(
            store(&dir.profile("5", false))
                .read_text(&second)
                .await
                .unwrap()
                .text,
            "second"
        );
    }
}
