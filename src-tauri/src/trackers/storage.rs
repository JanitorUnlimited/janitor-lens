// Only counts and a change token go to the local storage window.
// Never load the prose, names, original dialogue or task contents into that window.
use super::*;
use serde::Serialize;

#[derive(Debug, Default, Serialize)]
pub(crate) struct Story {
    pub scenes: i64,
    pub snapshots: i64,
    pub sources: i64,
    pub journal: bool,
    pub tracking: bool,
    pub revision: String,
}

fn inventory(db: &Connection) -> Result<BTreeMap<String, Story>, TrackerError> {
    let mut statement = db.prepare(
        "WITH ids(chat) AS (SELECT chat FROM chats UNION SELECT chat FROM chat_memory)
         SELECT i.chat, COALESCE(json_array_length(m.document,'$.events'),0),
            (SELECT count(*) FROM scenes WHERE chat=i.chat),
            (SELECT count(*) FROM memory_sources WHERE chat=i.chat) +
            (SELECT count(*) FROM branch_sources WHERE chat=i.chat),
            m.revision, c.settings,
            (SELECT max(rowid) FROM scenes WHERE chat=i.chat),
            (SELECT revision FROM scene_versions WHERE chat=i.chat)
         FROM ids i LEFT JOIN chats c ON i.chat=c.chat
                    LEFT JOIN chat_memory m ON i.chat=m.chat",
    )?;
    let rows = statement.query_map([], |r| {
        let rev: Option<i64> = r.get(4)?;
        let settings: Option<String> = r.get(5)?;
        let scenes = r.get(1)?;
        let snapshots = r.get(2)?;
        let sources = r.get(3)?;
        let latest: Option<i64> = r.get(6)?;
        let edits: Option<i64> = r.get(7)?;
        let revision = crate::cache::stamp(&(
            rev,
            settings.as_ref(),
            edits,
            latest,
            scenes,
            snapshots,
            sources,
        ));
        Ok((
            r.get(0)?,
            Story {
                scenes,
                snapshots,
                sources,
                journal: rev.is_some(),
                tracking: settings.is_some(),
                revision,
            },
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub(crate) async fn summary(lens: &Profile) -> Result<BTreeMap<String, Story>, String> {
    with_db(lens, false, |db| inventory(db)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn journal_only_chats_are_listed_without_disclosing_their_contents() {
        let mut db = Connection::open_in_memory().unwrap();
        schema(&db).unwrap();
        db.execute_batch(
            "INSERT INTO chat_memory VALUES ('one',1,'{\"events\":[{\"text\":\"private\"}]}');
            INSERT INTO memory_sources VALUES ('one','e',1,2,NULL,'[]');
            INSERT INTO chats VALUES ('two','{}');
            INSERT INTO scenes VALUES ('two','7','a','{}');",
        )
        .unwrap();
        let rows = inventory(&db).unwrap();
        assert_eq!(
            (
                rows["one"].scenes,
                rows["one"].sources,
                rows["two"].snapshots
            ),
            (1, 1, 1)
        );
        assert!(!json!(rows).to_string().contains("private"));
        db.execute(
            "UPDATE scenes SET state=?1 WHERE chat='two'",
            [r#"{"date":"Tuesday"}"#],
        )
        .unwrap();
        assert_ne!(
            rows["two"].revision,
            inventory(&db).unwrap()["two"].revision
        );
        remove_chats(&mut db, &["one".to_owned()]).unwrap();
        let rows = inventory(&db).unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows["two"].tracking);
        let n: i64 = db
            .query_row("SELECT COUNT(*) FROM memory_sources", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }
}
