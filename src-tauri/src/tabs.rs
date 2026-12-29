// Only the app-owned sidebar receives titles. JanitorAI only needs to know
// how much space to reserve for the navigation controls in its header.
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Manager,
};
use url::Url;

// Bound startup work even if another program has modified the session file.
const RESTORE_LIMIT: usize = 16;

// Only retain ordinary Janitor page paths. Never replay auth callbacks, link
// actions, private search queries, fragments, titles, drafts or browser history.
fn safe_path(path: &str) -> &str {
    let path = path.trim_end_matches('/');
    let clean = crate::browser::site_path(path);
    match clean {
        "/" => path,
        "/chats" | "/characters" | "/profiles" | "/personas" | "/my-chats" | "/scripts"
        | "/my-characters" | "/following" | "/search" | "/discover" => path,
        _ => match clean.strip_prefix('/').and_then(|p| p.split_once('/')) {
            Some(("chats" | "chat" | "profiles" | "characters", id))
                if id != "new" && crate::cache::valid_chat(id) =>
            {
                path
            }
            _ => "/",
        },
    }
}

fn tab_path(url: &Url) -> &str {
    if crate::browser::site_url(url) {
        safe_path(url.path())
    } else {
        "/"
    }
}

#[derive(Default, Deserialize, Serialize)]
pub struct SavedTabs {
    pub paths: Vec<String>,
    pub active: usize,
}

impl SavedTabs {
    pub fn load(path: &Path) -> Self {
        // A missing or corrupt session should always fall back to the home page.
        let Some(mut saved) = std::fs::read(path)
            .ok()
            .and_then(|data| serde_json::from_slice::<Self>(&data).ok())
        else {
            return Self::default();
        };
        saved.paths.truncate(RESTORE_LIMIT);
        for path in &mut saved.paths {
            *path = safe_path(path).to_owned();
        }
        saved.active = saved.active.min(saved.paths.len().saturating_sub(1));
        saved
    }
}

#[derive(Clone, Serialize)]
pub struct Page {
    pub id: String,
    title: String,
    #[serde(skip)]
    chat_back: bool,
    #[serde(skip)]
    path: String,
}

#[derive(Default)]
pub struct Tabs {
    pages: Vec<Page>,
    active: usize,
    pub drawer_open: bool,
    #[cfg(target_os = "linux")]
    pub content_size: Option<tauri::LogicalSize<f64>>,
}

#[derive(Default)]
pub struct Session(Mutex<Tabs>);

impl Session {
    pub fn edit<T>(&self, f: impl FnOnce(&mut Tabs) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }

    pub fn save(&self, app: &AppHandle) {
        let Some(path) = app.state::<crate::accounts::Accounts>().tabs_file() else {
            return;
        };
        self.edit(|s| {
            if let Err(e) = crate::config::write_json(&path, &s.snapshot()) {
                eprintln!("Could not save open tabs ({e}).");
            }
        });
    }

    pub fn navigated(&self, app: &AppHandle, id: &str, url: &Url) {
        let path = tab_path(url);
        let changed = self.edit(|tabs| {
            let Some(page) = tabs.pages.iter_mut().find(|p| p.id == id) else {
                return false;
            };
            if page.path == path {
                return false;
            }
            page.path = path.into();
            true
        });
        if changed {
            self.save(app);
        }
    }
}

impl Tabs {
    pub fn len(&self) -> usize {
        self.pages.len()
    }

    pub fn active(&self) -> Option<String> {
        self.pages.get(self.active).map(|p| p.id.clone())
    }

    pub fn title(&self, id: &str) -> Option<String> {
        self.pages
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.title.clone())
    }

    pub fn pages(&self) -> Vec<Page> {
        self.pages.clone()
    }

    pub fn has_chat_back(&self) -> bool {
        self.pages.get(self.active).is_some_and(|p| p.chat_back)
    }

    pub fn set_chat_back(&mut self, id: &str, available: bool) {
        if let Some(page) = self.pages.iter_mut().find(|p| p.id == id) {
            page.chat_back = available;
        }
    }

    fn snapshot(&self) -> SavedTabs {
        // Preserve the selected tab even in a very large workspace.
        let first = (self.active + 1).saturating_sub(RESTORE_LIMIT);
        SavedTabs {
            paths: self
                .pages
                .iter()
                .skip(first)
                .take(RESTORE_LIMIT)
                .map(|page| page.path.clone())
                .collect(),
            active: self.active - first,
        }
    }

    pub fn add(&mut self, id: String, url: &Url) {
        self.pages.push(Page {
            id,
            title: "JanitorAI".into(),
            chat_back: false,
            path: tab_path(url).into(),
        });
        self.active = self.len() - 1;
    }

    pub fn rename(&mut self, id: &str, title: String) -> bool {
        if let Some(page) = self.pages.iter_mut().find(|p| p.id == id) {
            page.title = title;
        }
        self.active().as_deref() == Some(id)
    }

    pub fn close(&mut self, id: &str) -> Option<(String, String, String)> {
        let old = self.active()?;
        let index = self.pages.iter().position(|p| p.id == id)?;
        self.pages.remove(index);
        if index < self.active {
            self.active -= 1;
        }
        self.active = self.active.min(self.len().saturating_sub(1));
        let page = self.pages.get(self.active)?;
        Some((old, page.id.clone(), page.title.clone()))
    }

    pub fn select(&mut self, item: &str) -> Option<(String, String, String)> {
        let old = self.active()?;
        let count = self.len();
        let next = match item {
            "tab-next" => (self.active + 1) % count,
            "tab-prev" => (self.active + count - 1) % count,
            "tab-9" => count - 1,
            _ if item.starts_with("tab-page-") => {
                let id = item.strip_prefix("tab-page-")?;
                self.pages.iter().position(|p| p.id == id)?
            }
            _ => item
                .strip_prefix("tab-")?
                .parse::<usize>()
                .ok()?
                .checked_sub(1)?,
        };
        let page = self.pages.get(next)?;
        self.active = next;
        Some((old, page.id.clone(), page.title.clone()))
    }
}

pub fn add_menu(menu: &Menu<tauri::Wry>, app: &AppHandle) -> tauri::Result<()> {
    // Default File and Window menus both bind Cmd+W to performClose:.
    // Replace that binding with closing just the selected tab.
    let native = PredefinedMenuItem::close_window(app, None)?.text()?;
    for root in menu.items()? {
        if let Some(group) = root.as_submenu() {
            for item in group.items()? {
                if let Some(item) = item.as_predefined_menuitem() {
                    if !native.is_empty() && item.text()? == native {
                        group.remove(item)?;
                    }
                }
            }
            if group.items()?.is_empty() && group.text()? == "File" {
                menu.remove(group)?;
            }
        }
    }
    let group = Submenu::new(app, crate::locale::label("Tabs", "Вкладки"), true)?;
    let (back, forward) = if cfg!(target_os = "macos") {
        ("CmdOrCtrl+BracketLeft", "CmdOrCtrl+BracketRight")
    } else {
        ("Alt+ArrowLeft", "Alt+ArrowRight")
    };
    for (id, name, key) in [
        (
            "tab-sidebar",
            crate::locale::label("Toggle Sidebar", "Показать или скрыть боковую панель"),
            "CmdOrCtrl+Shift+S",
        ),
        ("tab-back", crate::locale::label("Back", "Назад"), back),
        (
            "tab-forward",
            crate::locale::label("Forward", "Вперёд"),
            forward,
        ),
        (
            "tab-new",
            crate::locale::label("New Tab", "Новая вкладка"),
            "CmdOrCtrl+T",
        ),
        (
            "tab-close",
            crate::locale::label("Close Tab", "Закрыть вкладку"),
            "CmdOrCtrl+W",
        ),
        (
            "tab-next",
            crate::locale::label("Next Tab", "Следующая вкладка"),
            "Ctrl+Tab",
        ),
        (
            "tab-prev",
            crate::locale::label("Previous Tab", "Предыдущая вкладка"),
            "Ctrl+Shift+Tab",
        ),
    ] {
        group.append(&MenuItem::with_id(app, id, name, true, Some(key))?)?;
    }
    group.append(&PredefinedMenuItem::separator(app)?)?;
    for i in 1..=9 {
        let name = if i == 9 {
            crate::locale::label("Last Tab", "Последняя вкладка").into()
        } else {
            format!("{} {i}", crate::locale::label("Tab", "Вкладка"))
        };
        group.append(&MenuItem::with_id(
            app,
            format!("tab-{i}"),
            name,
            true,
            Some(format!("CmdOrCtrl+{i}")),
        )?)?;
    }
    menu.insert(&group, 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localized_tabs_keep_only_safe_site_paths() {
        assert_eq!(safe_path("/ru/chats/123"), "/ru/chats/123");
        assert_eq!(safe_path("/ru/"), "/ru");
        for path in [
            "/ru/auth",
            "/ru/chats/new",
            "/ru/chats/id?private",
            "/ru//example.org",
            "/foo/chats/123",
        ] {
            assert_eq!(safe_path(path), "/");
        }
    }

    #[test]
    fn session_restores_only_safe_paths_and_selected_tab() {
        let mut tabs = Tabs::default();
        for (index, address) in [
            "https://janitorai.com/chats/123?token=private#private",
            "https://www.janitorai.com/characters/123_character-ada",
            "https://janitorai.com/auth/callback?token=private",
            "https://example.com/chats/123",
            "https://janitorai.com/chats/new",
        ]
        .iter()
        .enumerate()
        {
            tabs.add(format!("janitor-{index}"), &Url::parse(address).unwrap());
        }
        tabs.rename("janitor-1", "Private title".into());
        tabs.select("tab-2");
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        crate::config::write_json(&path, &tabs.snapshot()).unwrap();
        let saved = SavedTabs::load(&path);
        assert_eq!(saved.active, 1);
        assert_eq!(
            saved.paths,
            ["/chats/123", "/characters/123_character-ada", "/", "/", "/"]
        );
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .to_lowercase()
            .contains("private"));
        let malformed = serde_json::json!({"paths": ["//evil.com", "/chats/12?key=private", "/chats/456"], "active":100});
        crate::config::write_json(&path, &malformed).unwrap();
        let saved = SavedTabs::load(&path);
        assert_eq!(saved.paths, ["/", "/", "/chats/456"]);
        assert_eq!(saved.active, 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn closing_background_tabs_keeps_the_same_view_and_back_action() {
        let mut tabs = Tabs::default();
        for n in 0..4 {
            tabs.add(
                format!("janitor-{n}"),
                &Url::parse("https://janitorai.com").unwrap(),
            );
        }
        tabs.select("tab-2");
        tabs.set_chat_back("janitor-1", true);
        tabs.close("janitor-0");
        tabs.close("janitor-3");
        assert!(tabs.close("janitor-0").is_none());
        assert_eq!(tabs.active().as_deref(), Some("janitor-1"));
        assert!(tabs.has_chat_back());
        tabs.close("janitor-1");
        assert_eq!(tabs.active().as_deref(), Some("janitor-2"));
        assert!(!tabs.has_chat_back());
    }

    #[test]
    fn closing_and_switching_preserves_the_order_and_stable_menu_ids() {
        let mut tabs = Tabs::default();
        for n in 0..4 {
            tabs.add(
                format!("janitor-{n}"),
                &Url::parse("https://janitorai.com").unwrap(),
            );
        }
        assert_eq!(tabs.select("tab-next").unwrap().1, "janitor-0");
        assert_eq!(tabs.select("tab-prev").unwrap().1, "janitor-3");
        tabs.select("tab-2");
        tabs.close(&tabs.active().unwrap());
        assert_eq!(tabs.active().unwrap(), "janitor-2");
        assert!(tabs.select("tab-page-janitor-1").is_none());
        assert_eq!(tabs.select("tab-page-janitor-0").unwrap().1, "janitor-0");
        assert_eq!(tabs.select("tab-9").unwrap().1, "janitor-3");
        tabs.close(&tabs.active().unwrap());
        tabs.close(&tabs.active().unwrap());
        tabs.close(&tabs.active().unwrap());
        assert!(tabs.select("tab-next").is_none());
    }
}
