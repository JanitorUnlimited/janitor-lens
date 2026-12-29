// Named presets are reusable across chats. They live separately from downloaded
// illustrations, so clearing one chat cannot erase an artist's presets.
use crate::{accounts::Profile, attachments, browser, config, illustration_library::Reference};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use tauri::Webview;
use uuid::Uuid;

const STORAGE_ERROR: &str = "Could not access image presets.";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Preset {
    id: String,
    name: String,
    prompt: String,
    direct: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    references: Vec<Reference>,
}

impl Preset {
    fn valid(&self) -> bool {
        let builtin = matches!(
            self.id.as_str(),
            "auto" | "cinematic" | "digital" | "anime" | "photo" | "concept" | "watercolor"
        );
        ((!self.direct && builtin) || Uuid::try_parse(&self.id).is_ok())
            && !self.name.trim().is_empty()
            && self.name.chars().count() <= 64
            && !self.prompt.trim().is_empty()
            && self.prompt.chars().count() <= 16000
            && Reference::valid_set(&self.references)
    }
}

fn update(
    path: &Path,
    before: Option<Preset>,
    after: Option<Preset>,
) -> Result<Vec<Preset>, &'static str> {
    let _guard = LOCK.lock().map_err(|_| STORAGE_ERROR)?;
    let mut list: Vec<Preset> = match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| STORAGE_ERROR)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return Err(STORAGE_ERROR),
    };
    let Some(item) = before.as_ref().or(after.as_ref()) else {
        return Ok(list);
    };
    if list.iter().find(|p| p.id == item.id) != before.as_ref() {
        return Err("This preset changed in another tab. Reopen the image editor.");
    }
    list.retain(|p| p.id != item.id);
    if let Some(new) = &after {
        if new.id != item.id || new.direct != item.direct || !new.valid() {
            return Err("Check the preset name and prompt.");
        }
        if list.len() >= 256 {
            return Err("The image preset library is full.");
        }
        list.push(new.clone());
    }
    config::write_json(path, &list).map_err(|_| STORAGE_ERROR)?;
    Ok(list)
}

#[tauri::command]
pub async fn illustration_presets(
    webview: Webview,
    lens: Profile,
    observer: String,
    before: Option<Preset>,
    after: Option<Preset>,
) -> Result<Vec<Preset>, String> {
    if !attachments::verified_observer(&webview, &observer)
        || !webview.url().is_ok_and(|url| browser::site_url(&url))
    {
        return Err("Open Lens to manage image presets.".into());
    }
    let path = lens.path.with_file_name("illustration-presets.json");
    tauri::async_runtime::spawn_blocking(move || update(&path, before, after))
        .await
        .map_err(|_| STORAGE_ERROR)?
        .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_old_presets_and_validates_library_links() {
        let mut value =
            serde_json::json!({"id":"photo","name":"Film","prompt":"Use grain.","direct":false});
        let old: Preset = serde_json::from_value(value.clone()).unwrap();
        assert!(old.valid());
        assert_eq!(serde_json::to_value(old).unwrap(), value);
        value["references"] = serde_json::json!([{
            "id":Uuid::new_v4().to_string(),"role":"Style","note":"Texture only."
        }]);
        let path = std::env::temp_dir().join(format!("lens-presets-{}.json", Uuid::new_v4()));
        let preset: Preset = serde_json::from_value(value.clone()).unwrap();
        update(&path, None, Some(preset.clone())).unwrap();
        assert_eq!(update(&path, None, None).unwrap(), vec![preset]);
        value["references"][0]["id"] = serde_json::json!("../x");
        assert!(!serde_json::from_value::<Preset>(value).unwrap().valid());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn overrides_reset_and_stale_tabs_do_not_overwrite_newer_edits() {
        let path = std::env::temp_dir().join(format!("lens-presets-{}.json", Uuid::new_v4()));
        let style = Preset {
            id: "auto".into(),
            name: "Auto".into(),
            prompt: "Ink".into(),
            direct: false,
            references: vec![],
        };
        let custom = Preset {
            id: Uuid::new_v4().to_string(),
            direct: true,
            ..style.clone()
        };
        update(&path, None, Some(style.clone())).unwrap();
        update(&path, None, Some(custom.clone())).unwrap();
        assert!(update(&path, None, Some(style.clone())).is_err());
        assert_eq!(
            update(&path, Some(style), None).unwrap(),
            vec![custom.clone()]
        );
        assert_eq!(update(&path, None, None).unwrap(), vec![custom.clone()]);
        assert!(update(&path, Some(custom), None).unwrap().is_empty());
        std::fs::remove_file(path).unwrap();
    }
}
