use super::*;
use serde_json::{json, Value};
use std::path::Path;
use tauri::test::{mock_builder, mock_context, noop_assets};

const CONFIG: &str = include_str!("../../tauri.public.conf.json");
const ENDPOINT: &str =
    "https://github.com/JanitorUnlimited/janitor-lens/releases/latest/download/latest.json";

#[test]
fn checks_respect_the_day_boundary_failures_manual_requests_and_disabled_preferences() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("updates.json");
    let mut session = Session::load(path.clone());
    let now = 2 * DAY;
    assert!(session.begin_check(false, now));
    assert!(!session.begin_check(true, now));
    session.finish_check(Err(()));
    assert_eq!(session.status.error, Some(CHECK_ERROR));
    let mut session = Session::load(path.clone());
    assert!(!session.begin_check(false, now + DAY - 1));
    assert!(session.begin_check(false, now + DAY));
    session.finish_check(Ok(Check::Unpublished));
    assert!(session.status.state == Phase::Unpublished);
    session
        .save(Preferences {
            automatic: false,
            last_check: now,
        })
        .unwrap();
    let mut session = Session::load(path.clone());
    assert!(!session.begin_check(false, now + 2 * DAY));
    assert!(session.begin_check(true, now + 2 * DAY));
    session.finish_check(Ok(Check::Current));
    assert!(!Session::load(path.clone()).preferences.automatic);
    fs::write(&path, "invalid").unwrap();
    assert!(!Session::load(path).preferences.automatic);
}

#[test]
fn only_https_github_release_hosts_are_accepted() {
    for url in [
        ENDPOINT,
        "https://release-assets.githubusercontent.com/github-production-release-asset/x",
    ] {
        assert!(allowed(&url.parse().unwrap()));
    }
    for url in [
        "http://github.com/a",
        "https://github.com.attacker.invalid/",
        "https://github.com:8443/",
        "https://user@github.com/",
        "https://127.0.0.1/",
    ] {
        assert!(!allowed(&url.parse().unwrap()));
    }
}

fn updater(dir: &Path, target: &str) -> Updater {
    let mut ctx = mock_context(noop_assets());
    let config: Value = serde_json::from_str(CONFIG).unwrap();
    let settings = &config["plugins"]["updater"];
    assert_eq!(settings["endpoints"], json!([ENDPOINT]));
    assert_eq!(settings["requireSignedVersion"], true);
    ctx.config_mut()
        .plugins
        .0
        .insert("updater".into(), settings.clone());
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(ctx)
        .unwrap();
    let exe = if target == "windows-x86_64" {
        dir.join("lens.exe")
    } else {
        dir.join("Lens.app/Contents/MacOS/lens")
    };
    app.updater_builder()
        .target(target)
        .executable_path(exe)
        .build()
        .unwrap()
}

#[test]
fn only_an_announced_stable_package_can_be_selected_once() {
    for (package, key, suffix) in [
        (
            Package::AppleSilicon,
            "darwin-aarch64",
            "macOS-arm64.app.tar.gz",
        ),
        (Package::Intel, "darwin-x86_64", "macOS-x86_64.app.tar.gz"),
        (
            Package::WindowsX64,
            "windows-x86_64",
            "Windows-x86_64-setup.exe",
        ),
        (
            Package::LinuxAppImage,
            "linux-x86_64-appimage",
            "Linux-x86_64.AppImage",
        ),
        (Package::LinuxDeb, "linux-x86_64-deb", "Linux-x86_64.deb"),
    ] {
        assert_eq!(package.target(), key);
        let tmp = tempfile::tempdir().unwrap();
        let updater = updater(tmp.path(), key);
        let release = |version: &str, host: &str, file: &str, signature: &str| {
            let url = format!("https://{host}/JanitorUnlimited/janitor-lens/releases/download/v{version}/Lens-{version}-{file}");
            let data = json!({"version":version,"notes":"<b>plain</b>","platforms":{
                (key):{"signature":signature,"url":url}
            }});
            offer(&updater, ENDPOINT, data.to_string().as_bytes(), package)
        };
        assert!(matches!(
            release("0.0.1", "github.com", suffix, "fixture"),
            Ok(Check::Current)
        ));
        assert!(release("2.0.0", "example.org", suffix, "fixture").is_err());
        assert!(release("2.0.0-rc.1", "github.com", suffix, "fixture").is_err());
        assert!(release("2.0.0", "github.com", "wrong-architecture.zip", "fixture").is_err());
        assert!(release("2.0.0", "github.com", suffix, " ").is_err());
        assert!(offer(&updater, ENDPOINT, b"{}", package).is_err());
        let mut s = Session::load(tmp.path().join("updates.json"));
        s.finish_check(release("2.0.0", "github.com", suffix, "fixture"));
        assert_eq!(s.status.notes.as_deref(), Some("<b>plain</b>"));
        assert!(s.take_offer("3.0.0").is_err());
        let selected = s.take_offer("2.0.0").unwrap();
        assert!(selected.verify(b"untrusted").is_err());
        assert!(s.take_offer("2.0.0").is_err());
        assert!(!s.begin_check(true, 100));
    }
}

// Explicit release gates. Restore the actual signed update from disk without
// contacting GitHub. The mock version is intentionally older than the RC.
fn packaged_update(tmp: &Path, package: Package) -> (Update, Vec<u8>) {
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
    let manifest: Value =
        serde_json::from_slice(&fs::read(dist.join("latest.json")).unwrap()).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    assert_eq!(manifest["version"], version);
    let updater = updater(tmp, package.target());
    let update = updater.restore_update(manifest.clone()).unwrap().unwrap();
    let name = package.filename(version);
    assert!(matches_package(&update, ENDPOINT, package));
    assert_eq!(
        manifest["platforms"][package.target()]["url"],
        update.download_url.as_str()
    );
    assert_eq!(
        fs::read_to_string(dist.join(format!("{name}.sig")))
            .unwrap()
            .trim(),
        update.signature
    );
    let mut bytes = fs::read(dist.join(name)).unwrap();
    assert!(!bytes.is_empty() && bytes.len() <= PACKAGE_LIMIT);
    bytes[0] ^= 1;
    assert!(update.verify(&bytes).is_err());
    bytes[0] ^= 1;
    let mut forged = manifest;
    forged["version"] = json!("99.0.0");
    assert!(updater
        .restore_update(forged)
        .unwrap()
        .unwrap()
        .verify(&bytes)
        .is_err());
    (update, bytes)
}

#[test]
#[ignore = "run only after signing both Linux packages and latest.json"]
fn verify_packaged_linux_updates() {
    for kind in [Package::LinuxAppImage, Package::LinuxDeb] {
        let tmp = tempfile::tempdir().unwrap();
        let (update, bytes) = packaged_update(tmp.path(), kind);
        assert!(linux::valid_format(kind, &bytes));
        update.verify(&bytes).unwrap();
        // Verification only. Never invoke an installer or a privileged tool.
    }
}

#[test]
#[ignore = "run only after signing the Windows installer and latest.json"]
fn verify_packaged_windows_update() {
    let tmp = tempfile::tempdir().unwrap();
    let (update, bytes) = packaged_update(tmp.path(), Package::WindowsX64);
    update.verify(&bytes).unwrap();
    assert!(
        bytes.starts_with(b"MZ"),
        "expected the raw Windows executable"
    );
    // The same gate runs on macOS. Never execute a Windows installer in a test.
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "run npm run verify:update after packaging a signed build"]
fn install_packaged_update_in_tempdir() {
    let version = env!("CARGO_PKG_VERSION");
    for (arch, package) in [("arm64", Package::AppleSilicon), ("x86_64", Package::Intel)] {
        let tmp = tempfile::tempdir().unwrap();
        let (update, mut bytes) = packaged_update(tmp.path(), package);
        let bundle = tmp.path().join("Lens.app");
        let target = bundle.join("Contents/MacOS/lens");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(&target, b"previous version").unwrap();
        bytes[0] ^= 1;
        assert!(update.install(&bytes).is_err());
        bytes[0] ^= 1;
        assert_eq!(fs::read(&target).unwrap(), b"previous version");
        update.install(&bytes).unwrap();
        assert!(fs::metadata(&target).unwrap().len() > 100_000);
        // An Intel test running under Rosetta cannot load an arm64-only
        // libxcrun. Inspect the installed Mach-O without the Xcode shim.
        let binary = std::process::Command::new("/usr/bin/file")
            .arg("-b")
            .arg(&target)
            .output()
            .unwrap();
        assert!(binary.status.success(), "{binary:?}");
        assert_eq!(
            String::from_utf8_lossy(&binary.stdout).trim(),
            format!("Mach-O 64-bit executable {arch}")
        );
        for (file, bytes) in [
            ("LICENSE.txt", include_bytes!("../../../LICENSE").as_slice()),
            (
                "THIRD_PARTY_NOTICES.txt",
                include_bytes!("../../../THIRD_PARTY_NOTICES.txt").as_slice(),
            ),
        ] {
            assert!(fs::read(bundle.join("Contents/Resources").join(file)).unwrap() == bytes);
        }
        assert!(std::process::Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&bundle)
            .status()
            .unwrap()
            .success());
        for (field, expected) in [
            ("CFBundleIdentifier", "app.janitorlens.client"),
            ("CFBundleShortVersionString", version),
        ] {
            let result = std::process::Command::new("/usr/bin/plutil")
                .args(["-extract", field, "raw"])
                .arg(bundle.join("Contents/Info.plist"))
                .output()
                .unwrap();
            assert!(result.status.success());
            assert_eq!(String::from_utf8_lossy(&result.stdout).trim(), expected);
        }
    }
}
