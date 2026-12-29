//! Per-reply provenance. Keep passages in the short-lived web cache only.
use crate::{attachments, web::public_url};
use serde::Deserialize;
use serde_json::Value;
use tauri::Webview;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    provider: String,
    searches: Vec<Search>,
    sources: Vec<Source>,
    errors: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    query: String,
    #[serde(rename = "cached")]
    _cached: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    title: String,
    url: String,
}

pub(crate) fn valid(value: &Value) -> bool {
    fn label(s: &str, max: usize) -> bool {
        !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
    }
    let Ok(report) = serde_json::from_value::<Report>(value.clone()) else {
        return false;
    };
    matches!(report.provider.as_str(), "keenable" | "tavily")
        && report.searches.len() <= 1
        && report.searches.iter().all(|s| label(&s.query, 256))
        && report.sources.len() <= 3
        && report
            .sources
            .iter()
            .all(|s| label(&s.title, 160) && public_url(&s.url).as_deref() == Some(s.url.as_str()))
        && report.errors.len() <= 3
        && report.errors.iter().all(|e| label(e, 200))
        && (!report.sources.is_empty() || !report.errors.is_empty())
}

// Only the injected Lens UI can ask to open an explicitly selected HTTPS
// source. Never navigate a signed-in Janitor webview to an external page.
#[tauri::command]
pub(crate) async fn lens_open_source(
    webview: Webview,
    observer: String,
    url: String,
) -> Result<(), String> {
    if !attachments::verified_observer(&webview, &observer)
        || attachments::current_chat(&webview).is_none()
    {
        return Err("Open this source from its chat.".into());
    }
    let url = public_url(&url).ok_or("Only public HTTPS sources can be opened.")?;
    #[cfg(target_os = "macos")]
    let browser = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let browser = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let browser = "xdg-open";
    let status = tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new(browser).arg(url).status()
    })
    .await;
    if matches!(status, Ok(Ok(s)) if s.success()) {
        Ok(())
    } else {
        Err("Could not open the source.".into())
    }
}
