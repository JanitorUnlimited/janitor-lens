//! The public Debian executable is system-managed. The AppImage executable
//! lives inside a temporary mount, and only its outer image may be replaced.
use super::Package;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const BINARY: &str = "usr/bin/janitor-lens";

pub(super) fn destination(
    kind: Package,
    exe: &Path,
    appdir: Option<&Path>,
    image: Option<&Path>,
) -> Option<PathBuf> {
    match kind {
        Package::LinuxDeb
            if exe == Path::new("/usr/bin/janitor-lens") && image.is_none() && appdir.is_none() =>
        {
            Some(exe.to_owned())
        }
        Package::LinuxAppImage => {
            let root = appdir?;
            let outer = image?;
            // APPIMAGE and APPDIR can also be inherited from a parent process.
            if !root.is_absolute()
                || root.join(BINARY) != exe
                || !outer.is_absolute()
                || outer.extension()? != "AppImage"
                || outer.starts_with(root)
            {
                return None;
            }
            let meta = outer.symlink_metadata().ok()?;
            let parent = outer.parent()?.metadata().ok()?;
            if !meta.is_file() || meta.permissions().readonly() || parent.permissions().readonly() {
                return None;
            }
            #[cfg(target_os = "linux")]
            {
                use std::os::unix::fs::MetadataExt;
                let uid = fs::metadata("/proc/self").ok()?.uid();
                // Replacing the image requires write and search access to
                // the parent as well. Prefer a manual update for shared installs.
                let access = if parent.uid() == uid { 0o300 } else { 0o003 };
                if meta.uid() != uid
                    || meta.mode() & 0o300 != 0o300
                    || parent.mode() & access != access
                {
                    return None;
                }
            }
            let mut header = [0; 20];
            fs::File::open(outer).ok()?.read_exact(&mut header).ok()?;
            appimage_header(&header).then(|| outer.to_owned())
        }
        _ => None,
    }
}

// Type 2 AppImage, 64-bit little-endian x86 ELF.
fn appimage_header(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x7fELF\x02\x01")
        && bytes.get(8..11) == Some(b"AI\x02")
        && bytes.get(18..20) == Some(&[62, 0])
}

pub(super) fn valid_format(kind: Package, bytes: &[u8]) -> bool {
    match kind {
        Package::LinuxAppImage => appimage_header(bytes),
        Package::LinuxDeb => bytes.starts_with(b"!<arch>\ndebian-binary"),
        _ => false,
    }
}

#[cfg(target_os = "linux")]
pub(super) fn install(
    app: &tauri::AppHandle,
    update: super::Update,
    bytes: Vec<u8>,
) -> Result<(), ()> {
    // Recheck after download in case the image was moved while Lens was open.
    let (kind, _) = Package::installation(app).ok_or(())?;
    if kind.target() != update.target || !valid_format(kind, &bytes) {
        return Err(());
    }
    if matches!(kind, Package::LinuxDeb) {
        update.verify(&bytes).map_err(|_| ())?;
        install_deb(&bytes).map_err(|_| ())
    } else {
        // Tauri checks the signature and version before replacing APPIMAGE.
        update.install(bytes).map_err(|_| ())
    }
}

// Restrict authorization to the native Polkit dialog. The updater plugin's
// Debian handler can otherwise prompt for a password again after cancellation.
#[cfg(target_os = "linux")]
fn install_deb(bytes: &[u8]) -> std::io::Result<()> {
    use std::{
        os::unix::fs::DirBuilderExt,
        process::{Command, Stdio},
    };
    let dir = Path::new("/tmp").join(format!("janitor-lens-{}", uuid::Uuid::new_v4()));
    fs::DirBuilder::new().mode(0o700).create(&dir)?;
    let package = dir.join("update.deb");
    let result = (|| {
        fs::write(&package, bytes)?;
        let status = Command::new("/usr/bin/pkexec")
            .args(["/usr/bin/dpkg", "--install"])
            .arg(&package)
            .stdin(Stdio::null())
            .status()?;
        if status.success() {
            Ok(())
        } else {
            Err(std::io::Error::other(
                "Debian installation did not complete",
            ))
        }
    })();
    let _ = fs::remove_file(&package);
    let _ = fs::remove_dir(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deb_updates_only_the_installed_public_package() {
        let package = Package::LinuxDeb;
        let exe = Path::new("/usr/bin/janitor-lens");
        assert_eq!(destination(package, exe, None, None).as_deref(), Some(exe));
        assert!(destination(package, exe, None, Some(Path::new("/tmp/other.AppImage"))).is_none());
        for path in [
            "/usr/bin/janitor-lens-dev",
            "/tmp/janitor-lens",
            "/usr/bin/lens",
        ] {
            assert!(destination(package, Path::new(path), None, None).is_none());
        }
        assert!(valid_format(package, b"!<arch>\ndebian-binary "));
        assert!(!valid_format(package, b"\x7fELF"));
    }

    #[test]
    fn mounted_image_updates_the_outer_executable_only() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join(".mount_Lensx");
        let exe = root.join(BINARY);
        let image = tmp.path().join("Lens.AppImage");
        let resolve =
            |exe: &Path| destination(Package::LinuxAppImage, exe, Some(&root), Some(&image));
        assert!(resolve(&exe).is_none());
        fs::write(&image, b"other file").unwrap();
        assert!(resolve(&exe).is_none());
        let mut header = [0; 20];
        header[..6].copy_from_slice(b"\x7fELF\x02\x01");
        header[8..11].copy_from_slice(b"AI\x02");
        header[18] = 62;
        fs::write(&image, header).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&image, fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(resolve(&exe), Some(image.clone()));
        assert!(resolve(Path::new("/usr/bin/janitor-lens")).is_none());
        assert!(destination(Package::LinuxAppImage, &exe, Some(&root), None).is_none());
        #[cfg(unix)]
        {
            let mut perms = image.metadata().unwrap().permissions();
            perms.set_readonly(true);
            fs::set_permissions(&image, perms).unwrap();
            assert!(resolve(&exe).is_none());
        }
    }
}
