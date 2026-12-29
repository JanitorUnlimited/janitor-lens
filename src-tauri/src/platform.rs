//! Desktop behavior shared by the workspace, the sidebar and local tools.
use std::process::Command;
use tauri::{utils::config::WindowConfig, Webview};
use url::Url;

pub mod history;

pub fn workspace_config(label: &str) -> WindowConfig {
    WindowConfig {
        label: label.into(),
        #[cfg(target_os = "macos")]
        title_bar_style: tauri::TitleBarStyle::Overlay,
        #[cfg(target_os = "macos")]
        hidden_title: true,
        #[cfg(target_os = "macos")]
        traffic_light_position: Some(tauri::utils::config::LogicalPosition { x: 13., y: 26. }),
        ..Default::default()
    }
}

pub fn inset(view: &Webview) -> bool {
    // Only macOS overlays its window controls on the web content.
    cfg!(target_os = "macos") && !view.window().is_fullscreen().unwrap_or(false)
}

// Tauri serves packaged documents under its own scheme on WebKit and
// the tauri.localhost virtual host on WebView2. Limit each surface to its
// own document, even when two windows share browser storage.
pub fn local_page(url: &Url, path: &str) -> bool {
    // Tauri resolves WebviewUrl::App("index.html") to the app origin.
    (url.path() == path || (path == "/index.html" && url.path() == "/"))
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            (url.scheme(), url.host_str()),
            ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
        )
}

fn article_command(raw: &str) -> Option<Command> {
    let link = crate::web::public_url(raw)?;
    #[cfg(target_os = "macos")]
    let browser = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let browser = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let browser = "xdg-open";
    let mut cmd = Command::new(browser);
    cmd.arg(link);
    Some(cmd)
}

pub async fn open_article(raw: &str) -> Result<(), String> {
    let mut command = article_command(raw).ok_or("Only public HTTPS sources can be opened.")?;
    let result = tauri::async_runtime::spawn_blocking(move || command.status()).await;
    if matches!(result, Ok(Ok(s)) if s.success()) {
        Ok(())
    } else {
        Err("Could not open the source.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_navigation_is_scoped_to_the_window_on_both_webview_engines() {
        let allowed = |raw: &str| local_page(&Url::parse(raw).unwrap(), "/index.html");
        for origin in [
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ] {
            assert!(allowed(&format!("{origin}/index.html#updates")));
            let root = Url::parse(&format!("{origin}/#updates")).unwrap();
            assert!(local_page(&root, "/index.html"));
            assert!(!local_page(&root, "/sidebar.html"));
            assert!(!allowed(&format!("{origin}/sidebar.html")));
        }
        for url in [
            "https://tauri.localhost.invalid/index.html",
            "tauri://other/index.html",
            "https://user@tauri.localhost/index.html",
            "http://tauri.localhost:8080/index.html",
            "https://janitorai.com/index.html",
            "file:///index.html",
        ] {
            assert!(!allowed(url));
        }
    }

    #[test]
    fn links_are_checked_before_becoming_a_single_os_argument() {
        for raw in [
            "file:///tmp/file",
            "http://example.org",
            "https://127.0.0.1/",
            "--help",
        ] {
            assert!(article_command(raw).is_none());
        }
        let link = "https://example.org/story?a=1&b=2";
        let cmd = article_command(link).unwrap();
        assert_eq!(cmd.get_args().collect::<Vec<_>>(), [link]);
    }
}
