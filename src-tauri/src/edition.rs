//! Development owns the RC2 identity. The public build never imports its
//! application directory or the default WebKit profile used by RC2.
use tauri::webview::WebviewBuilder;
use tauri::{WebviewWindowBuilder, Wry};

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
    // Check before initializing any windows, stores, or network listeners.
    pub fn verify(self, config: &tauri::Config) {
        assert_eq!(config.identifier, self.identifier, "Wrong Lens bundle ID");
        assert_eq!(
            config.product_name.as_deref(),
            Some(self.name),
            "Wrong Lens edition"
        );
    }

    pub fn page(self, builder: WebviewBuilder<Wry>) -> WebviewBuilder<Wry> {
        match self.profile {
            Some(id) => builder.profile_identifier(id),
            None => builder,
        }
    }

    pub fn window<'a>(
        self,
        builder: WebviewWindowBuilder<'a, Wry, tauri::AppHandle>,
    ) -> WebviewWindowBuilder<'a, Wry, tauri::AppHandle> {
        match self.profile {
            Some(id) => builder.profile_identifier(id),
            None => builder,
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use std::fs;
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
