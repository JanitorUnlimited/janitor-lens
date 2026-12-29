//! One immutable source range per saved scene. The journal and the sources
//! share a transaction and revision. Loading the journal reads only IDs.
use super::{short_string, valid_chat, TrackerError};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const INVALID: TrackerError = TrackerError("Invalid memory sources.");
const MAX_RANGE: usize = 8 * 1024 * 1024;
const MAX_SAVE: usize = 32 * 1024 * 1024;

pub(super) fn ids(db: &Connection, chat: &str) -> Result<Vec<String>, TrackerError> {
    let mut query =
        db.prepare("SELECT event FROM memory_sources WHERE chat=?1 ORDER BY first_message")?;
    let ids = query
        .query_map([chat], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(ids)
}

pub(super) fn read(db: &Connection, chat: &str, event: &str) -> Result<Value, TrackerError> {
    if !valid_chat(event) {
        return Err(INVALID);
    }
    let stored = db
        .query_row(
            "SELECT turns,prior FROM memory_sources WHERE chat=?1 AND event=?2",
            params![chat, event],
            |r| Ok((r.get::<_, Value>(0)?, r.get::<_, Option<Value>>(1)?)),
        )
        .optional()?;
    let Some((rows, prior)) = stored else {
        return Ok(Value::Null);
    };
    let mut result = json!({});
    result["rows"] = rows;
    if let Some(value) = prior {
        result["prior"] = value;
    }
    Ok(result)
}

// Janitor's message IDs are positive JS-safe decimals. Never let a model or
// a webview choose a different chat, an attachment, or a tracker item ID.
fn message_id(value: &Value) -> Option<i64> {
    let id = value.as_str()?;
    let n = id.parse::<i64>().ok()?;
    ((1..1_i64 << 53).contains(&n) && n.to_string() == id).then_some(n)
}

fn fingerprint(row: &Value) -> bool {
    row["key"]
        .as_str()
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn check(source: &Value, first: i64, last: i64) -> Result<(), TrackerError> {
    let prior = source.get("prior");
    let rows = source["rows"].as_array().ok_or(INVALID)?;
    if source.as_object().ok_or(INVALID)?.len() != 2 + usize::from(prior.is_some())
        || !(1..=512).contains(&rows.len())
        || message_id(&rows[0]["id"]) != Some(first)
    {
        return Err(INVALID);
    }
    if let Some(v) = prior {
        if v.as_object().ok_or(INVALID)?.len() != 2
            || !fingerprint(v)
            || (v["id"] != "_inventory_initial"
                && !message_id(&v["id"]).is_some_and(|id| id < first))
        {
            return Err(INVALID);
        }
    }
    let mut previous = 0;
    let mut bytes = 0;
    for row in rows {
        let current = message_id(&row["id"]).ok_or(INVALID)?;
        let speaker = row.get("speaker");
        // Bound raw text before allocating another copy for SQLite. Check
        // the complete serialized range including metadata again on write.
        bytes += row["text"].as_str().ok_or(INVALID)?.len();
        if row.as_object().ok_or(INVALID)?.len() != 4 + usize::from(speaker.is_some())
            || bytes > MAX_RANGE
            || current <= previous
            || !fingerprint(row)
            || !matches!(row["role"].as_str(), Some("assistant" | "user"))
            || !short_string(&row["text"], 1_048_576)
            || speaker.is_some_and(|s| !short_string(s, 128))
        {
            return Err(INVALID);
        }
        previous = current;
    }
    if previous != last {
        return Err(INVALID);
    }
    Ok(())
}

// Called only after memory::save validated the journal and won the revision
// check. A plain confirmation or a prose-only edit preserves exact originals.
pub(super) fn sync(
    db: &Connection,
    chat: &str,
    document: &Value,
    sources: &[Value],
) -> Result<(), TrackerError> {
    if document["archive"] != true {
        if !sources.is_empty() {
            return Err(INVALID);
        }
        db.execute("DELETE FROM memory_sources WHERE chat=?1", [chat])?;
        return Ok(());
    }
    let events = document["events"].as_array().ok_or(INVALID)?;
    if sources.len() > events.len() {
        return Err(INVALID);
    }
    let mut ranges = HashMap::with_capacity(events.len());
    let mut previous = 0;
    for event in events {
        let (Some(first), Some(last)) = (message_id(&event["from"]), message_id(&event["to"]))
        else {
            // Legacy labels are valid in the journal but cannot anchor turns.
            continue;
        };
        if first <= previous || last < first {
            return Err(INVALID);
        }
        ranges.insert(event["id"].as_str().ok_or(INVALID)?, (first, last));
        previous = last;
    }
    // Drop orphaned rows even when the last save replaced the entire journal.
    // Compare IDs and boundaries without reading any archived message bodies.
    let mut old =
        db.prepare("SELECT event,first_message,last_message FROM memory_sources WHERE chat=?1")?;
    let mut stale = Vec::new();
    for row in old.query_map([chat], |r| {
        Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?)))
    })? {
        let (id, bounds) = row?;
        if ranges.get(id.as_str()) != Some(&bounds) {
            stale.push(id);
        }
    }
    for id in stale {
        db.execute(
            "DELETE FROM memory_sources WHERE chat=?1 AND event=?2",
            params![chat, id],
        )?;
    }
    if sources.is_empty() {
        return Ok(());
    }
    let mut write = db.prepare(
        "INSERT INTO memory_sources(chat,event,first_message,last_message,prior,turns)
         VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(chat,event) DO UPDATE SET turns=excluded.turns,prior=excluded.prior
         WHERE memory_sources.turns IS NOT excluded.turns OR memory_sources.prior IS NOT excluded.prior",
    )?;
    let mut seen = HashSet::new();
    let mut total = 0;
    for source in sources {
        let id = source["event"].as_str().ok_or(INVALID)?;
        let &(first, last) = ranges.get(id).ok_or(INVALID)?;
        if !seen.insert(id) {
            return Err(INVALID);
        }
        check(source, first, last)?;
        let turns = source["rows"].to_string();
        total += turns.len();
        if turns.len() > MAX_RANGE || total > MAX_SAVE {
            return Err(TrackerError("Too many messages to archive at once."));
        }
        write.execute(params![chat, id, first, last, source.get("prior"), turns])?;
    }
    Ok(())
}

// A confirmed deletion invalidates the affected range. A deleted predecessor
// only removes the reference used for the first tracker comparison.
pub(super) fn remove_turn(db: &Connection, chat: &str, id: &str) -> Result<(), TrackerError> {
    let dropped = db.execute(
        "DELETE FROM memory_sources WHERE chat=?1 AND ?2 BETWEEN first_message AND last_message
         AND EXISTS (SELECT 1 FROM json_each(turns) WHERE json_extract(value,'$.id')=?2)",
        params![chat, id],
    )?;
    let unlinked = db.execute(
        "UPDATE memory_sources SET prior=NULL WHERE chat=?1 AND json_extract(prior,'$.id')=?2",
        params![chat, id],
    )?;
    if dropped + unlinked > 0 {
        db.execute(
            "UPDATE chat_memory SET revision=revision+1 WHERE chat=?1",
            [chat],
        )?;
    }
    Ok(())
}
