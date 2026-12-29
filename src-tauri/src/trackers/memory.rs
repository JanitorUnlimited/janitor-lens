//! One journal per chat, independent of whether scene tracking is enabled.
//! Its coverage and message IDs belong to one branch only.
use super::{archive, short_string, strings, valid_chat, TrackerError};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;

const INVALID: TrackerError = TrackerError("Invalid memory document.");
const CONFLICT: TrackerError =
    TrackerError("Memory changed in another tab. Reopen Chat Memory before saving.");

// Keep the original required fields and accept only known optional extensions.
fn shape(value: &Value, required: usize, optional: &[&str]) -> bool {
    value.as_object().is_some_and(|obj| {
        obj.len()
            == required
                + optional
                    .iter()
                    .filter(|key| obj.contains_key(**key))
                    .count()
    })
}

fn records(value: &Value, valid: impl Fn(&Value) -> bool) -> bool {
    value
        .as_array()
        .is_some_and(|rows| rows.len() <= 64 && rows.iter().all(valid))
}

fn name(value: &Value) -> bool {
    short_string(value, 128) && value.as_str().is_some_and(|s| !s.trim().is_empty())
}

// Completions and dismissals can refer to an older version of a task or to
// a task derived from a scene. They need no matching manual map entry.
fn task_refs(value: &Value) -> bool {
    let mut ids = HashSet::new();
    value.as_array().is_some_and(|values| {
        values.len() <= 1024
            && values.iter().all(|v| {
                v.as_str()
                    .is_some_and(|id| valid_chat(id) && ids.insert(id))
            })
    })
}

fn relations(value: &Value, limit: usize) -> bool {
    let mut pairs = HashSet::new();
    let key = |v: &Value| v.as_str().unwrap_or_default().trim().to_lowercase();
    value.as_array().is_some_and(|links| {
        links.len() <= limit
            && links.iter().all(|link| {
                let from = key(&link["from"]);
                let to = key(&link["to"]);
                shape(link, 3, &["editId"])
                    && link.get("editId").is_none_or(|id| {
                        id.as_str()
                            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
                    })
                    && name(&link["from"])
                    && name(&link["to"])
                    && from != to
                    && pairs.insert((from, to))
                    && short_string(&link["relation"], 256)
            })
    })
}

fn suggestions(value: &Value) -> bool {
    records(value, |pair| {
        shape(pair, 2, &[]) && name(&pair["name"]) && name(&pair["alias"])
    })
}

fn task_details(value: &Value) -> bool {
    value
        .get("description")
        .is_none_or(|v| short_string(v, 512))
        && value.get("due").is_none_or(|v| short_string(v, 128))
}

fn updates(value: &Value) -> bool {
    let mut ids = HashSet::new();
    value.as_array().is_some_and(|updates| {
        updates.len() <= 1024
            && updates.iter().all(|u| {
                shape(u, 1, &["description", "due"])
                    && u["ref"]
                        .as_str()
                        .is_some_and(|s| valid_chat(s) && ids.insert(s))
                    && (u.get("description").is_some() || u.get("due").is_some())
                    && task_details(u)
            })
    })
}

// Only resolved state crosses the bridge. Keep generated task identities
// distinct from user entries and from the stable IDs of older threads.
pub(super) fn valid_story(value: &Value) -> bool {
    let mut ids = HashSet::new();
    shape(value, 3, &["aliases", "updates"])
        && value.get("updates").is_none_or(updates)
        && value.get("aliases").is_none_or(suggestions)
        && task_refs(&value["completed"])
        && relations(&value["relations"], 256)
        && value["tasks"].as_array().is_some_and(|tasks| {
            tasks.len() <= 256
                && tasks.iter().all(|task| {
                    let Some(id) = task["id"].as_str().and_then(|id| id.strip_prefix("auto-"))
                    else {
                        return false;
                    };
                    shape(task, 3, &[])
                        && uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id)
                        && ids.insert(id)
                        && name(&task["owner"])
                        && short_string(&task["text"], 256)
                        && task["text"].as_str().is_some_and(|s| !s.trim().is_empty())
                })
        })
        && value.to_string().len() <= 1024 * 1024
}

// Manual entries can predate the first chat turn. They do not refer to a
// message range or need an archived source, even when linked to a scene actor.
fn valid_entries(value: &Value) -> bool {
    let Some(entries) = value.as_array() else {
        return false;
    };
    if entries.len() > 512 {
        return false;
    }
    let mut ids = HashSet::new();
    for entry in entries {
        let Some(id) = entry["id"].as_str() else {
            return false;
        };
        let Some(known_by) = entry["knownBy"].as_array() else {
            return false;
        };
        let unassigned =
            entry["kind"] == "task" && id.starts_with("thread-") && entry["owner"] == "";
        if !shape(
            entry,
            10,
            &["deferUntil", "completeAt", "version", "description", "due"],
        ) || !task_details(entry)
            || (entry["kind"] != "task"
                && (entry.get("description").is_some() || entry.get("due").is_some()))
            || entry.get("version").is_some_and(|version| {
                entry["kind"] != "task" || !version.as_str().is_some_and(valid_chat)
            })
            || ["deferUntil", "completeAt"].iter().any(|key| {
                entry.get(key).is_some_and(|v| {
                    entry["kind"] != "task"
                        || !short_string(v, 32)
                        || v.as_str().is_none_or(|s| s.trim().is_empty())
                })
            })
            || !valid_chat(id)
            || !ids.insert(id)
            || !matches!(entry["kind"].as_str(), Some("memory" | "task" | "note"))
            || (!unassigned && !name(&entry["owner"]))
            || !short_string(&entry["text"], 4096)
            || entry["text"].as_str().is_none_or(|s| s.trim().is_empty())
            || !matches!(
                entry["visibility"].as_str(),
                Some("context" | "selected" | "hidden")
            )
            || (entry["visibility"] == "selected") == known_by.is_empty()
            || !records(&entry["knownBy"], name)
            || !records(&entry["participants"], name)
            || !short_string(&entry["time"], 256)
            || !short_string(&entry["location"], 256)
            || !entry["done"].is_boolean()
            || (entry["done"] == true && entry["kind"] != "task")
        {
            return false;
        }
    }
    true
}

// Current manual corrections are independent of historical scene metadata.
// The header can create this map before Janitor's summary has ever been read.
fn valid_map(value: &Value) -> bool {
    let mut names = HashSet::new();
    shape(value, 2, &["entries", "dismissed"])
        && value.get("entries").is_none_or(valid_entries)
        && value.get("dismissed").is_none_or(task_refs)
        && value["people"].as_array().is_some_and(|people| {
            people.len() <= 256
                && people.iter().all(|person| {
                    shape(person, 2, &[])
                        && name(&person["name"])
                        && short_string(&person["state"], 512)
                        && names.insert(
                            person["name"]
                                .as_str()
                                .unwrap_or_default()
                                .trim()
                                .to_lowercase(),
                        )
                })
        })
        && relations(&value["relations"], 1024)
}

fn validate(document: &Value) -> Result<(), TrackerError> {
    let events = document["events"].as_array().ok_or(INVALID)?;
    if !shape(
        document,
        7,
        &[
            "archive",
            "recall",
            "lookups",
            "aliases",
            "map",
            "mapOnly",
            "rollbackPending",
        ],
    ) || document.get("rollbackPending").is_some_and(|v| v != true)
        || document.get("map").is_some_and(|map| !valid_map(map))
        || document.get("mapOnly").is_some_and(|flag| {
            flag != true
                || document.get("map").is_none()
                || !events.is_empty()
                || document["base"] != ""
                || document["remote"] != ""
                || ["through", "baseThrough", "remoteThrough"]
                    .iter()
                    .any(|key| !document[*key].is_null())
        })
        || ["archive", "recall", "lookups"]
            .iter()
            .any(|key| document.get(key).is_some_and(|v| !v.is_boolean()))
        || document.get("aliases").is_some_and(|v| {
            !records(v, |entry| {
                shape(entry, 2, &[])
                    && short_string(&entry["name"], 128)
                    && strings(&entry["aliases"], 64, 128)
            })
        })
        || events.len() > 4096
        || !short_string(&document["prompt"], 16_384)
        || !short_string(&document["base"], 1_048_576)
        || !short_string(&document["remote"], 1_048_576)
    {
        return Err(INVALID);
    }
    for key in ["through", "baseThrough", "remoteThrough"] {
        let id = document.get(key).ok_or(INVALID)?;
        if !id.is_null() && !id.as_str().is_some_and(valid_chat) {
            return Err(INVALID);
        }
    }
    let mut ids = HashSet::new();
    for event in events {
        let id = event["id"].as_str().ok_or(INVALID)?;
        if !shape(
            event,
            9,
            &[
                "relations",
                "pending",
                "knownBy",
                "detached",
                "aliases",
                "taskRefs",
            ],
        ) || event.get("aliases").is_some_and(|v| !suggestions(v))
            || event
                .get("taskRefs")
                .is_some_and(|v| !task_refs(v) || v.as_array().is_none_or(|a| a.len() > 64))
            || event.get("detached").is_some_and(|v| v != true)
            || event.get("relations").is_some_and(|v| {
                !records(v, |link| {
                    shape(link, 3, &[])
                        && short_string(&link["from"], 128)
                        && short_string(&link["to"], 128)
                        && short_string(&link["relation"], 256)
                })
            })
            || event.get("pending").is_some_and(|v| !strings(v, 64, 256))
            || event.get("knownBy").is_some_and(|v| !strings(v, 64, 128))
            || !valid_chat(id)
            || !ids.insert(id)
            || !event["from"].as_str().is_some_and(valid_chat)
            || !event["to"].as_str().is_some_and(valid_chat)
            || !short_string(&event["title"], 256)
            || !short_string(&event["time"], 256)
            || !short_string(&event["location"], 256)
            || !short_string(&event["text"], 32_768)
            || event["text"].as_str().ok_or(INVALID)?.trim().is_empty()
            || !strings(&event["participants"], 64, 128)
            || !strings(&event["tags"], 64, 128)
        {
            return Err(INVALID);
        }
    }
    Ok(())
}

pub(super) fn load(db: &Connection, chat: &str, recall_only: bool) -> Result<Value, TrackerError> {
    // On the chat request path a disabled or legacy journal stays in SQLite.
    let stored = db
        .query_row(
            "SELECT revision, document FROM chat_memory
             WHERE chat=?1 AND (NOT ?2 OR json_type(document,'$.recall')='true' OR json_type(document,'$.rollbackPending')='true')",
            params![chat, recall_only],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Value>(1)?)),
        )
        .optional()?;
    let Some((revision, document)) = stored else {
        if recall_only {
            return Ok(Value::Null);
        }
        return Ok(json!({"revision":0,"document":null}));
    };
    validate(&document)?;
    let archived = archive::ids(db, chat)?;
    let mut result = json!({"revision":revision});
    result["document"] = document;
    if !archived.is_empty() {
        result["archived"] = json!(archived);
    }
    Ok(result)
}

pub(super) fn save(
    db: &Connection,
    chat: &str,
    revision: i64,
    document: &Value,
) -> Result<Value, TrackerError> {
    validate(document)?;
    let data = document.to_string();
    if data.len() > 8 * 1024 * 1024 {
        return Err(TrackerError("The memory journal exceeds 8 MiB."));
    }
    if !(0..(1_i64 << 53) - 1).contains(&revision) {
        return Err(INVALID);
    }
    // Revision zero is create-only. A stale edit after deletion must not
    // resurrect the journal, even if the webview is still on that chat.
    let changed = if revision == 0 {
        db.execute(
            "INSERT INTO chat_memory(chat,revision,document) VALUES(?1,1,?2)
             ON CONFLICT(chat) DO NOTHING",
            params![chat, data],
        )?
    } else {
        db.execute(
            "UPDATE chat_memory SET revision=revision+1,document=?2
             WHERE chat=?1 AND revision=?3",
            params![chat, data, revision],
        )?
    };
    if changed == 0 {
        return Err(CONFLICT);
    }
    Ok(json!({"revision":revision + 1}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry() -> Value {
        json!({
            "id":"before_1", "kind":"memory", "owner":"Wiscus",
            "text":"He gave up his title.", "time":"Five years ago", "location":"",
            "visibility":"selected", "knownBy":["Ada"], "participants":["Wiscus"],
            "done":false
        })
    }

    #[test]
    fn task_corrections_allow_only_stable_references_and_unassigned_threads() {
        let mut task = entry();
        task["id"] = json!("thread-12");
        task["kind"] = json!("task");
        task["version"] = json!("revision_2");
        task["owner"] = json!("");
        let map = json!({"people":[],"relations":[],"entries":[task],"dismissed":["thread-10"]});
        assert!(valid_map(&map));
        for (path, bad) in [
            ("/dismissed", json!(["thread-10", "thread-10"])),
            ("/dismissed", json!([""])),
            ("/entries/0/id", json!("manual")),
            ("/entries/0/version", json!("broken/id")),
            ("/entries/0/owner", json!(" ")),
        ] {
            let mut changed = map.clone();
            *changed.pointer_mut(path).unwrap() = bad;
            assert!(!valid_map(&changed), "{path}");
        }
        let mut note = entry();
        note["version"] = json!("v");
        assert!(!valid_entries(&json!([note])));
    }

    #[test]
    fn story_snapshots_reject_duplicate_and_unbounded_records() {
        let task = json!({"id":"auto-1bb59c54-1003-485f-9bea-b1d127653512","owner":"Sam","text":"Return the key"});
        let link = json!({"from":"Sam","to":"Ada","relation":""});
        let state = json!({"tasks":[task],"relations":[link],"completed":["thread-2","manual_1"]});
        assert!(valid_story(&state));
        for (path, bad) in [
            ("/completed", json!(["x", "x"])),
            ("/completed", json!(["x".repeat(129)])),
            ("/tasks", json!([task, task])),
            ("/tasks/0/id", json!("auto-12")),
            ("/tasks/0/owner", json!(" ")),
            ("/tasks/0/text", json!("a".repeat(257))),
            ("/relations/0/to", json!(" sAm ")),
            ("/relations/0/relation", json!(null)),
            ("/relations", json!([link, link])),
            (
                "/relations",
                json!([{"from":"a","to":"b","relation":"knows","extra":false}]),
            ),
        ] {
            let mut invalid = state.clone();
            *invalid.pointer_mut(path).unwrap() = bad;
            assert!(!valid_story(&invalid), "{path}");
        }
        let refs: Vec<_> = (0..1025).map(|id| id.to_string()).collect();
        assert!(task_refs(&json!(&refs[..1024])));
        assert!(!task_refs(&json!(refs)));
        let many: Vec<_> = (0..257)
            .map(|id| json!({"from":"Sam","to":id.to_string(),"relation":"friend"}))
            .collect();
        assert!(relations(&json!(&many[..256]), 256));
        assert!(!relations(&json!(many), 256));
    }

    #[test]
    fn task_and_relationship_extensions_are_optional_and_bounded() {
        let alias = json!({"name":"Alice", "alias":"Al"});
        let link = json!({"from":"Al","to":"Bob","relation":"partner","editId":uuid::Uuid::new_v4().to_string()});
        let update = json!({"ref":"thread-41","description":"Found a map","due":"Monday"});
        let state = json!({"tasks":[],"completed":[],"relations":[link],"updates":[update],"aliases":[alias]});
        assert!(valid_story(&state));
        for (path, bad) in [
            ("/relations/0/editId", json!("bad")),
            ("/aliases/0/alias", json!("")),
            ("/updates/0/description", json!("a".repeat(513))),
            ("/updates/0/due", json!("d".repeat(129))),
            ("/updates/0/ref", json!("bad/ref")),
            ("/updates", json!([update, update])),
        ] {
            let mut changed = state.clone();
            *changed.pointer_mut(path).unwrap() = bad;
            assert!(!valid_story(&changed), "{path}");
        }
        let mut doc = json!({
            "base":"","baseThrough":null,"through":"5","prompt":"","remote":"","remoteThrough":null,
            "map":{"people":[],"relations":[link]},
            "events":[{"id":"scene","from":"1","to":"5","text":"She agreed.","title":"Promise",
                "time":"","location":"","participants":["Alice"],"tags":[],"aliases":[alias],"taskRefs":["thread-41"]}]
        });
        validate(&doc).unwrap();
        doc["events"][0]["taskRefs"] = json!(["thread-41", "thread-41"]);
        assert!(validate(&doc).is_err());
    }

    #[test]
    fn prehistory_needs_no_message_ids_or_manual_character_profile() {
        let mut doc = json!({
            "mapOnly":true, "base":"", "remote":"", "prompt":"", "events":[],
            "baseThrough":null, "remoteThrough":null, "through":null,
            "map":{"people":[], "relations":[], "entries":[entry()]}
        });
        validate(&doc).unwrap();
        doc["map"]["entries"][0]["kind"] = json!("task");
        doc["map"]["entries"][0]["done"] = json!(true);
        doc["map"]["entries"][0]["knownBy"] = json!([]);
        doc["map"]["entries"][0]["visibility"] = json!("hidden");
        validate(&doc).unwrap();
        doc["map"]["entries"][0]["kind"] = json!("note");
        doc["map"]["entries"][0]["done"] = json!(false);
        doc["map"]["entries"][0]["visibility"] = json!("context");
        validate(&doc).unwrap();
    }

    #[test]
    fn malformed_entries_cannot_drop_restrictions_or_shadow_an_id() {
        for (field, invalid) in [
            ("id", json!("bad/id")),
            ("kind", json!("state")),
            ("owner", json!(" ")),
            ("text", json!("\n")),
            ("text", json!("a".repeat(4097))),
            ("visibility", json!("context")),
            ("visibility", json!("other")),
            ("knownBy", json!([])),
            ("knownBy", json!([" "])),
            ("participants", json!(vec!["Ada"; 65])),
            ("done", json!(true)),
            ("extra", json!(null)),
        ] {
            let mut item = entry();
            item[field] = invalid;
            assert!(!valid_entries(&json!([item])), "{field}");
        }
        assert!(!valid_entries(&json!([entry(), entry()])));
        let entries: Vec<_> = (0..513)
            .map(|n| {
                let mut item = entry();
                item["id"] = json!(n.to_string());
                item
            })
            .collect();
        assert!(valid_entries(&json!(&entries[..512])));
        assert!(!valid_entries(&json!(entries)));
    }
}
