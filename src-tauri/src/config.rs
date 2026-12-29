use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use url::{Host, Url};
use uuid::Uuid;

pub const PORT: u16 = crate::edition::CURRENT.port;
const DEFAULT_ENDPOINT: &str = "https://openrouter.ai/api/v1/chat/completions";

#[derive(Serialize, Deserialize, Debug, Default, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Original,
    Dark,
}

impl Theme {
    pub fn name(self) -> &'static str {
        match self {
            Self::Original => "original",
            Self::Dark => "dark",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Feature {
    Reading,
    Narrow,
    Markdown,
    Context,
    Continue,
    Trackers,
    Inventory,
    Memory,
    Images,
    Avatars,
    Web,
}

// Missing overrides preserve the 0.5 behavior for existing installations.
// A new installation starts with optional story and generation tools off.
pub type Features = BTreeMap<Feature, bool>;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub token: String,
    #[serde(default)]
    pub theme: Theme,
    #[serde(default)]
    pub sidebar_open: bool,
    #[serde(default)]
    pub features: Features,
    pub upstream_url: String,
}

impl Config {
    pub fn load(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(raw) => {
                let mut config: Self = serde_json::from_slice(&raw)?;
                let valid = Uuid::try_parse(&config.token)
                    .is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == config.token);
                if !valid {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "Invalid Janitor Lens settings",
                    ));
                }
                config.upstream_url = endpoint(&config.upstream_url)
                    .map_err(|msg| io::Error::new(io::ErrorKind::InvalidData, msg))?;
                Ok(config)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let new = Self {
                    features: [
                        Feature::Trackers,
                        Feature::Inventory,
                        Feature::Memory,
                        Feature::Images,
                        Feature::Web,
                    ]
                    .into_iter()
                    .map(|key| (key, false))
                    .collect(),
                    theme: Theme::default(),
                    sidebar_open: false,
                    token: Uuid::new_v4().to_string(),
                    upstream_url: DEFAULT_ENDPOINT.into(),
                };
                new.write(path)?;
                Ok(new)
            }
            Err(e) => Err(e),
        }
    }

    pub fn write(&self, path: &Path) -> io::Result<()> {
        write_json(path, self)
    }

    pub fn proxy_url(&self) -> String {
        format!("http://127.0.0.1:{PORT}/{}/v1/chat/completions", self.token)
    }
}

pub fn write_json(path: &Path, data: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(data)?;
    let tmp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    let result = file.write_all(&bytes).and_then(|()| file.sync_all());
    // Close before the atomic replacement on Windows. Preserve the previous
    // file and remove the temporary copy on any write or rename failure.
    drop(file);
    result
        .and_then(|()| fs::rename(&tmp, path))
        .inspect_err(|_| {
            let _ = fs::remove_file(tmp);
        })
}

/// Avoid accepting provider credentials embedded in URLs or forwarding them over plain HTTP.
pub fn endpoint(input: &str) -> Result<String, String> {
    let url = Url::parse(input.trim()).map_err(|_| "Check the provider URL.")?;
    let local = match url.host() {
        Some(Host::Domain("localhost")) => true,
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    };
    if url.scheme() != "https" && !(local && url.scheme() == "http") {
        return Err("Use HTTPS. HTTP is allowed only for local connections.".into());
    }
    if local && url.port().is_some_and(crate::edition::reserved_port) {
        return Err("Enter the model provider’s URL.".into());
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Remove passwords, API keys, query parameters, and fragments from the URL.".into(),
        );
    }
    crate::providers::Endpoint::from_validated_url(&url)
        .map(|target| target.chat)
        .map_err(|_| "Enter a URL ending in /v1 or /chat/completions.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_replace_in_place_without_leaving_failed_writes() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("settings.json");
        write_json(&target, &"first").unwrap();
        write_json(&target, &"second").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#""second""#);
        let blocked = dir.path().join("blocked.json");
        fs::create_dir(&blocked).unwrap();
        assert!(write_json(&blocked, &"do not retain").is_err());
        assert!(blocked.is_dir());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn only_accepts_safe_chat_endpoints() {
        assert_eq!(endpoint(DEFAULT_ENDPOINT).unwrap(), DEFAULT_ENDPOINT);
        assert_eq!(
            endpoint("https://openrouter.ai/api/v1/").unwrap(),
            DEFAULT_ENDPOINT
        );
        assert_eq!(
            endpoint("http://localhost:8000/v1").unwrap(),
            "http://localhost:8000/v1/chat/completions"
        );
        assert!(endpoint("http://127.0.0.1:8080/v1/chat/completions").is_ok());
        for url in [
            "http://example.org/v1/chat/completions",
            "http://localhost:8765/v1/chat/completions",
            "https://a:b@host/v1/chat/completions",
            "https://host/chat/completions?key=key",
            "file:///tmp/chat/completions",
            "https://host/v1/models",
        ] {
            assert!(endpoint(url).is_err(), "{url}");
        }
    }

    #[test]
    fn old_config_defaults_to_original_and_theme_keeps_the_existing_token() {
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let token = Uuid::new_v4().to_string();
        let data = serde_json::json!({"token":token, "upstreamUrl":DEFAULT_ENDPOINT});
        fs::write(&path, data.to_string()).unwrap();
        let mut config = Config::load(&path).unwrap();
        assert!(config.features.is_empty());
        config.features.insert(Feature::Images, false);
        assert_eq!(config.theme, Theme::Original);
        assert!(!config.sidebar_open);
        config.sidebar_open = true;
        config.theme = Theme::Dark;
        config.write(&path).unwrap();
        let config = Config::load(&path).unwrap();
        assert_eq!(config.theme, Theme::Dark);
        assert!(config.sidebar_open);
        assert_eq!(config.features.get(&Feature::Images), Some(&false));
        assert_eq!(config.token, token);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn proxy_address_persists_across_restarts() {
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let config = Config::load(&path).unwrap();
        assert_eq!(config.features.get(&Feature::Web), Some(&false));
        let addr = config.proxy_url();
        assert_eq!(addr, Config::load(&path).unwrap().proxy_url());
        fs::remove_file(path).unwrap();
    }
}
