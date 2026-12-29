//! Web references retrieved via a chosen public Search / Extract API.
//! The URL and query are data sent to that fixed HTTPS endpoint. No Janitor
//! headers, model credentials, chat messages or tracker fields cross this boundary.

mod validation;
pub(crate) use validation::public_url;

use crate::{attachments, bridge::Pending, cache::valid_chat};
use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{LazyLock, MutexGuard},
    time::{Duration, Instant},
};
use tauri::{State, Webview};
use uuid::Uuid;

const LIMIT: usize = 512 * 1024;
const CAPACITY: usize = 64;
const TTL: Duration = Duration::from_secs(3600);
const UNAVAILABLE: &str = "The web service is unavailable. Try again later.";
const CHANGED: &str = "The active chat changed.";
const EMPTY: &str = "No readable public sources were returned.";

static CLIENT: LazyLock<reqwest::Result<Client>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(5))
        .build()
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    Keenable,
    Tavily,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Operation {
    Search { query: String },
    Read { url: String },
    Clear,
}

impl Operation {
    fn checked(self) -> Result<Self, String> {
        match self {
            Self::Search { query } => Ok(Self::Search {
                query: validation::query(&query)
                    .ok_or("Use a short search query without links or private details.")?,
            }),
            Self::Read { url } => Ok(Self::Read {
                url: public_url(&url).ok_or("Choose a public HTTPS page without credentials.")?,
            }),
            Self::Clear => Ok(Self::Clear),
        }
    }
}

#[derive(Debug, Serialize, Clone)]
struct Source {
    title: String,
    url: String,
    text: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Reply {
    sources: Vec<Source>,
    cached: bool,
}

#[derive(Debug, PartialEq, Eq)]
struct Lookup {
    chat: String,
    provider: Provider,
    op: Operation,
}

impl Lookup {
    // Only these four targets are allowed. Never retry with another provider.
    fn request(&self, client: &Client) -> reqwest::RequestBuilder {
        let (endpoint, body) = match (self.provider, &self.op) {
            (Provider::Keenable, Operation::Search { query }) => (
                "https://api.keenable.ai/v1/search/public",
                json!({"query":query,"max_results":3}),
            ),
            (Provider::Keenable, Operation::Read { url }) => (
                "https://api.keenable.ai/v1/fetch/public",
                json!({"urls":[url]}),
            ),
            (Provider::Tavily, Operation::Search { query }) => (
                "https://api.tavily.com/search",
                json!({"query":query,"max_results":3,"search_depth":"basic"}),
            ),
            (Provider::Tavily, Operation::Read { url }) => (
                "https://api.tavily.com/extract",
                json!({"urls":[url],"extract_depth":"basic","format":"text","timeout":4}),
            ),
            (_, Operation::Clear) => unreachable!("clear is local"),
        };
        let request = client.post(endpoint).json(&body);
        match self.provider {
            Provider::Keenable => request.header("X-Keenable-Title", "Janitor Lens"),
            Provider::Tavily => request.header("X-Tavily-Access-Mode", "keyless"),
        }
    }

    fn sources(&self, data: &Value) -> Result<Vec<Source>, String> {
        let read = matches!(self.op, Operation::Read { .. });
        let field = match (self.provider, read) {
            (Provider::Keenable, false) => "snippet",
            (Provider::Tavily, true) => "raw_content",
            _ => "content",
        };
        let mut sources: Vec<Source> = vec![];
        for item in data["results"].as_array().ok_or(EMPTY)? {
            let Some(url) = item["url"].as_str().and_then(public_url) else {
                continue;
            };
            if !item["error"].is_null() || sources.iter().any(|s| s.url == url) {
                continue;
            }
            let text = clean(&item[field], if read { 12_000 } else { 900 });
            if text.is_empty() {
                continue;
            }
            let mut title = clean(&item["title"], 160);
            if title.is_empty() {
                title = url::Url::parse(&url)
                    .ok()
                    .and_then(|u| u.host_str().map(|s| s.chars().take(160).collect()))
                    .unwrap_or_default();
            }
            sources.push(Source { url, title, text });
            if read || sources.len() == 3 {
                break;
            }
        }
        if sources.is_empty() {
            return Err(EMPTY.into());
        }
        Ok(sources)
    }

    async fn fetch(&self) -> Result<Vec<Source>, String> {
        let client = CLIENT.as_ref().map_err(|_| UNAVAILABLE)?;
        let mut response = self.request(client).send().await.map_err(network_error)?;
        match response.status() {
            StatusCode::TOO_MANY_REQUESTS => {
                return Err("Web service rate limit reached. Try again later.".into())
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::PAYMENT_REQUIRED => {
                return Err("The service denied keyless access to this request.".into())
            }
            status if !status.is_success() => return Err(UNAVAILABLE.into()),
            _ => {}
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            if chunk.len() > LIMIT - bytes.len() {
                return Err("The web response was too large.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        self.sources(&serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?)
    }
}

fn network_error(e: reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "The web request timed out."
    } else {
        UNAVAILABLE
    }
}

fn clean(value: &Value, length: usize) -> String {
    let mut output = String::new();
    let mut space = false;
    let mut left = length;
    for c in value.as_str().unwrap_or_default().chars() {
        if left == 0 {
            break;
        }
        if c.is_whitespace() {
            space = !output.is_empty();
        } else if !c.is_control()
            && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
        {
            if space {
                if left < 2 {
                    break;
                }
                output.push(' ');
                left -= 1;
                space = false;
            }
            output.push(c);
            left -= 1;
        }
    }
    output
}

// Only successful lookups are cached. A clear operation prevents older
// in-flight requests from writing their results back after deletion.
#[derive(Default)]
pub(crate) struct Cache {
    entries: VecDeque<(Instant, Lookup, Vec<Source>)>,
    generation: u64,
    cleared: std::collections::BTreeMap<String, u64>,
}

impl Cache {
    fn get(&mut self, key: &Lookup) -> Option<Reply> {
        self.entries.retain(|(at, _, _)| at.elapsed() < TTL);
        self.entries
            .iter()
            .find(|(_, k, _)| k == key)
            .map(|(_, _, sources)| Reply {
                sources: sources.clone(),
                cached: true,
            })
    }

    fn put(&mut self, key: Lookup, sources: &[Source], generation: u64) {
        if self.cleared.get(&key.chat).copied().unwrap_or_default() > generation {
            return;
        }
        self.entries.retain(|(_, k, _)| *k != key);
        if self.entries.len() == CAPACITY {
            self.entries.pop_front();
        }
        self.entries
            .push_back((Instant::now(), key, sources.to_vec()));
    }

    fn clear(&mut self, chat: &str) {
        self.entries.retain(|(_, k, _)| k.chat != chat);
        self.generation = self.generation.wrapping_add(1);
        self.cleared.insert(chat.into(), self.generation);
    }
}

fn cache(profile: &crate::accounts::Profile) -> MutexGuard<'_, Cache> {
    profile.web.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn counts(
    profile: &crate::accounts::Profile,
) -> std::collections::BTreeMap<String, usize> {
    let mut result = std::collections::BTreeMap::new();
    let mut data = cache(profile);
    data.entries.retain(|(at, _, _)| at.elapsed() < TTL);
    for (_, lookup, _) in &data.entries {
        *result.entry(lookup.chat.clone()).or_default() += 1;
    }
    result
}

pub(crate) fn clear(profile: &crate::accounts::Profile, chat: &str) {
    cache(profile).clear(chat);
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn lens_web(
    webview: Webview,
    profile: crate::accounts::Profile,
    pending: State<'_, Pending>,
    observer: String,
    chat: String,
    op: Operation,
    id: Option<String>,
    provider: Option<String>,
) -> Result<Reply, String> {
    if !attachments::verified_observer(&webview, &observer)
        || !valid_chat(&chat)
        || !attachments::current_chat(&webview).is_some_and(|active| active.id == chat)
    {
        return Err(CHANGED.into());
    }
    if op == Operation::Clear {
        clear(&profile, &chat);
        return Ok(Reply {
            sources: vec![],
            cached: false,
        });
    }
    let provider = match provider.as_deref() {
        None | Some("keenable") => Provider::Keenable,
        Some("tavily") => Provider::Tavily,
        _ => return Err("Unknown web provider.".into()),
    };
    let id = id
        .as_deref()
        .map(Uuid::try_parse)
        .transpose()
        .map_err(|_| "Invalid request ID.")?
        .unwrap_or_else(Uuid::new_v4);
    let key = Lookup {
        chat,
        provider,
        op: op.checked()?,
    };
    let generation = {
        let mut cache = cache(&profile);
        if let Some(result) = cache.get(&key) {
            return Ok(result);
        }
        cache.generation
    };
    let sources = pending.run(id, key.fetch()).await?;
    if !attachments::current_chat(&webview).is_some_and(|active| active.id == key.chat) {
        return Err(CHANGED.into());
    }
    cache(&profile).put(key, &sources, generation);
    Ok(Reply {
        sources,
        cached: false,
    })
}

#[cfg(test)]
mod tests;
