#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod accounts;
mod alternatives;
mod appearance;
mod attachments;
mod bridge;
mod browser;
mod cache;
mod compatible;
mod config;
mod edition;
mod illustration_api;
mod illustration_library;
mod illustration_presets;
mod illustration_settings;
mod illustrations;
mod images;
mod locale;
mod media;
mod platform;
mod providers;
mod proxy;
mod sidebar;
mod tabs;
mod trackers;
#[cfg(feature = "public-build")]
mod updates;
mod web;
mod web_sources;
mod window_size;

use config::{Config, PORT};
use edition::CURRENT;
use media::MediaStore;
use serde::Serialize;
#[cfg(not(feature = "public-build"))]
use serde_json::json;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tauri::{
    ipc::{InvokeBody, Request},
    menu::{Menu, MenuItem, Submenu},
    AppHandle, Manager, State, Webview, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_clipboard_manager::ClipboardExt;

#[cfg(not(feature = "public-build"))]
const COMPOSER: &str = concat!(
    "const lensOfflinePreview = true;\n",
    include_str!("../scripts/composer.js")
);
struct Lens {
    #[cfg(not(feature = "public-build"))]
    media: MediaStore,
    #[cfg(not(feature = "public-build"))]
    demo: MediaStore,
    path: PathBuf,
    config: Arc<RwLock<Config>>,
    error: Option<String>,
    activity: proxy::Activity,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    proxy_url: String,
    upstream_url: String,
    online: bool,
    error: Option<String>,
}

impl Lens {
    fn start(dir: PathBuf, _cache: PathBuf) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        let path = dir.join("config.json");
        let config = Arc::new(RwLock::new(Config::load(&path)?));
        let media = MediaStore::new(dir.join("browser").join("images"));
        let activity = proxy::Activity::default();
        let error = match std::net::TcpListener::bind(("127.0.0.1", PORT)) {
            Ok(socket) => {
                socket.set_nonblocking(true)?;
                let router = proxy::router(
                    config.clone(),
                    media.for_tab(None, "demo"),
                    activity.clone(),
                );
                tauri::async_runtime::spawn(async move {
                    let listener =
                        tokio::net::TcpListener::from_std(socket).expect("loopback listener");
                    if axum::serve(listener, router).await.is_err() {
                        eprintln!("The local proxy stopped.");
                    }
                });
                None
            }
            Err(_) => Some(format!(
                "Could not start the local proxy on port {PORT}. Free the port and restart {}.",
                CURRENT.name
            )),
        };
        #[cfg(not(feature = "public-build"))]
        let demo = MediaStore::new(_cache.join("demo"));
        #[cfg(not(feature = "public-build"))]
        if error.is_none() {
            demo.clear_demo();
        }
        Ok(Self {
            #[cfg(not(feature = "public-build"))]
            media,
            #[cfg(not(feature = "public-build"))]
            demo,
            path,
            config,
            activity,
            error,
        })
    }

    fn settings(&self) -> Result<Settings, String> {
        let config = self.config.read().map_err(|_| "Could not read settings.")?;
        Ok(Settings {
            proxy_url: config.proxy_url(),
            upstream_url: config.upstream_url.clone(),
            online: self.error.is_none(),
            error: self.error.clone(),
        })
    }

    fn store(&self, window: &Webview) -> Result<MediaStore, String> {
        match window.label() {
            #[cfg(not(feature = "public-build"))]
            "demo" => Ok(self.demo.clone()),
            label if browser::is_tab(label) => window
                .state::<accounts::Accounts>()
                .get(label)
                .map(|p| p.media.clone())
                .ok_or_else(|| "Wait for your Janitor profile.".into()),
            _ => Err("Attachments are unavailable in this window.".into()),
        }
    }
}

#[tauri::command]
fn get_settings(lens: State<'_, Lens>) -> Result<Settings, String> {
    lens.settings()
}

#[tauri::command]
fn last_request(lens: State<'_, Lens>) -> Option<proxy::Report> {
    lens.activity.read().ok()?.clone()
}

#[tauri::command]
fn save_upstream(lens: State<'_, Lens>, url: String) -> Result<Settings, String> {
    let upstream_url = config::endpoint(&url)?;
    {
        // A proxy URL only ever forwards credentials to the provider it was created for.
        let mut current = lens
            .config
            .write()
            .map_err(|_| "Could not update settings.")?;
        if current.upstream_url != upstream_url {
            let next = Config {
                token: uuid::Uuid::new_v4().to_string(),
                upstream_url,
                ..current.clone()
            };
            next.write(&lens.path)
                .map_err(|_| "Could not save settings.")?;
            *current = next;
            if let Ok(mut last) = lens.activity.write() {
                *last = None;
            }
        }
    }
    lens.settings()
}

#[tauri::command]
fn copy_proxy(app: AppHandle, lens: State<'_, Lens>) -> Result<(), String> {
    let s = lens.settings()?;
    if let Some(error) = s.error {
        return Err(error);
    }
    app.clipboard()
        .write_text(s.proxy_url)
        .map_err(|_| "Could not copy the proxy URL.".into())
}

#[tauri::command]
async fn store_image(
    webview: Webview,
    lens: State<'_, Lens>,
    request: Request<'_>,
) -> Result<String, String> {
    // Tauri may use postMessage with a JSON array if the host page blocks ipc: URLs.
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) if bytes.len() <= media::MAX_FILE => bytes.clone(),
        InvokeBody::Json(serde_json::Value::Array(items)) if items.len() <= media::MAX_FILE => {
            items
                .iter()
                .map(|n| n.as_u64().and_then(|b| u8::try_from(b).ok()))
                .collect::<Option<Vec<_>>>()
                .ok_or("Invalid image data.")?
        }
        _ => return Err("Paste an image up to 8 MB.".into()),
    };
    let store = lens
        .store(&webview)?
        .for_tab(attachments::current_chat(&webview), webview.label());
    store.stage(webview.label(), bytes).await
}

#[tauri::command]
async fn store_text(
    webview: Webview,
    lens: State<'_, Lens>,
    name: String,
    text: String,
) -> Result<String, String> {
    lens.store(&webview)?
        .for_tab(attachments::current_chat(&webview), webview.label())
        .stage_text(webview.label(), media::TextFile { name, text })
        .await
}

#[tauri::command]
async fn read_text(
    webview: Webview,
    lens: State<'_, Lens>,
    id: String,
) -> Result<media::TextFile, String> {
    lens.store(&webview)?
        .for_tab(attachments::current_chat(&webview), webview.label())
        .read_text(&id)
        .await
}

#[tauri::command]
fn discard_images(webview: Webview, lens: State<'_, Lens>, ids: Vec<String>) -> Result<(), String> {
    lens.store(&webview)?.discard(webview.label(), Some(&ids));
    Ok(())
}

#[tauri::command]
async fn load_image(webview: Webview, lens: State<'_, Lens>, id: String) -> Result<String, String> {
    lens.store(&webview)?
        .for_tab(attachments::current_chat(&webview), webview.label())
        .data_url(&id)
        .await
}

#[cfg(not(feature = "public-build"))]
#[tauri::command]
async fn check_message(lens: State<'_, Lens>, message: String) -> Result<Vec<String>, String> {
    let mut payload = json!({"messages": [{"role":"user","content":message}]});
    proxy::transform(&mut payload, &lens.demo).await?;
    let content = &payload["messages"][0]["content"];
    let mut parts = Vec::new();
    for part in content.as_array().into_iter().flatten() {
        if let Some(url) = part["image_url"]["url"].as_str() {
            if let Some((mime, _)) = url
                .strip_prefix("data:image/")
                .and_then(|v| v.split_once(";base64,"))
            {
                parts.push(mime.to_uppercase());
            }
        }
    }
    if parts.is_empty() {
        return Err("Paste an image into the message field first.".into());
    }
    Ok(parts)
}

#[cfg(not(feature = "public-build"))]
#[tauri::command]
async fn copy_for_browser(
    app: AppHandle,
    lens: State<'_, Lens>,
    message: String,
) -> Result<(), String> {
    if let Some(error) = &lens.error {
        return Err(error.clone());
    }
    check_message(lens.clone(), message.clone()).await?;
    for (_, id) in proxy::markers(&message) {
        lens.demo.export_to(id, &lens.media)?;
    }
    app.clipboard()
        .write_text(message)
        .map_err(|_| "Could not copy the message.".into())
}

fn show_window(app: &AppHandle, label: &str) -> tauri::Result<()> {
    if label == "janitor" {
        return browser::show(app);
    }
    if let Some(existing) = app.get_webview_window(label) {
        existing.show()?;
        existing.unminimize()?;
        return existing.set_focus();
    }
    let builder = match label {
        "cache" => WebviewWindowBuilder::new(app, label, WebviewUrl::App("cache.html".into()))
            .title(locale::title(label))
            .inner_size(520., 540.)
            .min_inner_size(390., 390.)
            .on_navigation(|url| platform::local_page(url, "/cache.html")),
        #[cfg(not(feature = "public-build"))]
        "demo" => WebviewWindowBuilder::new(app, label, WebviewUrl::App("demo.html".into()))
            .title(locale::title(label))
            .inner_size(610.0, 620.0)
            .min_inner_size(460.0, 470.0)
            .on_navigation(|url| platform::local_page(url, "/demo.html"))
            .initialization_script(COMPOSER),
        "settings" => WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
            .title(locale::title(label))
            .inner_size(
                620.0,
                if cfg!(feature = "public-build") {
                    690.0
                } else {
                    675.0
                },
            )
            .min_inner_size(490.0, 520.0)
            .on_navigation(|url| platform::local_page(url, "/index.html")),
        _ => return Ok(()),
    };
    #[cfg(not(feature = "public-build"))]
    let builder = if label == "settings" {
        builder.initialization_script(include_str!("../../ui/dev-tools.js"))
    } else {
        builder
    };
    app.state::<edition::WebProfile>()
        .window(builder)
        .initialization_script(locale::bundled())
        .center()
        .on_page_load(|view, _| {
            if let Ok(config) = view.state::<Lens>().config.read() {
                if let Some(webview) = view.app_handle().get_webview(view.label()) {
                    appearance::apply(&webview, config.theme);
                }
            }
        })
        .build()?;
    Ok(())
}

#[tauri::command]
async fn open_janitor(app: AppHandle) -> Result<(), String> {
    show_window(&app, "janitor").map_err(|e| e.to_string())
}

#[cfg(not(feature = "public-build"))]
#[tauri::command]
async fn open_demo(app: AppHandle) -> Result<(), String> {
    show_window(&app, "demo").map_err(|e| e.to_string())
}

fn app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    // Preserve native Edit > Paste, including the macOS shortcut.
    let menu = Menu::default(app)?;
    let prefs = MenuItem::with_id(
        app,
        "lens-settings",
        locale::label("Lens Settings…", "Настройки Lens…"),
        true,
        Some("CmdOrCtrl+,"),
    )?;
    let search = MenuItem::with_id(
        app,
        "chat-search",
        locale::label("Search Chat…", "Поиск по чату…"),
        true,
        Some("CmdOrCtrl+F"),
    )?;
    let settings = MenuItem::with_id(
        app,
        "settings",
        locale::label("Lens tools…", "Инструменты Lens…"),
        true,
        None::<&str>,
    )?;
    #[cfg(not(feature = "public-build"))]
    let demo = MenuItem::with_id(
        app,
        "demo",
        locale::label("Test image paste", "Проверка вставки изображений"),
        true,
        None::<&str>,
    )?;
    let site = MenuItem::with_id(
        app,
        "janitor",
        locale::label("Open JanitorAI", "Открыть JanitorAI"),
        true,
        Some("CmdOrCtrl+J"),
    )?;
    let reload = MenuItem::with_id(
        app,
        "reload",
        locale::label("Reload page", "Перезагрузить страницу"),
        true,
        Some("CmdOrCtrl+R"),
    )?;
    menu.append(&Submenu::with_items(
        app,
        CURRENT.name,
        true,
        &[
            &search,
            &prefs,
            &settings,
            &site,
            #[cfg(not(feature = "public-build"))]
            &demo,
            &reload,
        ],
    )?)?;
    tabs::add_menu(&menu, app)?;
    Ok(menu)
}

fn handle_menu(app: &AppHandle, item: &str) {
    if item.starts_with("tab-") || matches!(item, "lens-settings" | "chat-search" | "reload") {
        if let Err(error) = browser::command(app, item) {
            eprintln!("Could not open the tab ({error}).");
        }
    } else if matches!(item, "settings" | "janitor")
        || (cfg!(not(feature = "public-build")) && item == "demo")
    {
        if let Err(error) = show_window(app, item) {
            eprintln!("Could not open the window ({error}).");
        }
    }
}

fn main() {
    let context = tauri::generate_context!();
    CURRENT.verify(context.config());
    let builder = tauri::Builder::default();
    #[cfg(feature = "public-build")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .manage(accounts::Accounts::default())
        .manage(bridge::Pending::default())
        .manage(tabs::Session::default())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .menu(app_menu)
        .on_window_event(|window, event| {
            if window.label() == browser::WINDOW {
                match event {
                    tauri::WindowEvent::CloseRequested { .. } => {
                        window.state::<window_size::Workspace>().flush();
                    }
                    tauri::WindowEvent::Destroyed => {
                        window.state::<window_size::Workspace>().flush();
                        accounts::close_workspace(window.app_handle(), "");
                        let tabs = window.state::<tabs::Session>().edit(std::mem::take);
                        for tab in tabs.pages() {
                            window.state::<accounts::Accounts>().revoke(&tab.id);
                        }
                    }
                    tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                        window.state::<window_size::Workspace>().resized(window);
                        if let Err(e) = sidebar::resize(window) {
                            eprintln!("Could not resize the workspace ({e}).");
                        }
                    }
                    _ => {}
                }
            }
            #[cfg(not(feature = "public-build"))]
            if window.label() == "demo" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<Lens>().demo.clear_demo();
            }
        })
        .on_menu_event(|app, event| {
            let item = event.id().as_ref();
            // Creating a WebView2 controller synchronously inside a menu event
            // can deadlock. Queue creation after this handler has returned.
            #[cfg(windows)]
            if matches!(
                item,
                "tab-new" | "settings" | "demo" | "janitor" | "lens-settings"
            ) {
                let app = app.clone();
                let item = item.to_owned();
                tauri::async_runtime::spawn(async move {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || handle_menu(&handle, &item));
                });
                return;
            }
            handle_menu(app, item);
        })
        .setup(|app| {
            let dir = CURRENT.data_directory(app.handle())?;
            app.manage(edition::WebProfile::resolve(dir.clone())?);
            let lens = Lens::start(dir, app.path().app_cache_dir()?)?;
            app.manage(window_size::Workspace::load(
                lens.path.with_file_name("window.json"),
            ));
            #[cfg(feature = "public-build")]
            updates::start(app.handle(), lens.path.with_file_name("updates.json"));
            app.manage(lens);
            show_window(app.handle(), "janitor")?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            accounts::profile_ready,
            accounts::lens_document,
            accounts::lens_profile,
            locale::lens_locale,
            sidebar::sidebar_state,
            sidebar::sidebar_action,
            sidebar::page_action,
            appearance::lens_interface,
            appearance::lens_features,
            appearance::set_lens_theme,
            appearance::open_lens_tools,
            #[cfg(feature = "public-build")]
            updates::update_status,
            #[cfg(feature = "public-build")]
            updates::open_updates,
            #[cfg(feature = "public-build")]
            updates::set_auto_update,
            #[cfg(feature = "public-build")]
            updates::check_update,
            #[cfg(feature = "public-build")]
            updates::install_update,
            get_settings,
            last_request,
            bridge::provider_matches,
            providers::list_models,
            illustration_api::list_image_models,
            illustration_presets::illustration_presets,
            illustration_settings::illustration_settings,
            illustration_library::illustration_library,
            illustration_api::generate_illustration,
            illustrations::illustrations,
            save_upstream,
            copy_proxy,
            open_janitor,
            #[cfg(not(feature = "public-build"))]
            open_demo,
            attachments::open_attachment_cache,
            attachments::cache_summary,
            attachments::clear_attachment_cache,
            attachments::observe_attachments,
            trackers::scene_trackers,
            store_image,
            store_text,
            read_text,
            discard_images,
            load_image,
            #[cfg(not(feature = "public-build"))]
            check_message,
            #[cfg(not(feature = "public-build"))]
            copy_for_browser,
            bridge::lens_fetch,
            web::lens_web,
            web_sources::lens_open_source,
            bridge::lens_cancel
        ])
        .run(context)
        .expect("Could not start Janitor Lens");
}
