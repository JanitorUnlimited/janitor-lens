//! One explicit image generation, independent of chat transport and tools.
//! Neither prompts nor API keys are retained in the transport.
use crate::{
    accounts::Profile,
    attachments,
    bridge::Pending,
    illustration_library, illustrations, media,
    providers::{authenticated, Model, OPENROUTER},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    multipart::{Form, Part},
    redirect::Policy,
    Client, RequestBuilder, Response,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{net::IpAddr, time::Duration};
use tauri::Manager;
use tauri::{State, Webview};
use tokio::{sync::Semaphore, time::timeout};
use url::Url;
use uuid::Uuid;

// Leave room for base64 padding, response metadata and a revised prompt.
const MAX_JSON: usize = illustrations::MAX_BYTES.div_ceil(3) * 4 + 1024 * 1024;
const INVALID: &str = "The provider did not return a readable PNG, JPEG or WebP image.";
const DOWNLOAD: &str = "The provider returned an image link that Lens could not open safely.";
const FAILED: &str = "Image request interrupted. The provider may still finish or charge for it.";
static GENERATIONS: Semaphore = Semaphore::const_new(2);

#[tauri::command]
pub(crate) async fn list_image_models(
    app: tauri::AppHandle,
    profile: Profile,
    url: String,
    key: Option<String>,
) -> Result<Vec<Model>, String> {
    let providers = profile.providers(&app);
    let endpoint = providers.resolve(&url, true).await?;
    providers.image_models(&endpoint.base, key.as_deref()).await
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Aspect {
    Auto,
    Square,
    Landscape,
    Portrait,
}

fn request_body(router: bool, model: &str, prompt: &str, aspect: Aspect) -> Value {
    // Both endpoints default to inline data for current image models.
    // OpenAI GPT Image does not accept a response_format parameter.
    let mut body = json!({"model":model, "prompt":prompt, "n":1});
    let legacy = !router && matches!(model, "dall-e-2" | "dall-e-3");
    if legacy {
        body["response_format"] = json!("b64_json");
    }
    match (router, aspect) {
        (_, Aspect::Auto) => (),
        (true, _) => {
            body["aspect_ratio"] = json!(match aspect {
                Aspect::Portrait => "9:16",
                Aspect::Landscape => "16:9",
                _ => "1:1",
            })
        }
        (false, _) => {
            body["size"] = json!(match aspect {
                Aspect::Portrait if legacy => "1024x1792",
                Aspect::Landscape if legacy => "1792x1024",
                Aspect::Portrait => "1024x1536",
                Aspect::Landscape => "1536x1024",
                _ => "1024x1024",
            })
        }
    }
    body
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn generate_illustration(
    webview: Webview,
    profile: Profile,
    pending: State<'_, Pending>,
    observer: String,
    chat: String,
    id: String,
    url: String,
    key: Option<String>,
    model: String,
    prompt: String,
    aspect: Aspect,
    references: Option<Vec<String>>,
) -> Result<String, String> {
    let active = || attachments::current_chat(&webview).is_some_and(|c| c.id == chat);
    const CHANGED: &str = "Reopen the image request in its original chat.";
    if !attachments::verified_observer(&webview, &observer) || !active() {
        return Err(CHANGED.into());
    }
    let id = Uuid::try_parse(&id).map_err(|_| "Invalid request ID.")?;
    if model.trim().is_empty() || model.len() > 512 || model.chars().any(char::is_control) {
        return Err("Choose an image model in Lens Settings → Models.".into());
    }
    if prompt.trim().is_empty() || prompt.chars().count() > 16_000 {
        return Err("Enter an image prompt of up to 16,000 characters.".into());
    }
    pending
        .run(id, async {
            let permit = GENERATIONS
                .try_acquire()
                .map_err(|_| "Wait for another illustration to finish.")?;
            let endpoint = profile
                .providers(webview.app_handle())
                .resolve(&url, true)
                .await?;
            let references = references.unwrap_or_default();
            let with_references = !references.is_empty();
            // Keep the concurrency bound during image decoding even if the
            // user cancels before the worker has returned.
            let (request, _permit) = tokio::task::spawn_blocking(move || {
                let request =
                    build_request(&endpoint.base, model.trim(), &prompt, aspect, references);
                (request, permit)
            })
            .await
            .map_err(|_| "Could not prepare the image request.")?;
            if !active() {
                return Err(CHANGED.into());
            }
            let output = generate(request?, key.as_deref(), with_references).await?;
            if !active() {
                return Err(CHANGED.into());
            }
            Ok(output)
        })
        .await
}

fn build_request(
    base: &str,
    model: &str,
    prompt: &str,
    aspect: Aspect,
    references: Vec<String>,
) -> Result<RequestBuilder, String> {
    if references.len() > 4 {
        return Err("Choose up to four reference images.".into());
    }
    let router = base == OPENROUTER;
    let client = Client::builder()
        .redirect(Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|_| "Could not initialize image generation.")?;
    let mut body = request_body(router, model, prompt, aspect);
    if router {
        if !references.is_empty() {
            let mut inputs = Vec::with_capacity(references.len());
            for url in references {
                illustration_library::decode(&url)?;
                inputs.push(json!({"type":"image_url","image_url":{"url":url}}));
            }
            body["input_references"] = Value::Array(inputs);
        }
        return Ok(client.post(format!("{base}/images")).json(&body));
    }
    if references.is_empty() {
        return Ok(client
            .post(format!("{base}/images/generations"))
            .json(&body));
    }
    if matches!(model, "dall-e-2" | "dall-e-3") {
        return Err(
            "Choose a model that supports image references or remove the references.".into(),
        );
    }

    // OpenAI-compatible edits expect raw files. Never use user file names,
    // filesystem paths, or remote URLs in the request.
    let mut form = Form::new()
        .text("model", model.to_owned())
        .text("prompt", prompt.to_owned())
        .text("n", "1");
    if let Some(size) = body["size"].as_str() {
        form = form.text("size", size.to_owned());
    }
    let field = if references.len() == 1 {
        "image"
    } else {
        "image[]"
    };
    for (i, url) in references.into_iter().enumerate() {
        let bytes = illustration_library::decode(&url)?;
        let format = media::format_of(&bytes)?;
        let part = Part::bytes(bytes)
            .file_name(format!(
                "reference-{}.{}",
                i + 1,
                format.extensions_str()[0]
            ))
            .mime_str(format.to_mime_type())
            .map_err(|_| "Unsupported reference image format.")?;
        form = form.part(field, part);
    }
    Ok(client.post(format!("{base}/images/edits")).multipart(form))
}

async fn generate(
    request: RequestBuilder,
    key: Option<&str>,
    with_references: bool,
) -> Result<String, String> {
    let response = authenticated(request, key)?
        .send()
        .await
        .map_err(|_| FAILED)?;
    match response.status().as_u16() {
        200 => (),
        401 | 403 => return Err("Image request denied. Check the API key and model access.".into()),
        402 => return Err("Insufficient credits for image generation.".into()),
        400 | 404 | 405 | 415 | 422 if with_references => {
            return Err("Reference request rejected. Check that the provider and model accept the selected references and aspect ratio.".into());
        }
        413 if with_references => return Err("Use fewer or smaller reference images.".into()),
        404 | 405 => {
            return Err(
                "This provider or model does not expose the selected image endpoint.".into(),
            )
        }
        429 => return Err("Image generation rate limit reached. Try again later.".into()),
        400 | 422 => {
            return Err(
                "The provider rejected the request. Review the prompt, model and aspect ratio."
                    .into(),
            )
        }
        code => return Err(format!("Image generation failed (HTTP {code}).")),
    }
    let raw = bounded(response, MAX_JSON).await?;
    let response: Value = serde_json::from_slice(&raw).map_err(|_| INVALID)?;
    drop(raw);
    let image = &response["data"][0];
    let bytes = if let Some(value) = image["b64_json"]
        .as_str()
        .or_else(|| image["url"].as_str().filter(|s| s.starts_with("data:")))
    {
        let encoded = if value.starts_with("data:") {
            value.split_once(";base64,").ok_or(INVALID)?.1
        } else {
            value
        };
        STANDARD.decode(encoded).map_err(|_| INVALID)?
    } else if let Some(link) = image["url"].as_str() {
        download(link).await?
    } else {
        return Err(INVALID.into());
    };
    drop(response);
    tokio::task::spawn_blocking(move || {
        illustrations::validate(&bytes)?;
        media::data_url(&bytes)
    })
    .await
    .map_err(|_| INVALID)?
}

async fn bounded(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    const TOO_LARGE: &str = "The generated image exceeds the Lens size limit.";
    if response
        .content_length()
        .is_some_and(|len| len > limit as u64)
    {
        return Err(TOO_LARGE.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
        if chunk.len() > limit - bytes.len() {
            return Err(TOO_LARGE.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

// Some OpenAI-compatible servers return a signed CDN link. Never pass the
// API key to that host or expose a signed URL to the webview. Pin public
// addresses on a fresh client so a second lookup cannot change the target.
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_documentation()
                && !matches!(
                    v.octets(),
                    [0 | 224..=255, ..]
                        | [100, 64..=127, ..]
                        | [192, 0, 0, _]
                        | [192, 88, 99, _]
                        | [198, 18..=19, ..]
                )
        }
        // Only native global unicast. Reject transition and reserved ranges.
        IpAddr::V6(v) => {
            matches!(v.segments()[0], 0x2000..=0x3fff)
                && !matches!(
                    v.segments(),
                    [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002 | 0x3fff, ..]
                )
        }
    }
}

fn download_url(link: &str) -> Result<Url, String> {
    if link.len() > 16 * 1024 || link.chars().any(char::is_control) {
        return Err(DOWNLOAD.into());
    }
    let url = Url::parse(link).map_err(|_| DOWNLOAD)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !url
            .domain()
            .is_some_and(|h| h.contains('.') && !h.ends_with('.'))
    {
        return Err(DOWNLOAD.into());
    }
    Ok(url)
}

async fn download(link: &str) -> Result<Vec<u8>, String> {
    let url = download_url(link)?;
    let host = url.domain().ok_or(DOWNLOAD)?;
    let addrs: Vec<_> = timeout(Duration::from_secs(8), tokio::net::lookup_host((host, 443)))
        .await
        .map_err(|_| DOWNLOAD)?
        .map_err(|_| DOWNLOAD)?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| !public(a.ip())) {
        return Err(DOWNLOAD.into());
    }
    let client = Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(Policy::none())
        .resolve_to_addrs(host, &addrs)
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| DOWNLOAD)?;
    let response = client.get(url).send().await.map_err(|_| DOWNLOAD)?;
    if response.status() != 200 {
        return Err(DOWNLOAD.into());
    }
    bounded(response, illustrations::MAX_BYTES).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Bytes,
        http::{HeaderMap, StatusCode},
        routing::post,
        Json, Router,
    };
    use image::{DynamicImage, ImageFormat};
    use std::{
        io::Cursor,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        },
    };

    #[test]
    fn one_render_uses_provider_specific_shape() {
        let automatic = json!({"model":"example","prompt":"Map","n":1});
        assert_eq!(
            request_body(false, "example", "Map", Aspect::Auto),
            automatic
        );
        let router = request_body(true, "example", "Map", Aspect::Landscape);
        assert_eq!(router["aspect_ratio"], "16:9");
        assert!(router.get("size").is_none());
        let openai = request_body(false, "gpt-image-1", "Map", Aspect::Portrait);
        assert_eq!(openai["size"], "1024x1536");
        assert!(openai.get("aspect_ratio").is_none());
        assert!(openai.get("response_format").is_none());
    }

    fn reference(format: ImageFormat) -> String {
        let mut out = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(5, 3)
            .write_to(&mut out, format)
            .unwrap();
        media::data_url(out.get_ref()).unwrap()
    }

    #[test]
    fn router_uses_ordered_input_references_and_rejects_invalid_sources() {
        let first = reference(ImageFormat::Png);
        let second = reference(ImageFormat::WebP);
        let build = |refs| build_request(OPENROUTER, "test-image", "Map", Aspect::Square, refs);
        let request = build(vec![first.clone(), second.clone()])
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(request.url().as_str(), format!("{OPENROUTER}/images"));
        let json: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(
            json,
            json!({
                "model":"test-image", "prompt":"Map", "n":1, "aspect_ratio":"1:1",
                "input_references":[
                    {"type":"image_url","image_url":{"url":first}},
                    {"type":"image_url","image_url":{"url":second}}
                ]
            })
        );
        assert!(build(vec![first.clone(); 5]).is_err());
        assert!(build(vec![first.replace("image/png", "image/jpeg")]).is_err());
        assert!(build(vec![first, "https://example.com/image.png".into()]).is_err());
    }

    #[tokio::test]
    async fn edits_use_raw_files_and_never_retry_without_references() {
        let png = reference(ImageFormat::Png);
        let bytes = illustration_library::decode(&png).unwrap();
        let count = Arc::new(AtomicUsize::new(0));
        let sent = count.clone();
        let server = Router::new().route(
            "/v1/images/edits",
            post(move |headers: HeaderMap, payload: Bytes| async move {
                assert_eq!(headers["authorization"], "Bearer test");
                assert!(headers["content-type"]
                    .to_str()
                    .unwrap()
                    .starts_with("multipart/form-data; boundary="));
                let body = String::from_utf8_lossy(&payload);
                let n = sent.fetch_add(1, Ordering::SeqCst) + 1;
                let field = if n == 1 {
                    "name=\"image\""
                } else {
                    "name=\"image[]\""
                };
                assert_eq!(body.matches(field).count(), n);
                assert_eq!(
                    payload
                        .windows(bytes.len())
                        .filter(|v| *v == bytes.as_slice())
                        .count(),
                    n
                );
                assert!(body.contains("filename=\"reference-1.png\""));
                assert!(body.contains("name=\"prompt\"\r\n\r\nMap"));
                assert!(body.contains("name=\"size\"\r\n\r\n1536x1024"));
                assert!(!body.contains("base64"));
                StatusCode::UNPROCESSABLE_ENTITY
            }),
        );
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/v1", socket.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(socket, server).await.unwrap() });
        for n in 1..=2 {
            let request = build_request(
                &base,
                "test-image",
                "Map",
                Aspect::Landscape,
                vec![png.clone(); n],
            )
            .unwrap();
            let error = generate(request, Some("test"), true).await.unwrap_err();
            assert!(error.contains("Reference request rejected"));
        }
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn downloads_use_only_public_https_hosts() {
        assert!(download_url("https://images.example.com/one.png?signature=secret").is_ok());
        for url in [
            "http://images.example.com/image.png",
            "https://127.0.0.1/image.png",
            "https://[::1]/image.png",
            "https://user:pw@images.example.com/image.png",
            "https://cdn.example.com:8765/image.png",
            "file:///image.png",
        ] {
            assert!(download_url(url).is_err());
        }
        for blocked in [
            "0.0.0.0",
            "127.0.0.1",
            "10.0.1.1",
            "100.64.1.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "198.19.0.1",
            "224.0.0.0",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "64:ff9b::1",
            "2002:7f00:1::",
            "2001:db8::1",
        ] {
            assert!(!public(blocked.parse().unwrap()), "{blocked}");
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert!(public("2606:4700:4700::1111".parse().unwrap()));
    }

    #[tokio::test]
    async fn synthetic_provider_checks_payload_limits_and_no_retry() {
        let mut out = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(5, 3)
            .write_to(&mut out, ImageFormat::Png)
            .unwrap();
        let base64 = STANDARD.encode(out.into_inner());
        let expected = format!("data:image/png;base64,{base64}");
        let count = Arc::new(AtomicUsize::new(0));
        let sent = count.clone();
        let server = Router::new().route(
            "/prefix/v1/images/generations",
            post(
                move |headers: HeaderMap, Json(data): Json<Value>| async move {
                    assert_eq!(headers["authorization"], "Bearer example");
                    let n = sent.fetch_add(1, Ordering::SeqCst);
                    assert_eq!(
                        data,
                        json!({"model":"test-image","prompt":"Map","n":1,"size":"1024x1024"})
                    );
                    match n {
                        0 => (StatusCode::OK, Json(json!({"data":[{"b64_json":base64}]}))),
                        1 => (
                            StatusCode::OK,
                            Json(json!({"data":[{"url":"file:///privacy"}]})),
                        ),
                        2 => (
                            StatusCode::OK,
                            Json(json!({"data":[{"b64_json":"aGVsbG8="}]})),
                        ),
                        _ => (
                            StatusCode::TOO_MANY_REQUESTS,
                            Json(json!({"error":"secret text"})),
                        ),
                    }
                },
            ),
        );
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/prefix/v1", socket.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(socket, server).await.unwrap() });
        let run = || {
            let request =
                build_request(&base, "test-image", "Map", Aspect::Square, vec![]).unwrap();
            generate(request, Some("example"), false)
        };
        assert_eq!(run().await.unwrap(), expected);
        assert_eq!(run().await.unwrap_err(), DOWNLOAD);
        assert!(run().await.is_err());
        let warning = run().await.unwrap_err();
        assert!(warning.contains("rate limit") && !warning.contains("secret"));
        assert_eq!(count.load(Ordering::SeqCst), 4);
    }
}
