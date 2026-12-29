// Plan against one revision. Commit only confirmed message IDs, in the same
// transaction as tracker cleanup, source invalidation and journal changes.
use super::{memory, valid_chat, TrackerError, INVALID};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};

#[derive(Deserialize)]
pub struct Point {
    id: String,
    key: String,
}

fn number(id: &str) -> Option<u64> {
    id.parse().ok()
}

pub(super) fn impact(db: &Connection, chat: &str, ids: &[String]) -> Result<Value, TrackerError> {
    if ids.is_empty()
        || ids.len() > 10000
        || ids
            .iter()
            .any(|id| !valid_chat(id) || id.starts_with('_') || id.starts_with("fork_"))
    {
        return Err(INVALID);
    }
    let mut result = memory::load(db, chat, false)?;
    let removed: HashSet<_> = ids.iter().map(String::as_str).collect();
    let numbers: BTreeSet<_> = ids.iter().filter_map(|s| number(s)).collect();
    let arg = json!(ids);
    // Exact membership beats a numeric interval, which can include a
    // discarded alternative between two turns of the selected conversation.
    let mut ranges = db.prepare(
        "SELECT event FROM memory_sources WHERE chat=?1 AND EXISTS (
         SELECT 1 FROM json_each(turns)
         WHERE json_extract(value,'$.id') IN (SELECT value FROM json_each(?2)))",
    )?;
    let exact = ranges
        .query_map(params![chat, arg], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<HashSet<_>>>()?;
    let archived: HashSet<_> = result["archived"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut affected = Vec::new();
    if let Some(events) = result["document"]["events"].as_array() {
        for event in events {
            if event["detached"] == true {
                continue;
            }
            let id = event["id"].as_str().ok_or(INVALID)?;
            let start = event["from"].as_str().ok_or(INVALID)?;
            let end = event["to"].as_str().ok_or(INVALID)?;
            let overlaps = match (number(start), number(end)) {
                (Some(a), Some(b)) if a <= b => numbers.range(a..=b).next().is_some(),
                _ => false,
            };
            if exact.contains(id)
                || (!archived.contains(id)
                    && (removed.contains(start) || removed.contains(end) || overlaps))
            {
                affected.push(id);
            }
        }
    }
    let snapshots: i64 = db.query_row(
        "SELECT count(DISTINCT message) FROM scenes WHERE chat=?1
        AND message IN (SELECT value FROM json_each(?2))
        AND json_remove(state,'$.web') <> '{}'",
        params![chat, arg],
        |row| row.get(0),
    )?;
    result["affected"] = json!(affected);
    result["snapshots"] = json!(snapshots);
    Ok(result)
}

// A keep decision carries forward the selected tail only. Values and stock
// references come from this chat's SQLite records, never from JS or the model.
fn carry(db: &Connection, chat: &str, ids: &[String], tail: &[Point]) -> Result<(), TrackerError> {
    let Some((anchor, deleted)) = tail.split_first() else {
        return Ok(());
    };
    let removed: HashSet<_> = ids.iter().collect();
    if deleted.is_empty()
        || deleted.len() > ids.len()
        || removed.contains(&anchor.id)
        || deleted.iter().any(|p| !removed.contains(&p.id))
        || tail.iter().any(|p| {
            !valid_chat(&p.id)
                || p.id.starts_with("fork_")
                || p.key.len() != 64
                || !p.key.bytes().all(|b| b.is_ascii_hexdigit())
        })
    {
        return Err(INVALID);
    }
    let mut query =
        db.prepare("SELECT state FROM scenes WHERE chat=?1 AND message=?2 AND fingerprint=?3")?;
    let mut state = serde_json::Map::new();
    let mut found = false;
    for (i, p) in tail.iter().enumerate() {
        let v: Option<Value> = query
            .query_row(params![chat, p.id, p.key], |r| r.get(0))
            .optional()?;
        if let Some(Value::Object(mut fields)) = v {
            // A source describes one reply. It must not follow story state
            // to another reply when the user keeps the world after deletion.
            if i > 0 {
                fields.remove("web");
            }
            found |= i > 0 && !fields.is_empty();
            state.extend(fields);
        }
    }
    if found {
        db.execute(
            "INSERT INTO scenes VALUES(?1,?2,?3,?4)
          ON CONFLICT(chat,message,fingerprint) DO UPDATE SET state=excluded.state",
            params![chat, anchor.id, anchor.key, Value::Object(state)],
        )?;
    }
    Ok(())
}

pub(super) fn commit(
    db: &Connection,
    chat: &str,
    ids: &[String],
    revision: i64,
    rollback: bool,
    tail: &[Point],
) -> Result<Value, TrackerError> {
    let plan = impact(db, chat, ids)?;
    let current = plan["revision"].as_i64().ok_or(INVALID)?;
    let stale = current != revision;
    let affected: HashSet<_> = plan["affected"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let rollback = rollback && !stale;
    if !rollback && !stale {
        carry(db, chat, ids, tail)?;
    }
    let arg = json!(ids);
    db.execute(
        "DELETE FROM scenes WHERE chat=?1 AND message IN (SELECT value FROM json_each(?2))",
        params![chat, arg],
    )?;
    // Even when keeping the story, deleted messages are never accessible
    // as quotations. Drop the whole affected source, including interior turns.
    let dropped = db.execute(
        "DELETE FROM memory_sources WHERE chat=?1 AND event IN (SELECT value FROM json_each(?2))",
        params![chat, plan["affected"]],
    )?;
    let prior = db.execute(
        "UPDATE memory_sources SET prior=NULL WHERE chat=?1
         AND json_extract(prior,'$.id') IN (SELECT value FROM json_each(?2))",
        params![chat, arg],
    )?;
    let changed = !affected.is_empty();
    if changed || dropped + prior > 0 {
        let mut doc = plan["document"].clone();
        let events = doc["events"].as_array_mut().ok_or(INVALID)?;
        if rollback && changed {
            events.retain(|e| !affected.contains(e["id"].as_str().unwrap_or_default()));
            let end = events.last().map(|e| e["to"].clone());
            doc["through"] = end.unwrap_or_else(|| doc["baseThrough"].clone());
            doc["rollbackPending"] = json!(true);
        } else {
            // A kept scene remains valid background even if its old endpoints
            // have left the transcript. Don't re-archive a now partial source.
            for event in events {
                if affected.contains(event["id"].as_str().unwrap_or_default()) {
                    event["detached"] = json!(true);
                }
            }
        }
        memory::save(db, chat, current, &doc)?;
    }
    // This observer may have navigated away. Never return journal contents.
    Ok(json!({"conflict":stale,"rolledBack":rollback&&changed,"changed":changed||prior>0}))
}
