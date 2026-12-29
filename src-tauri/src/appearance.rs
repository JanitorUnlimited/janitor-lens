use crate::config::{Feature, Features, Theme};
use crate::{browser, history, sidebar, tabs::Session, Lens};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, Webview};

#[derive(Serialize)]
pub struct Interface {
    theme: Theme,
    sidebar: bool,
    back: bool,
    forward: bool,
    inset: bool,
}

pub fn inset(view: &Webview) -> bool {
    cfg!(target_os = "macos") && !view.window().is_fullscreen().unwrap_or(false)
}

#[tauri::command]
pub async fn lens_interface(
    webview: Webview,
    lens: State<'_, Lens>,
    chat_back: bool,
) -> Result<Interface, String> {
    // chrome.js refreshes this state after pushState, replaceState and popstate.
    // Only trust the URL reported by the native view.
    if let Ok(url) = webview.url() {
        webview
            .state::<Session>()
            .navigated(webview.app_handle(), webview.label(), &url);
    }
    let (back, forward) = history::availability(&webview).await;
    let theme = lens
        .config
        .read()
        .map_err(|_| "Could not read settings.")?
        .theme;
    let sidebar = sidebar::docked(&webview.window());
    let active = webview.state::<Session>().edit(|s| {
        s.set_chat_back(webview.label(), chat_back);
        s.active().as_deref() == Some(webview.label())
    });
    if active && sidebar {
        sidebar::refresh(webview.app_handle());
    }
    Ok(Interface {
        theme,
        sidebar,
        back: back || chat_back,
        forward,
        inset: !sidebar && inset(&webview),
    })
}

pub fn apply(view: &Webview, theme: Theme) {
    let name = theme.name();
    let _=view.eval(format!("if(document.documentElement){{document.documentElement.dataset.lensTheme='{name}'; window.dispatchEvent(new CustomEvent('lens-theme',{{detail:'{name}'}}))}}"));
}

#[tauri::command]
pub fn lens_features(
    app: AppHandle,
    lens: State<'_, Lens>,
    key: Option<Feature>,
    enabled: Option<bool>,
) -> Result<Features, String> {
    let Some(key) = key else {
        return lens
            .config
            .read()
            .map(|c| c.features.clone())
            .map_err(|_| "Could not read features.".into());
    };
    let enabled = enabled.ok_or("Missing feature value.")?;
    let features = {
        let mut current = lens
            .config
            .write()
            .map_err(|_| "Could not update features.")?;
        let mut next = current.clone();
        next.features.insert(key, enabled);
        next.write(&lens.path)
            .map_err(|_| "Could not save features.")?;
        *current = next;
        current.features.clone()
    };
    for view in app
        .webviews()
        .values()
        .filter(|view| browser::is_tab(view.label()))
    {
        let _ = view.eval("window.dispatchEvent(new Event('lens-refresh-features'))");
    }
    Ok(features)
}

#[tauri::command]
pub fn set_lens_theme(app: AppHandle, lens: State<'_, Lens>, theme: Theme) -> Result<(), String> {
    {
        let mut current = lens
            .config
            .write()
            .map_err(|_| "Could not update preferences.")?;
        if current.theme != theme {
            let next = crate::config::Config {
                theme,
                ..current.clone()
            };
            next.write(&lens.path)
                .map_err(|_| "Could not save your theme.")?;
            *current = next;
        }
    }
    for view in app.webviews().values() {
        if browser::is_tab(view.label()) || matches!(view.label(), "demo" | "settings" | "cache") {
            apply(view, theme);
        }
    }
    sidebar::refresh(&app);
    Ok(())
}

#[tauri::command]
pub async fn open_lens_tools(app: AppHandle) -> Result<(), String> {
    crate::show_window(&app, "settings").map_err(|_| "Could not open Lens tools.".into())
}
