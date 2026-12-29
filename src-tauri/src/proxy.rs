use std::{
    sync::{Arc, LazyLock, RwLock},
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{alternatives::Protocol, compatible, config::Config, media::MediaStore};

#[derive(serde::Deserialize, Copy, Clone)]
pub(crate) struct Compatibility {
    mode: compatible::Mode,
    protocol: Option<Protocol>,
    #[serde(default)]
    buffered: bool,
}

const MIB: usize = 1024 * 1024;
const MAX_IMAGES: usize = 16;
const MAX_IMAGE_DATA: usize = 48 * MIB;
const MAX_TEXT_FILES: usize = 16;
const MAX_TEXT_DATA: usize = 256 * 1024;

// A single in-memory receipt. No URL paths, user data, keys, prompts or responses.
#[derive(Clone, serde::Serialize)]
pub struct Report {
    provider: String,
    status: u16,
    images: usize,
    time: u64,
    hint: &'static str,
}
pub type Activity = Arc<RwLock<Option<Report>>>;

impl Report {
    pub(crate) fn record(self, activity: &Activity) {
        if let Ok(mut latest) = activity.write() {
            *latest = Some(self);
        }
    }
}

#[derive(Clone)]
struct Proxy {
    activity: Activity,
    config: Arc<RwLock<Config>>,
    media: MediaStore,
}

// Only connections are pooled. The destination and authorization are supplied
// together for each request and are never saved as client defaults.
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(300))
        .build()
        .expect("HTTP client initialization failed")
});

pub fn router(config: Arc<RwLock<Config>>, media: MediaStore, activity: Activity) -> Router {
    // Accept both forms of the proxy setting: full endpoint or base + appended path.
    let mut app = Router::new();
    for path in ["v1/chat/completions", "chat/completions", "v1"] {
        app = app.route(
            &format!("/{{token}}/{path}"),
            post(forward).options(|| async { StatusCode::NO_CONTENT }),
        );
    }
    app.with_state(Proxy {
        activity,
        config,
        media,
    })
    .layer(DefaultBodyLimit::max(8 * MIB))
    .layer(middleware::from_fn(cors))
}

async fn cors(req: Request, next: Next) -> Response {
    let Some(origin) = req.headers().get(header::ORIGIN).cloned() else {
        return next.run(req).await;
    };
    if !matches!(
        origin.to_str(),
        Ok("https://janitorai.com" | "https://www.janitorai.com")
    ) {
        return StatusCode::FORBIDDEN.into_response();
    }

    // Permit custom preflight headers from the trusted page. Only Authorization and
    // Accept cross the second boundary from this proxy to the model provider.
    let requested = req
        .headers()
        .get(header::ACCESS_CONTROL_REQUEST_HEADERS)
        .cloned();
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("POST, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
        HeaderValue::from_static("true"),
    );
    headers.insert(
        "access-control-allow-private-network",
        HeaderValue::from_static("true"),
    );
    if let Some(requested) = requested {
        headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, requested);
    }
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    response
}

#[derive(Debug)]
struct ProxyError(StatusCode, &'static str);

impl IntoResponse for ProxyError {
    fn into_response(self) -> Response {
        (
            self.0,
            Json(json!({"error": {"message": self.1, "type": "local_proxy_error"}})),
        )
            .into_response()
    }
}

async fn forward(
    State(proxy): State<Proxy>,
    axum::extract::Path(token): axum::extract::Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ProxyError> {
    let selected = {
        let config = proxy.config.read().map_err(|_| {
            ProxyError(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not read the provider settings.",
            )
        })?;
        if token != config.token {
            return Err(ProxyError(
                StatusCode::NOT_FOUND,
                "Copy the current proxy URL from Lens tools.",
            ));
        }
        config.clone()
    };
    Ok(relay_local(
        &proxy.config,
        &proxy.activity,
        &selected,
        &proxy.media,
        headers,
        body,
    )
    .await)
}

/// Both the browser and the native bridge pass the exact configuration
/// snapshot whose token authenticated the request. Never reselect an upstream.
pub(crate) async fn relay_local(
    config: &RwLock<Config>,
    activity: &Activity,
    selected: &Config,
    media: &MediaStore,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (response, report) = relay(media, &selected.upstream_url, headers, body, None).await;
    // A response from an old provider must not overwrite the new profile's status.
    if let Ok(current) = config.read() {
        if current.token == selected.token {
            report.record(activity);
        }
    }
    response
}

/// The caller must pass the validated endpoint selected for this specific request.
pub(crate) async fn relay(
    media: &MediaStore,
    endpoint: &str,
    headers: HeaderMap,
    body: Bytes,
    compatibility: Option<Compatibility>,
) -> (Response, Report) {
    let mut images = 0;
    let result = request_provider(media, endpoint, headers, body, &mut images, compatibility).await;
    let (status, hint) = match &result {
        Ok(res) => (
            res.status(),
            match res.status().as_u16() {
                401 => "Check your API key",
                403 => "Check your plan and access to this model",
                404 => "Check the URL and model ID",
                429 => "Check your quota and rate limits",
                400 | 422 => "Check the model and request format",
                500..=599 => "Provider error",
                _ => "",
            },
        ),
        Err(e) => (e.0, e.1),
    };
    let report = Report {
        provider: url::Url::parse(endpoint)
            .ok()
            .and_then(|url| url.host_str().map(str::to_owned))
            .unwrap_or_default(),
        status: status.as_u16(),
        images,
        time: std::time::UNIX_EPOCH
            .elapsed()
            .unwrap_or_default()
            .as_secs(),
        hint,
    };
    (result.into_response(), report)
}

async fn request_provider(
    media: &MediaStore,
    endpoint: &str,
    mut headers: HeaderMap,
    body: Bytes,
    images: &mut usize,
    compatibility: Option<Compatibility>,
) -> Result<Response, ProxyError> {
    let mut payload: Value = serde_json::from_slice(&body)
        .map_err(|_| ProxyError(StatusCode::BAD_REQUEST, "Invalid JSON."))?;
    let expanded = expand_images(&mut payload, media).await?;
    *images = payload["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .filter(|p| p["type"] == "image_url")
        .count();
    let protocol = compatibility.and_then(|c| c.protocol);
    let mut expect_stream = false;
    if let Some(options) = compatibility {
        let mode = match protocol {
            Some(Protocol::Responses) => compatible::Mode::Standard,
            Some(Protocol::Completions) => compatible::Mode::Plain,
            None => options.mode,
        };
        let limit = payload["max_tokens"]
            .as_u64()
            .or_else(|| payload["max_completion_tokens"].as_u64());
        compatible::normalize(&mut payload, mode).map_err(|_| {
            let hint = if mode == compatible::Mode::Plain && *images > 0 {
                "Reset the old text-only format in Lens Settings → Models to send attachments."
            } else {
                "The selected format does not support these messages. Check the model, roles, and attachments."
            };
            ProxyError(StatusCode::UNPROCESSABLE_ENTITY, hint)
        })?;
        expect_stream = payload["stream"] == true;
        if options.buffered || protocol.is_some() {
            if let Some(object) = payload.as_object_mut() {
                object.remove("stream_options");
            }
            payload["stream"] = false.into();
            headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
        }
        if let Some(Protocol::Completions) = protocol {
            if let Some(limit) = limit.filter(|n| *n > 0) {
                payload["max_tokens"] = limit.into();
            }
        }
    }
    let request = if let Some(protocol) = protocol {
        // Change only the final method under the approved base. The site and
        // the model can't redirect a key to another provider.
        let base = endpoint
            .strip_suffix("/chat/completions")
            .ok_or(ProxyError(
                StatusCode::BAD_REQUEST,
                "Check the API base URL.",
            ))?;
        let path = match protocol {
            Protocol::Responses => "responses",
            Protocol::Completions => "completions",
        };
        payload = protocol
            .request(payload)
            .map_err(|msg| ProxyError(StatusCode::UNPROCESSABLE_ENTITY, msg))?;
        HTTP.post(format!("{base}/{path}"))
    } else {
        HTTP.post(endpoint)
    };
    // A missing historical marker still needs to become a placeholder, even
    // when the final request contains no images.
    let mut request =
        if expanded.attempts > 0 || expanded.file_attempts > 0 || compatibility.is_some() {
            request.json(&payload)
        } else {
            request
                .header(header::CONTENT_TYPE, "application/json")
                .body(body)
        };
    drop(payload);
    for name in [header::AUTHORIZATION, header::ACCEPT] {
        if let Some(value) = headers.get(&name) {
            request = request.header(name, value);
        }
    }
    let upstream = request.send().await.map_err(|err| {
        if err.is_timeout() {
            ProxyError(
                StatusCode::GATEWAY_TIMEOUT,
                "The provider did not respond in time.",
            )
        } else {
            ProxyError(
                StatusCode::BAD_GATEWAY,
                "Could not connect to the provider. Check the URL in settings.",
            )
        }
    })?;
    if upstream.status().is_success() {
        // Provider acceptance is the first point at which a staged attachment
        // belongs on disk. A local write failure must not cause a second POST.
        if !expanded.ids.is_empty() && media.commit(&expanded.ids).await.is_err() {
            eprintln!(
                "The provider accepted the request, but Lens could not save its attachments."
            );
        }
        if protocol.is_some() {
            return adapt_json(upstream, protocol, expect_stream).await;
        }
        let mime = upstream
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        if expect_stream
            && !mime.starts_with("text/event-stream")
            && (mime.contains("json") || compatibility.is_some_and(|options| options.buffered))
        {
            return adapt_json(upstream, None, true).await;
        }
    }
    Ok(streaming_response(upstream))
}

// Some compatible servers always return one JSON document. Satisfy Janitor's
// original streaming contract from that same response, never a second POST.
async fn adapt_json(
    mut upstream: reqwest::Response,
    protocol: Option<Protocol>,
    stream: bool,
) -> Result<Response, ProxyError> {
    let mut bytes = Vec::new();
    while let Some(chunk) = upstream.chunk().await.map_err(|_| {
        ProxyError(
            StatusCode::BAD_GATEWAY,
            "The provider’s response ended unexpectedly.",
        )
    })? {
        if bytes.len() + chunk.len() > 16 * MIB {
            return Err(ProxyError(
                StatusCode::BAD_GATEWAY,
                "The provider’s response exceeds the 16 MiB limit.",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    if let Some(protocol) = protocol {
        let chat = protocol
            .response(&bytes)
            .map_err(|msg| ProxyError(StatusCode::BAD_GATEWAY, msg))?;
        if !stream {
            return Ok(([(header::CACHE_CONTROL, "no-store")], Json(chat)).into_response());
        }
        bytes = serde_json::to_vec(&chat)
            .map_err(|_| ProxyError(StatusCode::BAD_GATEWAY, "Invalid API response."))?;
    }
    let sse = compatible::json_to_sse(&bytes).map_err(|_| {
        ProxyError(
            StatusCode::BAD_GATEWAY,
            "Expected a Chat Completions JSON response.",
        )
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/event-stream"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        sse,
    )
        .into_response())
}

fn streaming_response(upstream: reqwest::Response) -> Response {
    let mut response = Response::builder()
        .status(upstream.status())
        .header(header::CACHE_CONTROL, "no-store");
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_ENCODING,
        header::RETRY_AFTER,
    ] {
        if let Some(value) = upstream.headers().get(&name) {
            response = response.header(name, value);
        }
    }
    // Pass SSE frames through as they arrive. A disconnected client drops the upstream stream.
    response
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap()
}

#[derive(Debug, Default)]
struct ImageBudget {
    attempts: usize,
    size: usize,
    file_attempts: usize,
    text_size: usize,
    ids: Vec<String>,
}

impl ImageBudget {
    async fn load_text(&mut self, media: &MediaStore, id: &str) -> Result<String, ProxyError> {
        if self.file_attempts >= MAX_TEXT_FILES {
            return Err(ProxyError(
                StatusCode::PAYLOAD_TOO_LARGE,
                "This message contains more than 16 text files.",
            ));
        }
        self.file_attempts += 1;
        let file = media.read_text(id).await.map_err(|_| {
            ProxyError(
                StatusCode::UNPROCESSABLE_ENTITY,
                "A text attachment is unavailable. Remove it or attach the file again.",
            )
        })?;
        if self.text_size + file.text.len() > MAX_TEXT_DATA {
            return Err(ProxyError(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Text files in this message exceed the combined 256 KiB limit.",
            ));
        }
        self.text_size += file.text.len();
        if !self.ids.iter().any(|seen| seen == id) {
            self.ids.push(id.to_owned());
        }
        Ok(format!(
            "\n[Attached file: {}]\n{}\n[End of attachment]\n",
            file.name, file.text
        ))
    }

    async fn load(&mut self, media: &MediaStore, id: &str) -> Result<String, ProxyError> {
        // Bound filesystem reads even for a long history of missing attachments.
        if self.attempts >= MAX_IMAGES {
            return Err(ProxyError(
                StatusCode::PAYLOAD_TOO_LARGE,
                "This message contains more than 16 images. Remove some attachments.",
            ));
        }
        self.attempts += 1;
        if self.size < MAX_IMAGE_DATA {
            let url = media.request_image_url(id).await.map_err(|_| {
                ProxyError(StatusCode::UNPROCESSABLE_ENTITY, "This attachment is unavailable on this device. Remove the marker or paste the image again.")
            })?;
            self.size += url.len();
            if self.size <= MAX_IMAGE_DATA {
                if !self.ids.iter().any(|seen| seen == id) {
                    self.ids.push(id.to_owned());
                }
                return Ok(url);
            }
        }
        Err(ProxyError(
            StatusCode::PAYLOAD_TOO_LARGE,
            "The encoded images in this request exceed the combined 48 MiB limit.",
        ))
    }
}

/// Run the same attachment conversion for the offline preview, without an HTTP call.
#[cfg(any(test, not(feature = "public-build")))]
pub(crate) async fn transform(payload: &mut Value, media: &MediaStore) -> Result<(), String> {
    expand_images(payload, media)
        .await
        .map(|_| ())
        .map_err(|error| error.1.to_owned())
}

async fn expand_images(payload: &mut Value, media: &MediaStore) -> Result<ImageBudget, ProxyError> {
    let messages = payload
        .get_mut("messages")
        .and_then(Value::as_array_mut)
        .ok_or(ProxyError(
            StatusCode::BAD_REQUEST,
            "Expected a Chat Completions messages array.",
        ))?;
    let mut budget = ImageBudget::default();
    // Reserve room for the current turn, then pinned turns, then recent
    // history. Only the order of local reads changes, never the transcript.
    let mut turns: Vec<_> = messages
        .iter_mut()
        .enumerate()
        .rev()
        .filter(|(_, message)| message["role"] == "user")
        .collect();
    if !media.pinned_turns.is_empty() && turns.len() > 1 {
        turns[1..].sort_by_key(|(index, _)| !media.pinned_turns.contains(index));
    }
    for (index, (_, message)) in turns.into_iter().enumerate() {
        let historical = index > 0;
        match message.get_mut("content") {
            Some(content @ Value::String(_)) => {
                let text = content.as_str().unwrap();
                let parts = expand_text(text, media, &mut budget, historical).await?;
                if !parts.is_empty() {
                    // Keep text-only turns compatible with string-only providers.
                    *content = if text.contains(IMAGE_PREFIX) {
                        Value::Array(parts)
                    } else {
                        Value::String(parts.iter().filter_map(|p| p["text"].as_str()).collect())
                    };
                }
            }
            Some(Value::Array(parts)) => {
                for part in std::mem::take(parts) {
                    if part["type"] == "text" {
                        if let Some(text) = part["text"].as_str() {
                            let expanded =
                                expand_text(text, media, &mut budget, historical).await?;
                            if !expanded.is_empty() {
                                parts.extend(expanded);
                                continue;
                            }
                        }
                    }
                    parts.push(part);
                }
            }
            _ => {}
        }
    }
    Ok(budget)
}

const IMAGE_PREFIX: &str = "{{image:";
const FILE_PREFIX: &str = "{{file:";

pub fn markers(text: &str) -> impl Iterator<Item = (usize, &str)> {
    text.match_indices('{').filter_map(|(start, _)| {
        let candidate = &text[start..];
        let rest = candidate
            .strip_prefix(IMAGE_PREFIX)
            .or_else(|| candidate.strip_prefix(FILE_PREFIX))?;
        let id = rest.get(..36)?;
        let uuid = Uuid::try_parse(id).ok()?;
        (rest[36..].starts_with("}}")
            && uuid.get_version_num() == 4
            && uuid.get_variant() == uuid::Variant::RFC4122
            && uuid.to_string() == id)
            .then_some((start, id))
    })
}

// Empty result means untouched text. Keep ordinary messages as strings and ignore
// invalid markers, including malformed delimiters, paths and non-v4 UUIDs.
async fn expand_text(
    text: &str,
    media: &MediaStore,
    budget: &mut ImageBudget,
    historical: bool,
) -> Result<Vec<Value>, ProxyError> {
    let mut parts = Vec::new();
    let mut cursor = 0;
    for (start, id) in markers(text) {
        if start > cursor {
            parts.push(json!({"type":"text", "text": &text[cursor..start]}));
        }
        // Scan only the original message. Marker-like examples inside an
        // attached document must never cause a second round of file reads.
        if text[start..].starts_with(FILE_PREFIX) {
            let body = match budget.load_text(media, id).await {
                Ok(body) => body,
                Err(_) if historical => "[File unavailable]".into(),
                Err(error) => return Err(error),
            };
            parts.push(json!({"type":"text", "text":body}));
            cursor = start + FILE_PREFIX.len() + 36 + 2;
        } else {
            parts.push(match budget.load(media, id).await {
                Ok(url) => json!({"type":"image_url", "image_url": {"url": url}}),
                Err(_) if historical => json!({"type":"text", "text":"[Image unavailable]"}),
                Err(error) => return Err(error),
            });
            cursor = start + IMAGE_PREFIX.len() + 36 + 2;
        }
    }
    if cursor > 0 && cursor < text.len() {
        parts.push(json!({"type":"text", "text": &text[cursor..]}));
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Cursor, path::PathBuf};
    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };

    struct Fixture {
        activity: Activity,
        dir: PathBuf,
        media: MediaStore,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
            Self {
                activity: Activity::default(),
                media: MediaStore::new(dir.clone()),
                dir,
            }
        }

        fn chat() -> crate::cache::Chat {
            crate::cache::Chat {
                id: "chat-1".to_owned(),
                title: "Example".to_owned(),
            }
        }

        fn in_chat() -> Self {
            let mut fixture = Self::new();
            fixture.media = fixture.media.for_chat(Some(Self::chat()));
            fixture
        }

        fn png() -> Vec<u8> {
            let mut raw = Vec::new();
            image::DynamicImage::new_rgb8(4, 4)
                .write_to(&mut Cursor::new(&mut raw), image::ImageFormat::Png)
                .unwrap();
            raw
        }

        async fn stage(&self) -> (String, String) {
            let id = self.media.stage("janitor", Self::png()).await.unwrap();
            let marker = format!("{{{{image:{id}}}}}");
            (id, marker)
        }

        async fn image(&self) -> (String, String) {
            let id = self.media.save(Self::png()).await.unwrap();
            let data = self.media.data_url(&id).await.unwrap();
            (format!("{{{{image:{id}}}}}"), data)
        }

        async fn proxy(&self, upstream: String) -> String {
            let token = Uuid::new_v4().to_string();
            let app = router(
                Arc::new(RwLock::new(Config {
                    theme: Default::default(),
                    sidebar_open: false,
                    features: Default::default(),
                    token: token.clone(),
                    upstream_url: upstream,
                })),
                self.media.clone(),
                self.activity.clone(),
            );
            format!("{}/{token}", serve(app).await)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn serve(app: Router) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        endpoint
    }

    #[tokio::test]
    async fn text_files_expand_once_and_persist_only_after_acceptance() {
        let fixture = Fixture::in_chat();
        let (image_id, example) = fixture.stage().await;
        let text = format!("# Пример\n{example}");
        let id = fixture
            .media
            .stage_text(
                "janitor",
                crate::media::TextFile {
                    name: "Test.MD".into(),
                    text: text.clone(),
                },
            )
            .await
            .unwrap();
        let marker = format!("{{{{file:{id}}}}}");
        assert!(fixture.media.read_text(&image_id).await.is_err());
        assert!(fixture.media.data_url(&id).await.is_err());
        let mut mixed =
            json!({"messages":[{"role":"user","content":format!("{marker}{example}")}]});
        transform(&mut mixed, &fixture.media).await.unwrap();
        assert!(mixed["messages"][0]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains(&text));
        assert_eq!(mixed["messages"][0]["content"][1]["type"], "image_url");
        assert!(!fixture.dir.exists());
        let body = json!({"messages":[
            {"role":"system","content":marker},
            {"role":"user","content":format!("Read {marker}please")}
        ]});
        let want = format!("Read \n[Attached file: Test.MD]\n{text}\n[End of attachment]\nplease");
        let provider = serve(Router::new().route(
            "/",
            post(move |Json(body): Json<Value>| async move {
                assert_eq!(body["messages"][0]["content"], marker);
                assert_eq!(body["messages"][1]["content"], want);
                "ok"
            }),
        ))
        .await;
        let (_, receipt) = relay(
            &fixture.media,
            &provider,
            HeaderMap::new(),
            body.to_string().into(),
            None,
        )
        .await;
        assert_eq!((receipt.status, receipt.images), (200, 0));
        assert!(!fixture.dir.join(&image_id).exists());
        let reopened = MediaStore::new(fixture.dir.clone());
        assert!(reopened.read_text(&id).await.is_err());
        let reopened = reopened.for_tab(Some(Fixture::chat()), "other-tab");
        assert_eq!(reopened.read_text(&id).await.unwrap().text, text);
        assert_eq!(reopened.catalog().summary(None).await.unwrap().files, 1);
        reopened.catalog().clear(Some("chat-1")).await.unwrap();
        assert!(!fixture.dir.join(&id).exists());
    }

    #[tokio::test]
    async fn text_files_reject_binary_and_bound_expansion() {
        let fixture = Fixture::new();
        let file = |text: String| crate::media::TextFile {
            name: "scene.txt".into(),
            text,
        };
        assert!(fixture
            .media
            .stage_text("janitor", file("\0".into()))
            .await
            .is_err());
        let id = fixture
            .media
            .stage_text("janitor", file("a".repeat(crate::media::MAX_TEXT)))
            .await
            .unwrap();
        let marker = format!("{{{{file:{id}}}}}");
        let mut body = json!({"messages":[{"role":"user","content":marker.repeat(3)}]});
        let err = expand_images(&mut body, &fixture.media).await.unwrap_err();
        assert_eq!(err.0, StatusCode::PAYLOAD_TOO_LARGE);
        fixture.media.discard("janitor", Some(&[id]));
        assert!(!fixture.dir.exists());
    }

    #[tokio::test]
    async fn only_images_in_an_accepted_request_are_saved() {
        let fixture = Fixture::in_chat();
        let (current_id, current) = fixture.stage().await;
        let (edited_id, edited) = fixture.stage().await;
        let (skipped_id, skipped) = fixture.stage().await;
        let payload = json!({"messages":[
            {"role":"user","content":skipped},
            {"role":"user","content":[{"type":"text","text":edited}]},
            {"role":"user","content":current.repeat(MAX_IMAGES - 1)}
        ]});
        let mut preview = payload.clone();
        transform(&mut preview, &fixture.media).await.unwrap();
        assert_eq!(
            preview["messages"][0]["content"][0]["text"],
            "[Image unavailable]"
        );
        let current_path = fixture.dir.join(&current_id);
        let edited_path = fixture.dir.join(&edited_id);
        assert!(!current_path.exists() && !edited_path.exists());

        let before = current_path.clone();
        let provider = serve(Router::new().route(
            "/",
            post(move |Json(body): Json<Value>| async move {
                assert_eq!(body, preview);
                assert!(!before.exists());
                StatusCode::ACCEPTED
            }),
        ))
        .await;
        let (_, report) = relay(
            &fixture.media,
            &provider,
            HeaderMap::new(),
            payload.to_string().into(),
            None,
        )
        .await;
        assert_eq!(report.status, 202);
        assert_eq!(report.images, MAX_IMAGES);
        assert!(current_path.is_file() && edited_path.is_file());
        assert!(!fixture.dir.join(skipped_id).exists());
    }

    #[tokio::test]
    async fn provider_refusal_or_cancellation_leaves_images_staged() {
        let fixture = Fixture::in_chat();
        let (id, marker) = fixture.stage().await;
        let body = json!({"messages":[{"role":"user","content":marker}]}).to_string();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let provider = serve(
            Router::new()
                .route("/", post(|| async { StatusCode::FORBIDDEN }))
                .route(
                    "/pending",
                    post(move || async move {
                        tx.send(()).unwrap();
                        std::future::pending::<()>().await
                    }),
                ),
        )
        .await;
        let (_, report) = relay(
            &fixture.media,
            &provider,
            HeaderMap::new(),
            body.clone().into(),
            None,
        )
        .await;
        assert_eq!(report.status, 403);
        assert!(!fixture.dir.join(&id).exists());

        let endpoint = format!("{provider}/pending");
        tokio::select! {
            _ = relay(&fixture.media, &endpoint, HeaderMap::new(), body.into(), None) => panic!("unexpected reply"),
            result = tokio::time::timeout(Duration::from_secs(5), rx.recv()) => assert_eq!(result.unwrap(), Some(())),
        }
        assert!(!fixture.dir.join(&id).exists());
        assert!(fixture.media.data_url(&id).await.is_ok());
    }

    #[tokio::test]
    async fn failed_attachment_write_keeps_provider_reply_without_retry() {
        let fixture = Fixture::in_chat();
        let (id, marker) = fixture.stage().await;
        let body = json!({"messages":[{"role":"user","content":marker}]}).to_string();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let blocked = fixture.dir.join(&id);
        let provider = serve(Router::new().route(
            "/",
            post(move || async move {
                tx.send(()).unwrap();
                // Force the file write to fail after request preparation.
                std::fs::create_dir_all(blocked).unwrap();
                "accepted"
            }),
        ))
        .await;
        let (response, report) = relay(
            &fixture.media,
            &provider,
            HeaderMap::new(),
            body.into(),
            None,
        )
        .await;
        assert_eq!(report.status, 200);
        assert_eq!(
            axum::body::to_bytes(response.into_body(), 128)
                .await
                .unwrap(),
            "accepted"
        );
        assert!(rx.try_recv().is_ok());
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn missing_history_does_not_block_a_text_turn_or_leak_markers() {
        let fixture = Fixture::new();
        let missing = format!("{{{{image:{}}}}}", Uuid::new_v4());
        let mut body = json!({"messages": [
            {"role":"user","content":[{"type":"text","text":format!("До{missing}после")}]},
            {"role":"assistant","content":"Ответ"},
            {"role":"user","content":"Продолжай"}
        ]});
        let expanded = expand_images(&mut body, &fixture.media).await.unwrap();
        assert_eq!(expanded.attempts, 1);
        assert!(expanded.ids.is_empty());
        assert_eq!(
            body["messages"][0]["content"],
            json!([
                {"type":"text","text":"До"},
                {"type":"text","text":"[Image unavailable]"},
                {"type":"text","text":"после"}
            ])
        );
        assert_eq!(body["messages"][2]["content"], "Продолжай");
    }

    #[tokio::test]
    async fn clearing_chat_history_hides_shared_images_only_in_that_chat() {
        let fixture = Fixture::new();
        let (marker, url) = fixture.image().await;
        let id = markers(&marker).next().unwrap().1.to_owned();
        let original = crate::cache::Chat {
            id: "original".into(),
            title: "Original".into(),
        };
        let fork = crate::cache::Chat {
            id: "fork".into(),
            title: "Fork".into(),
        };
        let catalog = fixture.media.catalog();
        for chat in [&original, &fork] {
            catalog.link(chat, std::slice::from_ref(&id)).await.unwrap();
        }
        catalog.clear(Some(&original.id)).await.unwrap();
        let hidden = fixture.media.for_chat(Some(original));
        let visible = fixture.media.for_chat(Some(fork.clone()));
        let history = json!({"messages":[
            {"role":"user","content":marker},
            {"role":"user","content":"Continue"}
        ]});
        let mut first = history.clone();
        transform(&mut first, &hidden).await.unwrap();
        assert_eq!(
            first["messages"][0]["content"],
            json!([
                {"type":"text","text":"[Image unavailable]"}
            ])
        );
        let mut second = history.clone();
        transform(&mut second, &visible).await.unwrap();
        assert_eq!(second["messages"][0]["content"][0]["image_url"]["url"], url);

        // A cleared image in the newest message must fail instead of silently
        // sending an incomplete request, even though the fork still owns it.
        let mut latest = json!({"messages":[{"role":"user","content":marker}]});
        let err = expand_images(&mut latest, &hidden).await.unwrap_err();
        assert_eq!(err.0, StatusCode::UNPROCESSABLE_ENTITY);

        catalog.clear(Some(&fork.id)).await.unwrap();
        let mut after_deletion = history;
        transform(&mut after_deletion, &visible).await.unwrap();
        assert_eq!(after_deletion, first);
    }

    #[tokio::test]
    async fn current_turn_has_first_claim_on_count_and_size_limits() {
        let fixture = Fixture::new();
        let (marker, url) = fixture.image().await;
        let mut body = json!({"messages": [
            {"role":"user","content":marker},
            {"role":"user","content":marker.repeat(MAX_IMAGES)},
            {"role":"system","content":"Указания"}
        ]});
        let expanded = expand_images(&mut body, &fixture.media).await.unwrap();
        assert_eq!(expanded.ids.len(), 1);
        assert_eq!(expanded.ids[0], markers(&marker).next().unwrap().1);
        assert_eq!(
            body["messages"][0]["content"][0]["text"],
            "[Image unavailable]"
        );
        assert_eq!(
            body["messages"][1]["content"][MAX_IMAGES - 1]["image_url"]["url"],
            url
        );

        let mut budget = ImageBudget {
            size: MAX_IMAGE_DATA - 1,
            ..Default::default()
        };
        let parts = expand_text(&marker, &fixture.media, &mut budget, true)
            .await
            .unwrap();
        assert_eq!(parts[0]["text"], "[Image unavailable]");
        assert!(budget.ids.is_empty());
        let error = expand_text(&marker, &fixture.media, &mut budget, false)
            .await
            .unwrap_err();
        assert_eq!(error.0, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn expands_only_user_images_and_preserves_unrelated_content() {
        let fixture = Fixture::new();
        let (marker, url) = fixture.image().await;
        let mut body = json!({"messages": [
            {"role":"system","content":marker},
            {"role":"assistant","content":marker},
            {"role":"user","content":"{{image:../file}}"},
            {"role":"user","content":[{"type":"text","text":format!("{marker} и {marker}")},
                                     {"type":"audio","data":"unchanged"}]}
        ]});
        let original = body.clone();
        transform(&mut body, &fixture.media).await.unwrap();
        for i in 0..3 {
            assert_eq!(body["messages"][i], original["messages"][i]);
        }
        assert_eq!(
            body["messages"][3]["content"],
            json!([
                {"type":"image_url","image_url":{"url":url}},
                {"type":"text","text":" и "},
                {"type":"image_url","image_url":{"url":url}},
                {"type":"audio","data":"unchanged"}
            ])
        );

        let mut too_many =
            json!({"messages":[{"role":"user", "content":marker.repeat(MAX_IMAGES+1)}]});
        let err = expand_images(&mut too_many, &fixture.media)
            .await
            .unwrap_err();
        assert_eq!(err.0, StatusCode::PAYLOAD_TOO_LARGE);
        assert!(transform(&mut json!(false), &fixture.media).await.is_err());
    }

    #[tokio::test]
    async fn simultaneous_chats_keep_endpoints_keys_and_models_together() {
        async fn mock_provider(name: &'static str) -> String {
            let router = Router::new().route(
                "/v1/chat/completions",
                post(
                    move |headers: HeaderMap, Json(body): Json<Value>| async move {
                        assert_eq!(headers[header::AUTHORIZATION], format!("Bearer {name}"));
                        assert_eq!(body["model"], name);
                        assert_eq!(body["messages"][0]["content"][0]["type"], "image_url");
                        assert!(!headers.contains_key(header::COOKIE));
                        name
                    },
                ),
            );
            format!("{}/v1/chat/completions", serve(router).await)
        }

        let fixture = Fixture::new();
        let (marker, _) = fixture.image().await;
        let (alpha, beta) = tokio::join!(mock_provider("alpha"), mock_provider("beta"));
        let send = |endpoint: String, name: &'static str| {
            let body =
                json!({"model":name, "messages":[{"role":"user","content":marker}]}).to_string();
            let headers = HeaderMap::from_iter([
                (
                    header::AUTHORIZATION,
                    format!("Bearer {name}").parse().unwrap(),
                ),
                (header::COOKIE, HeaderValue::from_static("session=private")),
            ]);
            let media = &fixture.media;
            async move {
                let (response, report) = relay(media, &endpoint, headers, body.into(), None).await;
                assert_eq!(report.provider, "127.0.0.1");
                assert_eq!(report.images, 1);
                assert_eq!(report.status, 200);
                assert_eq!(
                    axum::body::to_bytes(response.into_body(), 128)
                        .await
                        .unwrap(),
                    name
                );
            }
        };
        tokio::join!(send(alpha, "alpha"), send(beta, "beta"));
    }

    #[tokio::test]
    async fn provider_redirects_are_not_followed() {
        let fixture = Fixture::new();
        let target = serve(Router::new().route("/", post(|| async { "unexpected" }))).await;
        let redirect = serve(Router::new().route(
            "/",
            post(move || async move { axum::response::Redirect::temporary(&target) }),
        ))
        .await;
        let (response, report) = relay(
            &fixture.media,
            &redirect,
            HeaderMap::new(),
            Bytes::from_static(br#"{"messages":[]}"#),
            None,
        )
        .await;
        assert_eq!(report.status, 307);
        assert_eq!(response.status(), StatusCode::TEMPORARY_REDIRECT);
        assert!(!response.headers().contains_key(header::LOCATION));
    }

    #[tokio::test]
    async fn local_relay_keeps_authenticated_upstream_and_chat_metadata_private() {
        let mut fixture = Fixture::new();
        fixture.media = fixture.media.for_chat(Some(crate::cache::Chat {
            id: "private-chat-id".into(),
            title: "private-chat-title".into(),
        }));
        let media = fixture.media.clone();
        let (marker, url) = fixture.image().await;
        let expected = json!({"messages":[{"role":"user","content":[
            {"type":"image_url","image_url":{"url":url}}
        ]}]});
        let provider = Router::new().route(
            "/v1/chat/completions",
            post(move |uri: axum::http::Uri, headers: HeaderMap, Json(body): Json<Value>| async move {
                assert_eq!(uri.path_and_query().unwrap().as_str(), "/v1/chat/completions");
                assert_eq!(headers[header::AUTHORIZATION], "Bearer test");
                assert_eq!(headers[header::ACCEPT], "text/event-stream");
                assert!(headers.values().all(|value| !value.to_str().unwrap().contains("private-chat-")));
                assert_eq!(body, expected);
                StatusCode::ACCEPTED
            }),
        );
        let selected = Config {
            token: Uuid::new_v4().to_string(),
            upstream_url: format!("{}/v1/chat/completions", serve(provider).await),
            theme: Default::default(),
            sidebar_open: false,
            features: Default::default(),
        };
        // Simulate rotation after validating the token but before relay starts.
        let current = RwLock::new(Config {
            token: Uuid::new_v4().to_string(),
            upstream_url: "http://127.0.0.1:0/".into(),
            ..selected.clone()
        });
        let headers = HeaderMap::from_iter([
            (
                header::AUTHORIZATION,
                HeaderValue::from_static("Bearer test"),
            ),
            (
                header::ACCEPT,
                HeaderValue::from_static("text/event-stream"),
            ),
        ]);
        let body = json!({"messages":[{"role":"user","content":marker}]}).to_string();
        let response = relay_local(
            &current,
            &fixture.activity,
            &selected,
            &media,
            headers,
            body.into(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::ACCEPTED);
        assert!(fixture.activity.read().unwrap().is_none());
    }

    #[tokio::test]
    async fn old_proxy_url_never_forwards_to_a_different_provider() {
        let fixture = Fixture::new();
        let config = Arc::new(RwLock::new(Config {
            theme: Default::default(),
            sidebar_open: false,
            features: Default::default(),
            token: Uuid::new_v4().to_string(),
            upstream_url: "http://127.0.0.1:0/".into(),
        }));
        let server = serve(router(
            config.clone(),
            fixture.media.clone(),
            fixture.activity.clone(),
        ))
        .await;
        let old_url = format!(
            "{server}/{}/v1/chat/completions",
            config.read().unwrap().token
        );
        config.write().unwrap().token = Uuid::new_v4().to_string();
        let response = reqwest::Client::new()
            .post(old_url)
            .json(&json!({"messages": []}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn checks_origins_missing_files_and_upstream_status() {
        let fixture = Fixture::new();
        let provider = Router::new().route(
            "/",
            post(|| async {
                (
                    StatusCode::UNAUTHORIZED,
                    [("set-cookie", "do-not-forward")],
                    "API key rejected",
                )
            }),
        );
        let url = format!(
            "{}/chat/completions",
            fixture.proxy(serve(provider).await).await
        );
        let http = reqwest::Client::new();
        let preflight = http
            .request(reqwest::Method::OPTIONS, &url)
            .header("origin", "https://janitorai.com")
            .header("access-control-request-headers", "authorization,x-proxy")
            .send()
            .await
            .unwrap();
        assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            preflight.headers()["access-control-allow-headers"],
            "authorization,x-proxy"
        );
        let denied = http
            .post(&url)
            .header("origin", "https://janitorai.com.example.org")
            .send()
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        let missing = http
            .post(&url)
            .json(&json!({"messages":[
                {"role":"user","content":format!("{{{{image:{}}}}}", Uuid::new_v4())}
            ]}))
            .send()
            .await
            .unwrap();
        assert_eq!(missing.status(), StatusCode::UNPROCESSABLE_ENTITY);
        let result = http
            .post(&url)
            .json(&json!({"messages":[]}))
            .send()
            .await
            .unwrap();
        assert_eq!(result.status(), StatusCode::UNAUTHORIZED);
        let report = fixture.activity.read().unwrap().clone().unwrap();
        assert_eq!(report.status, 401);
        assert!(report.hint.contains("API key"));
        assert!(!result.headers().contains_key(header::SET_COOKIE));
        assert_eq!(result.text().await.unwrap(), "API key rejected");
    }

    #[tokio::test]
    async fn forwards_image_and_streams_before_upstream_finishes() {
        let fixture = Fixture::in_chat();
        let (id, marker) = fixture.stage().await;
        let url = fixture.media.data_url(&id).await.unwrap();
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = fixture
            .proxy(format!("http://{}/chat", upstream.local_addr().unwrap()))
            .await;
        let request = reqwest::Client::new()
            .post(format!("{endpoint}/v1/chat/completions"))
            .header("origin", "https://www.janitorai.com")
            .bearer_auth("demo")
            .header("cookie", "private-session=true")
            .json(&json!({"stream":true,"model":"test","messages":[
                {"role":"user","content":format!("До{marker}после")}
            ]}))
            .timeout(Duration::from_secs(5));
        let pending = tokio::spawn(request.send());

        // Keep the upstream socket open until the downstream client gets the first frame.
        let (socket, _) = tokio::time::timeout(Duration::from_secs(5), upstream.accept())
            .await
            .unwrap()
            .unwrap();
        let mut socket = BufReader::new(socket);
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert_ne!(socket.read_line(&mut headers).await.unwrap(), 0);
        }
        let headers = headers.to_lowercase();
        assert!(headers.contains("authorization: bearer demo\r\n"));
        assert!(!headers.contains("private-session"));
        let length = headers
            .lines()
            .find_map(|h| h.strip_prefix("content-length: "))
            .unwrap();
        let mut body = vec![0; length.parse().unwrap()];
        socket.read_exact(&mut body).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&body).unwrap(),
            json!({
                "stream":true,"model":"test","messages":[{"role":"user","content":[
                    {"type":"text","text":"До"},{"type":"image_url","image_url":{"url":url}},
                    {"type":"text","text":"после"}
                ]}]
            })
        );
        assert!(!fixture.dir.join(&id).exists());
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: first\n\n").await.unwrap();
        let mut result = pending.await.unwrap().unwrap();
        assert!(fixture.dir.join(id).is_file());
        assert_eq!(result.headers()["content-type"], "text/event-stream");
        assert_eq!(
            result.headers()["access-control-allow-origin"],
            "https://www.janitorai.com"
        );
        let mut first_frame = Vec::new();
        while !first_frame.ends_with(b"\n\n") {
            first_frame.extend_from_slice(&result.chunk().await.unwrap().unwrap());
        }
        assert_eq!(first_frame, b"data: first\n\n");
        assert_eq!(fixture.activity.read().unwrap().as_ref().unwrap().images, 1);
        socket.write_all(b"data: [DONE]\n\n").await.unwrap();
        socket.shutdown().await.unwrap();
        assert_eq!(result.text().await.unwrap(), "data: [DONE]\n\n");
    }

    #[tokio::test]
    async fn minimal_preserves_images_and_converts_json_to_sse_with_or_without_buffering() {
        let fixture = Fixture::new();
        let (marker, url) = fixture.image().await;
        for buffered in [false, true] {
            let expected = json!({
                "model":"vision","stream":!buffered,"messages":[{"role":"user","content":[
                    {"type":"text","text":"Describe "},
                    {"type":"image_url","image_url":{"url":url}}
                ]}]
            });
            let endpoint = serve(Router::new().route(
                "/",
                post(move |headers: HeaderMap, Json(body): Json<Value>| async move {
                    let accept = if buffered { "application/json" } else { "text/event-stream" };
                    assert_eq!(headers[header::ACCEPT], accept);
                    assert_eq!(body, expected);
                    Json(json!({"choices":[{"message":{"content":"Image received"},"finish_reason":"stop"}]}))
                }),
            ))
            .await;
            let payload = json!({
                "model":"vision","stream":true,"stream_options":{"include_usage":true},
                "temperature":0.5,"top_k":10,"messages":[
                    {"role":"user","content":format!("Describe {marker}"),"private":true}
                ]
            });
            let headers = HeaderMap::from_iter([(
                header::ACCEPT,
                HeaderValue::from_static("text/event-stream"),
            )]);
            let (response, report) = relay(
                &fixture.media,
                &endpoint,
                headers,
                payload.to_string().into(),
                Some(Compatibility {
                    mode: compatible::Mode::Minimal,
                    protocol: None,
                    buffered,
                }),
            )
            .await;
            assert_eq!(report.status, 200);
            assert_eq!(report.images, 1);
            assert_eq!(
                response.headers()[header::CONTENT_TYPE],
                "text/event-stream"
            );
            let bytes = axum::body::to_bytes(response.into_body(), 4096)
                .await
                .unwrap();
            let sse = std::str::from_utf8(&bytes).unwrap();
            let first = sse.lines().next().unwrap().strip_prefix("data: ").unwrap();
            let chunk: Value = serde_json::from_str(first).unwrap();
            assert_eq!(chunk["choices"][0]["delta"]["content"], "Image received");
            assert!(sse.ends_with("data: [DONE]\n\n"));
        }
    }

    #[tokio::test]
    async fn plain_rejects_images_before_contacting_provider() {
        let fixture = Fixture::in_chat();
        let (id, marker) = fixture.stage().await;
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let endpoint =
            serve(Router::new().route("/", post(move || async move { tx.send(()).unwrap() })))
                .await;
        let payload = json!({"model":"text","messages":[{"role":"user","content":marker}]});
        let (response, report) = relay(
            &fixture.media,
            &endpoint,
            HeaderMap::new(),
            payload.to_string().into(),
            Some(Compatibility {
                mode: compatible::Mode::Plain,
                protocol: None,
                buffered: false,
            }),
        )
        .await;
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(report.images, 1);
        assert!(report.hint.contains("attachments"));
        assert!(rx.try_recv().is_err());
        assert!(!fixture.dir.join(id).exists());
    }

    #[tokio::test]
    async fn default_mode_passes_original_request_and_json_response_through() {
        let fixture = Fixture::new();
        const RAW: &str = r#"{ "model": "m", "messages": [{"role":"user","content":"Hi"}], "stream": true, "top_k": 42 }"#;
        const RESULT: &str = r#"{"choices":[{"message":{"content":"ok"}}]}"#;
        let endpoint = serve(Router::new().route(
            "/",
            post(|body: Bytes| async move {
                assert_eq!(body, RAW);
                ([(header::CONTENT_TYPE, "application/json")], RESULT)
            }),
        ))
        .await;
        let (response, report) = relay(
            &fixture.media,
            &endpoint,
            HeaderMap::new(),
            RAW.into(),
            None,
        )
        .await;
        assert_eq!(report.status, 200);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(
            axum::body::to_bytes(response.into_body(), 1024)
                .await
                .unwrap(),
            RESULT
        );
    }

    #[tokio::test]
    async fn alternate_methods_stay_under_the_selected_base_and_match_janitors_response_format() {
        let fixture = Fixture::new();
        let server=serve(Router::new()
            .route("/custom/v1/responses",post(|headers: HeaderMap,Json(body):Json<Value>|async move{
                assert_eq!(headers[header::AUTHORIZATION],"Bearer test");
                assert_eq!(body["stream"],false);
                assert_eq!(body["input"][0]["role"],"user");
                assert_eq!(body["max_output_tokens"],42);
                Json(json!({"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"response-ok"}]}]}))
            }))
            .route("/custom/v1/completions",post(|Json(body):Json<Value>|async move{
                assert_eq!(body["stream"],false);
                assert!(body["prompt"].as_str().unwrap().ends_with("Assistant:"));
                assert_eq!(body["max_tokens"],42);
                Json(json!({"choices":[{"index":0,"text":"legacy-ok","finish_reason":"stop"}]}))
            }))).await;
        for (protocol, expected) in [
            (Protocol::Responses, "response-ok"),
            (Protocol::Completions, "legacy-ok"),
        ] {
            for stream in [true, false] {
                let body = json!({"model":"test","stream":stream,"messages":[{"role":"user","content":"Hi"}],"max_tokens":42});
                let mut headers = HeaderMap::new();
                headers.insert(
                    header::AUTHORIZATION,
                    HeaderValue::from_static("Bearer test"),
                );
                let settings = Compatibility {
                    mode: compatible::Mode::Standard,
                    protocol: Some(protocol),
                    buffered: false,
                };
                let (res, report) = relay(
                    &fixture.media,
                    &format!("{server}/custom/v1/chat/completions"),
                    headers,
                    body.to_string().into(),
                    Some(settings),
                )
                .await;
                assert_eq!(report.status, 200);
                let bytes = axum::body::to_bytes(res.into_body(), 8192).await.unwrap();
                if stream {
                    let sse = std::str::from_utf8(&bytes).unwrap();
                    assert!(sse.contains(expected) && sse.ends_with("data: [DONE]\n\n"));
                } else {
                    let chat: Value = serde_json::from_slice(&bytes).unwrap();
                    assert_eq!(chat["choices"][0]["message"]["content"], expected);
                }
            }
        }
    }
}
