//! Public Lens only. GitHub receives anonymous requests from the native client.
//! The remote Janitor page has no access to check, install or updater plugin IPC.
use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

#[cfg(any(test, target_os = "linux"))]
mod linux;
mod package;
use package::Package;

const DAY: u64 = 24 * 60 * 60;
const CHECK_ERROR: &str = "Could not check for updates.";
const INSTALL_ERROR: &str = "Could not install the update.";
const MANIFEST_LIMIT: usize = 128 * 1024;
const PACKAGE_LIMIT: usize = 256 * 1024 * 1024;

#[derive(Clone, Copy, Serialize, Deserialize)]
struct Preferences {
    automatic: bool,
    last_check: u64,
}

impl Preferences {
    fn due(&self, now: u64) -> bool {
        self.automatic
            && (self.last_check == 0 || now < self.last_check || now - self.last_check >= DAY)
    }
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Idle,
    Checking,
    Current,
    Unpublished,
    Available,
    Downloading,
    Installing,
    Error,
}

#[derive(Clone, Serialize)]
pub struct Status {
    automatic: bool,
    state: Phase,
    current: &'static str,
    version: Option<String>,
    notes: Option<String>,
    downloaded: usize,
    total: Option<u64>,
    error: Option<&'static str>,
}

impl Status {
    fn new(automatic: bool, state: Phase) -> Self {
        Self {
            automatic,
            state,
            current: env!("CARGO_PKG_VERSION"),
            version: None,
            notes: None,
            downloaded: 0,
            total: None,
            error: None,
        }
    }
    fn busy(&self) -> bool {
        matches!(
            self.state,
            Phase::Checking | Phase::Downloading | Phase::Installing
        )
    }
}

pub struct Updates(Mutex<Session>);
struct Session {
    path: PathBuf,
    preferences: Preferences,
    status: Status,
    // Never accept the download URL, signature or package from JavaScript.
    offer: Option<Update>,
}

impl Session {
    fn load(path: PathBuf) -> Self {
        let preferences = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).ok(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Some(Preferences {
                automatic: true,
                last_check: 0,
            }),
            Err(_) => None,
        }
        .unwrap_or(Preferences {
            automatic: false,
            last_check: 0,
        });
        Self {
            path,
            preferences,
            status: Status::new(preferences.automatic, Phase::Idle),
            offer: None,
        }
    }

    fn save(&mut self, preferences: Preferences) -> io::Result<()> {
        crate::config::write_json(&self.path, &preferences)?;
        self.preferences = preferences;
        self.status.automatic = preferences.automatic;
        Ok(())
    }

    fn begin_check(&mut self, manual: bool, now: u64) -> bool {
        if self.status.busy() || (!manual && !self.preferences.due(now)) {
            return false;
        }
        // Persist attempts (including failures) so restarts don't hammer GitHub.
        if self
            .save(Preferences {
                last_check: now,
                ..self.preferences
            })
            .is_err()
            && !manual
        {
            return false;
        }
        self.status = Status::new(self.preferences.automatic, Phase::Checking);
        self.offer = None;
        true
    }

    fn finish_check(&mut self, result: Result<Check, ()>) {
        self.status.state = match result {
            Ok(Check::Unpublished) => Phase::Unpublished,
            Ok(Check::Current) => Phase::Current,
            Ok(Check::Available(update)) => {
                self.status.version = Some(update.version.clone());
                self.status.notes = update
                    .body
                    .as_deref()
                    .map(|n| n.chars().take(4000).collect());
                self.offer = Some(*update);
                Phase::Available
            }
            Err(()) => {
                self.status.error = Some(CHECK_ERROR);
                Phase::Error
            }
        };
    }

    fn take_offer(&mut self, version: &str) -> Result<Update, &'static str> {
        if self.status.state != Phase::Available || self.status.version.as_deref() != Some(version)
        {
            return Err(INSTALL_ERROR);
        }
        let update = self.offer.take().ok_or(INSTALL_ERROR)?;
        self.status.state = Phase::Downloading;
        Ok(update)
    }
}

fn notify(app: &AppHandle) {
    for label in ["settings", "sidebar"] {
        if let Some(view) = app.get_webview(label) {
            let _ = view.eval("window.dispatchEvent(new Event('lens-update-changed'))");
        }
    }
}

impl Updates {
    fn edit<T>(&self, op: impl FnOnce(&mut Session) -> T) -> T {
        op(&mut self.0.lock().unwrap_or_else(|err| err.into_inner()))
    }
}

pub fn start(app: &AppHandle, path: PathBuf) {
    app.manage(Updates(Mutex::new(Session::load(path))));
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        loop {
            check(&app, false).await;
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}

#[tauri::command]
pub fn update_status(updates: State<'_, Updates>) -> Status {
    updates.edit(|s| s.status.clone())
}

#[tauri::command]
pub async fn open_updates(app: AppHandle) -> Result<(), &'static str> {
    crate::show_window(&app, "settings").map_err(|_| "Could not open Lens tools.")?;
    if let Some(view) = app.get_webview("settings") {
        let _ = view.eval("window.dispatchEvent(new Event('lens-open-updates'))");
    }
    Ok(())
}

#[tauri::command]
pub fn set_auto_update(
    app: AppHandle,
    updates: State<'_, Updates>,
    enabled: bool,
) -> Result<Status, &'static str> {
    let status = updates
        .edit(|s| {
            s.save(Preferences {
                automatic: enabled,
                ..s.preferences
            })?;
            Ok::<_, io::Error>(s.status.clone())
        })
        .map_err(|_| "Could not save settings.")?;
    notify(&app);
    Ok(status)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Status {
    check(&app, true).await
}

async fn check(app: &AppHandle, manual: bool) -> Status {
    let updates = app.state::<Updates>();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    if updates.edit(|s| s.begin_check(manual, now)) {
        notify(app);
        let result = latest(app).await;
        updates.edit(|s| s.finish_check(result));
        notify(app);
    }
    update_status(updates)
}

enum Check {
    Unpublished,
    Current,
    Available(Box<Update>),
}

// GitHub release downloads redirect to time-limited asset URLs. Neither
// metadata nor redirects may send the updater to an arbitrary web server.
fn allowed(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}

async fn fetch(
    url: &url::Url,
    seconds: u64,
    limit: usize,
    mut progress: impl FnMut(usize, Option<u64>),
) -> Result<Option<Vec<u8>>, ()> {
    if !allowed(url) {
        return Err(());
    }
    let client = Client::builder()
        .user_agent("Lens-Updater")
        .timeout(Duration::from_secs(seconds))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 5 && allowed(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| ())?;
    let mut response = client.get(url.clone()).send().await.map_err(|_| ())?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let total = response.content_length();
    if response.status() != StatusCode::OK || total.is_some_and(|n| n > limit as u64) {
        return Err(());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if bytes.len() + chunk.len() > limit {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
        progress(bytes.len(), total);
    }
    Ok(Some(bytes))
}

async fn latest(app: &AppHandle) -> Result<Check, ()> {
    let (package, exe) = Package::installation(app).ok_or(())?;
    let endpoint = app.config().plugins.0.get("updater").ok_or(())?["endpoints"][0]
        .as_str()
        .ok_or(())?;
    let url = url::Url::parse(endpoint).map_err(|_| ())?;
    let Some(bytes) = fetch(&url, 18, MANIFEST_LIMIT, |_, _| {}).await? else {
        return Ok(Check::Unpublished);
    };
    let updater = app
        .updater_builder()
        .target(package.target())
        .executable_path(exe)
        .build()
        .map_err(|_| ())?;
    offer(&updater, endpoint, &bytes, package)
}

fn offer(updater: &Updater, endpoint: &str, bytes: &[u8], package: Package) -> Result<Check, ()> {
    let json = serde_json::from_slice(bytes).map_err(|_| ())?;
    // Let Tauri compare semver, select the platform, bind the signed version
    // and use the public key embedded in this build for final verification.
    let Some(update) = updater.restore_update(json).map_err(|_| ())? else {
        return Ok(Check::Current);
    };
    let version = &update.version;
    if version.contains(['-', '+']) || !matches_package(&update, endpoint, package) {
        return Err(());
    }
    Ok(Check::Available(Box::new(update)))
}

fn matches_package(update: &Update, endpoint: &str, package: Package) -> bool {
    let Some(base) = endpoint.strip_suffix("/latest/download/latest.json") else {
        return false;
    };
    let version = &update.version;
    let name = package.filename(version);
    update.target == package.target()
        && !update.signature.trim().is_empty()
        && update.download_url.as_str() == format!("{base}/download/v{version}/{name}")
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), &'static str> {
    let updates = app.state::<Updates>();
    let update = updates.edit(|s| s.take_offer(&version))?;
    notify(&app);
    let mut last = Instant::now();
    let package = fetch(&update.download_url, 240, PACKAGE_LIMIT, |done, total| {
        if last.elapsed() >= Duration::from_millis(150) || Some(done as u64) == total {
            updates.edit(|s| {
                s.status.downloaded = done;
                s.status.total = total;
            });
            notify(&app);
            last = Instant::now();
        }
    })
    .await;
    if let Ok(Some(bytes)) = package {
        updates.edit(|s| s.status.state = Phase::Installing);
        notify(&app);
        // Tauri verifies the signed payload and version. On Windows a successful
        // handoff exits this process immediately and NSIS performs the restart.
        #[cfg(windows)]
        app.state::<crate::window_size::Workspace>().flush();
        #[cfg(target_os = "linux")]
        let install = {
            let handle = app.clone();
            move || linux::install(&handle, update, bytes)
        };
        #[cfg(not(target_os = "linux"))]
        let install = move || update.install(bytes);
        if tauri::async_runtime::spawn_blocking(install)
            .await
            .is_ok_and(|result| result.is_ok())
        {
            #[cfg(not(windows))]
            {
                app.state::<crate::window_size::Workspace>().flush();
                app.request_restart();
            }
            return Ok(());
        }
    }
    updates.edit(|s| {
        s.status.state = Phase::Error;
        s.status.error = Some(INSTALL_ERROR);
    });
    notify(&app);
    Err(INSTALL_ERROR)
}

#[cfg(test)]
mod tests;
