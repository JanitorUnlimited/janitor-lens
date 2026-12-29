// The local sidebar shares a window with, but never a document or IPC
// capability with, the remote pages. A narrow window uses a temporary switcher.
use crate::{
    appearance, browser,
    config::Theme,
    history,
    tabs::{Page, Session},
    Lens,
};
use serde::Serialize;
use tauri::{
    webview::WebviewBuilder, AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview,
    WebviewUrl, Window,
};

const LABEL: &str = "sidebar";
const WIDTH: f64 = 264.;
pub const MIN_PAGE: f64 = 500.;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Layout {
    Hidden,
    Docked,
    Switcher,
}

impl Layout {
    fn choose(width: f64, pinned: bool, drawer: bool) -> Self {
        if width < WIDTH + MIN_PAGE {
            if drawer {
                Self::Switcher
            } else {
                Self::Hidden
            }
        } else if pinned {
            Self::Docked
        } else {
            Self::Hidden
        }
    }

    fn width(self, size: LogicalSize<f64>) -> f64 {
        match self {
            Self::Docked => WIDTH,
            Self::Switcher => size.width,
            Self::Hidden => 0.,
        }
    }
}

fn size(window: &Window) -> tauri::Result<LogicalSize<f64>> {
    Ok(window.inner_size()?.to_logical(window.scale_factor()?))
}

fn layout(window: &Window, width: f64) -> Layout {
    let pinned = window
        .state::<Lens>()
        .config
        .read()
        .is_ok_and(|c| c.sidebar_open);
    let drawer = window.state::<Session>().edit(|s| s.drawer_open);
    Layout::choose(width, pinned, drawer)
}

pub fn docked(window: &Window) -> bool {
    size(window).is_ok_and(|s| layout(window, s.width) == Layout::Docked)
}

pub fn create(window: &Window) -> tauri::Result<()> {
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::App("sidebar.html".into()))
        .initialization_script(crate::locale::bundled())
        .on_navigation(|url| {
            url.path() == "/sidebar.html"
                && matches!(
                    (url.scheme(), url.host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                )
        });
    let view = window.add_child(
        crate::edition::CURRENT.page(builder),
        LogicalPosition::new(0., 0.),
        LogicalSize::new(WIDTH, size(window)?.height),
    )?;
    view.hide()
}

pub fn refresh(app: &AppHandle) {
    if let Some(view) = app.get_webview(LABEL) {
        let _ = view.eval("window.dispatchEvent(new Event('lens-sidebar-refresh'))");
    }
}

fn bounds(x: f64, width: f64, height: f64) -> Rect {
    Rect {
        position: LogicalPosition::new(x, 0.).into(),
        size: LogicalSize::new(width, height).into(),
    }
}

pub fn resize(window: &Window) -> tauri::Result<()> {
    let app = window.app_handle();
    let (Some(panel), Some(page)) = (app.get_webview(LABEL), browser::current(app)) else {
        return Ok(());
    };
    let size = size(window)?;
    if size.width <= 0. || size.height <= 0. {
        return Ok(());
    }
    if size.width >= WIDTH + MIN_PAGE {
        app.state::<Session>().edit(|s| s.drawer_open = false);
    }
    let mode = layout(window, size.width);
    let left = mode.width(size);
    if mode == Layout::Switcher {
        page.hide()?;
    } else {
        page.set_bounds(bounds(left, size.width - left, size.height))?;
        page.show()?;
    }
    if mode == Layout::Hidden {
        panel.hide()?;
    } else {
        panel.set_bounds(bounds(0., left, size.height))?;
        panel.show()?;
        refresh(app);
    }
    Ok(())
}

pub fn present(page: &Webview) -> tauri::Result<()> {
    page.state::<Session>().edit(|s| s.drawer_open = false);
    resize(&page.window())?;
    page.eval("window.dispatchEvent(new Event('lens-layout'))")?;
    page.set_focus()
}

pub fn toggle(page: &Webview) -> tauri::Result<()> {
    let window = page.window();
    if size(&window)?.width < WIDTH + MIN_PAGE {
        page.state::<Session>()
            .edit(|s| s.drawer_open = !s.drawer_open);
    } else {
        let lens = page.state::<Lens>();
        let mut current = lens.config.write().unwrap_or_else(|e| e.into_inner());
        current.sidebar_open = !current.sidebar_open;
        if let Err(e) = current.write(&lens.path) {
            eprintln!("Could not save sidebar preference ({e}).");
        }
    }
    resize(&window)?;
    page.eval("window.dispatchEvent(new Event('lens-layout'))")?;
    if layout(&window, size(&window)?.width) != Layout::Hidden {
        if let Some(panel) = page.app_handle().get_webview(LABEL) {
            return panel.set_focus();
        }
    }
    page.set_focus()
}

#[derive(Serialize)]
pub struct SidebarState {
    pages: Vec<Page>,
    active: Option<String>,
    theme: Theme,
    inset: bool,
    back: bool,
    forward: bool,
}

#[tauri::command]
pub async fn sidebar_state(webview: Webview) -> Result<SidebarState, String> {
    if webview.label() != LABEL {
        return Err("The sidebar is unavailable.".into());
    }
    let app = webview.app_handle();
    let (pages, active, chat_back) = app
        .state::<Session>()
        .edit(|s| (s.pages(), s.active(), s.has_chat_back()));
    let (back, forward) = match active.as_ref().and_then(|id| app.get_webview(id)) {
        Some(view) => history::availability(&view).await,
        None => (false, false),
    };
    let theme = app
        .state::<Lens>()
        .config
        .read()
        .map_err(|_| "Could not read settings.")?
        .theme;
    Ok(SidebarState {
        pages,
        active,
        theme,
        inset: appearance::inset(&webview),
        back: back || chat_back,
        forward,
    })
}

// Dispatch mutations on the UI thread, rechecking active page ownership
// there so a queued action cannot navigate a newly selected tab.
fn dispatch(view: Webview, command: String) -> Result<(), String> {
    let app = view.app_handle().clone();
    app.run_on_main_thread(move || {
        let app = view.app_handle();
        if view.label() != LABEL
            && app.state::<Session>().edit(|s| s.active()).as_deref() != Some(view.label())
        {
            return;
        }
        if let Err(e) = browser::command(app, &command) {
            eprintln!("Could not update the workspace ({e}).");
        }
    })
    .map_err(|_| "Could not change tabs.".to_owned())
}

#[tauri::command]
pub async fn page_action(webview: Webview, action: String) -> Result<(), String> {
    let command = match action.as_str() {
        "toggle" => "tab-sidebar",
        "back" => "tab-back",
        "forward" => "tab-forward",
        _ => return Err("Unknown navigation action.".into()),
    };
    dispatch(webview, command.into())
}

#[tauri::command]
pub async fn sidebar_action(
    webview: Webview,
    action: String,
    id: Option<String>,
) -> Result<(), String> {
    if webview.label() != LABEL {
        return Err("The sidebar is unavailable.".into());
    }
    let command = match action.as_str() {
        "new" => "tab-new".into(),
        "settings" => "lens-settings".into(),
        "select" | "close" => {
            let id = id.filter(|id| browser::is_tab(id)).ok_or("Unknown tab.")?;
            if action == "select" {
                format!("tab-page-{id}")
            } else {
                format!("tab-close-{id}")
            }
        }
        _ => return page_action(webview, action).await,
    };
    dispatch(webview, command)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn switcher_never_squeezes_the_chat_below_its_minimum_width() {
        assert_eq!(Layout::choose(1180., false, false), Layout::Hidden);
        assert_eq!(Layout::choose(764., true, false), Layout::Docked);
        assert_eq!(Layout::choose(763., true, false), Layout::Hidden);
        assert_eq!(Layout::choose(500., false, true), Layout::Switcher);
        assert_eq!(Layout::choose(1180., false, true), Layout::Hidden);
    }
}
