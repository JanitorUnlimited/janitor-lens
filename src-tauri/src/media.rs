use crate::cache::{valid_image as valid_id, Catalog, Chat};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader, Limits};
use std::{
    collections::HashMap,
    io::Cursor,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::{
    fs,
    sync::{OnceCell, Semaphore, SemaphorePermit},
};
use uuid::Uuid;

pub const MAX_FILE: usize = 8 * 1024 * 1024;
pub const MAX_TEXT: usize = 128 * 1024;
// Keep text metadata inside the file so the existing UUID catalog can own,
// share and remove it atomically, along with older images.
pub(crate) const TEXT_HEADER: &[u8] = b"LensText\x01\0";
const MAX_PIXELS: u64 = 24_000_000;
const INVALID: &str = "Could not read the image. Paste a PNG, JPEG, or WebP image.";
const INVALID_TEXT: &str = "Choose a nonempty UTF-8 text or Markdown file up to 128 KiB.";
const SAVE_ERROR: &str = "Could not save the attachment to disk.";
const UNAVAILABLE: &str = "The attachment is unavailable on this device.";
// Shared by every tab and the demo. Reserve a minimum per item so thousands of
// small inputs cannot turn the draft metadata into an unbounded allocation.
static STAGING: Semaphore = Semaphore::const_new(128 * 1024 * 1024);
static DECODERS: Semaphore = Semaphore::const_new(2);

#[derive(serde::Serialize)]
pub struct TextFile {
    pub name: String,
    pub text: String,
}

impl TextFile {
    fn validate(&self) -> Result<(), String> {
        if self.name.len() > 255
            || self.name.contains(['/', '\\'])
            || self.name.chars().any(char::is_control)
            || !self.name.rsplit_once('.').is_some_and(|(_, ext)| {
                ["txt", "md", "markdown"]
                    .iter()
                    .any(|e| ext.eq_ignore_ascii_case(e))
            })
            || self.text.is_empty()
            || self.text.len() > MAX_TEXT
            || self
                .text
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        {
            return Err(INVALID_TEXT.into());
        }
        Ok(())
    }

    fn encode(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        Ok([
            TEXT_HEADER,
            self.name.as_bytes(),
            b"\0",
            self.text.as_bytes(),
        ]
        .concat())
    }

    fn decode(bytes: &[u8]) -> Result<Self, String> {
        let body = bytes.strip_prefix(TEXT_HEADER).ok_or(INVALID_TEXT)?;
        let (name, text) = std::str::from_utf8(body)
            .ok()
            .and_then(|s| s.split_once('\0'))
            .ok_or(INVALID_TEXT)?;
        let result = Self {
            name: name.into(),
            text: text.into(),
        };
        result.validate()?;
        Ok(result)
    }
}

struct Draft {
    owner: Arc<str>,
    chat: Option<Chat>,
    bytes: Arc<[u8]>,
    // Reserve the draft's budget until the last copy is dropped.
    _permit: Arc<SemaphorePermit<'static>>,
    epoch: u64,
    saved: Arc<OnceCell<()>>,
}

impl Draft {
    fn allowed(&self, target: &MediaStore) -> bool {
        // A newly created chat can receive its ID only when the first turn is
        // saved. Never use that exception to transfer between existing chats.
        target
            .owner
            .as_ref()
            .is_none_or(|owner| owner == &self.owner)
            && self.chat.as_ref().is_none_or(|source| {
                target
                    .chat
                    .as_ref()
                    .is_some_and(|chat| chat.id == source.id)
            })
            && target.catalog.valid_at(
                target.chat.as_ref().map(|chat| chat.id.as_str()),
                self.epoch,
            )
    }

    async fn persist(&self, id: &str, target: &MediaStore) -> Result<(), String> {
        if !self.allowed(target) {
            return Err(UNAVAILABLE.into());
        }
        self.saved
            .get_or_try_init(|| {
                target
                    .catalog
                    .store_as(id, target.chat.as_ref(), self.bytes.clone(), self.epoch)
            })
            .await?;
        Ok(())
    }
}

#[derive(Default)]
struct Drafts {
    // Closing a tab invalidates its session even if a decoder is still running.
    sessions: HashMap<String, Arc<str>>,
    items: HashMap<String, Arc<Draft>>,
}

#[derive(Clone)]
pub struct MediaStore {
    root: PathBuf,
    catalog: Catalog,
    chat: Option<Chat>,
    owner: Option<Arc<str>>,
    drafts: Arc<Mutex<Drafts>>,
    pub(crate) image_size: Option<u32>,
    pub(crate) pinned_turns: std::collections::HashSet<usize>,
}

impl MediaStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            catalog: Catalog::new(root.clone()),
            root,
            chat: None,
            owner: None,
            drafts: Arc::default(),
            image_size: None,
            pinned_turns: Default::default(),
        }
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    fn drafts(&self) -> std::sync::MutexGuard<'_, Drafts> {
        self.drafts.lock().unwrap_or_else(|err| err.into_inner())
    }

    // Snapshot one conversation for an entire request, including older turns.
    pub fn for_chat(&self, chat: Option<Chat>) -> Self {
        Self {
            chat,
            ..self.clone()
        }
    }

    pub(crate) fn for_tab(&self, chat: Option<Chat>, owner: &str) -> Self {
        Self {
            owner: Some(Arc::from(owner)),
            ..self.for_chat(chat)
        }
    }

    pub async fn stage(&self, owner: &str, bytes: Vec<u8>) -> Result<String, String> {
        if bytes.len() > MAX_FILE {
            return Err("The image exceeds the 8 MB limit.".into());
        }
        self.stage_bytes(owner, bytes, true).await
    }

    pub async fn stage_text(&self, owner: &str, file: TextFile) -> Result<String, String> {
        self.stage_bytes(owner, file.encode()?, false).await
    }

    async fn stage_bytes(
        &self,
        owner: &str,
        bytes: Vec<u8>,
        image: bool,
    ) -> Result<String, String> {
        let chat = self.chat.as_ref().map(Chat::checked).transpose()?;
        let memory = STAGING
            .try_acquire_many(bytes.len().max(64 * 1024) as u32)
            .map_err(|_| "Too many unsent files. Send or remove some attachments first.")?;
        let session = self
            .drafts()
            .sessions
            .entry(owner.to_owned())
            .or_insert_with(|| Arc::from(owner))
            .clone();
        let draft = Draft {
            owner: session,
            chat,
            bytes: bytes.into(),
            _permit: Arc::new(memory),
            epoch: self.catalog.epoch(),
            saved: Arc::new(OnceCell::new()),
        };
        let draft = if image {
            let decoder = DECODERS.acquire().await.map_err(|_| INVALID)?;
            tokio::task::spawn_blocking(move || {
                let _decoder = decoder;
                validate(&draft.bytes).map(|_| draft)
            })
            .await
            .map_err(|_| INVALID)??
        } else {
            draft
        };
        let mut drafts = self.drafts();
        if !draft.allowed(self)
            || !drafts
                .sessions
                .get(owner)
                .is_some_and(|s| Arc::ptr_eq(s, &draft.owner))
        {
            return Err("This draft was closed.".into());
        }
        let id = Uuid::new_v4().to_string();
        drafts.items.insert(id.clone(), Arc::new(draft));
        Ok(id)
    }

    pub fn discard(&self, owner: &str, ids: Option<&[String]>) {
        let mut drafts = self.drafts();
        if let Some(ids) = ids {
            for id in ids {
                if drafts
                    .items
                    .get(id)
                    .is_some_and(|d| d.owner.as_ref() == owner)
                {
                    drafts.items.remove(id);
                }
            }
        } else {
            drafts.sessions.remove(owner);
            drafts.items.retain(|_, d| d.owner.as_ref() != owner);
        }
    }

    // Native cleanup also covers tabs that cannot process a UI event, e.g.
    // when WebKit suspended them. An accepted in-flight save rechecks its epoch.
    pub(crate) fn prune_drafts(&self) {
        self.drafts().items.retain(|_, draft| {
            self.catalog
                .valid_at(draft.chat.as_ref().map(|c| c.id.as_str()), draft.epoch)
        });
    }

    pub async fn commit(&self, ids: &[String]) -> Result<(), String> {
        let pending: Vec<_> = {
            let drafts = self.drafts();
            ids.iter()
                .filter_map(|id| {
                    drafts
                        .items
                        .get(id)
                        .map(|draft| (id.clone(), draft.clone()))
                })
                .collect()
        };
        if pending.is_empty() {
            return Ok(());
        }
        let target = self.clone();
        // After a send is acknowledged, finish publishing the marker even if
        // the IPC caller disappears. Concurrent acknowledgments share OnceCell.
        tokio::spawn(async move {
            for (id, draft) in pending {
                draft.persist(&id, &target).await?;
                target.drafts().items.remove(&id);
            }
            Ok(())
        })
        .await
        .map_err(|_| SAVE_ERROR)?
    }

    #[cfg(test)]
    pub async fn save(&self, bytes: Vec<u8>) -> Result<String, String> {
        let id = self.stage("fixture", bytes).await?;
        self.commit(std::slice::from_ref(&id)).await?;
        Ok(id)
    }

    // Copying a marker for the external browser is also a draft. Share
    // its memory with the proxy until the provider accepts the request.
    #[cfg(any(test, not(feature = "public-build")))]
    pub fn export_to(&self, id: &str, target: &Self) -> Result<(), String> {
        let draft = self.drafts().items.get(id).cloned().ok_or(INVALID)?;
        let mut drafts = target.drafts();
        if draft.saved.get().is_none() {
            drafts.items.entry(id.to_owned()).or_insert_with(|| {
                Arc::new(Draft {
                    owner: draft.owner.clone(),
                    chat: None,
                    bytes: draft.bytes.clone(),
                    _permit: draft._permit.clone(),
                    epoch: target.catalog.epoch(),
                    saved: draft.saved.clone(),
                })
            });
        }
        Ok(())
    }

    #[cfg(any(test, not(feature = "public-build")))]
    pub fn clear_demo(&self) {
        *self.drafts() = Drafts::default();
        // Remove temporary files left by versions that used disk-backed demos.
        if let Ok(files) = std::fs::read_dir(&self.root) {
            for file in files.flatten() {
                if file.file_name().to_str().is_some_and(valid_id) {
                    let _ = std::fs::remove_file(file.path());
                }
            }
        }
    }

    pub async fn data_url(&self, id: &str) -> Result<String, String> {
        let bytes = self.bytes(id).await?;
        data_url(&bytes)
    }

    pub async fn read_text(&self, id: &str) -> Result<TextFile, String> {
        let bytes = self.bytes(id).await?;
        TextFile::decode(&bytes)
    }

    pub(crate) async fn bytes(&self, id: &str) -> Result<Arc<[u8]>, String> {
        if !valid_id(id) {
            return Err("Invalid attachment ID.".into());
        }
        let draft = self.drafts().items.get(id).cloned();
        if let Some(draft) = draft {
            if !draft.allowed(self) {
                return Err(UNAVAILABLE.into());
            }
            return Ok(draft.bytes.clone());
        }
        // A discarded draft has no file. Avoid opening the catalog or creating
        // its lock file when a stale preview asks for that marker.
        let path = self.root.join(id);
        let meta = fs::symlink_metadata(&path).await.map_err(|_| UNAVAILABLE)?;
        if !meta.is_file() || meta.len() > MAX_FILE as u64 {
            return Err(INVALID.into());
        }
        if !self.catalog.can_read(self.chat.as_ref(), id).await? {
            return Err("The attachment is unavailable in this chat.".into());
        }
        let bytes = fs::read(path).await.map_err(|_| UNAVAILABLE)?;
        if bytes.len() > MAX_FILE {
            return Err(INVALID.into());
        }
        Ok(bytes.into())
    }
}

pub(crate) fn data_url(bytes: &[u8]) -> Result<String, String> {
    let mime = format_of(bytes)?.to_mime_type();
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

pub(crate) fn format_of(bytes: &[u8]) -> Result<ImageFormat, String> {
    match image::guess_format(bytes) {
        Ok(f @ (ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)) => Ok(f),
        _ => Err(INVALID.into()),
    }
}

pub(crate) fn validate(bytes: &[u8]) -> Result<(), String> {
    let format = format_of(bytes)?;
    let reader = || ImageReader::with_format(Cursor::new(bytes), format);
    let (w, h) = reader().into_dimensions().map_err(|_| INVALID)?;
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err("Choose an image of 24 megapixels or less.".into());
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(192 * 1024 * 1024);
    let mut decoder = reader();
    decoder.limits(limits);
    decoder.decode().map(|_| ()).map_err(|_| INVALID.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageFormat};

    fn png() -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(8, 4)
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    fn chat(id: &str) -> Chat {
        Chat {
            id: id.into(),
            title: "Test conversation".into(),
        }
    }

    #[tokio::test]
    async fn unconfirmed_markers_cannot_change_conversation_or_recreate_cleared_files() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = MediaStore::new(root.clone());
        let a = store.for_chat(Some(chat("a")));
        let b = store.for_chat(Some(chat("b")));
        let image = a.stage("tab", png()).await.unwrap();
        let accepted = std::slice::from_ref(&image);
        assert!(b.bytes(&image).await.is_err());
        assert!(b.commit(accepted).await.is_err());
        assert!(!root.join(&image).exists());
        a.commit(accepted).await.unwrap();
        assert!(b.bytes(&image).await.is_err());
        assert_eq!(store.catalog().summary(None).await.unwrap().chats.len(), 1);
        store.catalog().link(&chat("b"), accepted).await.unwrap();
        assert!(b.bytes(&image).await.is_ok());
        let stale = a.stage("tab", png()).await.unwrap();
        let valid = b.stage("tab", png()).await.unwrap();
        store.catalog().clear(Some("a")).await.unwrap();
        assert!(a.commit(std::slice::from_ref(&stale)).await.is_err());
        assert!(a.bytes(&stale).await.is_err());
        store.prune_drafts();
        assert!(!store.drafts().items.contains_key(&stale));
        assert!(!root.join(stale).exists());
        b.commit(std::slice::from_ref(&valid)).await.unwrap();
        assert!(b.bytes(&image).await.is_ok());
        assert!(b.bytes(&valid).await.is_ok());
        let fresh = a.stage("tab", png()).await.unwrap();
        a.commit(std::slice::from_ref(&fresh)).await.unwrap();
        assert!(a.bytes(&fresh).await.is_ok());
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn staged_edits_preview_and_discard_without_touching_disk() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = MediaStore::new(root.clone());
        let scoped = store.for_chat(Some(chat("one")));
        let original = scoped.stage("tab-a", png()).await.unwrap();
        let replacement = scoped.stage("tab-a", png()).await.unwrap();
        let other = scoped.stage("tab-b", png()).await.unwrap();
        assert_ne!(original, replacement);
        assert_eq!(
            scoped.data_url(&original).await.unwrap(),
            data_url(&png()).unwrap()
        );
        assert_eq!(
            scoped.data_url(&replacement).await.unwrap(),
            data_url(&png()).unwrap()
        );
        store.discard("tab-a", Some(&[original.clone(), other.clone()]));
        assert!(scoped.data_url(&original).await.is_err());
        assert!(scoped.data_url(&replacement).await.is_ok());
        assert!(scoped.data_url(&other).await.is_ok());
        scoped.discard("tab-a", None);
        assert!(scoped.data_url(&replacement).await.is_err());
        assert!(scoped.data_url(&other).await.is_ok());
        store.discard("tab-b", None);
        store
            .commit(&[original, replacement, other, Uuid::new_v4().to_string()])
            .await
            .unwrap();
        assert!(!root.exists());
    }

    #[tokio::test]
    async fn first_send_can_assign_a_new_chat_id_only_in_the_originating_tab() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = MediaStore::new(root.clone());
        let pasted = store.for_tab(None, "tab");
        let sent = store.for_tab(Some(chat("after")), "tab");
        let other = store.for_tab(Some(chat("after")), "tab2");
        let old = pasted.stage("tab", png()).await.unwrap();
        let id = pasted.stage("tab", png()).await.unwrap();
        let ids = [id.clone(), id.clone()];
        assert!(other.bytes(&id).await.is_err());
        assert!(other.commit(&ids).await.is_err());
        assert!(sent.bytes(&id).await.is_ok());
        store.catalog().clear(None).await.unwrap();
        store.prune_drafts();
        assert!(pasted.bytes(&id).await.is_ok());
        let (one, two) = tokio::join!(sent.commit(&ids), sent.commit(&ids));
        one.unwrap();
        two.unwrap();
        assert_eq!(fs::read(root.join(&id)).await.unwrap(), png());
        assert!(!root.join(&old).exists());
        assert!(pasted.data_url(&old).await.is_ok());
        assert!(other.bytes(&id).await.is_ok());
        let summary = store.catalog().summary(None).await.unwrap();
        assert_eq!((summary.files, summary.chats.len()), (1, 1));
        assert_eq!(summary.chats[0].id, "after");
        store.discard("tab", None);
        let reopened = MediaStore::new(root.clone());
        assert!(reopened.data_url(&id).await.is_err());
        assert!(reopened
            .for_chat(Some(chat("after")))
            .data_url(&id)
            .await
            .is_ok());
        store.catalog().clear(Some("after")).await.unwrap();
        sent.commit(&ids).await.unwrap();
        assert!(!root.join(&id).exists());
        assert!(store.data_url(&id).await.is_err());
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn unscoped_proxy_cannot_reassign_a_draft_or_restore_cleared_links() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = MediaStore::new(root.clone());
        let source = store.for_chat(Some(chat("source")));
        let fork = store.for_chat(Some(chat("fork")));
        let id = source.stage("tab", png()).await.unwrap();
        assert!(store.commit(std::slice::from_ref(&id)).await.is_err());
        source.commit(std::slice::from_ref(&id)).await.unwrap();
        assert_eq!(
            store.catalog().summary(None).await.unwrap().chats[0].id,
            "source"
        );
        assert!(fork.data_url(&id).await.is_err());
        store
            .catalog()
            .link(&chat("fork"), std::slice::from_ref(&id))
            .await
            .unwrap();
        assert!(fork.data_url(&id).await.is_ok());
        store.catalog().clear(Some("source")).await.unwrap();
        source.commit(std::slice::from_ref(&id)).await.unwrap();
        assert!(source.data_url(&id).await.is_err());
        assert!(fork.data_url(&id).await.is_ok());
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn failed_commit_keeps_the_draft_available_for_retry() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let store = MediaStore::new(root.clone());
        let id = store.stage("tab", png()).await.unwrap();
        fs::write(&root, b"unavailable").await.unwrap();
        assert!(store.commit(std::slice::from_ref(&id)).await.is_err());
        assert!(store.data_url(&id).await.is_ok());
        fs::remove_file(&root).await.unwrap();
        store.commit(std::slice::from_ref(&id)).await.unwrap();
        assert_eq!(fs::read(root.join(id)).await.unwrap(), png());
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn supported_images_survive_reopening_the_store() {
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP] {
            let mut out = Cursor::new(Vec::new());
            DynamicImage::new_rgb8(5, 3)
                .write_to(&mut out, format)
                .unwrap();
            let bytes = out.into_inner();
            let expected = format!(
                "data:{};base64,{}",
                format.to_mime_type(),
                STANDARD.encode(&bytes)
            );
            let id = MediaStore::new(path.clone()).save(bytes).await.unwrap();
            assert_eq!(
                MediaStore::new(path.clone()).data_url(&id).await.unwrap(),
                expected
            );
        }
        fs::remove_dir_all(path).await.unwrap();
    }

    #[tokio::test]
    async fn only_exported_images_survive_demo_cleanup() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let temporary = MediaStore::new(root.join("demo"));
        let permanent = MediaStore::new(root.join("images"));
        let copied = temporary.stage("demo", png()).await.unwrap();
        let discarded = temporary.stage("demo", png()).await.unwrap();
        assert!(!root.exists());
        temporary.export_to(&copied, &permanent).unwrap();
        temporary.export_to(&copied, &permanent).unwrap();
        assert!(!root.exists());
        assert!(temporary.data_url(&copied).await.is_ok());
        assert!(permanent.data_url(&copied).await.is_ok());
        assert!(permanent.data_url(&discarded).await.is_err());
        assert!(!root.exists());
        permanent
            .commit(std::slice::from_ref(&copied))
            .await
            .unwrap();
        temporary.export_to(&copied, &permanent).unwrap();
        assert!(!permanent.drafts().items.contains_key(&copied));
        let pending = temporary.stage("demo", png()).await.unwrap();
        temporary.export_to(&pending, &permanent).unwrap();
        temporary.clear_demo();
        assert!(temporary.data_url(&copied).await.is_err());
        assert!(temporary.data_url(&pending).await.is_err());
        assert!(permanent.data_url(&pending).await.is_ok());
        assert!(permanent.data_url(&discarded).await.is_err());
        assert_eq!(
            permanent
                .catalog()
                .summary(None)
                .await
                .unwrap()
                .unassigned
                .files,
            1
        );
        assert!(permanent.data_url(&copied).await.is_ok());
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn rejects_invalid_bytes_and_paths() {
        let store = MediaStore::new(std::env::temp_dir());
        assert!(store.save(b"\x89PNG\r\n\x1a\n".to_vec()).await.is_err());
        assert!(store.save(vec![0; MAX_FILE + 1]).await.is_err());
        assert!(!valid_id("../file"));
        assert!(!valid_id("/etc/hosts"));
        assert!(!valid_id(&Uuid::new_v4().simple().to_string()));
        assert!(store.data_url(&Uuid::new_v4().to_string()).await.is_err());
    }
}
