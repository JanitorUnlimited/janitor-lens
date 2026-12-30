// Keep creative preferences with the application. A tab sees only its own
// override and the shared defaults, never preferences for unrelated chats.
use crate::{accounts::Profile, attachments, config};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path, sync::Mutex};
use tauri::Webview;

const ERROR: &str = "Could not access image generation settings.";
const FILE: &str = "illustration-settings.json";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Default, Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Preferences {
    preferred: String,
    avoid: String,
}

#[derive(Default, Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Settings {
    defaults: Preferences,
    instructions: String,
    #[serde(default, rename = "appearanceInstructions")]
    appearance_instructions: String,
    custom: Option<Preferences>,
}

#[derive(Default, Deserialize, Serialize)]
struct Library {
    defaults: Preferences,
    instructions: String,
    #[serde(default, rename = "appearanceInstructions")]
    appearance_instructions: String,
    chats: BTreeMap<String, Preferences>,
}

impl Library {
    fn view(&self, chat: Option<&str>) -> Settings {
        Settings {
            defaults: self.defaults.clone(),
            instructions: self.instructions.clone(),
            appearance_instructions: self.appearance_instructions.clone(),
            custom: chat.and_then(|id| self.chats.get(id)).cloned(),
        }
    }
}

fn load(path: &Path) -> Result<Library, &'static str> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| ERROR),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Library::default()),
        Err(_) => Err(ERROR),
    }
}

fn update(
    path: &Path,
    chat: Option<&str>,
    before: Option<Settings>,
    after: Option<Settings>,
) -> Result<Settings, &'static str> {
    let _guard = LOCK.lock().map_err(|_| ERROR)?;
    let mut lib = load(path)?;
    let current = lib.view(chat);
    let Some(new) = after else { return Ok(current) };
    if before.as_ref() != Some(&current) {
        return Err("Settings changed in another tab. Reopen Image generation.");
    }
    if (chat.is_none() && new.custom.is_some())
        || new.instructions.chars().count() > 16000
        || new.appearance_instructions.chars().count() > 16000
        || std::iter::once(&new.defaults)
            .chain(new.custom.iter())
            .any(|p| p.preferred.chars().count() > 4000 || p.avoid.chars().count() > 4000)
    {
        return Err("Check your creative preferences and prompt length.");
    }
    lib.defaults = new.defaults;
    lib.instructions = new.instructions;
    lib.appearance_instructions = new.appearance_instructions;
    if let Some(id) = chat {
        if let Some(prefs) = new.custom {
            lib.chats.insert(id.into(), prefs);
        } else {
            lib.chats.remove(id);
        }
    }
    config::write_json(path, &lib).map_err(|_| ERROR)?;
    Ok(lib.view(chat))
}

#[tauri::command]
pub async fn illustration_settings(
    webview: Webview,
    lens: Profile,
    observer: String,
    chat: Option<String>,
    before: Option<Settings>,
    after: Option<Settings>,
) -> Result<Settings, String> {
    if !attachments::verified_observer(&webview, &observer)
        || chat
            .as_ref()
            .is_some_and(|id| attachments::current_chat(&webview).is_none_or(|c| c.id != *id))
    {
        return Err("Reopen image settings in the original tab.".into());
    }
    let catalog = lens.media.catalog();
    let epoch = catalog.epoch();
    let guard = lens.storage.read().await;
    if chat.as_ref().is_some_and(|id| {
        guard.contains(id) || guard.contains("*") || !catalog.story_valid_at(id, epoch)
    }) {
        return Err(ERROR.into());
    }
    let path = lens.path.with_file_name(FILE);
    tauri::async_runtime::spawn_blocking(move || update(&path, chat.as_deref(), before, after))
        .await
        .map_err(|_| ERROR)?
        .map_err(String::from)
}

pub async fn chat_ids(lens: &Profile) -> Result<Vec<String>, String> {
    let path = lens.path.with_file_name(FILE);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().map_err(|_| ERROR)?;
        Ok::<_, &'static str>(load(&path)?.chats.into_keys().collect::<Vec<_>>())
    })
    .await
    .map_err(|_| ERROR)?
    .map_err(String::from)
}

pub async fn delete_chats(lens: &Profile, ids: Vec<String>) -> Result<(), String> {
    let path = lens.path.with_file_name(FILE);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().map_err(|_| ERROR)?;
        let mut lib = load(&path)?;
        let count = lib.chats.len();
        for id in ids {
            lib.chats.remove(&id);
        }
        if lib.chats.len() != count {
            config::write_json(&path, &lib).map_err(|_| ERROR)?;
        }
        Ok::<(), &'static str>(())
    })
    .await
    .map_err(|_| ERROR)?
    .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appearance_prompt_is_shared_without_overwriting_older_writer_settings() {
        let path = std::env::temp_dir().join(format!("appearance-{}.json", uuid::Uuid::new_v4()));
        std::fs::write(
            &path,
            r#"{"defaults":{"preferred":"","avoid":""},"instructions":"Writer","chats":{"x":{"preferred":"Ink","avoid":""}}}"#,
        )
        .unwrap();
        let old = update(&path, Some("x"), None, None).unwrap();
        assert!(old.appearance_instructions.is_empty());
        let mut edited = old.clone();
        edited.appearance_instructions = "Describe profiles".into();
        update(&path, Some("x"), Some(old.clone()), Some(edited.clone())).unwrap();
        assert_eq!(update(&path, Some("x"), None, None).unwrap(), edited);
        assert!(update(&path, Some("x"), Some(old.clone()), Some(old.clone())).is_err());
        let shared = update(&path, None, None, None).unwrap();
        assert_eq!(shared.appearance_instructions, "Describe profiles");
        assert_eq!(shared.instructions, "Writer");
        assert!(shared.custom.is_none());
        let mut new = shared.clone();
        new.appearance_instructions = "я".repeat(16001);
        assert!(update(&path, None, Some(shared.clone()), Some(new.clone())).is_err());
        new.appearance_instructions.clear();
        update(&path, None, Some(shared), Some(new)).unwrap();
        assert_eq!(update(&path, Some("x"), None, None).unwrap(), old);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn creative_overrides_are_private_and_saves_detect_conflicts() {
        let path = std::env::temp_dir().join(format!("creative-{}.json", uuid::Uuid::new_v4()));
        let initial = update(&path, Some("x"), None, None).unwrap();
        assert!(!path.exists());
        let mut edited = initial.clone();
        edited.custom = Some(Preferences {
            preferred: "Line work".into(),
            avoid: String::new(),
        });
        edited.defaults.avoid = "Gloss".into();
        update(
            &path,
            Some("x"),
            Some(initial.clone()),
            Some(edited.clone()),
        )
        .unwrap();
        assert!(update(&path, Some("x"), Some(initial.clone()), Some(initial)).is_err());
        let other = update(&path, Some("y"), None, None).unwrap();
        assert!(other.custom.is_none());
        assert_eq!(other.defaults.avoid, "Gloss");
        assert_eq!(update(&path, Some("x"), None, None).unwrap(), edited);
        std::fs::remove_file(path).unwrap();
    }
}
