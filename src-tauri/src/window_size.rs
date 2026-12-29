// Only the main workspace persists its logical size. WindowBuilder limits it
// to the current monitor's work area when the workspace is created.
use crate::{config, sidebar};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex, time::Duration};
use tauri::{Manager, Window};

pub const MIN_HEIGHT: f64 = 440.;

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
pub struct Size {
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub maximized: bool,
}

impl Default for Size {
    fn default() -> Self {
        Self {
            width: 1180.,
            height: 800.,
            maximized: false,
        }
    }
}

impl Size {
    fn valid(&self) -> bool {
        (sidebar::MIN_PAGE..=32768.).contains(&self.width)
            && (MIN_HEIGHT..=32768.).contains(&self.height)
    }

    fn update(&mut self, width: f64, height: f64, maximized: bool) -> bool {
        // Keep the size the user can return to after unmaximizing.
        let next = if maximized {
            Self { maximized, ..*self }
        } else {
            Self {
                width,
                height,
                maximized,
            }
        };
        if !next.valid() || next == *self {
            return false;
        }
        *self = next;
        true
    }
}

struct State {
    size: Size,
    pending: bool,
}

pub struct Workspace {
    path: PathBuf,
    state: Mutex<State>,
}

impl Workspace {
    pub fn load(path: PathBuf) -> Self {
        let size = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Size>(&bytes).ok())
            .filter(Size::valid)
            .unwrap_or_default();
        Self {
            path,
            state: Mutex::new(State {
                size,
                pending: false,
            }),
        }
    }

    pub fn current(&self) -> Size {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).size
    }

    pub fn resized(&self, window: &Window) {
        if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
            return;
        }
        let (Ok(pixels), Ok(scale), Ok(maximized)) = (
            window.inner_size(),
            window.scale_factor(),
            window.is_maximized(),
        ) else {
            return;
        };
        let size = pixels.to_logical::<f64>(scale);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.size.update(size.width, size.height, maximized) || state.pending {
            return;
        }
        // Coalesce resize events. CloseRequested and Destroyed flush the
        // latest dimensions immediately even if the timer is still pending.
        state.pending = true;
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            app.state::<Workspace>().flush();
        });
    }

    pub fn flush(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !std::mem::take(&mut state.pending) {
            return;
        }
        if let Err(e) = config::write_json(&self.path, &state.size) {
            eprintln!("Could not save workspace size ({e}).");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_logical_size_and_keeps_normal_dimensions_while_maximized() {
        let mut size: Size = serde_json::from_str(r#"{"width":1470,"height":923}"#).unwrap();
        assert!(size.valid());
        assert!(!size.update(1470., 923., false));
        assert!(size.update(1920., 1080., true));
        assert!(size.maximized);
        assert_eq!((size.width, size.height), (1470., 923.));
        assert!(size.update(895., 600., false));
        assert!(!size.maximized);
        assert!(!size.update(0., 0., false));
        assert_eq!((size.width, size.height), (895., 600.));
    }

    #[test]
    fn invalid_preferences_fall_back_to_default_and_pending_changes_survive_close() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::write(&path, r#"{"width":0,"height":1e30}"#).unwrap();
        let workspace = Workspace::load(path.clone());
        assert_eq!(workspace.current(), Size::default());
        {
            let mut state = workspace.state.lock().unwrap();
            state.size.update(1300., 780., false);
            state.pending = true;
            state.size.update(1400., 900., false);
        }
        workspace.flush();
        assert_eq!(Workspace::load(path.clone()).current(), workspace.current());
        std::fs::remove_file(path).unwrap();
    }
}
