// A tab is a live webview in one window, with shared website storage.
// Switching pages never navigates, recreates the window or copies a draft.
use crate::{edition::CURRENT, history, sidebar, tabs::Session};
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, Manager, PhysicalPosition, Webview, WebviewUrl, Window,
};
use url::Url;

const SITE: &str = "https://janitorai.com/";
static NEXT: AtomicUsize = AtomicUsize::new(0);
pub const WINDOW: &str = "workspace";

// Janitor can prefix ordinary site routes with its active language.
// Keep the prefix for navigation but never include it in chat identities.
pub fn site_path(path: &str) -> &str {
    let bytes = path.as_bytes();
    if path.starts_with('/')
        && bytes
            .get(1..3)
            .is_some_and(|s| s.iter().all(u8::is_ascii_lowercase))
        && matches!(bytes.get(3), None | Some(b'/'))
    {
        if path.len() == 3 {
            "/"
        } else {
            &path[3..]
        }
    } else {
        path
    }
}

fn integration() -> String {
    let observer = crate::attachments::observer_script();
    let source = [
        &observer,
        include_str!("../scripts/features.js"),
        include_str!("../scripts/feedback.js"),
        include_str!("../scripts/avatars.js"),
        include_str!("../scripts/transcript.js"),
        include_str!("../scripts/context.js"),
        include_str!("../scripts/chatLayout.js"),
        include_str!("../scripts/trackerFilter.js"),
        include_str!("../scripts/inventory.js"),
        include_str!("../scripts/scenePrompt.js"),
        include_str!("../scripts/trackers.js"),
        include_str!("../scripts/meter.js"),
        include_str!("../scripts/continue.js"),
        include_str!("../scripts/illustrationReferences.js"),
        include_str!("../scripts/illustrationPrompt.js"),
        include_str!("../scripts/illustrationSettings.js"),
        include_str!("../scripts/illustrationUI.js"),
        include_str!("../scripts/illustrationSelection.js"),
        include_str!("../scripts/illustrations.js"),
        include_str!("../scripts/advanced.js"),
        include_str!("../scripts/inventoryUI.js"),
        include_str!("../scripts/sceneBar.js"),
        include_str!("../scripts/trackerUI.js"),
        include_str!("../scripts/web.js"),
        include_str!("../scripts/webUI.js"),
        include_str!("../scripts/toolkit.js"),
        include_str!("../scripts/inventoryTools.js"),
        include_str!("../scripts/bridge.js"),
        include_str!("../scripts/picker.js"),
        include_str!("../scripts/connection.js"),
        include_str!("../scripts/profiles.js"),
        include_str!("../scripts/memorySchedule.js"),
        include_str!("../scripts/memoryGraph.js"),
        include_str!("../scripts/story.js"),
        include_str!("../scripts/memoryArchive.js"),
        include_str!("../scripts/memoryRecall.js"),
        include_str!("../scripts/memoryEngine.js"),
        include_str!("../scripts/memorySource.js"),
        include_str!("../scripts/modelRoutes.js"),
        include_str!("../scripts/modelCapabilities.js"),
        include_str!("../scripts/models.js"),
        include_str!("../scripts/composer.js"),
        include_str!("../scripts/memoryJournal.js"),
        include_str!("../scripts/memoryViews.js"),
        include_str!("../scripts/memoryUI.js"),
        include_str!("../scripts/memoryPanel.js"),
        include_str!("../scripts/memoryChanges.js"),
        include_str!("../scripts/memoryBranch.js"),
        include_str!("../scripts/memoryMapModel.js"),
        include_str!("../scripts/memoryMapView.js"),
        include_str!("../scripts/memoryMapEntries.js"),
        include_str!("../scripts/memoryCanvas.js"),
        include_str!("../scripts/memoryMap.js"),
        include_str!("../scripts/memoryTasks.js"),
        include_str!("../scripts/panel.js"),
        include_str!("../scripts/chrome.js"),
        include_str!("../scripts/appearance.js"),
    ]
    .join("\n");
    include_str!("../scripts/bootstrap.js")
        .replace("/* LENS_PLATFORM */", &crate::locale::integration())
        .replace("/* LENS_INTEGRATION */", &source)
}

pub fn is_tab(label: &str) -> bool {
    label == "janitor"
        || label
            .strip_prefix("janitor-")
            .is_some_and(|id| id.parse::<usize>().is_ok())
}

pub fn site_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(url.host_str(), Some("janitorai.com" | "www.janitorai.com"))
}

pub fn current(app: &AppHandle) -> Option<Webview> {
    app.get_webview(&app.state::<Session>().edit(|s| s.active())?)
}

fn window(app: &AppHandle) -> tauri::Result<Window> {
    use tauri::utils::config::WindowConfig;
    if let Some(window) = app.get_window(WINDOW) {
        return Ok(window);
    }
    let config = WindowConfig {
        label: WINDOW.into(),
        #[cfg(target_os = "macos")]
        title_bar_style: tauri::TitleBarStyle::Overlay,
        #[cfg(target_os = "macos")]
        hidden_title: true,
        #[cfg(target_os = "macos")]
        traffic_light_position: Some(tauri::utils::config::LogicalPosition { x: 13., y: 26. }),
        ..Default::default()
    };
    let size = app.state::<crate::window_size::Workspace>().current();
    let window = WindowBuilder::from_config(app, &config)?
        .title(CURRENT.name)
        .inner_size(size.width, size.height)
        .min_inner_size(sidebar::MIN_PAGE, crate::window_size::MIN_HEIGHT)
        .maximized(size.maximized)
        .prevent_overflow()
        .background_color(tauri::window::Color(33, 33, 33, 255))
        .center()
        .visible(false)
        .build()?;
    sidebar::create(&window)?;
    Ok(window)
}

fn create(app: &AppHandle, url: Url) -> tauri::Result<Webview> {
    let window = window(app)?;
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    let label = if number == 0 {
        "janitor".into()
    } else {
        format!("janitor-{number}")
    };
    let handle = app.clone();
    let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(url.clone()))
        .disable_drag_drop_handler()
        .initialization_script(integration())
        .on_page_load(|page, event| {
            if matches!(event.event(), tauri::webview::PageLoadEvent::Started) {
                crate::accounts::navigation(&page, event.url());
                page.state::<Session>()
                    .edit(|s| s.set_chat_back(page.label(), false));
            } else {
                page.state::<Session>()
                    .navigated(page.app_handle(), page.label(), event.url());
            }
            sidebar::refresh(page.app_handle());
        })
        .on_document_title_changed(|page, title| {
            let title = title
                .trim()
                .trim_end_matches(" | JanitorAI")
                .trim_end_matches(" - JanitorAI");
            let mut name: String = title.chars().filter(|c| !c.is_control()).take(72).collect();
            if name.is_empty() || name.starts_with("JanitorAI - Build,") {
                name = "JanitorAI".into();
            }
            if page
                .state::<Session>()
                .edit(|s| s.rename(page.label(), name.clone()))
            {
                let _ = page
                    .window()
                    .set_title(&format!("{name} · {}", CURRENT.name));
            }
            sidebar::refresh(page.app_handle());
        })
        .on_new_window(move |url, _| {
            if site_url(&url) {
                let handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let app = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        if let Err(e) = open(&app, url) {
                            eprintln!("Could not open tab ({e}).");
                        }
                    });
                });
                NewWindowResponse::Deny
            } else if matches!(url.scheme(), "https" | "http") || url.as_str() == "about:blank" {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        });
    let view = window.add_child(
        CURRENT.page(builder),
        PhysicalPosition::new(0, 0),
        window.inner_size()?,
    )?;
    app.state::<Session>().edit(|s| s.add(label, &url));
    Ok(view)
}

fn present(view: &Webview) -> tauri::Result<()> {
    view.state::<Session>().save(view.app_handle());
    let window = view.window();
    window.set_title(CURRENT.name)?;
    sidebar::present(view)?;
    window.show()?;
    window.set_focus()
}

fn open(app: &AppHandle, url: Url) -> tauri::Result<()> {
    let old = current(app);
    let view = create(app, url)?;
    if let Some(previous) = old {
        previous.hide()?;
    }
    present(&view)
}

pub fn restore(
    app: &AppHandle,
    original: &Webview,
    saved: crate::tabs::SavedTabs,
) -> tauri::Result<()> {
    if saved.paths.len() == 1 && site_path(&saved.paths[0]) == "/" {
        return Ok(());
    }
    if app.state::<Session>().edit(|s| s.len() != 1) {
        return Ok(());
    }
    // Keep a real home tab when the previous session included one.
    let home = saved.paths.first().is_some_and(|p| site_path(p) == "/");
    let mut selected = if home && saved.active == 0 {
        Some(format!("tab-page-{}", original.label()))
    } else {
        None
    };
    for (index, route) in saved.paths.iter().enumerate() {
        if home && index == 0 {
            continue;
        }
        let mut url = Url::parse(SITE).unwrap();
        url.set_path(route);
        match create(app, url) {
            Ok(view) => {
                view.hide()?;
                if index == saved.active {
                    selected = Some(format!("tab-page-{}", view.label()));
                }
            }
            Err(_) => eprintln!("Could not restore a saved tab."),
        }
    }
    if app.state::<Session>().edit(|s| s.len() > 1) {
        original.hide()?;
        if !home {
            app.state::<Session>().edit(|s| s.close(original.label()));
            app.state::<crate::accounts::Accounts>()
                .revoke(original.label());
            original.close()?;
        }
    }
    if let Some(item) = selected {
        app.state::<Session>().edit(|s| s.select(&item));
    }
    match current(app) {
        Some(view) => present(&view),
        None => open(app, SITE.parse().unwrap()),
    }
}

pub fn show(app: &AppHandle) -> tauri::Result<()> {
    if let Some(view) = current(app) {
        let win = view.window();
        win.unminimize()?;
        win.show()?;
        win.set_focus()?;
        sidebar::present(&view)
    } else {
        open(app, SITE.parse().unwrap())
    }
}

pub fn command(app: &AppHandle, id: &str) -> tauri::Result<()> {
    if id == "tab-new" {
        return open(app, SITE.parse().unwrap());
    }
    if id == "tab-close" || id == "reload" {
        if let Some(w) = app.get_focused_window().filter(|w| w.label() != WINDOW) {
            if id == "tab-close" {
                return w.close();
            }
            if let Some(view) = w.webviews().first() {
                return view.reload();
            }
            return Ok(());
        }
    }
    if id == "lens-settings" {
        show(app)?;
        if let Some(page) = current(app) {
            page.eval("window.dispatchEvent(new CustomEvent('lens-show-settings'))")?;
        }
        return Ok(());
    }
    let state = app.state::<Session>();
    let Some(page) = current(app) else {
        return Ok(());
    };
    match id {
        "chat-search" => {
            if app
                .get_focused_window()
                .is_some_and(|w| w.label() != WINDOW)
            {
                return Ok(());
            }
            if state.edit(|s| s.drawer_open) {
                sidebar::present(&page)?;
            } else {
                page.set_focus()?;
            }
            return page.eval("window.dispatchEvent(new Event('lens-search-chat'))");
        }
        "reload" => return page.reload(),
        "tab-sidebar" => return sidebar::toggle(&page),
        "tab-back" | "tab-forward" => {
            if state.edit(|s| s.drawer_open) {
                sidebar::present(&page)?;
            }
            return history::navigate(&page, id == "tab-forward");
        }
        _ => {}
    }
    let close = if id == "tab-close" {
        Some(page.label())
    } else {
        id.strip_prefix("tab-close-")
    };
    let change = if let Some(target) = close {
        let Some(view) = app.get_webview(target).filter(|v| is_tab(v.label())) else {
            return Ok(());
        };
        if state.edit(|s| s.len()) == 1 {
            // Explicitly closing the last tab is distinct from quitting the app.
            page.window().close()?;
            state.edit(|s| s.close(target));
            state.save(app);
            app.state::<crate::accounts::Accounts>().revoke(target);
            return Ok(());
        }
        view.close()?;
        app.state::<crate::accounts::Accounts>().revoke(target);
        let change = state.edit(|s| s.close(target));
        state.save(app);
        if target != page.label() {
            sidebar::refresh(app);
            return Ok(());
        }
        change
    } else {
        state.edit(|s| s.select(id))
    };
    if let Some((old, new, title)) = change {
        if close.is_none() && old != new {
            state.save(app);
        }
        if let Some(view) = app.get_webview(&new) {
            if old != new && close.is_none() {
                page.hide()?;
            }
            view.window()
                .set_title(&format!("{title} · {}", CURRENT.name))?;
            sidebar::present(&view)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn privileged_tabs_only_for_janitor_origins() {
        for url in [
            "https://janitorai.com/chats/test",
            "https://www.janitorai.com/",
        ] {
            assert!(site_url(&Url::parse(url).unwrap()));
        }
        for url in [
            "https://janitorai.com.example.com",
            "http://janitorai.com",
            "https://janitorai.com:4433",
            "https://janitorai.com@elsewhere.com",
        ] {
            assert!(!site_url(&Url::parse(url).unwrap()));
        }
        assert!(is_tab("janitor-12"));
        assert!(!is_tab("janitor-settings"));
    }
}
