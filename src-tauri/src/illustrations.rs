//! Generated artwork is local to one chat. Its IDs never resolve as attachment
//! markers, and the prompt and image are committed in the same transaction.
use crate::{
    accounts::Profile,
    attachments,
    cache::{valid_image, Chat, ChatSummary},
    illustration_library::Reference,
    media,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Value};
use std::{
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, Webview};
use tauri_plugin_dialog::DialogExt;

pub(crate) const MAX_BYTES: usize = 32 * 1024 * 1024;
const INVALID: &str = "Invalid illustration data.";
const UNAVAILABLE: &str = "The illustration is unavailable in this chat.";
const STORAGE: &str = "Could not access the illustration cache.";
const EXPORT: &str = "Could not save this illustration. Choose another location.";

pub(crate) fn validate(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_BYTES {
        return Err("The illustration exceeds the 32 MB limit.".into());
    }
    media::validate(bytes)
        .map_err(|_| "Expected a PNG, JPEG or WebP illustration up to 24 megapixels.".into())
}

pub(crate) fn decode_image(url: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let (prefix, encoded) = url.split_once(";base64,").ok_or(INVALID)?;
    if encoded.len() > max_bytes.div_ceil(3) * 4 {
        return Err(INVALID.into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID)?;
    if bytes.len() > max_bytes
        || prefix.strip_prefix("data:") != Some(media::format_of(&bytes)?.to_mime_type())
    {
        return Err(INVALID.into());
    }
    validate(&bytes)?;
    Ok(bytes)
}

// The library and the chat cache use separate files with identical protection.
// Reads don't create an empty database when the user has never saved an image.
pub(crate) fn private_database(
    root: &Path,
    filename: &str,
    create: bool,
) -> Result<Option<Connection>, String> {
    // SQLite NOFOLLOW checks the entire path, including any OS-level alias
    // for a parent directory. Resolve only the validated catalog directory.
    let path = fs::canonicalize(root).map_err(|_| STORAGE)?.join(filename);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if !create {
                return Ok(None);
            }
            let mut file = fs::OpenOptions::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                file.mode(0o600);
            }
            file.write(true)
                .create_new(true)
                .open(&path)
                .map_err(|_| STORAGE)?;
        }
        _ => return Err(STORAGE.into()),
    }
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| STORAGE)?;
    // Return disk space to the OS when a chat or individual picture goes away.
    db.execute_batch(
        "PRAGMA auto_vacuum=FULL;
         PRAGMA secure_delete=ON;",
    )
    .map_err(|_| STORAGE)?;
    Ok(Some(db))
}

// Called under the catalog lock. Absence of a choice means the latest image
// wins, including all artwork saved before variant selection was introduced.
// Keep changes in a small table so selection never rewrites image blobs.
fn open(root: &Path, create: bool) -> Result<Option<Connection>, String> {
    let Some(db) = private_database(root, ".illustrations.sqlite3", create)? else {
        return Ok(None);
    };
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS illustrations(
             id TEXT PRIMARY KEY, chat TEXT NOT NULL, title TEXT NOT NULL,
             metadata TEXT NOT NULL, image BLOB NOT NULL
         );
         CREATE INDEX IF NOT EXISTS by_chat ON illustrations(chat);
         CREATE TABLE IF NOT EXISTS illustration_choices(
             chat TEXT NOT NULL, anchor TEXT NOT NULL, active TEXT NOT NULL,
             PRIMARY KEY (chat, anchor)
         );
         CREATE TRIGGER IF NOT EXISTS illustration_added AFTER INSERT ON illustrations BEGIN
             DELETE FROM illustration_choices
             WHERE chat=NEW.chat AND anchor=json_extract(NEW.metadata, '$.anchor');
         END;
         CREATE TRIGGER IF NOT EXISTS illustration_removed AFTER DELETE ON illustrations BEGIN
             DELETE FROM illustration_choices
             WHERE chat=OLD.chat AND anchor=json_extract(OLD.metadata, '$.anchor')
             AND (active=OLD.id OR NOT EXISTS (
                 SELECT 1 FROM illustrations WHERE chat=OLD.chat
                 AND json_extract(metadata,'$.anchor')=json_extract(OLD.metadata,'$.anchor')
             ));
         END;",
    )
    .map_err(|_| STORAGE)?;
    Ok(Some(db))
}

pub(crate) fn clear(root: &Path, ids: &[String]) -> Result<(), String> {
    if let Some(db) = open(root, false)? {
        db.execute(
            "DELETE FROM illustrations WHERE chat IN (SELECT value FROM json_each(?1))",
            [json!(ids)],
        )
        .map_err(|_| STORAGE)?;
    }
    Ok(())
}

pub(crate) fn summary(root: &Path) -> Result<Vec<ChatSummary>, String> {
    let Some(db) = open(root, false)? else {
        return Ok(Vec::new());
    };
    let mut statement = db
        .prepare(
            "SELECT chat, title, COUNT(*), SUM(length(image)), MAX(rowid), group_concat(id ORDER BY id)
         FROM illustrations GROUP BY chat",
        )
        .map_err(|_| STORAGE)?;
    let rows = statement
        .query_map([], |r| {
            Ok(ChatSummary {
                id: r.get(0)?,
                title: r.get(1)?,
                files: r.get::<_, i64>(2)? as usize,
                bytes: r.get::<_, i64>(3)? as u64,
                revision: crate::cache::stamp(&r.get::<_, String>(5)?),
                ..Default::default()
            })
        })
        .map_err(|_| STORAGE)?;
    rows.collect::<Result<_, _>>().map_err(|_| STORAGE.into())
}

fn list(root: &Path, chat: &Chat) -> Result<Value, String> {
    let Some(db) = open(root, false)? else {
        return Ok(json!([]));
    };
    rows_for_chat(&db, chat)
}

fn rows_for_chat(db: &Connection, chat: &Chat) -> Result<Value, String> {
    let mut statement = db
        .prepare(
            "SELECT i.metadata, CASE
                 WHEN json_extract(i.metadata, '$.anchor')='' THEN 0
                 WHEN c.active IS NOT NULL THEN c.active=i.id
                 ELSE row_number() OVER (
                     PARTITION BY json_extract(i.metadata, '$.anchor') ORDER BY i.rowid DESC
                 )=1 END
             FROM illustrations i LEFT JOIN illustration_choices c
                 ON c.chat=i.chat AND c.anchor=json_extract(i.metadata, '$.anchor')
             WHERE i.chat=?1 ORDER BY i.rowid",
        )
        .map_err(|_| STORAGE)?;
    let rows = statement
        .query_map([&chat.id], |r| {
            let mut item = r.get::<_, Value>(0)?;
            item["active"] = json!(r.get::<_, bool>(1)?);
            Ok(item)
        })
        .map_err(|_| STORAGE)?;
    Ok(Value::Array(
        rows.collect::<Result<_, _>>().map_err(|_| STORAGE)?,
    ))
}

fn choose(root: &Path, chat: &Chat, id: &str, hidden: bool) -> Result<Value, String> {
    let db = open(root, false)?.ok_or(UNAVAILABLE)?;
    // Empty ID explicitly hides the group. Derive its anchor only from a
    // version owned by the active chat; standalone output has no group.
    let changed = db
        .execute(
            "INSERT INTO illustration_choices(chat,anchor,active)
             SELECT chat, json_extract(metadata,'$.anchor'), ?3 FROM illustrations
             WHERE chat=?1 AND id=?2 AND json_extract(metadata,'$.anchor')<>''
             ON CONFLICT(chat,anchor) DO UPDATE SET active=excluded.active",
            params![chat.id, id, if hidden { "" } else { id }],
        )
        .map_err(|_| STORAGE)?;
    if changed != 1 {
        return Err(UNAVAILABLE.into());
    }
    rows_for_chat(&db, chat)
}

fn image_id(data: &Value) -> Result<&str, String> {
    data["id"]
        .as_str()
        .filter(|id| valid_image(id))
        .ok_or_else(|| INVALID.into())
}

// Illustration sources are references to saved variants, never a copy of
// the conversation. Keep the final variant as the existing gallery anchor.
fn valid_sources(value: &Value, anchor: &Value) -> bool {
    let Some(sources) = value.as_array() else {
        return false;
    };
    let mut ids = std::collections::HashSet::new();
    sources.len() <= 8192
        && sources.last() == Some(anchor)
        && sources.iter().all(|source| {
            let Some((id, key)) = source.as_str().and_then(|s| s.split_once(':')) else {
                return false;
            };
            (1..=128).contains(&id.len())
                && id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
                && key.len() == 64
                && key.bytes().all(|c| c.is_ascii_hexdigit())
                && ids.insert(id)
        })
}

fn save(root: &Path, chat: &Chat, mut data: Value) -> Result<Value, String> {
    // Whitelist only the fields needed to regenerate or display the image.
    let mut metadata = json!({"id": image_id(&data)?});
    for (field, limit) in [
        ("anchor", 512),
        ("prompt", 16000),
        ("request", 4000),
        ("subject", 128),
        ("style", 256),
        ("aspect", 32),
        ("model", 512),
    ] {
        let text = data[field].as_str().ok_or(INVALID)?;
        if text.chars().count() > limit || text.contains('\0') {
            return Err(INVALID.into());
        }
        metadata[field] = data[field].take();
    }
    if metadata["prompt"]
        .as_str()
        .is_none_or(|s| s.trim().is_empty())
    {
        return Err(INVALID.into());
    }
    if data.get("sfw").is_some() {
        metadata["sfw"] = json!(data["sfw"].as_bool().ok_or(INVALID)?);
    }
    for (field, limit) in [("styleId", 128), ("selection", 4000)] {
        if !data[field].is_null() {
            let text = data[field].as_str().ok_or(INVALID)?;
            if text.chars().count() > limit || text.contains('\0') {
                return Err(INVALID.into());
            }
            metadata[field] = data[field].take();
        }
    }
    if !data["sources"].is_null() {
        if !valid_sources(&data["sources"], &metadata["anchor"]) {
            return Err(INVALID.into());
        }
        metadata["sources"] = data["sources"].take();
    }
    if !data["references"].is_null() {
        let references: Vec<Reference> =
            serde_json::from_value(data["references"].take()).map_err(|_| INVALID)?;
        if !Reference::valid_set(&references) {
            return Err(INVALID.into());
        }
        metadata["references"] = json!(references);
    }
    if !data["referenceMode"].is_null() {
        if !matches!(
            data["referenceMode"].as_str(),
            Some("writer" | "image" | "both")
        ) {
            return Err(INVALID.into());
        }
        metadata["referenceMode"] = data["referenceMode"].take();
    }
    let bytes = decode_image(data["image"].as_str().ok_or(INVALID)?, MAX_BYTES)?;
    drop(data);
    metadata["created"] = json!(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis());
    let db = open(root, true)?.ok_or(STORAGE)?;
    let written = db
        .execute(
            "INSERT INTO illustrations (id,chat,title,metadata,image) VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(id) DO NOTHING",
            params![image_id(&metadata)?, chat.id, chat.title, metadata, bytes],
        )
        .map_err(|_| STORAGE)?;
    if written != 1 {
        return Err("This illustration is already saved.".into());
    }
    metadata["active"] = json!(metadata["anchor"] != "");
    Ok(metadata)
}

fn read(root: &Path, chat: &Chat, id: &str) -> Result<Vec<u8>, String> {
    let db = open(root, false)?.ok_or(UNAVAILABLE)?;
    db.query_row(
        "SELECT image FROM illustrations WHERE chat=?1 AND id=?2 AND length(image)<=?3",
        params![chat.id, id, MAX_BYTES as i64],
        |r| r.get(0),
    )
    .map_err(|_| UNAVAILABLE.into())
}

fn delete(root: &Path, chat: &Chat, id: &str) -> Result<Value, String> {
    let db = open(root, false)?.ok_or(UNAVAILABLE)?;
    let deleted = db
        .execute(
            "DELETE FROM illustrations WHERE chat=?1 AND id=?2",
            params![chat.id, id],
        )
        .map_err(|_| STORAGE)?;
    Ok(json!(deleted == 1))
}

// The webpage can request a save dialog, never supply a destination path.
fn export(app: tauri::AppHandle, bytes: Vec<u8>) -> Result<Value, String> {
    let ext = match media::format_of(&bytes)? {
        image::ImageFormat::Png => "png",
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::WebP => "webp",
        _ => return Err(INVALID.into()),
    };
    let Some(file) = app
        .dialog()
        .file()
        .set_title(crate::locale::label(
            "Save illustration",
            "Сохранение иллюстрации",
        ))
        .set_file_name(format!("Illustration.{ext}"))
        .add_filter(crate::locale::label("Image", "Изображение"), &[ext])
        .blocking_save_file()
    else {
        return Ok(json!(false));
    };
    let path = file.into_path().map_err(|_| EXPORT)?;
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case(ext))
    {
        return Err(format!("Save the illustration as a .{ext} file."));
    }
    if fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file()) {
        return Err(EXPORT.into());
    }
    fs::write(path, bytes).map_err(|_| EXPORT)?;
    Ok(json!(true))
}

#[tauri::command]
pub async fn illustrations(
    webview: Webview,
    lens: Profile,
    observer: String,
    chat: Chat,
    action: String,
    data: Option<Value>,
    epoch: Option<u64>,
) -> Result<Value, String> {
    let chat = chat.checked()?;
    if !attachments::verified_observer(&webview, &observer)
        || attachments::current_chat(&webview).is_none_or(|active| active.id != chat.id)
    {
        return Err("Open the original chat to access this illustration.".into());
    }
    let app = webview.app_handle();
    let catalog = lens.media.catalog();
    let chat_id = chat.id.clone();
    let data = data.unwrap_or(Value::Null);
    let result = match action.as_str() {
        "epoch" => return Ok(json!(catalog.epoch())),
        "list" => return catalog.illustration(move |root| list(root, &chat)).await,
        "read" => {
            return catalog
                .illustration(move |root| media::data_url(&read(root, &chat, image_id(&data)?)?))
                .await
                .map(Value::String)
        }
        "export" => {
            let bytes = catalog
                .illustration(move |root| read(root, &chat, image_id(&data)?))
                .await?;
            // Release the cache lock before waiting for a user's choice.
            let app = app.clone();
            return tokio::task::spawn_blocking(move || export(app, bytes))
                .await
                .map_err(|_| EXPORT)?;
        }
        "save" => {
            catalog
                .illustration_at(&chat_id, epoch.ok_or(INVALID)?, move |root| {
                    save(root, &chat, data)
                })
                .await?
        }
        "delete" => {
            catalog
                .illustration(move |root| delete(root, &chat, image_id(&data)?))
                .await?
        }
        "activate" | "hide" => {
            let hidden = action == "hide";
            catalog
                .illustration(move |root| choose(root, &chat, image_id(&data)?, hidden))
                .await?
        }
        _ => return Err(INVALID.into()),
    };
    attachments::refresh(app);
    for other in app.webviews().values() {
        if lens.bound(other)
            && other.label() != webview.label()
            && attachments::current_chat(other).is_some_and(|item| item.id == chat_id)
        {
            let _ = other.eval("window.dispatchEvent(new Event('lens-illustrations-changed'))");
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::Catalog;
    use std::{io::Cursor, path::PathBuf};
    use uuid::Uuid;

    struct Directory(PathBuf);
    impl Directory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn chat(id: &str) -> Chat {
        Chat {
            id: id.into(),
            title: "Illustrations".into(),
        }
    }
    fn illustration() -> Value {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(5, 3)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        json!({
            "id":Uuid::new_v4().to_string(),"anchor":"20:reply-1","prompt":"Illustrate this map.",
            "request":"Map", "subject":"object", "style":"watercolor", "aspect":"square",
            "model":"art", "sfw":true, "image":media::data_url(bytes.get_ref()).unwrap(),
        })
    }

    #[tokio::test]
    async fn private_illustrations_are_not_attachments_and_chats_clear_independently() {
        let d = Directory::new();
        let db = Catalog::new(d.0.clone());
        let a = chat("a");
        let b = chat("b");
        assert_eq!(list(&d.0, &a).unwrap(), json!([]));
        assert!(!d.0.join(".illustrations.sqlite3").exists());
        let mut input = illustration();
        input["apiKey"] = json!("never store credentials");
        let id = input["id"].as_str().unwrap();
        let result = save(&d.0, &a, input.clone()).unwrap();
        assert!(result["created"].as_u64().unwrap() > 0);
        assert!(result.get("image").is_none());
        assert!(result.get("apiKey").is_none());
        assert_eq!(list(&d.0, &a).unwrap(), json!([result]));
        assert_eq!(list(&d.0, &b).unwrap(), json!([]));
        assert!(save(&d.0, &a, input.clone()).is_err());
        assert!(!db.can_read(Some(&a), id).await.unwrap());
        assert!(read(&d.0, &b, id).is_err());
        assert_eq!(delete(&d.0, &b, id).unwrap(), json!(false));
        let bytes = read(&d.0, &a, id).unwrap();
        assert_eq!(media::data_url(&bytes).unwrap(), input["image"]);
        let size = bytes.len() as u64;
        db.store(Some(&a), bytes).await.unwrap();
        let mut standalone = illustration();
        standalone["anchor"] = json!("");
        save(&d.0, &b, standalone).unwrap();
        db.clear(None).await.unwrap();
        let total = db.summary(Some("a")).await.unwrap();
        assert_eq!(
            (total.files, total.bytes, total.chats.len()),
            (3, size * 3, 2)
        );
        let row = &total.chats[0];
        assert_eq!(
            (row.id.as_str(), row.files, row.illustrations, row.current),
            ("a", 2, 1, true)
        );
        db.clear(Some("a")).await.unwrap();
        assert_eq!(list(&d.0, &a).unwrap(), json!([]));
        assert_eq!(db.summary(None).await.unwrap().files, 1);
        db.remove(Some(vec!["b".into(), "missing".into()]))
            .await
            .unwrap();
        assert_eq!(db.summary(None).await.unwrap().files, 0);
    }

    #[test]
    fn deletes_only_one_of_multiple_versions_and_rejects_malformed_saves() {
        let d = Directory::new();
        let a = chat("a");
        for (key, value) in [
            ("id", json!("../foo")),
            ("image", json!("data:image/png;base64,QQ==")),
            ("image", json!("data:image/svg+xml;base64,QQ==")),
            ("sfw", json!("false")),
            ("request", json!("a".repeat(4001))),
            ("prompt", json!("a".repeat(16001))),
            ("anchor", json!("a".repeat(513))),
        ] {
            let mut data = illustration();
            data[key] = value;
            assert!(save(&d.0, &a, data).is_err());
        }
        let mut first = save(&d.0, &a, illustration()).unwrap();
        let second = save(&d.0, &a, illustration()).unwrap();
        first["active"] = json!(false);
        assert_eq!(list(&d.0, &a).unwrap(), json!([first, second]));
        assert_eq!(
            delete(&d.0, &a, first["id"].as_str().unwrap()).unwrap(),
            json!(true)
        );
        assert_eq!(list(&d.0, &a).unwrap(), json!([second]));
    }

    #[test]
    fn older_galleries_support_selection_without_rewriting_images() {
        let d = Directory::new();
        let a = chat("a");
        let path = d.0.join(".illustrations.sqlite3");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE illustrations(
            id TEXT PRIMARY KEY, chat TEXT NOT NULL, title TEXT NOT NULL,
            metadata TEXT NOT NULL, image BLOB NOT NULL
        );",
        )
        .unwrap();
        let bytes = decode_image(illustration()["image"].as_str().unwrap(), MAX_BYTES).unwrap();
        let first = Uuid::new_v4().to_string();
        let second = Uuid::new_v4().to_string();
        for id in [&first, &second] {
            let metadata = json!({"id":id, "anchor":"old:1","sfw":true,"prompt":"original"});
            db.execute(
                "INSERT INTO illustrations VALUES (?1,'a','Title',?2,?3)",
                params![id, metadata, bytes],
            )
            .unwrap();
        }
        drop(db);
        let migrated = list(&d.0, &a).unwrap();
        assert_eq!(migrated[1]["active"], true);
        assert_eq!(migrated[0]["active"], false);
        let selected = choose(&d.0, &a, &first, false).unwrap();
        assert_eq!(selected[0]["active"], true);
        assert_eq!(selected[1]["active"], false);
        assert_eq!(selected[0]["prompt"], "original");
        assert_eq!(read(&d.0, &a, &first).unwrap(), bytes);
        assert_eq!(read(&d.0, &a, &second).unwrap(), bytes);
    }

    #[test]
    fn selection_persists_by_chat_and_message_variant() {
        let d = Directory::new();
        let a = chat("a");
        let b = chat("b");
        let first = save(&d.0, &a, illustration()).unwrap();
        let second = save(&d.0, &a, illustration()).unwrap();
        let third = save(&d.0, &a, illustration()).unwrap();
        let mut alternative = illustration();
        alternative["anchor"] = json!("20:reply-2");
        save(&d.0, &a, alternative).unwrap();
        let mut standalone = illustration();
        standalone["anchor"] = json!("");
        let unbound = save(&d.0, &a, standalone).unwrap();
        let other = save(&d.0, &b, illustration()).unwrap();
        let id = first["id"].as_str().unwrap();
        let active = || {
            list(&d.0, &a)
                .unwrap()
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["active"].as_bool().unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(active(), [false, false, true, true, false]);
        assert!(choose(&d.0, &a, unbound["id"].as_str().unwrap(), false).is_err());
        assert!(choose(&d.0, &b, id, false).is_err());
        let selected = choose(&d.0, &a, id, false).unwrap();
        assert_eq!(selected, list(&d.0, &a).unwrap());
        assert_eq!(active(), [true, false, false, true, false]);
        let hidden = choose(&d.0, &a, id, true).unwrap();
        assert_eq!(hidden, list(&d.0, &a).unwrap());
        delete(&d.0, &a, id).unwrap();
        assert_eq!(active(), [false, false, true, false]);
        let id = second["id"].as_str().unwrap();
        choose(&d.0, &a, id, false).unwrap();
        delete(&d.0, &a, id).unwrap();
        assert_eq!(active(), [true, true, false]);
        choose(&d.0, &a, third["id"].as_str().unwrap(), true).unwrap();
        save(&d.0, &a, illustration()).unwrap();
        assert_eq!(active(), [false, true, false, true]);
        choose(&d.0, &a, third["id"].as_str().unwrap(), true).unwrap();
        clear(&d.0, std::slice::from_ref(&a.id)).unwrap();
        let db = open(&d.0, false).unwrap().unwrap();
        let count: i64 = db
            .query_row("SELECT count(*) FROM illustration_choices", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0);
        assert_eq!(list(&d.0, &b).unwrap(), json!([other]));
    }

    #[test]
    fn selections_store_only_variant_keys_and_match_the_attachment() {
        let d = Directory::new();
        let a = chat("a");
        let mut input = illustration();
        let first = format!("22:{}", "a".repeat(64));
        let last = format!("27:{}", "b".repeat(64));
        input["anchor"] = json!(last);
        for sources in [
            json!([]),
            json!([last, first]),
            json!([last, last]),
            json!(["arbitrary text", last]),
            json!([{"prompt":"text"}, last]),
        ] {
            input["sources"] = sources;
            assert!(save(&d.0, &a, input.clone()).is_err());
        }
        input["sources"] = json!([first, last]);
        let result = save(&d.0, &a, input).unwrap();
        assert_eq!(result["sources"], json!([first, last]));
        assert_eq!(list(&d.0, &a).unwrap()[0]["sources"], result["sources"]);
    }

    #[test]
    fn save_binds_library_references_without_copying_images_or_credentials() {
        let d = Directory::new();
        let a = chat("a");
        let mut input = illustration();
        input.as_object_mut().unwrap().remove("sfw");
        let reference =
            json!({"id":Uuid::new_v4().to_string(),"role":"Object","note":"Keep the handle."});
        input["styleId"] = json!("custom");
        input["selection"] = json!("a key");
        input["referenceMode"] = json!("writer");
        input["references"] = json!([reference]);
        input["references"][0]["image"] = input["image"].clone();
        input["references"][0]["apiKey"] = json!("secret");
        let result = save(&d.0, &a, input.clone()).unwrap();
        assert_eq!(result["references"], json!([reference]));
        assert_eq!(result["selection"], "a key");
        assert_eq!(result["styleId"], "custom");
        assert_eq!(result["referenceMode"], "writer");
        assert!(result.get("sfw").is_none());
        input["id"] = json!(Uuid::new_v4().to_string());
        input["references"] = json!(vec![&reference; 5]);
        assert!(save(&d.0, &a, input).is_err());
    }
}
