//! Only offer an installer for an explicitly supported target and bundle layout.
//! Never let an unpackaged executable replace its enclosing directory.
use std::path::{Path, PathBuf};
use tauri::utils::{config::BundleType, platform::bundle_type};

#[derive(Clone, Copy)]
pub(super) enum Package {
    AppleSilicon,
    Intel,
    WindowsX64,
    LinuxAppImage,
    LinuxDeb,
}

impl Package {
    pub(super) fn installation(_app: &tauri::AppHandle) -> Option<(Self, PathBuf)> {
        let exe = std::env::current_exe().ok()?;
        let kind = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("macos", "aarch64") => Self::AppleSilicon,
            ("macos", "x86_64") => Self::Intel,
            ("windows", "x86_64") => Self::WindowsX64,
            ("linux", "x86_64") => match bundle_type()? {
                BundleType::AppImage => Self::LinuxAppImage,
                BundleType::Deb => Self::LinuxDeb,
                _ => return None,
            },
            _ => return None,
        };
        #[cfg(target_os = "linux")]
        {
            use tauri::Manager;
            let env = _app.env();
            super::linux::destination(
                kind,
                &exe,
                env.appdir.as_deref().map(Path::new),
                env.appimage.as_deref().map(Path::new),
            )
            .map(|path| (kind, path))
        }
        #[cfg(not(target_os = "linux"))]
        kind.is_installed(&exe).then_some((kind, exe))
    }

    pub(super) fn target(self) -> &'static str {
        match self {
            Self::AppleSilicon => "darwin-aarch64",
            Self::Intel => "darwin-x86_64",
            Self::WindowsX64 => "windows-x86_64",
            Self::LinuxAppImage => "linux-x86_64-appimage",
            Self::LinuxDeb => "linux-x86_64-deb",
        }
    }

    pub(super) fn filename(self, version: &str) -> String {
        let suffix = match self {
            Self::AppleSilicon => "macOS-arm64.app.tar.gz",
            Self::Intel => "macOS-x86_64.app.tar.gz",
            Self::WindowsX64 => "Windows-x86_64-setup.exe",
            Self::LinuxAppImage => "Linux-x86_64.AppImage",
            Self::LinuxDeb => "Linux-x86_64.deb",
        };
        format!("Lens-{version}-{suffix}")
    }

    #[cfg(not(target_os = "linux"))]
    pub(super) fn is_installed(self, exe: &Path) -> bool {
        match self {
            Self::AppleSilicon | Self::Intel => {
                exe.ends_with("Contents/MacOS/lens")
                    && tauri_plugin_updater::extract_path_from_executable(exe)
                        .is_ok_and(|dir| dir.extension().is_some_and(|s| s == "app"))
            }
            Self::WindowsX64 => nsis_installation(exe, bundle_type()),
            // A Linux installation cannot be identified from the bare path.
            Self::LinuxAppImage | Self::LinuxDeb => false,
        }
    }
}

// The bundler stamps the executable, NSIS writes the uninstaller alongside it.
// A custom installation directory is valid, a standalone copy is not.
#[cfg(any(test, not(target_os = "linux")))]
fn nsis_installation(exe: &Path, bundle: Option<BundleType>) -> bool {
    matches!(bundle, Some(BundleType::Nsis))
        && exe.is_absolute()
        && exe
            .file_name()
            .is_some_and(|s| s.eq_ignore_ascii_case(std::ffi::OsStr::new("lens.exe")))
        && exe.with_file_name("uninstall.exe").is_file()
}

#[test]
fn only_the_public_nsis_installation_can_update_on_windows() {
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("Lens.exe");
    assert!(!nsis_installation(&exe, Some(BundleType::Nsis)));
    std::fs::write(dir.path().join("uninstall.exe"), b"fixture").unwrap();
    assert!(nsis_installation(&exe, Some(BundleType::Nsis)));
    assert!(!nsis_installation(&exe, None));
    assert!(!nsis_installation(&exe, Some(BundleType::Msi)));
    assert!(!nsis_installation(
        &dir.path().join("janitor-lens.exe"),
        Some(BundleType::Nsis)
    ));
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
