//! Selection is stateless per call. Only approved destinations, never keys or
//! model choices, live across requests.
use crate::alternatives::Protocol;
use reqwest::{header, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, time::Duration};
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::Mutex;
use url::{Host, Url};

const BAD_URL: &str = "Enter an HTTPS API URL or a local URL with a port number.";
const MAX_CATALOG: usize = 8 * 1024 * 1024;

#[derive(Debug)]
pub struct Endpoint {
    pub chat: String,
    pub(crate) base: String,
}

pub(crate) const OPENROUTER: &str = "https://openrouter.ai/api/v1";

impl Endpoint {
    fn parse(input: &str) -> Result<Self, String> {
        let url = Url::parse(input.trim()).map_err(|_| BAD_URL)?;
        let allowed = match url.host() {
            Some(Host::Domain("localhost")) | Some(Host::Ipv4(std::net::Ipv4Addr::LOCALHOST)) => {
                matches!(url.scheme(), "http" | "https")
                    && url
                        .port()
                        .is_some_and(|port| port != 0 && !crate::edition::reserved_port(port))
            }
            Some(Host::Domain(host)) => {
                url.scheme() == "https"
                    && host.contains('.')
                    && !host.ends_with(".local")
                    && !host.ends_with(".localhost")
            }
            _ => false,
        };
        if !allowed
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(BAD_URL.into());
        }
        Self::from_validated_url(&url)
    }

    // The desktop profile and the optional browser proxy validate origins
    // separately, but must expand the same provider base identically.
    pub(crate) fn from_validated_url(url: &Url) -> Result<Self, String> {
        let target = url.as_str().trim_end_matches('/');
        let base = if let Some(prefix) = target.strip_suffix("/chat/completions") {
            prefix
        } else if target.ends_with("/v1") || target == "https://api.deepseek.com" {
            target
        } else {
            return Err(BAD_URL.into());
        };
        if base.ends_with("/chat/completions") {
            return Err(BAD_URL.into());
        }
        Ok(Self {
            chat: format!("{base}/chat/completions"),
            base: base.to_string(),
        })
    }

    fn known(&self) -> bool {
        matches!(
            self.base.as_str(),
            OPENROUTER
                | "https://api.rout.my/v1"
                | "https://api.deepseek.com"
                | "https://api.deepseek.com/v1"
        )
    }
}

pub struct Providers {
    app: AppHandle,
    approved: Mutex<HashSet<String>>,
    client: Client,
}

impl Providers {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            approved: Mutex::new(HashSet::new()),
            client: Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(20))
                .build()
                .expect("catalog client"),
        }
    }

    // Leave URLs outside the supported API format to WebKit. Refusing
    // access to a supported provider must instead stop the request.
    pub async fn matches(&self, url: &str) -> Result<bool, String> {
        // A failed match normally falls back to the site's own network stack.
        // Never permit that fallback to send a chat to the other local edition.
        if let Ok(address) = Url::parse(url) {
            if address.port().is_some_and(crate::edition::reserved_port)
                && matches!(
                    address.host_str(),
                    Some("localhost" | "127.0.0.1" | "[::1]")
                )
            {
                return Err("Use the local proxy URL for this edition of Lens.".into());
            }
        }
        let Ok(target) = Endpoint::parse(url) else {
            return Ok(false);
        };
        self.authorize(&target, true).await?;
        Ok(true)
    }

    pub async fn resolve(&self, url: &str, prompt: bool) -> Result<Endpoint, String> {
        let target = Endpoint::parse(url)?;
        self.authorize(&target, prompt).await?;
        Ok(target)
    }

    pub(crate) async fn image_models(
        &self,
        base: &str,
        key: Option<&str>,
    ) -> Result<Vec<Model>, String> {
        let endpoint = if base == OPENROUTER {
            format!("{base}/images")
        } else {
            base.to_owned()
        };
        let bytes = request_catalog(&self.client, &endpoint, key).await?;
        parse_image_models(&bytes, base)
    }

    // Unknown providers need native approval of the exact base once per
    // app session. Serialize prompts so concurrent requests share approval.
    async fn authorize(&self, target: &Endpoint, prompt: bool) -> Result<(), String> {
        if !target.known() {
            let mut approved = self.approved.lock().await;
            if !approved.contains(&target.base) {
                if !prompt {
                    return Err("This provider has not been approved in Lens.".into());
                }
                let (tx, rx) = tokio::sync::oneshot::channel();
                let base = &target.base;
                let message = if crate::locale::ru() {
                    format!("Разрешить Lens подключиться к {base}?\n\nLens сможет запросить список моделей и отправить этому провайдеру API-ключ из профиля, историю чата и вложения. Разрешение действует до смены аккаунта или выхода из приложения.")
                } else {
                    format!("Allow Lens to connect to {base}?\n\nLens can request the model list and send this provider the API key from your profile, your chat history, and attachments. Permission expires when you switch accounts or quit the app.")
                };
                self.app
                    .dialog()
                    .message(message)
                    .title(format!(
                        "{} {}",
                        crate::locale::label("New provider in", "Новый провайдер в"),
                        crate::edition::CURRENT.name
                    ))
                    .buttons(MessageDialogButtons::OkCancelCustom(
                        crate::locale::label("Allow", "Разрешить").into(),
                        crate::locale::label("Cancel", "Отмена").into(),
                    ))
                    .show(move |ok| {
                        let _ = tx.send(ok);
                    });
                if !rx.await.unwrap_or(false) {
                    return Err("Connection canceled.".into());
                }
                approved.insert(target.base.clone());
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
struct Catalog {
    data: Vec<Value>,
}

// Only expose display fields to the picker. Missing data means the route's
// capabilities are unknown, which must not prevent manual selection.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    vision: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_output: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    structured: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<u64>,
}

fn label(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    if text.len() > 512 || text.chars().any(char::is_control) || text.trim().is_empty() {
        return None;
    }
    Some(text.trim().to_owned())
}

fn listed(values: &Value, feature: &str) -> Option<bool> {
    let options = values.as_array()?;
    if options.iter().any(|v| v == feature) {
        return Some(true);
    }
    // Unknown or malformed extensions must not turn a capability off.
    (!options.is_empty()
        && options
            .iter()
            .all(|v| v.as_str().is_some_and(|s| !s.is_empty())))
    .then_some(false)
}

// rout.my lists endpoint families, OpenRouter links to a catalog instead.
// A missing list leaves manual selection available.
fn route_support(row: &Value, accept: impl Fn(&str) -> bool) -> Option<bool> {
    let mut routes = row["endpoints"]
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .map(|s| s.trim_matches('/'))
        .filter(|s| !s.is_empty())
        .peekable();
    routes.peek()?;
    Some(routes.any(accept))
}

impl Model {
    fn from_record(row: &Value) -> Option<Self> {
        if row["is_available"] == false {
            return None;
        }
        let id = label(&row["id"])?;
        // OpenRouter nests modalities under architecture. DeepSeek exposes
        // them directly, with context_window instead of context_length.
        let image = |key: &str| {
            listed(&row["architecture"][key], "image").or_else(|| listed(&row[key], "image"))
        };
        let params = &row["supported_parameters"];
        Some(Self {
            id,
            name: label(&row["name"]),
            vision: image("input_modalities").or_else(|| row["supports_vision"].as_bool()),
            image_output: image("output_modalities"),
            tools: listed(params, "tools").or_else(|| row["supports_tools"].as_bool()),
            structured: listed(params, "structured_outputs")
                .or_else(|| row["supports_structured_outputs"].as_bool()),
            context: ["context_length", "context_window"]
                .into_iter()
                .filter_map(|k| row[k].as_u64())
                .find(|n| (1..=9_007_199_254_740_991).contains(n)),
        })
    }
}

fn parse_image_models(body: &[u8], base: &str) -> Result<Vec<Model>, String> {
    let official = base == "https://api.openai.com/v1";
    parse_rows(body, "image", |row| {
        let routes = route_support(row, |path| {
            matches!(path, "images/generations" | "images")
                || path.ends_with("/images/generations")
                || path.ends_with("/images")
        });
        if routes == Some(false) {
            return None;
        }
        let mut model = Model::from_record(row)?;
        let image_id = model.id.starts_with("gpt-image-")
            || model.id.starts_with("dall-e-")
            || model.id.starts_with("chatgpt-image-");
        if (official && !image_id) || model.image_output == Some(false) {
            return None;
        }
        if routes == Some(true) || base == OPENROUTER || official {
            model.image_output = Some(true);
        }
        Some(model)
    })
}

fn parse_models(body: &[u8], protocol: Option<Protocol>) -> Result<Vec<Model>, String> {
    parse_rows(body, "chat", |row| {
        let routes = route_support(row, |p| match protocol {
            None => p.ends_with("chat/completions"),
            Some(Protocol::Responses) => p.ends_with("responses"),
            Some(Protocol::Completions) => {
                p.ends_with("completions") && !p.ends_with("chat/completions")
            }
        });
        if routes == Some(false) {
            return None;
        }
        Model::from_record(row)
    })
}

fn parse_rows(
    body: &[u8],
    kind: &str,
    parse: impl Fn(&Value) -> Option<Model>,
) -> Result<Vec<Model>, String> {
    let data = serde_json::from_slice::<Catalog>(body)
        .map_err(|_| {
            "The provider returned an unsupported model list format. Enter the model ID manually."
        })?
        .data;
    let mut models: Vec<_> = data.iter().filter_map(parse).collect();
    models.sort_by(|a, b| a.id.cmp(&b.id));
    models.dedup_by(|a, b| a.id == b.id);
    if models.is_empty() {
        return Err(format!(
            "No {kind} models are listed. You can enter a model ID manually."
        ));
    }
    Ok(models)
}

async fn catalog(
    client: &Client,
    base: &str,
    key: Option<&str>,
    protocol: Option<Protocol>,
) -> Result<Vec<Model>, String> {
    parse_models(&request_catalog(client, base, key).await?, protocol)
}

pub(crate) fn authenticated(
    mut request: reqwest::RequestBuilder,
    key: Option<&str>,
) -> Result<reqwest::RequestBuilder, String> {
    if let Some(key) = key.map(str::trim).filter(|v| !v.is_empty()) {
        if key.len() > 8192 || key.chars().any(char::is_control) {
            return Err("Check your API key.".into());
        }
        request = request.bearer_auth(key.strip_prefix("Bearer ").unwrap_or(key));
    }
    Ok(request)
}

async fn request_catalog(
    client: &Client,
    base: &str,
    key: Option<&str>,
) -> Result<Vec<u8>, String> {
    let request = client
        .get(format!("{base}/models"))
        .header(header::ACCEPT, "application/json");
    let mut response = authenticated(request, key)?
        .send()
        .await
        .map_err(|_| "Could not load the model list. Check the URL and your connection.")?;
    match response.status().as_u16() {
        200 => (),
        401 | 403 => {
            return Err("A valid API key for this provider is required to list models.".into())
        }
        404 => {
            return Err("The /models endpoint was not found. Enter the model ID manually.".into())
        }
        429 => return Err("Too many requests. Try again later.".into()),
        code => {
            return Err(format!(
                "The model list is unavailable (HTTP {code}). Enter the model ID manually."
            ))
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the model list.")?
    {
        if bytes.len() + chunk.len() > MAX_CATALOG {
            return Err("The model list exceeds the size limit.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn list_models(
    profile: crate::accounts::Profile,
    app: AppHandle,
    url: String,
    key: Option<String>,
    protocol: Option<Protocol>,
) -> Result<Vec<Model>, String> {
    let providers = profile.providers(&app);
    let target = providers.resolve(&url, true).await?;
    catalog(&providers.client, &target.base, key.as_deref(), protocol).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ids(models: Vec<Model>) -> Vec<String> {
        models.into_iter().map(|m| m.id).collect()
    }

    #[test]
    fn normalizes_bases_without_switching_providers() {
        for base in [
            "https://openrouter.ai/api/v1",
            "https://api.rout.my/v1",
            "https://api.deepseek.com",
            "https://api.deepseek.com/v1",
        ] {
            for suffix in ["", "/", "/chat/completions", "/chat/completions/"] {
                let endpoint = Endpoint::parse(&format!("{base}{suffix}")).unwrap();
                assert_eq!(endpoint.base, base);
                assert_eq!(endpoint.chat, format!("{base}/chat/completions"));
                assert!(endpoint.known());
            }
        }
        for input in [
            "http://api.rout.my/v1",
            "https://api.rout.my/v1?key=secret",
            "https://user:pass@api.rout.my/v1",
            "https://127.0.0.1/v1",
            "http://localhost/v1",
            "http://127.0.0.1:8765/v1",
            "http://127.0.0.1:8766/v1",
            "http://192.168.0.1:8000/v1",
            "https://api.rout.my/v1/chat/completions/chat/completions",
            "https://api.rout.my/random",
        ] {
            assert!(Endpoint::parse(input).is_err());
        }
        for input in [
            "https://api.rout.my.example.org/v1",
            "https://api.rout.my:444/v1",
            "https://api.rout.my/extra/v1",
            "http://localhost:1234/v1",
            "http://127.0.0.1:11434/v1",
        ] {
            assert!(!Endpoint::parse(input).unwrap().known());
        }
    }

    #[test]
    fn filter_non_chat_and_unavailable_models() {
        let body=br#"{"data":[{"id":"z"},{"id":"a","endpoints":["v1/chat/completions"]},{"id":"a"},{"id":"c","is_available":false},{"id":"b","endpoints":["v1/images"]}]}"#;
        assert_eq!(ids(parse_models(body, None).unwrap()), ["a", "z"]);
        assert!(parse_models(b"{}", None).is_err());
        let routes=br#"{"data":[{"id":"a","endpoints":["/chat/completions"]},{"id":"b","endpoints":["/responses"]},{"id":"c","endpoints":["/completions"]}]}"#;
        assert_eq!(
            ids(parse_models(routes, Some(Protocol::Responses)).unwrap()),
            ["b"]
        );
        assert_eq!(
            ids(parse_models(routes, Some(Protocol::Completions)).unwrap()),
            ["c"]
        );
    }

    #[test]
    fn image_picker_respects_dedicated_routes_and_catalogs() {
        let body = br#"{"data":[
            {"id":"chat","endpoints":["/v1/chat/completions"]},
            {"id":"img","endpoints":["/v1/images/generations"]},
            {"id":"no","architecture":{"output_modalities":["text"]}},
            {"id":"missing","is_available":false},
            {"id":"gpt-image-1"},
            {"id":"bare"}
        ]}"#;
        assert_eq!(
            ids(parse_image_models(body, "https://custom.test/v1").unwrap()),
            ["bare", "gpt-image-1", "img"]
        );
        assert_eq!(
            ids(parse_image_models(body, "https://api.openai.com/v1").unwrap()),
            ["gpt-image-1"]
        );
        let router=br#"{"data":[{"id":"paint","endpoints":"/api/v1/images/models/paint/endpoints","architecture":{"output_modalities":["image"]}}]}"#;
        let models = parse_image_models(router, OPENROUTER).unwrap();
        assert_eq!(models[0].image_output, Some(true));
        assert_eq!(ids(models), ["paint"]);
    }

    #[test]
    fn model_records_are_compact_and_tolerate_partial_metadata() {
        use serde_json::json;
        let body = br#"{"data":[
            {"id":"a","name":" Scenic ","context_length":128000,"architecture":{"input_modalities":["text","image"],"output_modalities":["text"]},"supported_parameters":["tools","structured_outputs"],"private":"omit me"},
            {"id":"b","context_window":1048576,"input_modalities":["text"],"output_modalities":["image","text"],"api_capabilities":{"anthropic_messages":{"tool_update":"addition-only"}}},
            {"id":"c","endpoints":["v1/chat/completions"],"is_available":true,"token_multiplier":1.5},
            {"id":"d","name":null,"context_length":0,"input_modalities":[],"supported_parameters":["top_p",null],"endpoints":[null],"is_available":{}},
            {"id":"e","supported_parameters":["temperature"]},
            {},null,{"id":"invalid\n"},{"id":27}
        ]}"#;
        let models = parse_models(body, None).unwrap();
        assert_eq!(
            serde_json::to_value(models).unwrap(),
            json!([
                {"id":"a","name":"Scenic","context":128000,"vision":true,"imageOutput":false,"tools":true,"structured":true},
                {"id":"b","context":1048576,"vision":false,"imageOutput":true},
                {"id":"c"},
                {"id":"d"},
                {"id":"e","tools":false,"structured":false}
            ])
        );
    }

    #[tokio::test]
    async fn catalog_appends_models_and_does_not_reuse_the_key() {
        use axum::{routing::get, Json, Router};
        let server = Router::new().route(
            "/api/v1/models",
            get(|headers: header::HeaderMap| async move {
                let id = match headers.get(header::AUTHORIZATION) {
                    None => "public",
                    Some(h) if h == "Bearer example" => "private",
                    _ => "wrong",
                };
                Json(serde_json::json!({"data":[{"id":id}]}))
            }),
        );
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/v1", socket.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(socket, server).await.unwrap() });
        let client = Client::new();
        assert_eq!(
            ids(catalog(&client, &base, Some("example"), None)
                .await
                .unwrap()),
            ["private"]
        );
        assert_eq!(
            ids(catalog(&client, &base, None, None).await.unwrap()),
            ["public"]
        );
    }
}
