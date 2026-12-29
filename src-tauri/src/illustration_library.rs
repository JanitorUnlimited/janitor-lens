//! The reference library is shared by chats. Import copies an image into
//! application storage. Presets and saved illustrations contain only bindings.
use crate::{accounts::Profile, attachments, browser, cache::valid_image, illustrations, media};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::Path, sync::Mutex};
use tauri::Webview;
use uuid::Uuid;

pub(crate) const MAX_BYTES: usize = 4 * 1024 * 1024;
const FILENAME: &str = "illustration-library.sqlite3";
const INVALID: &str = "Check the reference name, role and notes.";
const MISSING: &str = "Reference unavailable. Remove it or choose another image.";
const STORAGE: &str = "Could not access the reference library.";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub(crate) struct Reference {
    id: String,
    role: String,
    #[serde(default)]
    note: String,
}

impl Reference {
    fn valid(&self) -> bool {
        valid_image(&self.id)
            && matches!(
                self.role.as_str(),
                "Character" | "Persona" | "Style" | "Location" | "Object" | "Composition"
            )
            && self.note.chars().count() <= 500
            && !self.note.contains('\0')
    }

    pub(crate) fn valid_set(items: &[Self]) -> bool {
        items.len() <= 4 && items.iter().all(Self::valid)
    }
}

pub(crate) fn decode(url: &str) -> Result<Vec<u8>, String> {
    illustrations::decode_image(url, MAX_BYTES)
        .map_err(|_| "Choose a PNG, JPEG or WebP image up to 4 MiB and 24 megapixels.".into())
}

fn list(db: &Connection) -> Result<Value, String> {
    let mut statement = db
        .prepare("SELECT id, name, role, note FROM reference_images ORDER BY rowid DESC")
        .map_err(|_| STORAGE)?;
    let rows = statement
        .query_map([], |row| {
            Ok(json!({
                "id":row.get::<_,String>(0)?, "name":row.get::<_,String>(1)?,
                "role":row.get::<_,String>(2)?, "note":row.get::<_,String>(3)?,
            }))
        })
        .map_err(|_| STORAGE)?;
    Ok(Value::Array(
        rows.collect::<Result<_, _>>().map_err(|_| STORAGE)?,
    ))
}

fn library(root: &Path, action: &str, mut data: Value) -> Result<Value, String> {
    // Bound concurrent image decodes and serialize first use across tabs.
    let _guard = LOCK.lock().map_err(|_| STORAGE)?;
    let Some(db) =
        illustrations::private_database(root, FILENAME, action == "save").map_err(|_| STORAGE)?
    else {
        return if action == "list" {
            Ok(json!([]))
        } else {
            Err(MISSING.into())
        };
    };
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS reference_images(
             id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
             note TEXT NOT NULL, image BLOB NOT NULL
         );",
    )
    .map_err(|_| STORAGE)?;

    if action == "list" {
        return list(&db);
    }
    if !data.is_object() {
        return Err(INVALID.into());
    }
    let id = if action == "save" {
        Uuid::new_v4().to_string()
    } else {
        data["id"]
            .as_str()
            .filter(|s| valid_image(s))
            .ok_or(MISSING)?
            .to_owned()
    };
    match action {
        "read" => {
            let bytes: Vec<u8> = db
                .query_row(
                    "SELECT image FROM reference_images WHERE id=?1 AND length(image)<=?2",
                    params![id, MAX_BYTES as i64],
                    |row| row.get(0),
                )
                .map_err(|_| MISSING)?;
            media::data_url(&bytes).map(Value::String)
        }
        "delete" => Ok(json!(
            db.execute("DELETE FROM reference_images WHERE id=?1", [id])
                .map_err(|_| STORAGE)?
                == 1
        )),
        "save" | "edit" => {
            let image = data["image"].take();
            data["id"] = json!(id);
            let name = data["name"].as_str().ok_or(INVALID)?.trim().to_owned();
            let item: Reference = serde_json::from_value(data).map_err(|_| INVALID)?;
            if name.is_empty()
                || name.chars().count() > 64
                || name.chars().any(char::is_control)
                || !item.valid()
            {
                return Err(INVALID.into());
            }
            if action == "save" {
                let bytes = decode(image.as_str().ok_or(INVALID)?)?;
                db.execute(
                    "INSERT INTO reference_images(id, name, role, note, image) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, name, item.role, item.note, bytes],
                ).map_err(|_| STORAGE)?;
            } else if db
                .execute(
                    "UPDATE reference_images SET name=?2, role=?3, note=?4 WHERE id=?1",
                    params![id, name, item.role, item.note],
                )
                .map_err(|_| STORAGE)?
                == 0
            {
                return Err(MISSING.into());
            }
            Ok(json!({"id":id, "name":name, "role":item.role,"note":item.note}))
        }
        _ => Err(INVALID.into()),
    }
}

#[tauri::command]
pub async fn illustration_library(
    webview: Webview,
    lens: Profile,
    observer: String,
    action: String,
    data: Option<Value>,
) -> Result<Value, String> {
    if !attachments::verified_observer(&webview, &observer)
        || !webview.url().is_ok_and(|url| browser::site_url(&url))
    {
        return Err("Open Lens to manage reference images.".into());
    }
    let root = lens.path.parent().ok_or(STORAGE)?.to_owned();
    tauri::async_runtime::spawn_blocking(move || library(&root, &action, data.unwrap_or_default()))
        .await
        .map_err(|_| STORAGE)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::Cursor};

    fn image() -> String {
        let mut data = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(3, 2)
            .write_to(&mut data, image::ImageFormat::Png)
            .unwrap();
        media::data_url(data.get_ref()).unwrap()
    }

    #[test]
    fn references_live_outside_the_chat_cache() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let cache = dir.join("images");
        fs::create_dir_all(&cache).unwrap();
        let call = |action, data| library(&dir, action, data).unwrap();
        assert_eq!(call("list", Value::Null), json!([]));
        assert!(!dir.join(FILENAME).exists());
        let image = image();
        let mut item = call(
            "save",
            json!({"name":" Shop ", "role":"Style", "note":"Use only the colors.", "image":image}),
        );
        assert_eq!(item["name"], "Shop");
        assert!(item["image"].is_null());
        assert_eq!(call("list", Value::Null), json!([item]));
        let key = json!({"id":item["id"]});
        item["role"] = json!("Location");
        item["note"] = json!("Keep the window.");
        assert_eq!(call("edit", item.clone()), item);
        assert_eq!(call("list", Value::Null), json!([item]));
        illustrations::clear(&cache, &["a".into()]).unwrap();
        assert_eq!(call("read", key.clone()), image);
        assert_eq!(call("delete", key.clone()), true);
        assert!(library(&dir, "read", key).is_err());
        assert_eq!(call("list", Value::Null), json!([]));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_invalid_images_and_metadata() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let input = json!({"name":"Room","role":"Location","note":"","image":image()});
        for (field, value) in [
            ("image", json!("data:image/png;base64,QQ==")),
            ("image", json!(image().replace("image/png", "image/jpeg"))),
            (
                "image",
                json!(format!(
                    "data:image/png;base64,{}",
                    "a".repeat(MAX_BYTES.div_ceil(3) * 4 + 4)
                )),
            ),
            ("role", json!("unsupported")),
            ("name", json!(" ")),
            ("name", json!("x".repeat(65))),
            ("note", json!("x".repeat(501))),
        ] {
            let mut item = input.clone();
            item[field] = value;
            assert!(library(&dir, "save", item).is_err());
        }
        assert!(library(&dir, "save", Value::Bool(false)).is_err());
        assert_eq!(library(&dir, "list", Value::Null).unwrap(), json!([]));
        fs::remove_dir_all(dir).unwrap();
    }
}
