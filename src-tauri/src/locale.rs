//! The site controls the language. English source strings are the fallback.
//! Keep translations embedded in the signed bundle, never fetched remotely.
use std::sync::{
    atomic::{AtomicBool, Ordering},
    LazyLock,
};
use tauri::{AppHandle, Manager, Webview};

static RUSSIAN: AtomicBool = AtomicBool::new(false);
pub fn ru() -> bool {
    RUSSIAN.load(Ordering::Relaxed)
}
pub fn label<'a>(english: &'a str, russian: &'a str) -> &'a str {
    if ru() {
        russian
    } else {
        english
    }
}

const PARTS: &[&str] = &[
    include_str!("../../ui/locales/ru-chat.json"),
    include_str!("../../ui/locales/ru-media.json"),
    include_str!("../../ui/locales/ru-story.json"),
    include_str!("../../ui/locales/ru-shell.json"),
    include_str!("../../ui/locales/ru-account.json"),
    #[cfg(not(feature = "public-build"))]
    include_str!("../../ui/locales/ru-dev.json"),
];
static CATALOG: LazyLock<String> = LazyLock::new(|| {
    let mut table = std::collections::BTreeMap::<String, String>::new();
    for raw in PARTS {
        table.extend(
            serde_json::from_str::<std::collections::BTreeMap<String, String>>(raw)
                .expect("Invalid Lens dictionary"),
        );
    }
    serde_json::json!({"ru":table}).to_string()
});

fn init(tag: &str) -> String {
    format!(
        "{}{}\nconst lensT=lensTranslator({},'{}',{});\n",
        crate::edition::CURRENT.javascript(),
        include_str!("../scripts/locale.js"),
        *CATALOG,
        env!("CARGO_PKG_VERSION"),
        tag
    )
}
pub fn integration() -> String {
    let mut js = init("document.documentElement?.lang || navigator.language");
    js.push_str(include_str!("../scripts/account.js"));
    js.push_str(&format!(
        "\nconst lensAccount=lensSession(lensT,'{}');\n",
        crate::attachments::OBSERVER.as_str()
    ));
    js
}
pub fn bundled() -> String {
    let js = init(label("'en'", "'ru'"));
    format!("(()=>{{ {js} window.lensT=lensT; window.lensBuild=lensBuild; function lang(){{if(document.documentElement)document.documentElement.lang=lensT.locale}} addEventListener('lens-locale',lang);document.addEventListener('DOMContentLoaded',lang); }})();")
}

pub fn title(label_id: &str) -> &'static str {
    match label_id {
        "cache" => label("Local storage", "Локальное хранилище"),
        #[cfg(not(feature = "public-build"))]
        "demo" => label("Test image paste", "Проверка вставки изображений"),
        _ => label("Lens tools", "Инструменты Lens"),
    }
}
fn update(app: &AppHandle) {
    let tag = label("en", "ru");
    for id in ["sidebar", "demo", "cache", "settings"] {
        if let Some(view) = app.get_webview(id) {
            let _ = view.eval(format!("window.lensT?.set('{tag}')"));
            if id != "sidebar" {
                let _ = view.window().set_title(title(id));
            }
        }
    }
    if let Ok(menu) = crate::app_menu(app) {
        let _ = app.set_menu(menu);
    }
}

#[tauri::command]
pub async fn lens_locale(webview: Webview, observer: String, locale: String) -> Result<(), String> {
    if !crate::attachments::verified_observer(&webview, &observer)
        || !matches!(locale.as_str(), "en" | "ru")
        || !webview.url().is_ok_and(|u| crate::browser::site_url(&u))
    {
        return Err("Invalid locale.".into());
    }
    let app = webview.app_handle();
    if !app
        .state::<crate::tabs::Session>()
        .edit(|tabs| tabs.active().as_deref() == Some(webview.label()))
    {
        return Ok(());
    }
    let russian = locale == "ru";
    if RUSSIAN.swap(russian, Ordering::Relaxed) != russian {
        let handle = app.clone();
        app.run_on_main_thread(move || update(&handle))
            .map_err(|_| "Could not refresh language.")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalogs_agree_and_preserve_substitutions() {
        let mut terms = std::collections::BTreeMap::new();
        fn slots(value: &str) -> Vec<&str> {
            let mut words: Vec<_> = value
                .split('{')
                .skip(1)
                .filter_map(|v| v.split_once('}').map(|p| p.0))
                .collect();
            words.sort_unstable();
            words
        }
        for part in PARTS {
            let table: std::collections::BTreeMap<String, String> =
                serde_json::from_str(part).unwrap();
            for (k, v) in table {
                assert!(!v.trim().is_empty(), "{k}");
                assert_eq!(slots(&k), slots(&v), "{k}");
                if let Some(prev) = terms.insert(k.clone(), v.clone()) {
                    assert_eq!(prev, v, "{k}");
                }
            }
        }
        assert_eq!(terms["Lens Settings"], "Настройки Lens");
        assert!(integration().contains(env!("CARGO_PKG_VERSION")));
    }
}
