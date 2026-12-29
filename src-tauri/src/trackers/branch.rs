//! A fork copies a point-in-time journal. Janitor can create the new chat
//! before returning any of its message IDs, so materialize mapped history on
//! the first proven match. No child reads the parent after the fork.
use super::{memory, TrackerError, INVALID};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashMap;

pub(super) fn path<'a>(ids: &'a [String], keys: &'a [String]) -> Option<Vec<(&'a str, &'a str)>> {
    if ids.len() != keys.len() || ids.is_empty() || ids.len() > 65_536 {
        return None;
    }
    let mut previous = 0;
    let mut path = Vec::with_capacity(ids.len());
    for (id, key) in ids.iter().zip(keys) {
        let n = id.parse::<u64>().ok()?;
        if n <= previous
            || n >= (1 << 53)
            || n.to_string() != *id
            || key.len() != 65
            || !matches!(key.as_bytes()[0], b'a' | b'u' | b'?')
            || !key.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return None;
        }
        path.push((id.as_str(), key.as_str()));
        previous = n;
    }
    Some(path)
}

fn recap(document: &Value) -> String {
    std::iter::once(&document["base"])
        .chain(
            document["events"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|e| &e["text"]),
        )
        .filter_map(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

pub(super) fn stage(
    db: &Connection,
    source: &str,
    target: &str,
    ids: Option<&[String]>,
    keys: Option<&[String]>,
) -> Result<(), TrackerError> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_memory WHERE chat=?1)",
        [target],
        |r| r.get::<_, bool>(0),
    )? {
        return Ok(());
    }
    let mut parent = load(db, source, false)?;
    let mut doc = parent["document"].take();
    if doc.is_null() {
        return Ok(());
    }
    let acknowledged = doc["through"] == doc["remoteThrough"] && doc["remote"] == recap(&doc);
    // A legacy fork without a known cut may still inherit an authored map,
    // but never promote an unsaved draft to a new chat's approved history.
    if !acknowledged && doc.get("map").is_none() && ids.is_none() {
        return Ok(());
    }
    // A branch made before the first sync can still have the grandparent's
    // native summary. Preserve that exact mask even for a map-only parent.
    let parent_prose = if parent["branchSummary"].is_string() {
        parent["branchSummary"].take()
    } else {
        doc["remote"].take()
    };
    let mut history = json!({"base":"","baseThrough":null,"events":[]});
    let shared = ids.zip(keys).and_then(|(ids, keys)| path(ids, keys));
    if let Some(rows) = shared.as_ref().filter(|_| acknowledged) {
        let positions: HashMap<_, _> = rows
            .iter()
            .enumerate()
            .map(|(i, (id, _))| (*id, i))
            .collect();
        let position = |value: &Value| positions.get(value.as_str()?).copied();
        if position(&doc["baseThrough"]).is_some() {
            history["base"] = doc["base"].take();
            history["baseThrough"] = doc["baseThrough"].take();
        }
        let mut last = position(&history["baseThrough"]);
        for event in doc["events"].as_array().ok_or(INVALID)? {
            if event["detached"] == true {
                continue;
            }
            if let (Some(a), Some(b)) = (position(&event["from"]), position(&event["to"])) {
                if a <= b && last.is_none_or(|i| i < a) {
                    history["events"]
                        .as_array_mut()
                        .ok_or(INVALID)?
                        .push(event.clone());
                    last = Some(b);
                }
            }
        }
    }
    let pending = history["baseThrough"].is_string() || history["events"][0].is_object();
    // Make manual entries usable immediately. No parent IDs enter an active
    // child journal, even while the child is still downloading its history.
    let fields = doc.as_object_mut().ok_or(INVALID)?;
    fields.remove("rollbackPending");
    fields
        .entry("map")
        .or_insert_with(|| json!({"people":[],"relations":[]}));
    doc["mapOnly"] = json!(true);
    doc["base"] = json!("");
    doc["events"] = json!([]);
    doc["remote"] = json!("");
    for field in ["baseThrough", "through", "remoteThrough"] {
        doc[field] = Value::Null;
    }
    memory::save(db, target, 0, &doc)?;
    if !pending && parent_prose == "" {
        return Ok(());
    }
    db.execute(
        "INSERT INTO memory_branches(chat,summary,path,document) VALUES(?1,?2,?3,?4)",
        params![
            target,
            parent_prose.as_str(),
            pending.then(|| json!(shared)),
            pending.then_some(&history)
        ],
    )?;
    if pending && doc["archive"] == true {
        db.execute(
            "INSERT INTO branch_sources(chat,event,prior,turns)
             SELECT ?1,event,prior,turns FROM memory_sources WHERE chat=?2
             AND event IN (SELECT json_extract(value,'$.id') FROM json_each(?3,'$.events'))",
            params![target, source, history],
        )?;
    }
    Ok(())
}

// The source's native recap may still appear verbatim in a fork. Keep the
// exact match candidate separate from all prompt fields for reconciliation.
pub(super) fn load(db: &Connection, chat: &str, recall: bool) -> Result<Value, TrackerError> {
    let branch = db
        .query_row(
            "SELECT summary,path IS NOT NULL,discarded FROM memory_branches WHERE chat=?1",
            [chat],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            },
        )
        .optional()?;
    let mut result = memory::load(db, chat, recall && branch.is_none())?;
    if let Some((summary, pending, discarded)) = branch {
        result["branch"] = json!(true);
        result["branchSummary"] = json!(summary);
        if pending {
            result["branchPending"] = json!(true);
        }
        if discarded {
            result["branchDiscarded"] = json!(true);
        }
    }
    Ok(result)
}

// Drop only an unresolved snapshot. A concurrent match or map edit wins.
// Retain the old native text for exact masking until an explicit save.
pub(super) fn discard(db: &Connection, chat: &str, revision: i64) -> Result<Value, TrackerError> {
    let updated = db.execute(
        "UPDATE memory_branches SET path=NULL, document=NULL, discarded=1
         WHERE chat=?1 AND path IS NOT NULL AND EXISTS (
           SELECT 1 FROM chat_memory WHERE chat=?1 AND revision=?2 AND json_type(document,'$.mapOnly')='true'
         )",
        params![chat,revision],
    )?;
    if updated != 1 {
        return Err(TrackerError(
            "Memory changed. Reopen Chat Memory to review this branch.",
        ));
    }
    db.execute("DELETE FROM branch_sources WHERE chat=?1", [chat])?;
    db.execute(
        "UPDATE chat_memory SET revision=revision+1 WHERE chat=?1",
        [chat],
    )?;
    Ok(json!({"revision":revision+1}))
}

pub(super) fn edited(db: &Connection, chat: &str, acknowledged: bool) -> Result<(), TrackerError> {
    if acknowledged {
        db.execute("DELETE FROM memory_branches WHERE chat=?1", [chat])?;
    } else {
        // Preserve current edits to the map and preferences during staging.
        // Saving a new timeline replaces unconfirmed source history.
        db.execute(
            "UPDATE memory_branches SET path=NULL, document=NULL WHERE chat=?1 AND path IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM chat_memory WHERE chat=?1 AND json_type(document,'$.mapOnly')='true')",
            [chat],
        )?;
        db.execute(
            "DELETE FROM branch_sources WHERE chat=?1 AND (
              NOT EXISTS (SELECT 1 FROM memory_branches WHERE chat=?1 AND path IS NOT NULL)
              OR NOT EXISTS (SELECT 1 FROM chat_memory WHERE chat=?1 AND json_type(document,'$.archive')='true'))",
            [chat],
        )?;
    }
    Ok(())
}

// Compare ordered roles and fingerprints. Repeated lines are safe in a
// unique sequence. Multiple equally plausible alignments stay unresolved.
fn align(source: &[(&str, &str)], target: &[(&str, &str)]) -> Option<usize> {
    if source.is_empty() || target.len() < source.len() {
        return None;
    }
    let mut prefix = vec![0; source.len()];
    let advance = |mut i: usize, key: &str, prefix: &[usize]| {
        while i > 0 && source[i].1 != key {
            i = prefix[i - 1];
        }
        i + usize::from(source[i].1 == key)
    };
    for i in 1..source.len() {
        prefix[i] = advance(prefix[i - 1], source[i].1, &prefix);
    }
    let mut len = 0;
    let mut offset = None;
    for (i, (_, key)) in target.iter().enumerate() {
        len = advance(len, key, &prefix);
        if len == source.len() {
            if offset.is_some() {
                return None;
            }
            offset = Some(i + 1 - len);
            len = prefix[len - 1];
        }
    }
    offset
}

pub(super) fn resolve(
    db: &Connection,
    chat: &str,
    ids: Option<Vec<String>>,
    keys: Option<Vec<String>>,
) -> Result<Value, TrackerError> {
    let state = db
        .query_row(
            "SELECT path IS NOT NULL,discarded FROM memory_branches WHERE chat=?1",
            [chat],
            |r| Ok((r.get::<_, bool>(0)?, r.get::<_, bool>(1)?)),
        )
        .optional()?;
    let Some((pending, discarded)) = state else {
        return Ok(json!({"branch":false,"branchPending":false}));
    };
    if !pending || ids.is_none() {
        return Ok(json!({"branch":true,"branchPending":pending,"branchDiscarded":discarded}));
    }
    let (path_json, mut history): (String, Value) = db.query_row(
        "SELECT path,document FROM memory_branches WHERE chat=?1",
        [chat],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let pairs: Vec<(&str, &str)> = serde_json::from_str(&path_json).map_err(|_| INVALID)?;
    let rows = path(
        ids.as_deref().ok_or(INVALID)?,
        keys.as_deref().ok_or(INVALID)?,
    )
    .ok_or(INVALID)?;
    let Some(offset) = align(&pairs, &rows) else {
        return Ok(json!({"branch":true,"branchPending":true}));
    };
    let mapping: HashMap<_, _> = pairs
        .iter()
        .map(|(id, _)| *id)
        .zip(rows[offset..].iter().copied())
        .collect();
    let child_id = |id: &Value| -> Result<Value, TrackerError> {
        Ok(json!(
            mapping.get(id.as_str().ok_or(INVALID)?).ok_or(INVALID)?.0
        ))
    };
    let mut loaded = memory::load(db, chat, false)?;
    let revision = loaded["revision"].as_i64().ok_or(INVALID)?;
    let doc = &mut loaded["document"];
    if doc["mapOnly"] != true {
        return Err(INVALID);
    }
    doc.as_object_mut().ok_or(INVALID)?.remove("mapOnly");
    doc["base"] = history["base"].take();
    if history["baseThrough"].is_string() {
        doc["baseThrough"] = child_id(&history["baseThrough"])?;
    }
    for event in history["events"].as_array_mut().ok_or(INVALID)? {
        event["from"] = child_id(&event["from"])?;
        event["to"] = child_id(&event["to"])?;
    }
    doc["events"] = history["events"].take();
    doc["through"] = doc["events"]
        .as_array()
        .and_then(|e| e.last())
        .map_or_else(|| doc["baseThrough"].clone(), |e| e["to"].clone());
    doc["remote"] = json!(recap(doc));
    doc["remoteThrough"] = doc["through"].clone();
    memory::save(db, chat, revision, doc)?;
    if doc["archive"] == true {
        copy_sources(db, chat, &mapping)?;
    }
    edited(db, chat, false)?;
    Ok(json!({"branch":true,"branchPending":false,"matched":true}))
}

fn copy_sources(
    db: &Connection,
    chat: &str,
    mapping: &HashMap<&str, (&str, &str)>,
) -> Result<(), TrackerError> {
    let remap = |row: &mut Value| -> Option<()> {
        let (id, signature) = mapping.get(row["id"].as_str()?)?;
        let (role, hash) = signature.split_at(1);
        if hash != row["key"].as_str()? {
            return None;
        }
        if let Some(raw) = row["role"].as_str() {
            if !matches!((role, raw), ("a", "assistant") | ("u", "user")) {
                return None;
            }
        }
        row["id"] = json!(id);
        Some(())
    };
    let mut query = db.prepare("SELECT event,prior,turns FROM branch_sources WHERE chat=?1")?;
    let mut rows = query.query([chat])?;
    while let Some(row) = rows.next()? {
        let event: String = row.get(0)?;
        let mut prior: Option<Value> = row.get(1)?;
        let mut turns: Vec<Value> =
            serde_json::from_str(&row.get::<_, String>(2)?).map_err(|_| INVALID)?;
        if turns.is_empty() || !turns.iter_mut().all(|t| remap(t).is_some()) {
            continue;
        }
        if let Some(p) = prior.as_mut() {
            if p["id"] != "_inventory_initial" && remap(p).is_none() {
                prior = None;
            }
        }
        db.execute(
            "INSERT INTO memory_sources(chat,event,first_message,last_message,prior,turns)
             VALUES(?1,?2,?3,?4,?5,?6)",
            params![
                chat,
                event,
                turns[0]["id"].as_str(),
                turns.last().ok_or(INVALID)?["id"].as_str(),
                prior,
                json!(turns)
            ],
        )?;
    }
    Ok(())
}
