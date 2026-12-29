//! Local attachment ownership. Never store messages, provider data, or image bytes here.
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::SystemTime,
};
use uuid::Uuid;

const INDEX: &str = ".attachments.json";
const UNAVAILABLE: &str = "Could not access the attachment cache.";
const INVALID: &str = "The attachment index is invalid. No files were removed.";

#[derive(Clone, Debug, Deserialize)]
pub struct Chat {
    pub id: String,
    pub title: String,
}

impl Chat {
    pub(crate) fn checked(&self) -> Result<Self, String> {
        check_chat(&self.id)?;
        Ok(Self {
            id: self.id.clone(),
            title: self
                .title
                .trim()
                .chars()
                .filter(|c| !c.is_control())
                .take(160)
                .collect(),
        })
    }
}

#[derive(Default, Debug, Serialize)]
pub struct Summary {
    pub bytes: u64,
    pub files: usize,
    pub chats: Vec<ChatSummary>,
    pub unassigned: Totals,
    pub pending: usize,
}

#[derive(Default, Debug, Serialize)]
pub struct Totals {
    pub revision: String,
    pub bytes: u64,
    pub files: usize,
}

#[derive(Default, Debug, Serialize)]
pub struct ChatSummary {
    pub id: String,
    pub title: String,
    pub bytes: u64,
    pub files: usize,
    pub illustrations: usize,
    pub shared: usize,
    pub current: bool,
    pub revision: String,
    pub shared_bytes: u64,
    pub story: Option<crate::trackers::storage::Story>,
    pub web: usize,
    pub preferences: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Owners {
    chats: BTreeSet<String>,
    // A surviving fork must not let an old marker restore a cleared attachment.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    cleared: BTreeSet<String>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Index {
    #[serde(skip)]
    stamp: Option<Stamp>,
    titles: BTreeMap<String, String>,
    files: BTreeMap<String, Owners>,
    // Persist the exact cleanup targets with the ownership change. A crash
    // between the atomic rename and an unlink cannot create orphan uploads.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    unlink: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    galleries: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    journals: BTreeMap<String, bool>,
    // A restarted app can complete the native part before WebKit even exists.
    // Retain each preference cleanup until a tab acknowledges this exact reset.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    receipts: BTreeMap<String, String>,
}

// An opaque UI comparison token, never a credential or persisted identifier.
pub(crate) fn stamp(input: &impl Hash) -> String {
    let mut state = DefaultHasher::new();
    input.hash(&mut state);
    format!("{:016x}", state.finish())
}

pub fn valid_chat(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub fn valid_image(id: &str) -> bool {
    Uuid::try_parse(id).is_ok_and(|v| {
        v.get_version_num() == 4 && v.get_variant() == uuid::Variant::RFC4122 && v.to_string() == id
    })
}

fn check_chat(id: &str) -> Result<(), String> {
    valid_chat(id)
        .then_some(())
        .ok_or_else(|| "Invalid chat ID.".into())
}

fn private_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
}

// Never treat a symlink, device, or directory as an attachment or index file.
fn metadata(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(UNAVAILABLE.into()),
    }
}

fn attachment_size(root: &Path, id: &str) -> Result<Option<u64>, String> {
    if !valid_image(id) {
        return Ok(None);
    }
    let path = root.join(id);
    let Some(meta) = metadata(&path)?.filter(|m| m.is_file()) else {
        return Ok(None);
    };
    // An unrelated file with a UUID name is not a legacy attachment.
    let mut header = [0; 16];
    let mut file = File::open(path).map_err(|_| UNAVAILABLE)?;
    let size = file.read(&mut header).map_err(|_| UNAVAILABLE)?;
    let head = &header[..size];
    let recognized =
        crate::media::format_of(head).is_ok() || head.starts_with(crate::media::TEXT_HEADER);
    Ok(recognized.then_some(meta.len()))
}

fn attachments(root: &Path) -> Result<BTreeMap<String, u64>, String> {
    let mut result = BTreeMap::new();
    for item in fs::read_dir(root).map_err(|_| UNAVAILABLE)? {
        let name = item.map_err(|_| UNAVAILABLE)?.file_name();
        if let Some(id) = name.to_str() {
            if let Some(size) = attachment_size(root, id)? {
                result.insert(id.to_owned(), size);
            }
        }
    }
    Ok(result)
}

impl Index {
    fn load(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|_| UNAVAILABLE)?;
        let index: Self = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        if index
            .titles
            .keys()
            .chain(index.galleries.iter())
            .chain(index.journals.keys())
            .chain(index.receipts.keys())
            .any(|id| !valid_chat(id))
            || index.receipts.values().any(|token| !valid_image(token))
            || index
                .unlink
                .iter()
                .any(|id| !valid_image(id) || index.files.contains_key(id))
            || index.files.iter().any(|(id, owners)| {
                !valid_image(id)
                    || owners.chats.is_empty()
                    || !owners.chats.is_disjoint(&owners.cleared)
                    || owners
                        .chats
                        .iter()
                        .any(|chat| !index.titles.contains_key(chat))
                    || owners.cleared.iter().any(|chat| !valid_chat(chat))
            })
        {
            return Err(INVALID.into());
        }
        Ok(index)
    }

    fn link(
        &mut self,
        root: &Path,
        chat: Chat,
        images: impl IntoIterator<Item = String>,
    ) -> Result<(), String> {
        let mut changed = false;
        for image in images {
            let owners = self.files.entry(image).or_default();
            if !owners.cleared.contains(&chat.id) {
                changed |= owners.chats.insert(chat.id.clone());
            }
        }
        if changed || self.titles.contains_key(&chat.id) {
            let old = self.titles.entry(chat.id).or_default();
            if !chat.title.is_empty() && *old != chat.title {
                *old = chat.title;
                changed = true;
            }
        }
        if changed {
            self.save(root)?;
        }
        Ok(())
    }

    fn finish_files(&mut self, root: &Path) -> Result<(), String> {
        if self.unlink.is_empty() && self.galleries.is_empty() {
            return Ok(());
        }
        if !self.galleries.is_empty() {
            crate::illustrations::clear(root, &self.galleries)?;
        }
        for id in &self.unlink {
            if attachment_size(root, id)?.is_some() {
                fs::remove_file(root.join(id))
                    .map_err(|_| "Could not remove a saved attachment.")?;
            }
        }
        self.unlink.clear();
        self.galleries.clear();
        self.save(root)
    }

    fn save(&mut self, root: &Path) -> Result<(), String> {
        let temp = root.join(format!(".attachments-{}.tmp", Uuid::new_v4()));
        let mut file = private_options()
            .create_new(true)
            .open(&temp)
            .map_err(|_| UNAVAILABLE)?;
        let write = || -> io::Result<()> {
            file.write_all(&serde_json::to_vec(self)?)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, root.join(INDEX))?;
            #[cfg(unix)]
            File::open(root)?.sync_all()?;
            Ok(())
        };
        write().map_err(|_| {
            let _ = fs::remove_file(temp);
            "Could not save the attachment index."
        })?;
        self.stamp = Stamp::read(&root.join(INDEX))?;
        Ok(())
    }
}

#[derive(PartialEq)]
struct Stamp {
    modified: SystemTime,
    bytes: u64,
    #[cfg(unix)]
    inode: u64,
}

impl Stamp {
    fn read(path: &Path) -> Result<Option<Self>, String> {
        let Some(meta) = metadata(path)? else {
            return Ok(None);
        };
        if !meta.is_file() {
            return Err(INVALID.into());
        }
        Ok(Some(Self {
            modified: meta.modified().map_err(|_| UNAVAILABLE)?,
            bytes: meta.len(),
            #[cfg(unix)]
            inode: std::os::unix::fs::MetadataExt::ino(&meta),
        }))
    }
}

struct Storage {
    root: PathBuf,
    loaded: Mutex<Index>,
    epochs: Mutex<Epochs>,
}

// Tokens only guard work still in this process. A single clock lets a pending
// first message acquire its final chat ID after the user attached the file.
#[derive(Default)]
struct Epochs {
    current: u64,
    cleared: BTreeMap<String, u64>,
    story: BTreeMap<String, u64>,
}

#[derive(Clone)]
pub struct Catalog(Arc<Storage>);

impl Catalog {
    pub fn new(root: PathBuf) -> Self {
        Self(Arc::new(Storage {
            root,
            loaded: Mutex::new(Index::default()),
            epochs: Mutex::new(Epochs::default()),
        }))
    }

    pub(crate) fn epoch(&self) -> u64 {
        self.0
            .epochs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .current
    }

    pub(crate) fn valid_at(&self, chat: Option<&str>, epoch: u64) -> bool {
        let epochs = self.0.epochs.lock().unwrap_or_else(|e| e.into_inner());
        let cleared = chat
            .and_then(|id| epochs.cleared.get(id))
            .copied()
            .unwrap_or_default();
        cleared <= epoch && epoch <= epochs.current
    }

    pub(crate) fn story_valid_at(&self, id: &str, epoch: u64) -> bool {
        let epochs = self.0.epochs.lock().unwrap_or_else(|e| e.into_inner());
        epochs.story.get(id).copied().unwrap_or_default() <= epoch
    }

    pub(crate) fn invalidate_stories(&self, ids: &[String]) {
        let mut epochs = self.0.epochs.lock().unwrap_or_else(|e| e.into_inner());
        epochs.current += 1;
        let now = epochs.current;
        for id in ids {
            epochs.story.insert(id.clone(), now);
        }
    }

    // Call while holding the same catalog transaction as the removal.
    fn invalidate(&self, ids: Option<&[String]>) {
        // Unassigned cleanup removes only existing files, never staged work
        // in the new-chat editor before it gets a conversation ID.
        let Some(ids) = ids else { return };
        let mut epochs = self.0.epochs.lock().unwrap_or_else(|e| e.into_inner());
        epochs.current += 1;
        let now = epochs.current;
        for id in ids {
            epochs.cleared.insert(id.clone(), now);
        }
    }

    // The entire transaction runs off the UI thread, including lock acquisition
    // and commit. Canceling the awaiting IPC command cannot split a write.
    async fn run<T: Send + 'static>(
        &self,
        operation: impl FnOnce(&Path, &mut Index) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        self.transaction(true, operation).await
    }

    async fn transaction<T: Send + 'static>(
        &self,
        recover: bool,
        operation: impl FnOnce(&Path, &mut Index) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let storage = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let mut loaded = storage.loaded.lock().map_err(|_| UNAVAILABLE)?;
            let root = &storage.root;
            fs::create_dir_all(root).map_err(|_| UNAVAILABLE)?;
            if !metadata(root)?.is_some_and(|m| m.is_dir()) {
                return Err(UNAVAILABLE.into());
            }
            // Separate app instances must also agree on who owns each file.
            let path = root.join(".attachments.lock");
            if metadata(&path)?.is_some_and(|m| !m.is_file()) {
                return Err(UNAVAILABLE.into());
            }
            let lock = private_options()
                .create(true)
                .open(path)
                .map_err(|_| UNAVAILABLE)?;
            lock.lock().map_err(|_| UNAVAILABLE)?;
            let path = root.join(INDEX);
            let stamp = Stamp::read(&path)?;
            if loaded.stamp != stamp {
                *loaded = if stamp.is_some() {
                    Index::load(&path)?
                } else {
                    Index::default()
                };
                loaded.stamp = stamp;
            }
            let result = if recover {
                loaded.finish_files(root)
            } else {
                Ok(())
            }
            .and_then(|()| operation(root, &mut loaded));
            if result.is_err() {
                *loaded = Index::default();
            }
            result
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    }

    #[cfg(test)]
    pub async fn store(&self, chat: Option<&Chat>, bytes: Vec<u8>) -> Result<String, String> {
        let id = Uuid::new_v4().to_string();
        self.store_as(&id, chat, bytes.into(), self.epoch()).await?;
        Ok(id)
    }

    // Serialize illustration operations with a chat's attachment cleanup across
    // windows and processes, without putting illustrations in the marker index.
    pub(crate) async fn illustration<T: Send + 'static>(
        &self,
        operation: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        self.run(move |root, _| operation(root)).await
    }

    pub(crate) async fn illustration_at<T: Send + 'static>(
        &self,
        chat: &str,
        epoch: u64,
        operation: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        check_chat(chat)?;
        let chat = chat.to_owned();
        let catalog = self.clone();
        self.illustration(move |root| {
            if !catalog.valid_at(Some(&chat), epoch) {
                return Err("The files for this chat were cleared during generation.".into());
            }
            operation(root)
        })
        .await
    }

    // Use the same ID as the marker that was sent. Create and link under the
    // same lock so unassigned cleanup can never see a partially committed file.
    pub(crate) async fn store_as(
        &self,
        id: &str,
        chat: Option<&Chat>,
        bytes: Arc<[u8]>,
        epoch: u64,
    ) -> Result<(), String> {
        if !valid_image(id) {
            return Err("Invalid attachment ID.".into());
        }
        let id = id.to_owned();
        let chat = chat.map(Chat::checked).transpose()?;
        let catalog = self.clone();
        self.run(move |root, index| {
            if !catalog.valid_at(chat.as_ref().map(|c| c.id.as_str()), epoch) {
                return Err("The attachment was cleared before the save completed.".into());
            }
            let path = root.join(&id);
            let mut file = private_options()
                .create_new(true)
                .open(&path)
                .map_err(|_| UNAVAILABLE)?;
            let commit = || -> Result<(), String> {
                file.write_all(&bytes)
                    .and_then(|_| file.sync_all())
                    .map_err(|_| "Could not save the attachment to disk.")?;
                drop(file);
                if let Some(chat) = chat {
                    index.link(root, chat, [id.clone()])?;
                }
                Ok(())
            };
            if let Err(error) = commit() {
                let _ = fs::remove_file(path);
                return Err(error);
            }
            Ok(())
        })
        .await
    }

    pub async fn link(&self, chat: &Chat, ids: &[String]) -> Result<bool, String> {
        let chat = chat.checked()?;
        if !ids.iter().all(|id| valid_image(id)) {
            return Err("Invalid attachment ID.".into());
        }
        let ids = ids.to_vec();
        self.run(move |root, index| {
            let mut available = Vec::new();
            for image in ids {
                if index
                    .files
                    .get(&image)
                    .is_some_and(|entry| entry.cleared.contains(&chat.id))
                {
                    continue;
                }
                if attachment_size(root, &image)?.is_some() {
                    available.push(image);
                }
            }
            let found = !available.is_empty();
            if found {
                index.link(root, chat, available)?;
            }
            Ok(found)
        })
        .await
    }

    // Reading a marker never grants ownership. History and confirmed forks
    // register owners explicitly. The standalone proxy sees unassigned files.
    pub(crate) async fn can_read(&self, chat: Option<&Chat>, id: &str) -> Result<bool, String> {
        if !valid_image(id) {
            return Err("Invalid attachment ID.".into());
        }
        let chat = chat.map(Chat::checked).transpose()?;
        let id = id.to_owned();
        self.run(move |_, index| {
            Ok(match (chat, index.files.get(&id)) {
                (Some(chat), Some(owners)) => owners.chats.contains(&chat.id),
                (None, None) => true,
                _ => false,
            })
        })
        .await
    }

    #[cfg(test)]
    pub async fn clear(&self, chat_id: Option<&str>) -> Result<(), String> {
        self.remove(chat_id.map(|id| vec![id.to_owned()])).await
    }

    #[cfg(test)]
    pub async fn remove(&self, ids: Option<Vec<String>>) -> Result<(), String> {
        self.remove_checked(ids, true, None, None).await
    }

    // None for the IDs is *only* unassigned cleanup. Some(false) for journal
    // means clear the local story while keeping files and creative overrides.
    pub async fn remove_checked(
        &self,
        ids: Option<Vec<String>>,
        files: bool,
        journal: Option<bool>,
        revision: Option<String>,
    ) -> Result<(), String> {
        if let Some(ids) = &ids {
            if ids.is_empty() {
                return Err(INVALID.into());
            }
            for id in ids {
                check_chat(id)?;
            }
        } else if journal.is_some() || !files {
            return Err(INVALID.into());
        }
        let catalog = self.clone();
        self.run(move |root, index| {
            if let Some(expected) = revision {
                let summary = Self::inspect(root, index, None)?;
                let current = match &ids {
                    Some(ids) => summary
                        .chats
                        .iter()
                        .find(|row| row.id == ids[0])
                        .map(|row| row.revision.as_str())
                        .unwrap_or_default(),
                    None => &summary.unassigned.revision,
                };
                if current != expected {
                    return Err(
                        "The files changed. Review the updated list before clearing.".into(),
                    );
                }
            }
            if let (Some(ids), Some(full)) = (&ids, journal) {
                for id in ids {
                    index
                        .journals
                        .entry(id.clone())
                        .and_modify(|all| *all |= full)
                        .or_insert(full);
                }
            }
            if files {
                if let Some(ids) = &ids {
                    index.galleries.clone_from(ids);
                    let targets: BTreeSet<_> = ids.iter().collect();
                    for id in &targets {
                        index.titles.remove(*id);
                    }
                    index.files.retain(|image, owners| {
                        owners.chats.retain(|chat| {
                            if targets.contains(chat) {
                                owners.cleared.insert(chat.clone());
                                return false;
                            }
                            true
                        });
                        if owners.chats.is_empty() {
                            index.unlink.push(image.clone());
                            return false;
                        }
                        true
                    });
                } else {
                    index.unlink = attachments(root)?
                        .into_keys()
                        .filter(|id| !index.files.contains_key(id))
                        .collect();
                    if index.unlink.is_empty() {
                        return Ok(());
                    }
                }
            }
            index.save(root)?;
            if files {
                catalog.invalidate(ids.as_deref());
            }
            index.finish_files(root)
        })
        .await
    }

    // Read intent even if a gallery or file is inaccessible, so writes to
    // that journal remain blocked after a restart until the retry completes.
    pub async fn pending_ids(&self) -> Result<BTreeSet<String>, String> {
        self.transaction(false, |_, index| {
            Ok(index.journals.keys().cloned().collect())
        })
        .await
    }

    pub async fn receipts(&self) -> Result<BTreeMap<String, String>, String> {
        self.transaction(false, |_, index| Ok(index.receipts.clone()))
            .await
    }

    pub async fn acknowledge(&self, receipts: BTreeSet<String>) -> Result<(), String> {
        self.transaction(false, move |root, index| {
            let count = index.receipts.len();
            index.receipts.retain(|_, nonce| !receipts.contains(nonce));
            if index.receipts.len() != count {
                index.save(root)?;
            }
            Ok(())
        })
        .await
    }

    pub async fn pending(&self) -> Result<BTreeMap<String, bool>, String> {
        self.run(|_, index| Ok(index.journals.clone())).await
    }

    pub async fn completed(&self, ids: Vec<String>) -> Result<(), String> {
        self.run(move |root, index| {
            for id in ids {
                if index.journals.remove(&id) == Some(true) {
                    index.receipts.insert(id, Uuid::new_v4().to_string());
                }
            }
            index.save(root)
        })
        .await
    }

    pub async fn summary(&self, current: Option<&str>) -> Result<Summary, String> {
        if let Some(id) = current {
            check_chat(id)?;
        }
        let current = current.map(str::to_owned);
        self.run(move |root, index| Self::inspect(root, index, current))
            .await
    }

    fn inspect(root: &Path, index: &Index, current: Option<String>) -> Result<Summary, String> {
        let mut summary = Summary {
            pending: index.journals.len(),
            ..Default::default()
        };
        let mut rows = BTreeMap::new();
        for (image, size) in attachments(root)? {
            summary.files += 1;
            summary.bytes += size;
            let Some(owners) = index.files.get(&image) else {
                summary.unassigned.revision = stamp(&(&summary.unassigned.revision, &image, size));
                summary.unassigned.files += 1;
                summary.unassigned.bytes += size;
                continue;
            };
            for chat in &owners.chats {
                let row = rows.entry(chat.clone()).or_insert_with(|| ChatSummary {
                    id: chat.clone(),
                    title: index.titles[chat].clone(),
                    current: current.as_ref() == Some(chat),
                    ..Default::default()
                });
                row.files += 1;
                row.bytes += size;
                row.revision = stamp(&(&row.revision, &image, size, &owners.chats));
                if owners.chats.len() > 1 {
                    row.shared += 1;
                    row.shared_bytes += size;
                }
            }
        }
        for entry in crate::illustrations::summary(root)? {
            summary.files += entry.files;
            summary.bytes += entry.bytes;
            let row = rows.entry(entry.id.clone()).or_insert_with(|| ChatSummary {
                current: current.as_ref() == Some(&entry.id),
                id: entry.id,
                title: entry.title,
                ..Default::default()
            });
            row.revision = stamp(&(&row.revision, &entry.revision));
            row.files += entry.files;
            row.illustrations += entry.files;
            row.bytes += entry.bytes;
        }
        summary.chats = rows.into_values().collect();
        summary.chats.sort_by_key(|row| !row.current);
        Ok(summary)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
            fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn catalog(&self) -> Catalog {
            Catalog::new(self.0.clone())
        }

        fn image(&self) -> String {
            let id = Uuid::new_v4().to_string();
            image::DynamicImage::new_rgb8(5, 5)
                .save_with_format(self.0.join(&id), image::ImageFormat::Png)
                .unwrap();
            id
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn chat(id: &str) -> Chat {
        Chat {
            id: id.into(),
            title: "Тест 🎈".into(),
        }
    }

    #[tokio::test]
    async fn clear_fences_inflight_writes_without_blocking_another_chat_or_a_new_request() {
        let fixture = Fixture::new();
        let catalog = fixture.catalog();
        let started = catalog.epoch();
        let (a, b) = (chat("one"), chat("two"));
        let bytes: Arc<[u8]> = fs::read(fixture.0.join(fixture.image())).unwrap().into();
        let id = Uuid::new_v4().to_string();
        catalog.clear(Some(&a.id)).await.unwrap();
        // Even if a pending request passed its first check before Clear, the
        // final commit under the catalog lock must recheck the original epoch.
        assert!(catalog
            .store_as(&id, Some(&a), bytes.clone(), started)
            .await
            .is_err());
        assert!(!fixture.0.join(&id).exists());
        assert!(catalog
            .illustration_at(&a.id, started, |_| Ok(()))
            .await
            .is_err());
        catalog
            .illustration_at(&b.id, started, |_| Ok(()))
            .await
            .unwrap();
        catalog
            .illustration_at(&a.id, catalog.epoch(), |_| Ok(()))
            .await
            .unwrap();
        catalog.clear(None).await.unwrap();
        assert!(catalog.valid_at(None, started));
        catalog
            .store_as(&id, Some(&b), bytes, started)
            .await
            .unwrap();
        assert!(catalog.can_read(Some(&b), &id).await.unwrap());
        assert!(!catalog.can_read(Some(&a), &id).await.unwrap());
    }

    #[tokio::test]
    async fn concurrent_cleanup_never_observes_an_unassigned_paste() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let cleaner = fixture.catalog();
        let bytes = fs::read(fixture.0.join(fixture.image())).unwrap();
        let owner = chat("paste");
        let legacy = cache.store(None, bytes.clone()).await.unwrap();
        let (stored, cleared) = tokio::join!(
            cache.store(Some(&owner), bytes.clone()),
            cleaner.clear(None)
        );
        cleared.unwrap();
        let id = stored.unwrap();
        assert!(valid_image(&id));
        assert!(!fixture.0.join(legacy).exists());
        assert_eq!(fs::read(fixture.0.join(&id)).unwrap(), bytes);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(fixture.0.join(&id))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        assert!(cache.store(Some(&chat("../bad")), bytes).await.is_err());
        let summary = cleaner.summary(None).await.unwrap();
        assert_eq!((summary.files, summary.unassigned.files), (1, 0));
        assert_eq!(summary.chats[0].id, owner.id);
    }

    #[tokio::test]
    async fn linking_is_idempotent_and_summaries_count_physical_files_once() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (a, b) = (chat("chat_1"), chat("fork-2"));
        let owned = fixture.image();
        let shared = fixture.image();
        let size = fs::metadata(fixture.0.join(&shared)).unwrap().len();
        let ids = [
            owned.clone(),
            shared.clone(),
            owned.clone(),
            Uuid::new_v4().to_string(),
        ];
        cache.link(&a, &ids).await.unwrap();
        let index = fixture.0.join(INDEX);
        let before = Stamp::read(&index).unwrap();
        cache.link(&a, &ids).await.unwrap();
        assert!(Stamp::read(&index).unwrap() == before);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(index).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        cache.link(&b, std::slice::from_ref(&shared)).await.unwrap();
        let summary = fixture.catalog().summary(Some(&b.id)).await.unwrap();
        assert_eq!((summary.files, summary.bytes), (2, 2 * size));
        assert_eq!(summary.chats.len(), 2);
        let (fork, original) = (&summary.chats[0], &summary.chats[1]);
        assert!(fork.current);
        assert_eq!(fork.id, b.id);
        assert_eq!(fork.title, b.title);
        assert_eq!((fork.files, fork.bytes, fork.shared), (1, size, 1));
        assert_eq!(
            (original.files, original.bytes, original.shared),
            (2, 2 * size, 1)
        );
    }

    #[tokio::test]
    async fn cleared_chat_cannot_reclaim_a_shared_marker_even_after_reopening() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (a, b) = (chat("a"), chat("b"));
        let unique = fixture.image();
        let shared = fixture.image();
        let ids = [unique.clone(), shared.clone()];
        cache.link(&a, &ids).await.unwrap();
        cache.link(&b, &ids[1..]).await.unwrap();
        cache.clear(Some(&a.id)).await.unwrap();
        assert!(!fixture.0.join(&unique).exists());
        assert!(fixture.0.join(&shared).is_file());
        let reopened = fixture.catalog();
        reopened.link(&a, &ids).await.unwrap();
        assert!(!reopened.can_read(Some(&a), &shared).await.unwrap());
        assert!(reopened.can_read(Some(&b), &shared).await.unwrap());
        let summary = reopened.summary(None).await.unwrap();
        assert_eq!(summary.chats.len(), 1);
        assert_eq!(summary.chats[0].shared, 0);
        let fresh = fixture.image();
        reopened
            .link(&a, std::slice::from_ref(&fresh))
            .await
            .unwrap();
        assert!(cache.can_read(Some(&a), &fresh).await.unwrap());
        assert!(!cache.can_read(Some(&a), &shared).await.unwrap());
        cache.clear(Some(&b.id)).await.unwrap();
        assert!(!fixture.0.join(shared).exists());
        assert!(fixture.0.join(fresh).exists());
    }

    #[tokio::test]
    async fn a_batch_delete_keeps_the_surviving_fork_and_unassigned_files() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (shared, exclusive, legacy) = (fixture.image(), fixture.image(), fixture.image());
        for owner in ["one", "two", "survivor"] {
            cache
                .link(&chat(owner), std::slice::from_ref(&shared))
                .await
                .unwrap();
        }
        cache
            .link(&chat("two"), std::slice::from_ref(&exclusive))
            .await
            .unwrap();
        cache
            .remove(Some(vec!["one".into(), "two".into()]))
            .await
            .unwrap();
        let summary = fixture.catalog().summary(None).await.unwrap();
        assert_eq!(summary.chats.len(), 1);
        assert_eq!(summary.chats[0].id, "survivor");
        assert_eq!(summary.unassigned.files, 1);
        assert!(!cache.can_read(Some(&chat("two")), &shared).await.unwrap());
        assert!(!fixture.0.join(exclusive).exists());
        assert!(fixture.0.join(legacy).exists());
    }

    #[tokio::test]
    async fn unassigned_cleanup_is_explicit_and_ignores_non_images_and_directories() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (owned, legacy) = (fixture.image(), fixture.image());
        let other = fixture.0.join(Uuid::new_v4().to_string());
        let dir = fixture.0.join(Uuid::new_v4().to_string());
        fs::write(&other, b"unrelated data").unwrap();
        fs::create_dir(&dir).unwrap();
        cache
            .link(&chat("a"), std::slice::from_ref(&owned))
            .await
            .unwrap();
        cache.clear(Some("unknown")).await.unwrap();
        let summary = cache.summary(None).await.unwrap();
        assert_eq!((summary.files, summary.unassigned.files), (2, 1));
        assert_eq!(
            summary.unassigned.bytes,
            fs::metadata(fixture.0.join(&legacy)).unwrap().len()
        );
        cache.clear(None).await.unwrap();
        assert!(!fixture.0.join(&legacy).exists());
        assert!(fixture.0.join(&owned).is_file());
        assert!(other.is_file() && dir.is_dir());
    }

    #[tokio::test]
    async fn invalid_identifiers_and_corrupt_indexes_fail_closed() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let image = fixture.image();
        for id in ["", ".", "../chat", "a/b", "🌐", "a b", &"x".repeat(129)] {
            assert!(cache
                .link(&chat(id), std::slice::from_ref(&image))
                .await
                .is_err());
            assert!(cache.can_read(Some(&chat(id)), &image).await.is_err());
            assert!(cache.clear(Some(id)).await.is_err());
            assert!(cache.summary(Some(id)).await.is_err());
        }
        for id in ["../secret", "f47ac10b-58cc-1372-a567-0e02b2c3d479", ""] {
            assert!(cache.link(&chat("a"), &[id.into()]).await.is_err());
            assert!(cache.can_read(Some(&chat("a")), id).await.is_err());
        }
        cache
            .link(&chat("a"), std::slice::from_ref(&image))
            .await
            .unwrap();
        let index = fixture.0.join(INDEX);
        for broken in ["{", r#"{"titles":{},"files":{"../a":{"chats":["a"]}}}"#] {
            fs::write(&index, broken).unwrap();
            assert!(cache.clear(Some("a")).await.is_err());
            assert!(cache.clear(None).await.is_err());
            assert!(cache
                .link(&chat("b"), std::slice::from_ref(&image))
                .await
                .is_err());
            assert_eq!(fs::read_to_string(&index).unwrap(), broken);
            assert!(fixture.0.join(&image).is_file());
        }
    }

    #[tokio::test]
    async fn concurrently_opened_catalogs_preserve_each_others_references() {
        let fixture = Fixture::new();
        let (one, two) = (fixture.catalog(), fixture.catalog());
        let (a, b) = (chat("a"), chat("b"));
        let ids = [fixture.image()];
        let (first, second) = tokio::join!(one.link(&a, &ids), two.link(&b, &ids));
        first.unwrap();
        second.unwrap();
        assert_eq!(one.summary(None).await.unwrap().chats.len(), 2);
        two.clear(Some("a")).await.unwrap();
        assert!(!one.can_read(Some(&a), &ids[0]).await.unwrap());
        assert!(one.can_read(Some(&b), &ids[0]).await.unwrap());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn symlinked_attachments_and_index_are_never_followed() {
        use std::os::unix::fs::symlink;
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let id = outside.image();
        let cache = fixture.catalog();
        symlink(outside.0.join(&id), fixture.0.join(&id)).unwrap();
        cache
            .link(&chat("a"), std::slice::from_ref(&id))
            .await
            .unwrap();
        assert!(!cache.can_read(Some(&chat("a")), &id).await.unwrap());
        cache.clear(None).await.unwrap();
        assert!(fixture.0.join(&id).is_symlink());
        symlink(outside.0.join(&id), fixture.0.join(INDEX)).unwrap();
        assert!(cache.clear(None).await.is_err());
        assert!(outside.0.join(id).is_file());
    }

    #[tokio::test]
    async fn same_size_replacement_rejects_stale_confirmation_even_after_restart() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let a = chat("a");
        let saved = fixture.image();
        cache.link(&a, &[saved]).await.unwrap();
        let original = cache.summary(None).await.unwrap().chats.pop().unwrap();
        cache.clear(Some("a")).await.unwrap();
        let new = fixture.image();
        cache.link(&a, std::slice::from_ref(&new)).await.unwrap();
        assert_eq!(cache.summary(None).await.unwrap().bytes, original.bytes);
        assert!(fixture
            .catalog()
            .remove_checked(Some(vec![a.id]), true, Some(true), Some(original.revision))
            .await
            .is_err());
        assert!(fixture.0.join(new).is_file());
        assert!(cache.pending().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn interrupted_cleanup_resumes_exact_files_and_preserves_other_chats() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (deleted, surviving, unassigned) = (fixture.image(), fixture.image(), fixture.image());
        cache
            .link(&chat("other"), std::slice::from_ref(&surviving))
            .await
            .unwrap();
        // Simulate termination immediately after the atomic ownership commit.
        let retry = deleted.clone();
        cache
            .run(move |root, index| {
                index.unlink = vec![retry];
                index.galleries = vec!["one".into()];
                index.journals.insert("one".into(), true);
                index.save(root)
            })
            .await
            .unwrap();
        let reopened = fixture.catalog();
        assert_eq!(reopened.pending().await.unwrap().get("one"), Some(&true));
        assert!(!fixture.0.join(deleted).exists());
        assert!(fixture.0.join(unassigned).exists());
        assert!(reopened
            .can_read(Some(&chat("other")), &surviving)
            .await
            .unwrap());
        reopened.completed(vec!["one".into()]).await.unwrap();
        assert!(fixture.catalog().pending().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn inaccessible_gallery_keeps_the_reset_pending_until_recovery() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let (deleted, surviving) = (fixture.image(), fixture.image());
        for (id, image) in [("one", &deleted), ("other", &surviving)] {
            cache
                .link(&chat(id), std::slice::from_ref(image))
                .await
                .unwrap();
        }
        let gallery = fixture.0.join(".illustrations.sqlite3");
        fs::write(&gallery, b"unreadable gallery").unwrap();
        let ids = vec![String::from("one")];
        assert!(cache
            .remove_checked(Some(ids.clone()), true, Some(true), None)
            .await
            .is_err());
        let reopened = fixture.catalog();
        assert!(reopened.pending().await.is_err());
        assert_eq!(
            reopened.pending_ids().await.unwrap(),
            BTreeSet::from([String::from("one")])
        );
        assert!(fixture.0.join(&deleted).exists());
        fs::remove_file(gallery).unwrap();
        assert_eq!(reopened.pending().await.unwrap().get("one"), Some(&true));
        reopened.completed(ids).await.unwrap();
        assert!(!fixture.0.join(&deleted).exists());
        assert!(reopened
            .can_read(Some(&chat("other")), &surviving)
            .await
            .unwrap());
    }

    #[tokio::test]
    async fn story_only_cleanup_preserves_access_and_marks_only_the_requested_story() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let a = chat("a");
        let file = fixture.image();
        cache.link(&a, std::slice::from_ref(&file)).await.unwrap();
        let revision = cache
            .summary(None)
            .await
            .unwrap()
            .chats
            .pop()
            .unwrap()
            .revision;
        cache
            .remove_checked(Some(vec![a.id.clone()]), false, Some(false), Some(revision))
            .await
            .unwrap();
        assert!(cache.can_read(Some(&a), &file).await.unwrap());
        assert_eq!(
            cache.pending().await.unwrap(),
            BTreeMap::from([("a".into(), false)])
        );
        assert!(cache
            .remove_checked(None, false, Some(true), None)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn completing_a_full_reset_requires_ack_of_the_latest_webkit_preferences() {
        let fixture = Fixture::new();
        let cache = fixture.catalog();
        let ids = vec!["one".to_string()];
        let start = cache.epoch();
        cache.invalidate_stories(&ids);
        assert!(!cache.story_valid_at("one", start));
        assert!(cache.story_valid_at("two", start));
        assert!(cache.valid_at(Some("one"), start));
        let mut receipts = vec![];
        for _ in 0..2 {
            cache
                .remove_checked(Some(ids.clone()), true, Some(true), None)
                .await
                .unwrap();
            assert!(cache.pending_ids().await.unwrap().contains("one"));
            cache.completed(ids.clone()).await.unwrap();
            receipts.push(fixture.catalog().receipts().await.unwrap()["one"].clone());
        }
        cache
            .acknowledge(BTreeSet::from([receipts.remove(0)]))
            .await
            .unwrap();
        assert_eq!(cache.receipts().await.unwrap()["one"], receipts[0]);
        cache
            .acknowledge(receipts.into_iter().collect())
            .await
            .unwrap();
        assert!(fixture.catalog().receipts().await.unwrap().is_empty());
    }
}
