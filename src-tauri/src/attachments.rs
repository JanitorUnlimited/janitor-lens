// The inventory and manual deletion live in a local window. The Janitor page
// only reports its own confirmed chat events and receives no inventory.
use crate::{
    accounts::Profile,
    browser,
    cache::{valid_chat, Chat, Summary},
};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};
use tauri::{AppHandle, Manager, Webview};
use url::Url;
use uuid::Uuid;

const WINDOW: &str = "cache";
pub(crate) static OBSERVER: LazyLock<String> = LazyLock::new(|| Uuid::new_v4().to_string());

pub fn verified_observer(view: &Webview, token: &str) -> bool {
    browser::is_tab(view.label()) && token == OBSERVER.as_str()
}

pub fn observer_script() -> String {
    include_str!("../scripts/attachments.js").replace("__LENS_OBSERVER__", OBSERVER.as_str())
}

fn chat_id(url: &Url) -> Option<&str> {
    if !browser::site_url(url) {
        return None;
    }
    let path = browser::site_path(url.path());
    let path = path
        .strip_prefix("/chats/")
        .or_else(|| path.strip_prefix("/chat/"))?;
    let id = path.split('/').next()?;
    (id != "new" && valid_chat(id)).then_some(id)
}

pub fn current_chat(view: &Webview) -> Option<Chat> {
    if !browser::is_tab(view.label()) {
        return None;
    }
    let url = view.url().ok()?;
    let id = chat_id(&url)?.to_owned();
    let title = view
        .state::<crate::tabs::Session>()
        .edit(|s| s.title(view.label()))
        .unwrap_or_default();
    Some(Chat { id, title })
}

pub fn refresh(app: &AppHandle) {
    if let Some(window) = app.get_webview(WINDOW) {
        let _ = window.eval("window.dispatchEvent(new Event('lens-cache-changed'))");
    }
}

#[tauri::command]
pub async fn open_attachment_cache(
    app: AppHandle,
    webview: Webview,
    lens: Profile,
    preferences: Option<Vec<String>>,
) -> Result<(), String> {
    // The local window never gets access to site storage, only the IDs with
    // per-chat Lens preferences. No credentials or message text cross here.
    if !browser::is_tab(webview.label()) || !webview.url().is_ok_and(|url| browser::site_url(&url))
    {
        return Err("Open storage from Lens Settings.".into());
    }
    *lens.preference_ids.lock().await = preferences
        .unwrap_or_default()
        .into_iter()
        .filter(|id| valid_chat(id))
        .collect();
    app.state::<crate::accounts::Accounts>().cache(&lens)?;
    crate::show_window(&app, WINDOW).map_err(|_| "Could not open local storage.".to_string())?;
    refresh(&app);
    Ok(())
}

fn dispatch(lens: &Profile, app: &AppHandle, ids: &[String], event: &str, receipts: &[String]) {
    if ids.is_empty() {
        return;
    }
    let data = serde_json::json!({"ids":ids,"receipts":receipts});
    // All Janitor tabs share preferences. The listener checks its current
    // chat again when the event runs, since a tab may have just navigated.
    let script=format!("if (['https://janitorai.com','https://www.janitorai.com'].includes(location.origin)) window.dispatchEvent(new CustomEvent('{event}',{{detail:{data}}}));");
    for view in app
        .webviews()
        .values()
        .filter(|v| browser::is_tab(v.label()))
    {
        if lens.bound(view) && view.url().is_ok_and(|url| browser::site_url(&url)) {
            let _ = view.eval(&script);
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Files,
    Story,
    Web,
    All,
}

fn check_window(webview: &Webview) -> Result<(), String> {
    if webview.label() != WINDOW {
        return Err("Open local storage in Lens Settings.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn cache_summary(webview: Webview, lens: Profile) -> Result<Summary, String> {
    check_window(&webview)?;
    let app = webview.app_handle();
    let current = browser::current(app)
        .as_ref()
        .filter(|view| lens.bound(view))
        .and_then(current_chat);
    let titles: BTreeMap<_, _> = app
        .webviews()
        .values()
        .filter(|view| lens.bound(view))
        .filter_map(current_chat)
        .filter(|chat| !chat.title.is_empty())
        .map(|chat| (chat.id, chat.title))
        .collect();
    let mut pending = lens.storage.write().await;
    resume(app, &lens, &mut pending).await?;
    let mut summary = lens
        .media
        .catalog()
        .summary(current.as_ref().map(|c| c.id.as_str()))
        .await?;
    let mut chats = BTreeMap::<String, crate::cache::ChatSummary>::new();
    for row in summary.chats.drain(..) {
        chats.insert(row.id.clone(), row);
    }
    for (id, story) in crate::trackers::storage::summary(&lens).await? {
        chats.entry(id).or_default().story = Some(story);
    }
    for id in crate::illustration_settings::chat_ids(&lens)
        .await?
        .into_iter()
        .chain(lens.preference_ids.lock().await.iter().cloned())
    {
        chats.entry(id).or_default().preferences = true;
    }
    for (id, n) in crate::web::counts(&lens) {
        chats.entry(id).or_default().web = n;
    }
    for (id, mut row) in chats {
        if !valid_chat(&id) {
            continue;
        }
        row.current = current.as_ref().is_some_and(|chat| chat.id == id);
        if let Some(title) = titles.get(&id).filter(|_| row.title.is_empty()) {
            row.title.clone_from(title);
        }
        row.id = id;
        summary.chats.push(row);
    }
    summary.chats.sort_by_key(|row| !row.current);
    Ok(summary)
}

// The marker index is also the local deletion journal. A retry never makes
// another request to Janitor. A failed step blocks writes for the affected
// stories until the local databases agree again.
async fn resume(
    app: &AppHandle,
    lens: &Profile,
    blocked: &mut BTreeSet<String>,
) -> Result<(), String> {
    let catalog = lens.media.catalog();
    *blocked = catalog.pending_ids().await.inspect_err(|_| {
        blocked.insert("*".into());
    })?;
    let pending = catalog.pending().await?;
    if pending.is_empty() {
        blocked.clear();
        return Ok(());
    }
    let ids: Vec<String> = pending.keys().cloned().collect();
    blocked.extend(ids.iter().cloned());
    let (all, story): (Vec<_>, Vec<_>) = ids.iter().cloned().partition(|id| pending[id]);
    crate::trackers::delete_chats(lens, ids.clone()).await?;
    if !all.is_empty() {
        crate::illustration_settings::delete_chats(lens, all.clone()).await?;
        let mut prefs = lens.preference_ids.lock().await;
        for id in &all {
            crate::web::clear(lens, id);
            prefs.remove(id);
        }
    }
    catalog.invalidate_stories(&ids);
    catalog.completed(ids).await?;
    blocked.clear();
    if !all.is_empty() {
        let receipts = catalog.receipts().await?;
        let tokens: Vec<_> = all
            .iter()
            .filter_map(|id| receipts.get(id).cloned())
            .collect();
        dispatch(lens, app, &all, "lens-chat-deleted", &tokens);
    }
    dispatch(lens, app, &story, "lens-story-cleared", &[]);
    Ok(())
}

// A crash, closed tab or a restart can leave the preferences part of a
// completed reset pending. Replay only those keys when WebKit is available.
pub fn resume_preferences(app: AppHandle, lens: Profile) {
    tauri::async_runtime::spawn(async move {
        let _guard = lens.storage.read().await;
        if !lens
            .path
            .with_file_name("images")
            .join(".attachments.json")
            .exists()
        {
            return;
        }
        if let Ok(pending) = lens.media.catalog().receipts().await {
            let (ids, tokens): (Vec<_>, Vec<_>) = pending.into_iter().unzip();
            dispatch(&lens, &app, &ids, "lens-preferences-cleared", &tokens);
        }
    });
}

pub async fn recover(app: &AppHandle, lens: &Profile) -> Result<(), String> {
    if lens
        .path
        .with_file_name("images")
        .join(".attachments.json")
        .exists()
    {
        let mut blocked = lens.storage.write().await;
        resume(app, lens, &mut blocked).await?;
    }
    Ok(())
}

async fn cleanup(
    app: &AppHandle,
    lens: &Profile,
    ids: Option<Vec<String>>,
    scope: Scope,
    revision: Option<String>,
    story_revision: Option<String>,
) -> Result<(), String> {
    let mut blocked = lens.storage.write().await;
    resume(app, lens, &mut blocked).await?;
    let catalog = lens.media.catalog();
    let chats = ids.as_deref().unwrap_or_default();
    if scope == Scope::Web {
        for id in chats {
            crate::web::clear(lens, id);
        }
        refresh(app);
        return Ok(());
    }
    let files = matches!(scope, Scope::Files | Scope::All);
    let journal = matches!(scope, Scope::Story | Scope::All).then_some(scope == Scope::All);
    if journal.is_some() && revision.is_some() {
        let stories = crate::trackers::storage::summary(lens).await?;
        if stories.get(&chats[0]).map(|s| s.revision.as_str()) != story_revision.as_deref() {
            return Err("The story changed. Review the updated list before clearing.".into());
        }
    }
    let result = catalog
        .remove_checked(ids.clone(), files, journal, revision)
        .await;
    if files {
        lens.media.prune_drafts();
    }
    if result.is_err() && journal.is_some() {
        *blocked = catalog
            .pending_ids()
            .await
            .unwrap_or_else(|_| BTreeSet::from(["*".into()]));
    }
    result?;
    // Full resets emit one event from resume, including after a retry.
    if files && journal.is_none() && !chats.is_empty() {
        dispatch(lens, app, chats, "lens-files-cleared", &[]);
    }
    if journal.is_some() {
        resume(app, lens, &mut blocked).await?;
    }
    refresh(app);
    Ok(())
}

#[tauri::command]
pub async fn clear_attachment_cache(
    webview: Webview,
    lens: Profile,
    id: Option<String>,
    scope: Scope,
    revision: String,
    story_revision: Option<String>,
) -> Result<(), String> {
    check_window(&webview)?;
    if id.as_deref().is_some_and(|id| !valid_chat(id)) || (id.is_none() && scope != Scope::Files) {
        return Err("Choose one chat to clear.".into());
    }
    cleanup(
        webview.app_handle(),
        &lens,
        id.map(|id| vec![id]),
        scope,
        Some(revision),
        story_revision,
    )
    .await
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Observation {
    History { chat: Chat, files: Vec<String> },
    Sent { chat: Chat, files: Vec<String> },
    Deleted { ids: Vec<String> },
    Applied { receipts: BTreeSet<String> },
}

#[tauri::command]
pub async fn observe_attachments(
    webview: Webview,
    lens: Profile,
    observer: String,
    observation: Observation,
) -> Result<(), String> {
    if !verified_observer(&webview, &observer) {
        return Err("Invalid chat event.".into());
    }
    let app = webview.app_handle();
    let history = matches!(&observation, Observation::History { .. });
    match observation {
        Observation::Applied { receipts } => {
            lens.media.catalog().acknowledge(receipts).await?;
        }
        // An accepted edit can precede generation by many turns. A confirmed
        // transcript is also sufficient evidence that the file left the draft.
        Observation::Sent { chat, files } | Observation::History { chat, files }
            if files.len() <= 512 && valid_chat(&chat.id) =>
        {
            let catalog = lens.media.catalog();
            let epoch = catalog.epoch();
            let guard = lens.storage.read().await;
            if guard.contains(&chat.id)
                || guard.contains("*")
                || !catalog.valid_at(Some(&chat.id), epoch)
            {
                return Err("Storage cleanup pending.".into());
            }
            let commit = lens
                .media
                .for_tab(Some(chat.clone()), webview.label())
                .commit(&files)
                .await;
            // Saving a message containing a typed UUID is not permission to
            // reuse a file. Only an observed history or fork registers owners.
            if history {
                lens.media.catalog().link(&chat, &files).await?;
            }
            if let Err(error) = commit {
                let _ = webview.eval("window.dispatchEvent(new Event('lens-attachment-error'))");
                return Err(error);
            }

            refresh(app);
        }
        // Never translate a missing or invalid chat ID into unassigned cleanup.
        Observation::Deleted { ids } if ids.len() <= 100 && ids.iter().all(|id| valid_chat(id)) => {
            if ids.is_empty() {
                return Err("No confirmed chats.".into());
            }
            cleanup(app, &lens, Some(ids), Scope::All, None, None).await?;
        }
        _ => return Err("Unexpected chat event.".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_conversation_on_the_site_can_own_pasted_files() {
        let id = |s: &str| chat_id(&Url::parse(s).unwrap()).map(str::to_owned);
        assert_eq!(
            id("https://janitorai.com/chats/1234?tab=2").as_deref(),
            Some("1234")
        );
        assert_eq!(
            id("https://www.janitorai.com/chat/987/").as_deref(),
            Some("987")
        );
        assert_eq!(
            id("https://janitorai.com/ru/chats/1234").as_deref(),
            Some("1234")
        );
        for url in [
            "https://janitorai.com/ru/chats/new",
            "https://janitorai.com/my_chats",
            "https://janitorai.com/chats/",
            "https://janitorai.com/chats/new",
            "https://janitorai.com/chats/a%2Fb",
            "https://other.invalid/chats/1234",
        ] {
            assert!(id(url).is_none());
        }
    }
}
