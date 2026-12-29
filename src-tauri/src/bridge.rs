//! Per-request transport for Janitor profiles and the optional local proxy.
use std::{
    collections::HashMap,
    future::{poll_fn, Future},
    pin::Pin,
    sync::{Arc, Mutex, MutexGuard},
};

use axum::{
    body::HttpBody,
    http::{HeaderMap, HeaderValue},
    response::Response,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};
use tauri::{ipc::Channel, State};
use tokio::sync::Notify;
use uuid::Uuid;

use crate::{cache::Chat, proxy, Lens};
use tauri::Manager;

const MAX_BODY: usize = 8 * 1024 * 1024;
// 4,800 bytes become 6,400 bytes of base64, below Tauri's 8 KiB JSON IPC threshold.
const CHUNK: usize = 4_800;

#[derive(Default)]
pub(crate) struct Pending(Mutex<HashMap<Uuid, Arc<Notify>>>);

// The map entry lives as long as the request, even if its task is dropped early.
struct Registration<'a>(&'a Pending, Uuid);

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.0.active().remove(&self.1);
    }
}

impl Pending {
    fn active(&self) -> MutexGuard<'_, HashMap<Uuid, Arc<Notify>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) async fn run<T>(
        &self,
        id: Uuid,
        transfer: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let cancel = Arc::new(Notify::new());
        {
            let mut active = self.active();
            if active.contains_key(&id) {
                return Err("A request with this ID is already in progress.".into());
            }
            if active.len() >= 8 {
                return Err("Too many requests are in progress. Try again shortly.".into());
            }
            active.insert(id, cancel.clone());
        }
        let _registration = Registration(self, id);
        tokio::select! {
            biased;
            () = cancel.notified() => Err("Request canceled.".into()),
            result = transfer => result,
        }
    }

    pub fn cancel_all(&self) {
        for pending in self.active().values() {
            pending.notify_one();
        }
    }

    fn cancel(&self, id: Uuid) {
        if let Some(cancel) = self.active().get(&id) {
            cancel.notify_one();
        }
    }
}

fn matches_endpoint(url: &str, configured: &str) -> bool {
    let Some(base) = configured.strip_suffix("/v1/chat/completions") else {
        return false;
    };
    let url = url.strip_suffix('/').unwrap_or(url);
    matches!(
        url.strip_prefix(base),
        Some("/v1/chat/completions" | "/chat/completions" | "/v1")
    )
}

#[tauri::command]
pub(crate) async fn provider_matches(
    profile: crate::accounts::Profile,
    app: tauri::AppHandle,
    url: String,
) -> Result<bool, String> {
    profile.providers(&app).matches(&url).await
}

#[tauri::command]
pub(crate) fn lens_cancel(pending: State<'_, Pending>, id: String) -> Result<(), String> {
    pending.cancel(Uuid::try_parse(&id).map_err(|_| "Invalid request ID.")?);
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)] // The parameters are the named fields of the IPC command.
pub(crate) async fn lens_fetch(
    webview: tauri::Webview,
    profile: crate::accounts::Profile,
    lens: State<'_, Lens>,
    pending: State<'_, Pending>,
    id: String,
    url: String,
    body: String,
    authorization: Option<String>,
    accept: Option<String>,
    compatibility: Option<proxy::Compatibility>,
    chat: Option<Chat>,
    image_size: Option<u32>,
    pinned_turns: Option<Vec<usize>>,
    channel: Channel<Value>,
) -> Result<(), String> {
    if body.len() > MAX_BODY
        || authorization.as_deref().unwrap_or("").len() > 8192
        || accept.as_deref().unwrap_or("").len() > 8192
    {
        return Err("The request exceeds the Janitor Lens size limit.".into());
    }
    let id = Uuid::try_parse(&id).map_err(|_| "Invalid request ID.")?;
    let mut headers = HeaderMap::new();
    for (name, value) in [(AUTHORIZATION, authorization), (ACCEPT, accept)] {
        if let Some(value) = value {
            let mut value = HeaderValue::from_str(&value).map_err(|_| "Invalid request header.")?;
            value.set_sensitive(name == AUTHORIZATION);
            headers.insert(name, value);
        }
    }

    pending
        .run(id, async {
            let mut media = profile.media.for_tab(chat, webview.label());
            media.image_size = image_size.filter(|n| matches!(*n, 512 | 1024 | 1536));
            media.pinned_turns = pinned_turns.unwrap_or_default().into_iter().collect();
            // Capture the URL and its token under one lock. The chat context
            // stays in the media store, even for a profile using the local URL.
            let local = {
                let config = lens.config.read().map_err(|_| "Could not read settings.")?;
                matches_endpoint(&url, &config.proxy_url()).then(|| config.clone())
            };
            let response = if let Some(selected) = local {
                if let Some(error) = &lens.error {
                    return Err(error.clone());
                }
                proxy::relay_local(
                    &lens.config,
                    &lens.activity,
                    &selected,
                    &media,
                    headers,
                    body.into(),
                )
                .await
            } else {
                // Revalidate the exact URL at send time. Never use a global profile
                // or fall back to a different provider if authorization was revoked.
                let endpoint = profile
                    .providers(webview.app_handle())
                    .resolve(&url, false)
                    .await?;
                let (response, report) =
                    proxy::relay(&media, &endpoint.chat, headers, body.into(), compatibility).await;
                report.record(&lens.activity);
                response
            };
            stream(response, channel).await
        })
        .await
}

async fn stream(mut response: Response, channel: Channel<Value>) -> Result<(), String> {
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.len() <= 512)
        .unwrap_or("application/octet-stream");
    let send = |frame| {
        channel
            .send(frame)
            .map_err(|_| "Could not send the response to the JanitorAI window.")
    };
    send(json!({"status": response.status().as_u16(), "contentType": content_type}))?;
    while let Some(frame) = poll_fn(|cx| Pin::new(response.body_mut()).poll_frame(cx)).await {
        let frame = frame.map_err(|_| "The response from Janitor Lens was interrupted.")?;
        let Ok(bytes) = frame.into_data() else {
            continue;
        };
        for chunk in bytes.chunks(CHUNK) {
            send(json!({"data": STANDARD.encode(chunk)}))?;
        }
    }
    send(json!({"done": true}))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::StatusCode, response::IntoResponse};
    use tauri::ipc::InvokeResponseBody;

    #[test]
    fn only_the_configured_token_and_paths_are_accepted() {
        let base = "http://127.0.0.1:8765/token";
        let configured = format!("{base}/v1/chat/completions");
        for path in ["/v1", "/v1/chat/completions", "/chat/completions/"] {
            assert!(matches_endpoint(&format!("{base}{path}"), &configured));
        }
        for url in [
            "http://127.0.0.1:8765/wrong/v1",
            "http://127.0.0.1:8765/token/v1?redirect=abc",
            "http://127.0.0.1:8765/token/v1/../v1",
            "http://127.0.0.1:8766/token/v1",
            "http://example.org/token/v1",
        ] {
            assert!(!matches_endpoint(url, &configured));
        }
    }

    #[tokio::test]
    async fn cancellation_drops_transfer_and_releases_registration() {
        let requests = Pending::default();
        let id = Uuid::new_v4();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let transfer = requests.run::<()>(id, async {
            tx.send(()).unwrap();
            std::future::pending().await
        });
        let cancel = async {
            rx.await.unwrap();
            assert!(requests.run(id, async { Ok(()) }).await.is_err());
            requests.cancel(id);
        };
        let (result, ()) = tokio::join!(transfer, cancel);
        assert_eq!(result.unwrap_err(), "Request canceled.");
        requests.run(id, async { Ok(()) }).await.unwrap();
        assert!(requests.active().is_empty());
    }

    #[tokio::test]
    async fn ipc_frames_keep_status_and_every_byte_under_the_direct_delivery_limit() {
        let expected = "Привет 🎈\n".repeat(1300);
        let frames = Arc::new(Mutex::new(Vec::new()));
        let output = frames.clone();
        let channel = Channel::new(move |event| {
            let InvokeResponseBody::Json(json) = event else {
                panic!("expected JSON channel frame")
            };
            assert!(json.len() < 8192);
            output
                .lock()
                .unwrap()
                .push(serde_json::from_str::<Value>(&json).unwrap());
            Ok(())
        });
        let response = (
            StatusCode::ACCEPTED,
            [(CONTENT_TYPE, "text/event-stream")],
            expected.clone(),
        )
            .into_response();
        stream(response, channel).await.unwrap();
        let frames = frames.lock().unwrap();
        assert_eq!(
            frames[0],
            json!({"status":202, "contentType":"text/event-stream"})
        );
        assert_eq!(frames.last().unwrap(), &json!({"done":true}));
        let mut bytes = Vec::new();
        for frame in &frames[1..frames.len() - 1] {
            let chunk = STANDARD.decode(frame["data"].as_str().unwrap()).unwrap();
            assert!(chunk.len() <= CHUNK);
            bytes.extend(chunk);
        }
        assert_eq!(bytes, expected.as_bytes());
    }
}
