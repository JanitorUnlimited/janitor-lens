//! Only offer an installer for an explicitly supported target and bundle layout.
//! Never let an unpackaged executable replace its enclosing directory.
use std::path::Path;

#[derive(Clone, Copy)]
pub(super) enum Package {
    AppleSilicon,
    Intel,
}

impl Package {
    pub(super) fn current() -> Option<Self> {
        match (std::env::consts::OS, std::env::consts::ARCH) {
            ("macos", "aarch64") => Some(Self::AppleSilicon),
            ("macos", "x86_64") => Some(Self::Intel),
            _ => None,
        }
    }

    pub(super) fn filename(self, version: &str) -> String {
        let arch = match self {
            Self::AppleSilicon => "arm64",
            Self::Intel => "x86_64",
        };
        format!("Lens-{version}-macOS-{arch}.app.tar.gz")
    }

    pub(super) fn is_installed(self, exe: &Path) -> bool {
        match self {
            Self::AppleSilicon | Self::Intel => {
                exe.ends_with("Contents/MacOS/lens")
                    && tauri_plugin_updater::extract_path_from_executable(exe)
                        .is_ok_and(|dir| dir.extension().is_some_and(|s| s == "app"))
            }
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn update_cannot_replace_dev_or_a_loose_executable() {
    for package in [Package::AppleSilicon, Package::Intel] {
        assert!(package.is_installed(Path::new("/Applications/Lens.app/Contents/MacOS/lens")));
        assert!(!package.is_installed(Path::new(
            "/Applications/Lens Dev.app/Contents/MacOS/janitor-lens"
        )));
        assert!(!package.is_installed(Path::new("/tmp/Contents/MacOS/lens")));
        assert!(!package.is_installed(Path::new("/tmp/lens")));
    }
}
