//! Development owns the RC2 identity. The public build never imports its
//! application directory or the default WebKit profile used by RC2.
use std::path::PathBuf;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Manager, WebviewWindowBuilder, Wry};

#[derive(Clone, Copy, Debug)]
pub struct Edition {
    pub name: &'static str,
    pub identifier: &'static str,
    pub port: u16,
    profile: Option<[u8; 16]>,
}

pub const DEV: Edition = Edition {
    name: "Lens Dev",
    identifier: "app.janitorlens.desktop",
    port: 8765,
    profile: None,
};
pub const PUBLIC: Edition = Edition {
    name: "Lens",
    identifier: "app.janitorlens.client",
    port: 8766,
    // Persistent across updates. Changing it signs users out.
    profile: Some(0x65db3c55_def0_46ed_817a_77a502a37fdb_u128.to_be_bytes()),
};
pub const CURRENT: Edition = if cfg!(feature = "public-build") {
    PUBLIC
} else {
    DEV
};

pub fn reserved_port(port: u16) -> bool {
    port == DEV.port || port == PUBLIC.port
}

impl Edition {
    // On Windows app_data_dir points at Roaming. Keep local tokens, chat
    // storage and the browser profile together under this PC's LocalAppData.
    pub fn data_directory(self, app: &AppHandle) -> tauri::Result<PathBuf> {
        let dir = if cfg!(windows) {
            app.path().app_local_data_dir()?
        } else {
            app.path().app_data_dir()?
        };
        self.check_directory(&dir)?;
        Ok(dir)
    }

    fn check_directory(self, directory: &std::path::Path) -> std::io::Result<()> {
        if directory.is_absolute() && directory.ends_with(self.identifier) {
            Ok(())
        } else {
            Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Invalid data directory for this Lens edition",
            ))
        }
    }

    // Check before initializing any windows, stores, or network listeners.
    pub fn verify(self, config: &tauri::Config) {
        assert_eq!(config.identifier, self.identifier, "Wrong Lens bundle ID");
        // Package names on Linux are derived from productName. Keep the
        // Janitor prefix there without changing Lens window titles or IDs.
        let product = if cfg!(target_os = "linux") {
            format!("Janitor {}", self.name)
        } else {
            self.name.to_owned()
        };
        assert_eq!(
            config.product_name.as_deref(),
            Some(product.as_str()),
            "Wrong Lens edition"
        );
    }

    pub fn javascript(self) -> String {
        let config = serde_json::json!({
            "name": self.name,
            "dev": self.profile.is_none(),
            "port": self.port,
            "otherPort": if self.port == DEV.port { PUBLIC.port } else { DEV.port },
        });
        format!("const lensBuild=Object.freeze({config});\n")
    }
}

// All tabs, the sidebar and auxiliary windows use this same immutable profile.
// Linux does not support profile_identifier. On Windows, earlier WebView2
// runtimes also rely on the directory alone.
pub struct WebProfile {
    directory: Option<PathBuf>,
    identifier: Option<[u8; 16]>,
}

impl WebProfile {
    pub fn resolve(directory: PathBuf) -> std::io::Result<Self> {
        if cfg!(any(target_os = "linux", target_os = "windows")) {
            let profile = Self::in_directory(CURRENT, directory, cfg!(windows))?;
            #[cfg(target_os = "linux")]
            if let Some(path) = &profile.directory {
                // Wry stores persistent WebKit cookies on disk. Create both
                // the workspace and its web data privately before first use.
                create_private_directory(path)?;
            }
            Ok(profile)
        } else {
            Ok(Self {
                directory: None,
                identifier: CURRENT.profile,
            })
        }
    }

    fn in_directory(edition: Edition, directory: PathBuf, webview2: bool) -> std::io::Result<Self> {
        edition.check_directory(&directory)?;
        Ok(Self {
            directory: Some(if webview2 {
                directory.join("WebView2")
            } else {
                directory.join("WebKitGTK")
            }),
            identifier: if webview2 { edition.profile } else { None },
        })
    }

    pub fn page(&self, mut builder: WebviewBuilder<Wry>) -> WebviewBuilder<Wry> {
        // Lens handles Ctrl+F itself. Suppress WebView2's second search bar
        // and leave application accelerators to the native menu.
        #[cfg(windows)]
        {
            builder = builder.browser_accelerator_keys(false);
        }
        if let Some(dir) = &self.directory {
            builder = builder.data_directory(dir.clone());
        }
        if let Some(id) = self.identifier {
            builder = builder.profile_identifier(id);
        }
        builder
    }

    pub fn window<'a>(
        &self,
        mut builder: WebviewWindowBuilder<'a, Wry, AppHandle>,
    ) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
        if let Some(dir) = &self.directory {
            builder = builder.data_directory(dir.clone());
        }
        if let Some(id) = self.identifier {
            builder = builder.profile_identifier(id);
        }
        builder
    }
}

#[cfg(any(target_os = "linux", all(test, unix)))]
fn create_private_directory(path: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use std::fs;

    #[test]
    fn browser_storage_checks_the_edition_even_without_named_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let dev = tmp.path().join(DEV.identifier);
        let public = tmp.path().join(PUBLIC.identifier);
        for named in [false, true] {
            let first = WebProfile::in_directory(DEV, dev.clone(), named).unwrap();
            let second = WebProfile::in_directory(PUBLIC, public.clone(), named).unwrap();
            assert_ne!(first.directory, second.directory);
            if named {
                assert_eq!(first.directory, Some(dev.join("WebView2")));
                assert_eq!(second.directory, Some(public.join("WebView2")));
            } else {
                assert_eq!(first.directory, Some(dev.join("WebKitGTK")));
                assert_eq!(second.directory, Some(public.join("WebKitGTK")));
            }
            assert!(first.identifier.is_none());
            assert_eq!(second.identifier.is_some(), named);
            assert!(WebProfile::in_directory(DEV, public.clone(), named).is_err());
            assert!(WebProfile::in_directory(PUBLIC, dev.clone(), named).is_err());
        }
        assert!(WebProfile::in_directory(PUBLIC, PUBLIC.identifier.into(), true).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn linux_profiles_keep_web_data_private_and_separate_from_chat_storage() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join(PUBLIC.identifier);
        let profile = WebProfile::in_directory(PUBLIC, dir.clone(), false).unwrap();
        let browser = profile.directory.unwrap();
        create_private_directory(&browser).unwrap();
        for path in [&dir, &browser] {
            assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o077, 0);
        }
        fs::write(browser.join("cookies"), "fixture").unwrap();
        create_private_directory(&browser).unwrap();
        assert!(!dir.join("cookies").exists());
        assert!(!tmp.path().join(DEV.identifier).exists());
        assert_eq!(fs::read(browser.join("cookies")).unwrap(), b"fixture");
    }

    #[test]
    fn public_and_dev_have_distinct_identities_and_proxy_tokens() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dev = root.join(DEV.identifier);
        let public = root.join(PUBLIC.identifier);
        fs::create_dir_all(&dev).unwrap();
        fs::create_dir_all(&public).unwrap();
        fs::write(dev.join("accounts.json"), "dev only").unwrap();
        let previous = Config::load(&dev.join("config.json")).unwrap();
        let fresh = Config::load(&public.join("config.json")).unwrap();
        assert!(!public.join("accounts.json").exists());
        assert_ne!(previous.token, fresh.token);
        assert_eq!(
            Config::load(&dev.join("config.json")).unwrap().token,
            previous.token
        );
        assert_ne!(DEV.port, PUBLIC.port);
        assert!(DEV.profile.is_none());
        assert!(PUBLIC.profile.is_some());
        for build in [DEV, PUBLIC] {
            let address = format!("http://127.0.0.1:{}/v1", build.port);
            assert!(crate::config::endpoint(&address).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn packaging_keeps_the_original_dev_profile_and_omits_the_demo_from_lens() {
        for (edition, config) in [
            (DEV, include_str!("../tauri.conf.json")),
            (PUBLIC, include_str!("../tauri.public.conf.json")),
        ] {
            let cfg: serde_json::Value = serde_json::from_str(config).unwrap();
            assert_eq!(cfg["identifier"], edition.identifier);
            assert_eq!(cfg["productName"], edition.name);
            if edition.profile.is_some() {
                let assets = cfg["build"]["frontendDist"].as_array().unwrap();
                assert!(assets
                    .iter()
                    .all(|file| !file.as_str().unwrap().contains("demo")));
                assert_eq!(
                    cfg["app"]["security"]["capabilities"],
                    serde_json::json!(["janitor", "settings", "sidebar", "cache"])
                );
                assert_eq!(
                    cfg["build"]["features"],
                    serde_json::json!(["public-build"])
                );
            }
        }
    }
}
