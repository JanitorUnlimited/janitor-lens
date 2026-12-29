//! Per-chat tracker snapshots, Dynamic Memory and opt-in scene sources.
mod archive;
mod branch;
mod memory;
mod removal;
pub(crate) mod storage;

use crate::{accounts::Profile, attachments, cache::valid_chat};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use tauri::Webview;

const FILE: &str = "trackers.sqlite3";
const UNAVAILABLE: &str = "Scene tracking storage is unavailable.";
#[derive(Debug)]
struct TrackerError(&'static str);
const INVALID: TrackerError = TrackerError("Invalid scene tracking data.");

impl From<rusqlite::Error> for TrackerError {
    fn from(_: rusqlite::Error) -> Self {
        Self(UNAVAILABLE)
    }
}

#[derive(Deserialize)]
pub struct Entry {
    id: String,
    key: String,
    values: BTreeMap<String, Value>,
    from: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Operation {
    Load,
    MemoryLoad,
    MemoryImpact {
        ids: Vec<String>,
    },
    MemoryDelete {
        ids: Vec<String>,
        revision: i64,
        rollback: bool,
        observer: String,
        #[serde(default)]
        tail: Vec<removal::Point>,
    },
    MemoryRecall,
    MemorySave {
        revision: i64,
        document: Value,
        #[serde(default)]
        sources: Vec<Value>,
        #[serde(default, rename = "acknowledgeBranch")]
        acknowledge_branch: bool,
    },
    MemoryBranch {
        observer: String,
        ids: Option<Vec<String>>,
        keys: Option<Vec<String>>,
    },
    MemoryDropBranch {
        revision: i64,
    },
    MemorySources {
        event: String,
    },
    Inventory {
        id: String,
        key: String,
    },
    Configure {
        settings: Value,
    },
    Save {
        entries: Vec<Entry>,
        initial: Option<Value>,
    },
    Remove {
        id: String,
        observer: String,
    },
    Fork {
        target: String,
        observer: String,
        ids: Option<Vec<String>>,
        keys: Option<Vec<String>>,
    },
}

fn fields(settings: &Value) -> Option<HashSet<&str>> {
    let list = settings.get("fields")?.as_array()?;
    if list.len() > 14
        || !settings.get("enabled")?.is_boolean()
        || settings.get("story").is_some_and(|v| !v.is_boolean())
        || !matches!(
            settings.get("display")?.as_str()?,
            "hidden" | "bar" | "compact" | "expanded" | "latest"
        )
        || settings.to_string().len() > 65536
    {
        return None;
    }
    let mut ids = HashSet::new();
    for field in list {
        let id = field.get("id")?.as_str()?;
        if matches!(id, "story" | "web") || !valid_chat(id) || !ids.insert(id) {
            return None;
        }
    }
    Some(ids)
}

fn short_string(value: &Value, limit: usize) -> bool {
    value.as_str().is_some_and(|s| s.chars().count() <= limit)
}

fn strings(value: &Value, count: usize, limit: usize) -> bool {
    value.as_array().is_some_and(|values| {
        values.len() <= count && values.iter().all(|v| short_string(v, limit))
    })
}

// Item lists are immutable. Repeated turns, edits and branches can reference
// the same list. Never accept a stock reference from a webview on write.
fn store_stock(db: &Connection, value: &mut Value) -> Result<(), TrackerError> {
    let items = value["items"].as_array().ok_or(INVALID)?;
    if items.len() > 128
        || value.as_object().ok_or(INVALID)?.len() != 5
        || !strings(&value["show"], 11, 24)
        || !strings(&value["prepare"], 11, 24)
        || !strings(&value["lookups"], 8, 160)
        || !short_string(&value["error"], 160)
    {
        return Err(INVALID);
    }
    let mut ids = HashSet::new();
    for item in items {
        let id = item["id"].as_str().ok_or(INVALID)?;
        if item.as_object().ok_or(INVALID)?.len() != 6
            || !valid_chat(id)
            || id.len() > 48
            || !ids.insert(id)
            || !short_string(&item["name"], 80)
            || !short_string(&item["owner"], 48)
            || !short_string(&item["category"], 24)
            || !matches!(item["quantity"].as_i64(), Some(1..=2147483647))
            || !strings(&item["tags"], 6, 24)
        {
            return Err(INVALID);
        }
    }
    let data = value["items"].to_string();
    db.execute("INSERT OR IGNORE INTO stocks(items) VALUES(?1)", [&data])?;
    let id: i64 = db.query_row("SELECT id FROM stocks WHERE items=?1", [&data], |r| {
        r.get(0)
    })?;
    value["items"] = json!(id);
    Ok(())
}

fn schema(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS chats (
           chat TEXT PRIMARY KEY, settings TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS tracker_forks (
           chat TEXT PRIMARY KEY REFERENCES chats(chat) ON DELETE CASCADE,
           path TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS chat_memory (
           chat TEXT PRIMARY KEY, revision INTEGER NOT NULL, document TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS memory_branches (
           chat TEXT PRIMARY KEY REFERENCES chat_memory(chat) ON DELETE CASCADE,
           summary TEXT NOT NULL, path TEXT, document TEXT, discarded INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS branch_sources (
           chat TEXT NOT NULL REFERENCES memory_branches(chat) ON DELETE CASCADE,
           event TEXT NOT NULL, prior TEXT, turns TEXT NOT NULL,
           PRIMARY KEY(chat, event)
         );
         CREATE TABLE IF NOT EXISTS memory_sources (
           chat TEXT NOT NULL REFERENCES chat_memory(chat) ON DELETE CASCADE,
           event TEXT NOT NULL, first_message INTEGER NOT NULL, last_message INTEGER NOT NULL,
           prior TEXT, turns TEXT NOT NULL,
           PRIMARY KEY(chat, event)
         );
         CREATE TABLE IF NOT EXISTS scenes (
           chat TEXT NOT NULL REFERENCES chats(chat) ON DELETE CASCADE,
           message TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL,
           PRIMARY KEY(chat, message, fingerprint)
         );
         CREATE TABLE IF NOT EXISTS stocks (
           id INTEGER PRIMARY KEY, items TEXT NOT NULL UNIQUE
         );
         CREATE TABLE IF NOT EXISTS scene_versions (
           chat TEXT PRIMARY KEY REFERENCES chats(chat) ON DELETE CASCADE,
           revision INTEGER NOT NULL
         );
         CREATE TRIGGER IF NOT EXISTS track_scene_edits AFTER UPDATE OF state ON scenes
         WHEN OLD.state != NEW.state
         BEGIN
           INSERT INTO scene_versions VALUES(NEW.chat,1)
           ON CONFLICT(chat) DO UPDATE SET revision=revision+1;
         END;
         CREATE INDEX IF NOT EXISTS scene_stock ON scenes(json_extract(state,'$.inventory.items'));
         CREATE TRIGGER IF NOT EXISTS drop_deleted_stock AFTER DELETE ON scenes
         WHEN json_extract(OLD.state,'$.inventory.items') IS NOT NULL
         BEGIN
           DELETE FROM stocks WHERE id=json_extract(OLD.state,'$.inventory.items')
             AND NOT EXISTS (SELECT 1 FROM scenes WHERE json_extract(state,'$.inventory.items')=stocks.id);
         END;
         CREATE TRIGGER IF NOT EXISTS drop_replaced_stock AFTER UPDATE OF state ON scenes
         WHEN json_extract(OLD.state,'$.inventory.items') IS NOT json_extract(NEW.state,'$.inventory.items')
         BEGIN
           DELETE FROM stocks WHERE id=json_extract(OLD.state,'$.inventory.items')
             AND NOT EXISTS (SELECT 1 FROM scenes WHERE json_extract(state,'$.inventory.items')=stocks.id);
         END;",
    )
}

// Keep transactions off the WebKit thread. A broken database must not prevent
// startup. Reading settings or memory alone needn't create a database file.
async fn with_db<T: Send + 'static>(
    lens: &Profile,
    create: bool,
    run: impl FnOnce(&mut Connection) -> Result<T, TrackerError> + Send + 'static,
) -> Result<T, String> {
    let path = lens.path.with_file_name(FILE);
    tokio::task::spawn_blocking(move || {
        let exists = path.try_exists().map_err(|_| UNAVAILABLE)?;
        #[cfg(unix)]
        if create && !exists {
            use std::os::unix::fs::OpenOptionsExt;
            // Pre-create a private database once. Reopening an existing SQLite
            // file outside SQLite can release another connection's POSIX locks.
            if let Err(e) = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&path)
            {
                if e.kind() != std::io::ErrorKind::AlreadyExists {
                    return Err(UNAVAILABLE.to_owned());
                }
            }
        }
        let mut db = if exists || create {
            Connection::open(path)
        } else {
            Connection::open_in_memory()
        }
        .map_err(|_| UNAVAILABLE)?;
        schema(&db).map_err(|_| UNAVAILABLE)?;
        run(&mut db).map_err(|e| e.0.to_owned())
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

fn apply(db: &mut Connection, chat: &str, op: Operation) -> Result<Value, TrackerError> {
    let behavior = if matches!(
        op,
        Operation::Load
            | Operation::MemoryLoad
            | Operation::MemoryImpact { .. }
            | Operation::MemoryRecall
            | Operation::MemoryBranch { ids: None, .. }
            | Operation::MemorySources { .. }
            | Operation::Inventory { .. }
    ) {
        TransactionBehavior::Deferred
    } else {
        TransactionBehavior::Immediate
    };
    let tx = db.transaction_with_behavior(behavior)?;
    let config = || {
        tx.query_row("SELECT settings FROM chats WHERE chat=?1", [chat], |r| {
            r.get::<_, Value>(0)
        })
        .optional()
    };
    let mut result = Value::Null;
    match op {
        Operation::MemoryImpact { ids } => result = removal::impact(&tx, chat, &ids)?,
        Operation::MemoryDelete {
            ids,
            revision,
            rollback,
            tail,
            ..
        } => {
            result = removal::commit(&tx, chat, &ids, revision, rollback, &tail)?;
        }
        Operation::MemoryLoad => result = branch::load(&tx, chat, false)?,
        Operation::MemoryRecall => result = branch::load(&tx, chat, true)?,
        Operation::MemoryBranch { ids, keys, .. } => {
            result = branch::resolve(&tx, chat, ids, keys)?;
        }
        Operation::MemoryDropBranch { revision } => {
            result = branch::discard(&tx, chat, revision)?;
        }
        Operation::MemorySources { event } => result = archive::read(&tx, chat, &event)?,
        Operation::MemorySave {
            revision,
            document,
            sources,
            acknowledge_branch,
        } => {
            result = memory::save(&tx, chat, revision, &document)?;
            archive::sync(&tx, chat, &document, &sources)?;
            branch::edited(&tx, chat, acknowledge_branch)?;
        }
        Operation::Load => {
            let settings = config()?;
            let mut query = tx.prepare(
                "SELECT message, fingerprint, state FROM scenes WHERE chat=?1 ORDER BY rowid",
            )?;
            let entries = query
                .query_map([chat], |r| {
                    Ok(json!({
                        "id":r.get::<_,String>(0)?,
                        "key":r.get::<_,String>(1)?,
                        "values":r.get::<_,Value>(2)?
                    }))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            result = json!({"settings":settings,"entries":entries});
            if let Some(path) = tx
                .query_row(
                    "SELECT path FROM tracker_forks WHERE chat=?1",
                    [chat],
                    |r| r.get::<_, Value>(0),
                )
                .optional()?
            {
                result["forkPath"] = path;
            }
            let mut query = tx.prepare(
                "SELECT id,items FROM stocks WHERE id IN
                 (SELECT json_extract(state,'$.inventory.items') FROM scenes WHERE chat=?1)",
            )?;
            let stocks = query
                .query_map([chat], |r| {
                    Ok((r.get::<_, i64>(0)?.to_string(), r.get::<_, Value>(1)?))
                })?
                .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
            if !stocks.is_empty() {
                result["stocks"] = json!(stocks);
            }
        }
        Operation::Inventory { id, key } => {
            // Look up only the exact saved variant of the active chat.
            result = tx.query_row(
                "SELECT items FROM scenes JOIN stocks ON stocks.id=json_extract(state,'$.inventory.items')
                 WHERE chat=?1 AND message=?2 AND fingerprint=?3",
                params![chat,id,key],
                |r| r.get::<_,Value>(0),
            ).optional()?.unwrap_or(Value::Null);
        }
        Operation::Configure { settings } => {
            let ids = fields(&settings).ok_or(INVALID)?;
            let previous = config()?;
            tx.execute(
                "INSERT INTO chats VALUES(?1,?2)
                 ON CONFLICT(chat) DO UPDATE SET settings=excluded.settings",
                params![chat, settings],
            )?;
            // Disabling or renaming a field keeps its history. Removing a
            // field permanently drops only its values, in the same transaction.
            if let Some(old) = previous.as_ref().and_then(fields) {
                for id in old.difference(&ids) {
                    tx.execute(
                        "UPDATE scenes SET state=json_remove(state,?2)
                         WHERE chat=?1 AND json_type(state,?2) IS NOT NULL",
                        params![chat, format!("$.{id}")],
                    )?;
                }
            }
        }
        Operation::Save { entries, initial } => {
            // The first web citation can predate tracking. Initialize disabled
            // defaults atomically without replacing settings in another tab.
            if let Some(defaults) = initial {
                if defaults["enabled"] != false
                    || fields(&defaults).is_none()
                    || !entries.iter().any(|e| e.values.contains_key("web"))
                {
                    return Err(INVALID);
                }
                tx.execute(
                    "INSERT OR IGNORE INTO chats VALUES(?1,?2)",
                    params![chat, defaults],
                )?;
            }
            let settings = config()?.ok_or(INVALID)?;
            let ids = fields(&settings).ok_or(INVALID)?;
            if entries.len() > 512 {
                return Err(INVALID);
            }
            let mut save = tx.prepare(
                "INSERT INTO scenes VALUES(?1, ?2, ?3, ?4)
                 ON CONFLICT(chat,message,fingerprint) DO UPDATE SET state=excluded.state
                 WHERE scenes.state <> excluded.state",
            )?;
            let resolving_fork = entries.iter().any(|entry| entry.from.is_some());
            for mut entry in entries {
                if !valid_chat(&entry.id)
                    || entry.id.starts_with("fork_")
                    || entry.key.len() != 64
                    || !entry.key.bytes().all(|c| c.is_ascii_hexdigit())
                {
                    return Err(INVALID);
                }
                for (id, value) in &mut entry.values {
                    if id == "web" {
                        if !crate::web_sources::valid(value) {
                            return Err(INVALID);
                        }
                        continue;
                    }
                    // This is a reserved part of a reply's state, independent
                    // of configurable fields. Edits and forks can reuse the
                    // snapshot even after automatic updates are turned off.
                    if id == "story" {
                        if !memory::valid_story(value) {
                            return Err(INVALID);
                        }
                        continue;
                    }
                    if !ids.contains(id.as_str()) {
                        return Err(INVALID);
                    }
                    if id == "inventory" {
                        store_stock(&tx, value)?;
                    } else if !short_string(value, 160) && !strings(value, 24, 64) {
                        return Err(INVALID);
                    }
                }
                save.execute(params![chat, entry.id, entry.key, json!(entry.values)])?;
                if let Some(from) = entry.from {
                    if !from.strip_prefix("fork_").is_some_and(valid_chat) {
                        return Err(INVALID);
                    }
                    tx.execute(
                        "DELETE FROM scenes WHERE chat=?1 AND message=?2 AND fingerprint=?3",
                        params![chat, from, entry.key],
                    )?;
                }
            }
            if resolving_fork {
                tx.execute(
                    "DELETE FROM tracker_forks WHERE chat=?1 AND NOT EXISTS
                     (SELECT 1 FROM scenes WHERE chat=?1 AND message GLOB 'fork_*')",
                    [chat],
                )?;
            }
        }
        Operation::Remove { id, .. } => {
            if !valid_chat(&id) {
                return Err(INVALID);
            }
            tx.execute(
                "DELETE FROM scenes WHERE chat=?1 AND message=?2",
                params![chat, id],
            )?;
            archive::remove_turn(&tx, chat, &id)?;
        }
        Operation::Fork {
            target, ids, keys, ..
        } => {
            if !valid_chat(&target)
                || target == chat
                || ids
                    .as_ref()
                    .is_some_and(|ids| ids.iter().any(|id| !valid_chat(id)))
            {
                return Err(INVALID);
            }
            // Only initialize a new branch. Repeated notifications never
            // overwrite changes made in the target chat.
            branch::stage(&tx, chat, &target, ids.as_deref(), keys.as_deref())?;
            let copied = tx.execute(
                "INSERT OR IGNORE INTO chats SELECT ?2,settings FROM chats WHERE chat=?1",
                params![chat, target],
            )?;
            if copied == 1 {
                // Preserve the ordered role and fingerprint of every visible
                // turn, including those without a snapshot. Without a known
                // cutoff the only transferable state is the opening balance.
                let path = match (ids.as_deref(), keys.as_deref()) {
                    (Some(ids), Some(keys)) => Some(branch::path(ids, keys).ok_or(INVALID)?),
                    _ => None,
                };
                let selected = path
                    .as_ref()
                    .map(|path| path.iter().copied().collect::<BTreeMap<_, _>>());
                tx.execute(
                    "INSERT INTO scenes SELECT ?2,CASE WHEN message='_inventory_initial'
                     THEN message ELSE 'fork_'||message END,fingerprint,state FROM scenes
                     WHERE chat=?1 AND substr(message,1,5) != 'fork_'
                     AND (message='_inventory_initial' OR
                         (?4 IS NULL AND message IN (SELECT value FROM json_each(?3))) OR
                         (message, fingerprint) IN (SELECT key, substr(value,2) FROM json_each(?4)))",
                    params![chat, target, json!(ids), json!(selected)],
                )?;
                if let Some(path) = path {
                    tx.execute(
                        "INSERT INTO tracker_forks SELECT ?1,?2 WHERE EXISTS
                         (SELECT 1 FROM scenes WHERE chat=?1 AND message GLOB 'fork_*')",
                        params![target, json!(path)],
                    )?;
                }
            }
        }
    }
    tx.commit()?;
    Ok(result)
}

#[tauri::command]
pub async fn scene_trackers(
    webview: Webview,
    lens: Profile,
    chat: String,
    op: Operation,
) -> Result<Value, String> {
    // Deletion and fork notifications may arrive after navigation. Only the
    // confirmed event observer can send these two write-only operations.
    let allowed = match &op {
        Operation::MemoryDelete { observer, .. }
        | Operation::Remove { observer, .. }
        | Operation::Fork { observer, .. }
        | Operation::MemoryBranch { observer, .. } => {
            attachments::verified_observer(&webview, observer)
        }
        _ => attachments::current_chat(&webview).is_some_and(|active| active.id == chat),
    };
    if !allowed || !valid_chat(&chat) {
        return Err("Invalid chat for scene tracking.".into());
    }
    let catalog = lens.media.catalog();
    let epoch = catalog.epoch();
    let _guard = lens.storage.read().await;
    if _guard.contains(&chat)
        || _guard.contains("*")
        || !catalog.story_valid_at(&chat, epoch)
        || matches!(&op, Operation::Fork {target, ..} if _guard.contains(target) || !catalog.story_valid_at(target,epoch))
    {
        return Err("Finish the pending cleanup in Storage first.".into());
    }
    with_db(
        &lens,
        matches!(
            op,
            Operation::Configure { .. }
                | Operation::MemorySave { .. }
                | Operation::Save {
                    initial: Some(_),
                    ..
                }
        ),
        move |db| apply(db, &chat, op),
    )
    .await
}

fn remove_chats(db: &mut Connection, ids: &[String]) -> Result<Value, TrackerError> {
    // A journal can exist without tracker settings. Delete both together.
    let tx = db.transaction()?;
    let ids = json!(ids);
    tx.execute(
        "DELETE FROM chats WHERE chat IN (SELECT value FROM json_each(?1))",
        [&ids],
    )?;
    tx.execute(
        "DELETE FROM chat_memory WHERE chat IN (SELECT value FROM json_each(?1))",
        [&ids],
    )?;
    tx.commit()?;
    Ok(Value::Null)
}

pub async fn delete_chats(lens: &Profile, ids: Vec<String>) -> Result<(), String> {
    with_db(lens, false, move |db| remove_chats(db, &ids))
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        schema(&db).unwrap();
        let settings =
            json!({"enabled":true, "display":"hidden", "fields":[{"id":"time"},{"id":"place"}]});
        apply(&mut db, "source", Operation::Configure { settings }).unwrap();
        db
    }

    fn send(db: &mut Connection, chat: &str, data: Value) -> Result<Value, TrackerError> {
        apply(db, chat, serde_json::from_value(data).unwrap())
    }

    fn load(db: &mut Connection, chat: &str) -> Value {
        apply(db, chat, Operation::Load).unwrap()
    }

    #[test]
    fn web_sources_are_reply_metadata_even_when_scene_tracking_is_off() {
        let mut db = setup();
        let web = json!({"provider":"keenable","searches":[{"query":"Kyoto","cached":true}],
            "sources":[{"url":"https://example.org/kyoto","title":"Gardens"}],"errors":[]});
        let mut save = json!({"type":"save","initial":{"enabled":false,"display":"bar","fields":[]},
            "entries":[{"id":"22","key":"a".repeat(64),"values":{"web":web}}]});
        send(&mut db, "new_chat", save.clone()).unwrap();
        let result = load(&mut db, "new_chat");
        assert_eq!(result["settings"]["enabled"], false);
        assert_eq!(result["entries"][0]["values"]["web"], web);
        assert_eq!(
            removal::impact(&db, "new_chat", &["22".into()]).unwrap()["snapshots"],
            0
        );
        send(&mut db, "source", save.clone()).unwrap();
        assert_eq!(load(&mut db, "source")["settings"]["enabled"], true);
        for field in [
            json!({"url":"https://localhost/","title":"Local"}),
            json!({"url":"https://example.org/","title":"Site","text":"No page bodies in SQLite"}),
            json!({"url":"https://example.org/?token=hidden","title":"Credentials"}),
        ] {
            save["entries"][0]["values"]["web"]["sources"][0] = field;
            assert!(send(&mut db, "new_chat", save.clone()).is_err());
        }
        assert_eq!(
            load(&mut db, "new_chat")["entries"][0]["values"]["web"],
            web
        );
        let tail = vec![
            json!({"id":"21","key":"b".repeat(64)}),
            json!({"id":"22","key":"a".repeat(64)}),
        ];
        send(
            &mut db,
            "new_chat",
            json!({"type":"memorydelete","observer":"test","rollback":false,
            "revision":0,"ids":["22"],"tail":tail}),
        )
        .unwrap();
        assert_eq!(load(&mut db, "new_chat")["entries"], json!([]));
    }

    fn snapshot(id: &str, key: &str) -> Value {
        json!({"id":id,"key":key.repeat(64),"values":{"time":"08:15","place":"Inn"}})
    }

    fn journal() -> Value {
        json!({
            "prompt":"Keep the dialogue natural.", "through":"6",
            "base":"Ada left port.", "baseThrough":"3",
            "remote":"Ada left port.", "remoteThrough":"3",
            "events":[{
                "id":"event_01", "from":"4", "to":"6", "title":"A promise",
                "text":"Ada promised to return the ring.", "time":"Night", "location":"Inn",
                "participants":["Ada", "Léon"], "tags":["promise"]
            }]
        })
    }

    fn archived_write() -> Value {
        let mut document = journal();
        document["archive"] = json!(true);
        document["recall"] = json!(true);
        document["lookups"] = json!(false);
        document["aliases"] = json!([{"name":"Ada","aliases":["A"]}]);
        let scene = &mut document["events"][0];
        scene["knownBy"] = json!(["Léon"]);
        scene["relations"] = json!([{"from":"Ada","to":"Léon","relation":"friend"}]);
        scene["pending"] = json!(["Return the ring"]);
        json!({"type":"memorysave","revision":0,"document":document,"sources":[{
            "event":"event_01","prior":{"id":"3","key":"e".repeat(64)},
            "rows":[
                {"id":"4","role":"user","speaker":"Ada","text":"Here.","key":"a".repeat(64)},
                {"id":"5","role":"assistant","text":"The ring?","key":"b".repeat(64)},
                {"id":"6","role":"user","text":"I'll return it.","key":"c".repeat(64)}
            ]
        }]})
    }

    fn originals(db: &mut Connection, chat: &str) -> Value {
        send(db, chat, json!({"type":"memorysources","event":"event_01"})).unwrap()
    }

    fn branch_source() -> Value {
        let mut write = archived_write();
        let doc = &mut write["document"];
        doc["map"] = json!({"people":[{"name":"Sam","state":""}],"relations":[],"entries":[{
            "id":"plan","kind":"task","owner":"Sam","text":"Buy water","visibility":"context",
            "knownBy":[],"participants":[],"done":false,"time":"","location":""
        }]});
        let mut next = doc["events"][0].clone();
        next["id"] = json!("event_02");
        next["from"] = json!("7");
        next["to"] = json!("8");
        next["text"] = json!("The ring was returned.");
        next["relations"][0]["relation"] = json!("enemy");
        next["pending"] = json!([]);
        doc["events"].as_array_mut().unwrap().push(next);
        doc["through"] = json!("8");
        doc["remoteThrough"] = json!("8");
        doc["remote"] =
            json!("Ada left port.\n\nAda promised to return the ring.\n\nThe ring was returned.");
        write
    }

    fn branch_keys() -> Vec<String> {
        ["ae", "ua", "ab", "uc", "af"]
            .iter()
            .map(|k| format!("{}{}", &k[..1], k[1..].repeat(64)))
            .collect()
    }

    #[test]
    fn branch_remaps_only_whole_scenes_with_their_evidence_and_recovers_after_restart() {
        let mut db = setup();
        let write = branch_source();
        send(&mut db, "source", write.clone()).unwrap();
        let fork = json!({"type":"fork","target":"branch","observer":"test",
            "ids":["3","4","5","6","7"],"keys":branch_keys()});
        send(&mut db, "source", fork.clone()).unwrap();
        let read = json!({"type":"memoryload"});
        let mut child = send(&mut db, "branch", read.clone()).unwrap();
        assert_eq!(child["branchPending"], true);
        assert_eq!(child["document"]["map"], write["document"]["map"]);
        assert_eq!(child["document"]["events"], json!([]));
        assert!(originals(&mut db, "branch").is_null());
        // A map edit between the confirmation and the target's first load
        // wins over the staged settings without cancelling the remap.
        child["document"]["map"]["entries"][0]["done"] = json!(true);
        send(
            &mut db,
            "branch",
            json!({"type":"memorysave","revision":1,"document":child["document"]}),
        )
        .unwrap();
        let mut keys = branch_keys();
        keys[0] = format!("a{}", "d".repeat(64));
        let finish = |k: Vec<String>| {
            json!({"type":"memorybranch","observer":"test",
            "ids":["13","14","15","16","17"],"keys":k})
        };
        assert_eq!(
            send(&mut db, "branch", finish(keys)).unwrap()["branchPending"],
            true
        );
        send(&mut db, "source", fork.clone()).unwrap();
        let parent = send(&mut db, "source", read.clone()).unwrap();
        assert_eq!(parent["revision"], 1);
        assert_eq!(parent["document"], write["document"]);
        remove_chats(&mut db, &["source".into()]).unwrap();
        schema(&db).unwrap();
        let loaded = send(&mut db, "branch", finish(branch_keys())).unwrap();
        assert_eq!(loaded["matched"], true);
        let matched = send(&mut db, "branch", read.clone()).unwrap();
        let doc = &matched["document"];
        assert_eq!(matched["branchSummary"], write["document"]["remote"]);
        assert_eq!(matched["branch"], true);
        assert!(matched.get("branchPending").is_none());
        assert_eq!(doc["events"].as_array().unwrap().len(), 1);
        assert_eq!(doc["baseThrough"], "13");
        assert_eq!(doc["through"], "16");
        assert_eq!(doc["events"][0]["from"], "14");
        assert_eq!(doc["events"][0]["to"], "16");
        assert_eq!(doc["events"][0]["pending"], json!(["Return the ring"]));
        assert_eq!(doc["events"][0]["relations"][0]["relation"], "friend");
        assert!(!doc.to_string().contains("The ring was returned."));
        assert_eq!(doc["map"]["entries"][0]["done"], true);
        let archive = originals(&mut db, "branch");
        assert_eq!(archive["prior"]["id"], "13");
        assert_eq!(archive["rows"][1]["id"], "15");
        assert_eq!(archive["rows"][1]["text"], "The ring?");
        send(
            &mut db,
            "branch",
            json!({"type":"memorysave","revision":3,"document":doc,"acknowledgeBranch":true}),
        )
        .unwrap();
        assert!(send(&mut db, "branch", read)
            .unwrap()
            .get("branch")
            .is_none());
        assert_eq!(originals(&mut db, "branch"), archive);
    }

    #[test]
    fn branch_discard_is_local_revision_checked_and_keeps_the_map() {
        let mut db = setup();
        let write = branch_source();
        send(&mut db, "source", write.clone()).unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"branch","observer":"test",
            "ids":["3","4","5","6","7"],"keys":branch_keys()}),
        )
        .unwrap();
        let read = json!({"type":"memoryload"});
        let mut child = send(&mut db, "branch", read.clone()).unwrap();
        child["document"]["map"]["entries"][0]["done"] = json!(true);
        send(
            &mut db,
            "branch",
            json!({"type":"memorysave","revision":1,"document":child["document"]}),
        )
        .unwrap();
        let discard = |revision| json!({"type":"memorydropbranch","revision":revision});
        assert!(send(&mut db, "branch", discard(1)).is_err());
        assert_eq!(
            send(&mut db, "branch", read.clone()).unwrap()["branchPending"],
            true
        );
        assert_eq!(send(&mut db, "branch", discard(2)).unwrap()["revision"], 3);
        assert!(send(&mut db, "branch", discard(3)).is_err());
        let retry = send(
            &mut db,
            "branch",
            json!({"type":"memorybranch","observer":"test",
            "ids":["13","14","15","16","17"], "keys":branch_keys()}),
        )
        .unwrap();
        assert_eq!(retry["branchPending"], false);
        assert_eq!(retry["branchDiscarded"], true);
        let after = send(&mut db, "branch", read.clone()).unwrap();
        assert_eq!(after["branchDiscarded"], true);
        assert_eq!(after["branchSummary"], write["document"]["remote"]);
        assert_eq!(after["document"], child["document"]);
        send(
            &mut db,
            "branch",
            json!({"type":"fork","target":"nested","observer":"test",
                "ids":["13","14","15","16","17"], "keys":branch_keys()}),
        )
        .unwrap();
        let nested = send(&mut db, "nested", read.clone()).unwrap();
        assert_eq!(nested["branchSummary"], write["document"]["remote"]);
        assert_eq!(nested["document"], child["document"]);
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM branch_sources", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            send(&mut db, "source", read).unwrap()["document"],
            write["document"]
        );
    }

    #[test]
    fn branch_before_first_scene_can_mask_native_future_even_with_recall_off() {
        let mut db = setup();
        let mut write = branch_source();
        write["document"]["recall"] = json!(false);
        send(&mut db, "source", write.clone()).unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"early","observer":"test",
            "ids":["1"],"keys":[format!("u{}", "a".repeat(64))]}),
        )
        .unwrap();
        let child = send(&mut db, "early", json!({"type":"memoryrecall"})).unwrap();
        assert_eq!(child["branchSummary"], write["document"]["remote"]);
        assert_eq!(child["document"]["events"], json!([]));
        assert_eq!(child["document"]["base"], "");
        assert_eq!(child["document"]["mapOnly"], true);
        assert!(originals(&mut db, "early").is_null());
        remove_chats(&mut db, &["early".into()]).unwrap();
        assert!(send(&mut db, "early", json!({"type":"memoryrecall"}))
            .unwrap()
            .is_null());
    }

    #[test]
    fn branch_preserves_an_existing_child_and_rejects_duplicate_sequences() {
        let mut db = setup();
        let write = branch_source();
        send(&mut db, "source", write).unwrap();
        send(
            &mut db,
            "existing",
            json!({"type":"memorysave","revision":0,"document":journal()}),
        )
        .unwrap();
        let fork = |target: &str| {
            json!({"type":"fork","observer":"test","target":target,
            "ids":["3","4","5","6","7"],"keys":branch_keys()})
        };
        send(&mut db, "source", fork("existing")).unwrap();
        assert_eq!(
            send(&mut db, "existing", json!({"type":"memoryload"})).unwrap()["document"],
            journal()
        );
        send(&mut db, "source", fork("child")).unwrap();
        let keys = [branch_keys(), branch_keys()].concat();
        let ids: Vec<_> = (13..23).map(|id| id.to_string()).collect();
        let ambiguous = send(
            &mut db,
            "child",
            json!({"type":"memorybranch","observer":"test","ids":ids,"keys":keys}),
        )
        .unwrap();
        assert_eq!(ambiguous["branchPending"], true);
        remove_chats(&mut db, &["child".into()]).unwrap();
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM branch_sources", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn a_map_before_first_summary_is_local_revisioned_and_validated() {
        let mut db = setup();
        let mut doc = json!({
            "mapOnly":true,"base":"","prompt":"","remote":"","baseThrough":null,"through":null,
            "remoteThrough":null,"events":[],"map":{
                "people":[{"name":"Sam","state":"Away"}],
                "relations":[{"from":"Sam","to":"Alex","relation":"trusts"}]
            }
        });
        let save = |revision, document: &Value| json!({"type":"memorysave","revision":revision,"document":document});
        send(&mut db, "source", save(0, &doc)).unwrap();
        assert!(send(&mut db, "source", json!({"type":"memoryrecall"}))
            .unwrap()
            .is_null());
        assert!(
            send(&mut db, "other", json!({"type":"memoryload"})).unwrap()["document"].is_null()
        );
        doc["recall"] = json!(true);
        assert!(send(&mut db, "source", save(0, &doc)).is_err());
        send(&mut db, "source", save(1, &doc)).unwrap();
        for field in ["state", "relation", "mapOnly", "unknown"] {
            let mut bad = doc.clone();
            match field {
                "state" => bad["map"]["people"][0]["state"] = json!("a".repeat(513)),
                "relation" => bad["map"]["relations"][0]["to"] = json!("SAM"),
                "mapOnly" => bad["base"] = json!("Local only"),
                _ => bad["map"]["other"] = json!(true),
            }
            assert!(send(&mut db, "source", save(2, &bad)).is_err());
        }
        assert_eq!(
            send(&mut db, "source", json!({"type":"memoryrecall"})).unwrap()["document"],
            doc
        );
        remove_chats(&mut db, &["source".into()]).unwrap();
        assert!(
            send(&mut db, "source", json!({"type":"memoryload"})).unwrap()["document"].is_null()
        );
    }

    #[test]
    fn memory_recall_is_opt_in_and_never_returns_source_bodies() {
        let mut db = setup();
        let recall = json!({"type":"memoryrecall"});
        assert!(send(&mut db, "source", recall.clone()).unwrap().is_null());
        send(
            &mut db,
            "source",
            json!({"type":"memorysave","revision":0,"document":journal()}),
        )
        .unwrap();
        assert!(send(&mut db, "source", recall.clone()).unwrap().is_null());
        let mut write = archived_write();
        write["revision"] = json!(1);
        send(&mut db, "source", write.clone()).unwrap();
        assert_eq!(
            send(&mut db, "source", recall.clone()).unwrap(),
            json!({"revision":2,"document":write["document"],"archived":["event_01"]})
        );
        write["revision"] = json!(2);
        write["document"]["recall"] = json!(false);
        send(&mut db, "source", write).unwrap();
        assert!(send(&mut db, "source", recall).unwrap().is_null());
        assert!(originals(&mut db, "source").is_object());
    }

    #[test]
    fn memory_sources_survive_confirmation_and_prose_edits_until_replaced() {
        let mut db = setup();
        let mut write = archived_write();
        send(&mut db, "source", write.clone()).unwrap();
        let data = &write["sources"][0];
        let original = json!({"rows":data["rows"],"prior":data["prior"]});
        assert_eq!(originals(&mut db, "source"), original);
        assert_eq!(
            apply(&mut db, "source", Operation::MemoryLoad).unwrap(),
            json!({"revision":1,"document":write["document"],"archived":["event_01"]})
        );
        let mut edit = write["document"].clone();
        edit["events"][0]["text"] = json!("Ada promised to return it.");
        edit["events"][0]["pending"] = json!([]);
        edit["events"][0]["relations"][0]["relation"] = json!("");
        for revision in [1, 2] {
            send(
                &mut db,
                "source",
                json!({
                    "type":"memorysave","revision":revision,"document":edit
                }),
            )
            .unwrap();
        }
        assert_eq!(originals(&mut db, "source"), original);
        assert_eq!(
            apply(&mut db, "source", Operation::MemoryLoad).unwrap()["document"],
            edit
        );
        write["sources"][0]["rows"][1]["text"] = json!("What ring?");
        write["sources"][0]["rows"][1]["key"] = json!("d".repeat(64));
        write["revision"] = json!(2);
        assert!(send(&mut db, "source", write.clone()).is_err());
        assert_eq!(originals(&mut db, "source"), original);
        write["revision"] = json!(3);
        send(&mut db, "source", write).unwrap();
        assert_eq!(
            originals(&mut db, "source")["rows"][1]["text"],
            "What ring?"
        );
        assert_eq!(archive::ids(&db, "source").unwrap(), ["event_01"]);
    }

    #[test]
    fn memory_sources_are_isolated_and_cleaned_up_with_their_scene() {
        let mut db = setup();
        let write = archived_write();
        send(&mut db, "source", write.clone()).unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"branch","observer":"test"}),
        )
        .unwrap();
        assert!(originals(&mut db, "branch").is_null());
        assert!(originals(&mut db, "other").is_null());
        for case in ["opt_out", "removed", "bounds", "import"] {
            send(&mut db, case, write.clone()).unwrap();
            let mut document = write["document"].clone();
            match case {
                "opt_out" => document["archive"] = json!(false),
                "removed" => document["events"] = json!([]),
                "bounds" => document["events"][0]["from"] = json!("5"),
                _ => document = journal(),
            }
            send(
                &mut db,
                case,
                json!({"type":"memorysave","revision":1,"document":document}),
            )
            .unwrap();
            assert!(originals(&mut db, case).is_null());
        }
        assert!(originals(&mut db, "source").is_object());
        remove_chats(&mut db, &["source".into()]).unwrap();
        assert!(originals(&mut db, "source").is_null());
    }

    #[test]
    fn archive_ranges_must_be_disjoint_and_can_be_read_individually() {
        let mut db = setup();
        let mut write = archived_write();
        let mut scene = write["document"]["events"][0].clone();
        scene["id"] = json!("event_02");
        scene["from"] = json!("6");
        scene["to"] = json!("6");
        write["document"]["events"]
            .as_array_mut()
            .unwrap()
            .push(scene);
        write["sources"][0]["prior"] = json!({"id":"_inventory_initial","key":"0".repeat(64)});
        let turn = write["sources"][0]["rows"][2].clone();
        write["sources"]
            .as_array_mut()
            .unwrap()
            .push(json!({"event":"event_02","rows":[turn]}));
        assert!(send(&mut db, "source", write.clone()).is_err());
        write["document"]["events"][1]["from"] = json!("10");
        write["document"]["events"][1]["to"] = json!("10");
        write["document"]["through"] = json!("10");
        write["sources"][1]["rows"][0]["id"] = json!("10");
        send(&mut db, "source", write.clone()).unwrap();
        assert_eq!(
            archive::ids(&db, "source").unwrap(),
            ["event_01", "event_02"]
        );
        send(
            &mut db,
            "source",
            json!({"type":"remove","id":"5","observer":"test"}),
        )
        .unwrap();
        assert!(originals(&mut db, "source").is_null());
        assert_eq!(
            archive::read(&db, "source", "event_02").unwrap(),
            json!({"rows":write["sources"][1]["rows"]})
        );
    }

    #[test]
    fn rollback_recomputes_only_confirmed_sources_and_preserves_manual_tasks() {
        let mut db = setup();
        let write = branch_source();
        send(&mut db, "source", write.clone()).unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[snapshot("6","a"),snapshot("7","b")]}),
        )
        .unwrap();
        let plan = send(
            &mut db,
            "source",
            json!({"type":"memoryimpact","ids":["5","6","7","8"]}),
        )
        .unwrap();
        assert_eq!(plan["affected"], json!(["event_01", "event_02"]));
        assert_eq!(plan["snapshots"], 2);
        // Only the second half succeeded on the server.
        let result=send(&mut db,"source",json!({"type":"memorydelete","observer":"x","revision":plan["revision"],"ids":["7","8"],"rollback":true})).unwrap();
        assert_eq!(result["rolledBack"], true);
        let saved = send(&mut db, "source", json!({"type":"memoryrecall"})).unwrap();
        let doc = &saved["document"];
        assert_eq!(doc["events"], json!([write["document"]["events"][0]]));
        assert_eq!(doc["through"], "6");
        assert_eq!(doc["map"], write["document"]["map"]);
        assert_eq!(doc["remote"], write["document"]["remote"]);
        assert_eq!(doc["rollbackPending"], true);
        assert!(originals(&mut db, "source").is_object());
        assert_eq!(
            load(&mut db, "source")["entries"].as_array().unwrap().len(),
            1
        );
        send(
            &mut db,
            "source",
            json!({"type":"memorydelete","observer":"x","revision":2,"ids":["5"],"rollback":true}),
        )
        .unwrap();
        let saved = send(&mut db, "source", json!({"type":"memoryload"})).unwrap();
        assert_eq!(saved["document"]["through"], "3");
        assert_eq!(saved["document"]["events"], json!([]));
        assert!(originals(&mut db, "source").is_null());
    }

    #[test]
    fn keep_detaches_recap_and_carries_only_selected_snapshot() {
        let mut db = setup();
        let mut write = branch_source();
        // Omitted alternative ID 5 lies inside an archived range.
        write["sources"][0]["rows"]
            .as_array_mut()
            .unwrap()
            .remove(1);
        send(&mut db, "source", write.clone()).unwrap();
        let plan = send(
            &mut db,
            "source",
            json!({"type":"memoryimpact","ids":["5"]}),
        )
        .unwrap();
        assert_eq!(plan["affected"], json!([]));
        let mut selected = snapshot("8", "b");
        selected["values"] = json!({"time":"Noon"});
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[snapshot("3","a"),selected,snapshot("8","c")]}),
        )
        .unwrap();
        let tail = json!([{"id":"3","key":"a".repeat(64)},{"id":"8","key":"b".repeat(64)}]);
        send(&mut db,"source",json!({"type":"memorydelete","observer":"x","revision":1,"ids":["4","6","7","8"],"rollback":false,"tail":tail})).unwrap();
        let saved = send(&mut db, "source", json!({"type":"memoryload"})).unwrap();
        assert_eq!(saved["document"]["events"][0]["detached"], true);
        assert_eq!(
            saved["document"]["events"][1]["relations"],
            write["document"]["events"][1]["relations"]
        );
        assert_eq!(saved["document"]["remote"], write["document"]["remote"]);
        assert!(originals(&mut db, "source").is_null());
        let current = load(&mut db, "source");
        assert_eq!(current["entries"].as_array().unwrap().len(), 1);
        assert_eq!(
            current["entries"][0]["values"],
            json!({"time":"Noon","place":"Inn"})
        );
    }

    #[test]
    fn concurrent_journal_changes_prevent_rollback_but_invalidate_quotes() {
        let mut db = setup();
        let write = archived_write();
        send(&mut db, "source", write.clone()).unwrap();
        let result = send(
            &mut db,
            "source",
            json!({"type":"memorydelete","observer":"x","ids":["5"],"revision":0,"rollback":true}),
        )
        .unwrap();
        assert_eq!(result["conflict"], true);
        assert_eq!(result["rolledBack"], false);
        assert!(originals(&mut db, "source").is_null());
        let doc = send(&mut db, "source", json!({"type":"memoryload"})).unwrap();
        assert_eq!(
            doc["document"]["events"][0]["text"],
            write["document"]["events"][0]["text"]
        );
    }

    #[test]
    fn confirmed_message_deletion_invalidates_only_matching_archives() {
        let mut db = setup();
        let mut write = archived_write();
        send(&mut db, "source", write.clone()).unwrap();
        write["sources"][0]["rows"]
            .as_array_mut()
            .unwrap()
            .remove(1);
        send(&mut db, "other", write.clone()).unwrap();
        let remove = |id| json!({"type":"remove","id":id,"observer":"test"});
        send(&mut db, "source", remove("3")).unwrap();
        let unlinked = originals(&mut db, "source");
        assert!(unlinked.get("prior").is_none());
        assert_eq!(unlinked["rows"].as_array().unwrap().len(), 3);
        send(&mut db, "source", remove("5")).unwrap();
        send(&mut db, "other", remove("5")).unwrap();
        assert!(originals(&mut db, "source").is_null());
        assert_eq!(
            apply(&mut db, "source", Operation::MemoryLoad).unwrap(),
            json!({"revision":3,"document":write["document"]})
        );
        assert_eq!(originals(&mut db, "other")["prior"]["id"], "3");
        assert_eq!(
            apply(&mut db, "other", Operation::MemoryLoad).unwrap()["revision"],
            1
        );
    }

    #[test]
    fn invalid_memory_extensions_roll_back_the_whole_transaction() {
        let mut db = setup();
        let write = archived_write();
        for (path, bad) in [
            ("/document/recall", json!(1)),
            ("/document/archive", json!(false)),
            ("/document/aliases/0/aliases", json!(vec!["A"; 65])),
            ("/document/events/0/pending", json!(["x".repeat(257)])),
            ("/document/events/0/knownBy", json!(["x".repeat(129)])),
            ("/document/events/0/relations/0/relation", json!(true)),
            ("/sources/0/event", json!("other")),
            ("/sources/0/prior/id", json!("4")),
            ("/sources/0/rows", json!([])),
            ("/sources/0/rows/0/id", json!("1")),
            ("/sources/0/rows/1/id", json!("4")),
            ("/sources/0/rows/2/id", json!("7")),
            ("/sources/0/rows/0/role", json!("system")),
            ("/sources/0/rows/0/key", json!("x".repeat(64))),
            ("/sources/0/rows/0/speaker", json!(null)),
        ] {
            let mut invalid = write.clone();
            *invalid.pointer_mut(path).unwrap() = bad;
            assert!(send(&mut db, "source", invalid).is_err(), "{path}");
        }
        let mut extra = write.clone();
        extra["sources"][0]["rows"][1]["chat"] = json!("other");
        assert!(send(&mut db, "source", extra).is_err());
        let mut bad_batch = write.clone();
        let mut scene = write["document"]["events"][0].clone();
        scene["id"] = json!("event_02");
        scene["from"] = json!("7");
        scene["to"] = json!("9");
        bad_batch["document"]["events"]
            .as_array_mut()
            .unwrap()
            .push(scene);
        bad_batch["sources"]
            .as_array_mut()
            .unwrap()
            .push(write["sources"][0].clone());
        assert!(send(&mut db, "source", bad_batch).is_err());
        assert!(originals(&mut db, "source").is_null());
        assert_eq!(
            apply(&mut db, "source", Operation::MemoryLoad).unwrap(),
            json!({"revision":0,"document":null})
        );
    }

    #[test]
    fn memory_is_chat_local_and_survives_tracker_changes() {
        let mut db = setup();
        let read = json!({"type":"memoryload"});
        let empty = json!({"revision":0,"document":null});
        let write = json!({"type":"memorysave","revision":0,"document":journal()});
        assert_eq!(send(&mut db, "other", read.clone()).unwrap(), empty);
        for chat in ["other", "source"] {
            assert_eq!(
                send(&mut db, chat, write.clone()).unwrap(),
                json!({"revision":1})
            );
        }
        assert!(load(&mut db, "other")["settings"].is_null());
        send(
            &mut db,
            "source",
            json!({"type":"configure","settings":{
                "enabled":false,"display":"hidden","fields":[]
            }}),
        )
        .unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"branch","observer":"test"}),
        )
        .unwrap();
        assert_eq!(send(&mut db, "branch", read.clone()).unwrap(), empty);
        remove_chats(&mut db, &["other".into()]).unwrap();
        assert_eq!(send(&mut db, "other", read.clone()).unwrap(), empty);
        assert_eq!(
            send(&mut db, "source", read).unwrap(),
            json!({"revision":1,"document":journal()})
        );
    }

    #[test]
    fn memory_preserves_saved_revision_on_invalid_or_stale_writes() {
        let mut db = setup();
        let write = |revision, document: Value| json!({"type":"memorysave","revision":revision,"document":document});
        send(&mut db, "source", write(0, journal())).unwrap();
        let mut edited = journal();
        edited["events"][0]["text"] = json!("Ada quietly slipped the ring into her pocket.");
        assert_eq!(
            send(&mut db, "source", write(1, edited.clone())).unwrap(),
            json!({"revision":2})
        );
        for stale in [0, 1] {
            assert!(send(&mut db, "source", write(stale, journal()))
                .unwrap_err()
                .0
                .contains("another tab"));
        }
        for (pointer, bad_value) in [
            ("/through", json!(23)),
            ("/events/0/to", json!("../other")),
            ("/events/0/text", json!(" ")),
            ("/events/0/title", json!("x".repeat(257))),
            ("/events/0/tags", json!([{}])),
            (
                "/events",
                json!([journal()["events"][0], journal()["events"][0]]),
            ),
        ] {
            let mut bad = journal();
            *bad.pointer_mut(pointer).unwrap() = bad_value;
            assert!(send(&mut db, "source", write(2, bad)).is_err());
        }
        assert_eq!(
            apply(&mut db, "source", Operation::MemoryLoad).unwrap(),
            json!({"revision":2,"document":edited})
        );
        remove_chats(&mut db, &["source".into()]).unwrap();
        assert!(send(&mut db, "source", write(2, journal())).is_err());
    }

    #[test]
    fn story_changes_follow_saved_variants_and_survive_disabled_tracking() {
        let mut db = setup();
        let mut settings = json!({"enabled":true,"display":"bar","fields":[],"story":true});
        for invalid in [
            json!({"enabled":true,"display":"bar","fields":[],"story":"yes"}),
            json!({"enabled":true,"display":"bar","fields":[{"id":"story"}]}),
        ] {
            assert!(apply(
                &mut db,
                "source",
                Operation::Configure { settings: invalid }
            )
            .is_err());
        }
        apply(
            &mut db,
            "source",
            Operation::Configure {
                settings: settings.clone(),
            },
        )
        .unwrap();
        let id = "auto-1bb59c54-1003-485f-9bea-b1d127653512";
        let scene = |message: &str, key: &str, done: bool| {
            json!({
                "id":message,"key":key.repeat(64),"values":{"story":{
                    "tasks":[{"id":id,"owner":"Sam","text":"Return the key"}],
                    "completed":if done { vec![id] } else { vec![] },
                    "relations":[{"from":"Sam","to":"Ada","relation":if done {"friend"} else {"distrusts"}}]
                }}
            })
        };
        let before = scene("1", "a", false);
        let chosen = scene("2", "b", true);
        let other = scene("2", "c", false);
        let save = json!({"type":"save","entries":[before,chosen,other]});
        send(&mut db, "source", save.clone()).unwrap();
        let count = db.total_changes();
        send(&mut db, "source", save).unwrap();
        assert_eq!(db.total_changes(), count);
        settings["story"] = json!(false);
        apply(&mut db, "source", Operation::Configure { settings }).unwrap();
        let mut bad = chosen.clone();
        bad["values"]["story"]["completed"] = json!(["../invalid"]);
        assert!(send(
            &mut db,
            "source",
            json!({"type":"save","entries":[scene("1","a",true),bad]})
        )
        .is_err());
        assert_eq!(
            load(&mut db, "source")["entries"],
            json!([before, chosen, other])
        );

        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"alternate","ids":["1","2"],"observer":"test",
                "keys":[format!("a{}", "a".repeat(64)),format!("a{}", "c".repeat(64))]}),
        )
        .unwrap();
        assert_eq!(
            load(&mut db, "alternate")["entries"],
            json!([scene("fork_1", "a", false), scene("fork_2", "c", false)])
        );

        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"branch","ids":["1"],"observer":"test"}),
        )
        .unwrap();
        let mut forked = scene("10", "a", false);
        forked["from"] = json!("fork_1");
        send(&mut db, "branch", json!({"type":"save","entries":[forked]})).unwrap();
        assert_eq!(
            load(&mut db, "branch")["entries"],
            json!([scene("10", "a", false)])
        );

        let mut delete = json!({"type":"memorydelete","observer":"x","revision":0,"ids":["2"],
            "tail":[{"id":"1","key":before["key"]},{"id":"2","key":chosen["key"]}],"rollback":false});
        send(&mut db, "source", delete.clone()).unwrap();
        assert_eq!(
            load(&mut db, "source")["entries"],
            json!([scene("1", "a", true)])
        );
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[before,chosen]}),
        )
        .unwrap();
        delete["rollback"] = json!(true);
        send(&mut db, "source", delete).unwrap();
        assert_eq!(load(&mut db, "source")["entries"], json!([before]));
        assert_eq!(
            load(&mut db, "branch")["entries"],
            json!([scene("10", "a", false)])
        );
    }

    #[test]
    fn inventory_reads_are_scoped_and_shared_stock_survives_a_fork() {
        let mut db = setup();
        let settings = json!({"enabled":true, "display":"hidden",
            "fields":[{"id":"inventory"},{"id":"participants"}]});
        send(
            &mut db,
            "source",
            json!({"type":"configure","settings":settings}),
        )
        .unwrap();
        let items = json!([{"id":"i_coins","quantity":11,"category":"currency",
            "owner":"user","name":"Gold","tags":["coin"]}]);
        let values = json!({"participants":["A","B"],"inventory":{
            "items":items, "lookups":["currency"], "show":[], "prepare":[], "error":""}});
        let key = "a".repeat(64);
        let entry = json!({"id":"1","key":key,"values":values});
        let mut other = entry.clone();
        other["id"] = json!("2");
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[entry,other]}),
        )
        .unwrap();
        let read = json!({"type":"inventory","id":"1","key":key});
        assert_eq!(send(&mut db, "source", read.clone()).unwrap(), items);
        assert_eq!(
            send(&mut db, "unrelated", read.clone()).unwrap(),
            Value::Null
        );
        let result = load(&mut db, "source");
        assert_eq!(
            result["entries"][0]["values"]["participants"],
            values["participants"]
        );
        assert_eq!(result["stocks"].as_object().unwrap().len(), 1);
        let stock = &result["entries"][0]["values"]["inventory"]["items"];
        assert_eq!(result["stocks"][stock.to_string()], items);
        // A webview cannot attach a stock ID or submit negative quantities.
        let mut invalid = entry.clone();
        invalid["values"]["inventory"]["items"] = stock.clone();
        assert!(send(
            &mut db,
            "source",
            json!({"type":"save","entries":[invalid]})
        )
        .is_err());
        invalid = entry.clone();
        invalid["values"]["inventory"]["items"][0]["quantity"] = json!(-1);
        assert!(send(
            &mut db,
            "source",
            json!({"type":"save","entries":[invalid]})
        )
        .is_err());
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"branch","ids":["1"],"observer":"test"}),
        )
        .unwrap();
        let mut changed = entry;
        changed["values"]["inventory"]["items"] = json!([]);
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[changed]}),
        )
        .unwrap();
        assert_eq!(send(&mut db, "source", read).unwrap(), json!([]));
        remove_chats(&mut db, &["source".into()]).unwrap();
        let branch = json!({"type":"inventory","id":"fork_1","key":key});
        assert_eq!(send(&mut db, "branch", branch).unwrap(), items);
        remove_chats(&mut db, &["branch".into()]).unwrap();
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM stocks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn revisions_are_isolated_and_invalid_batches_roll_back() {
        let mut db = setup();
        let mut a = snapshot("1", "a");
        let b = snapshot("1", "b");
        send(&mut db, "source", json!({"type":"save","entries":[a,b]})).unwrap();
        assert_eq!(
            load(&mut db, "other"),
            json!({"settings":null,"entries":[]})
        );
        a["values"]["place"] = json!("Gate");
        assert!(send(
            &mut db,
            "source",
            json!({"type":"save","entries":[a,snapshot("2","x")]})
        )
        .is_err());
        assert_eq!(
            load(&mut db, "source")["entries"][0]["values"]["place"],
            "Inn"
        );
        send(&mut db, "source", json!({"type":"save","entries":[a]})).unwrap();
        assert_eq!(load(&mut db, "source")["entries"], json!([a, b]));
        let settings = json!({"enabled":false,"display":"latest","fields":[{"id":"place"}]});
        send(
            &mut db,
            "source",
            json!({"type":"configure","settings":settings}),
        )
        .unwrap();
        assert_eq!(
            load(&mut db, "source")["entries"][0]["values"],
            json!({"place":"Gate"})
        );
        send(
            &mut db,
            "source",
            json!({"type":"remove","id":"1","observer":"test"}),
        )
        .unwrap();
        assert_eq!(load(&mut db, "source")["entries"], json!([]));
    }

    #[test]
    fn tracker_branch_retains_only_verified_templates_and_discards_consumed_paths() {
        let mut db = setup();
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[snapshot("2","a"),snapshot("2","b"),snapshot("3","c")]}),
        )
        .unwrap();
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"unknown","observer":"test"}),
        )
        .unwrap();
        assert_eq!(load(&mut db, "unknown")["entries"], json!([]));
        let user = format!("u{}", "a".repeat(64));
        let assistant = format!("a{}", "a".repeat(64));
        send(
            &mut db,
            "source",
            json!({"type":"fork","target":"child","observer":"test","ids":["1","2"],"keys":[user,assistant]}),
        )
        .unwrap();
        remove_chats(&mut db, &["source".into()]).unwrap();
        let child = load(&mut db, "child");
        assert_eq!(child["forkPath"], json!([["1", user], ["2", assistant]]));
        assert_eq!(child["entries"], json!([snapshot("fork_2", "a")]));
        let mut verified = snapshot("12", "a");
        verified["from"] = json!("fork_2");
        send(
            &mut db,
            "child",
            json!({"type":"save","entries":[verified]}),
        )
        .unwrap();
        let child = load(&mut db, "child");
        assert!(child.get("forkPath").is_none());
        assert_eq!(child["entries"], json!([snapshot("12", "a")]));
    }

    #[test]
    fn branch_remaps_only_shared_turns_and_survives_source_deletion() {
        let mut db = setup();
        send(
            &mut db,
            "source",
            json!({"type":"save","entries":[snapshot("1","a"),snapshot("2","b")]}),
        )
        .unwrap();
        let fork = json!({"type":"fork","target":"branch","ids":["1"],"observer":"test"});
        send(&mut db, "source", fork.clone()).unwrap();
        assert_eq!(
            load(&mut db, "branch")["entries"],
            json!([snapshot("fork_1", "a")])
        );
        let mut entry = snapshot("42", "a");
        entry["from"] = json!("fork_1");
        send(&mut db, "branch", json!({"type":"save","entries":[entry]})).unwrap();
        send(&mut db, "source", fork).unwrap();
        remove_chats(&mut db, &["source".into()]).unwrap();
        assert_eq!(
            load(&mut db, "source"),
            json!({"settings":null,"entries":[]})
        );
        assert_eq!(
            load(&mut db, "branch")["entries"],
            json!([snapshot("42", "a")])
        );
    }
}
