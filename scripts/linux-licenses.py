"""Collect Ubuntu notices on the same host that assembled the Lens AppImage."""

from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote

# Tauri's AppImageKit mirror. Check the bytes before attributing an ELF outside dpkg.
APPRUN_SHA256 = "f30140a43a0a59e46db21bdefdf749b9e9f2c6946e92afabbacf98b8ae73fb4f"


def command(*args):
    return subprocess.check_output(args, text=True, errors="replace")


def libraries(root):
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        if relative in ("usr/bin/janitor-lens", "usr/bin/janitor-lens-dev"):
            continue
        with path.open("rb") as f:
            if f.read(4) != b"\x7fELF":
                continue
        # linuxdeploy may rename a library to its SONAME or patch its RPATH.
        names = [path.name]
        try:
            names += re.findall(r"\(SONAME\).*?\[(.+?)\]", command("readelf", "-d", str(path)))
        except (OSError, subprocess.CalledProcessError):
            print(f"Cannot inspect SONAME for {relative}", file=sys.stderr)
        yield relative, names


def owners(files):
    wanted = {alias for aliases in files.values() for alias in aliases}
    by_name = defaultdict(set)
    exact = {}
    # One pass through the host package lists avoids a dpkg-query for each file.
    for listing in Path("/var/lib/dpkg/info").glob("*.list"):
        for source in listing.read_text(errors="replace").splitlines():
            name = source.rsplit("/", 1)[-1]
            if name in wanted:
                by_name[name].add(listing.stem)
                exact[source.lstrip("/")] = listing.stem
    result = defaultdict(list)
    for path, aliases in files.items():
        package = exact.get(path)
        for alias in aliases:
            if package:
                break
            if len(by_name[alias]) == 1:
                package = next(iter(by_name[alias]))
        result[package].append(path)
    return result


def write_notices(root, output):
    if not (root / "usr/bin").is_dir():
        raise SystemExit("Expected an extracted Lens AppImage root")
    files = dict(libraries(root))
    for launcher in ("AppRun.wrapped", "AppRun"):
        if launcher in files:
            digest = sha256((root / launcher).read_bytes()).hexdigest()
            if digest == APPRUN_SHA256:
                del files[launcher]
                print(f"Verified AppImageKit {launcher} ({digest}).")
            else:
                print(f"Review {launcher} ({digest}) before distribution.", file=sys.stderr)
    packages = owners(files)
    missing = packages.pop(None, [])
    fields = r"${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n"
    metadata = {}
    for line in command("dpkg-query", "-W", "-f=" + fields).splitlines():
        name, version, source, revision = line.split("\t")
        metadata[name] = (version, source, revision)

    index = ["Lens AppImage · Launcher, Ubuntu libraries and helper executables",
             "Build-host package versions and source links. See THIRD_PARTY_NOTICES.txt "
             "in Lens for the Rust dependencies.",
             (Path(__file__).resolve().parents[1] / "docs/third-party/AppImage.txt").read_text()]
    texts = defaultdict(list)
    recorded = 0
    for name, paths in sorted(packages.items()):
        doc = Path("/usr/share/doc") / name.split(":")[0] / "copyright"
        if name not in metadata or not doc.is_file():
            missing.extend(paths)
            continue
        version, source, revision = metadata[name]
        url = f"https://launchpad.net/ubuntu/+source/{quote(source)}/{quote(revision)}"
        index.append(f"{name} {version}\n  {url}\n  " + "\n  ".join(paths))
        texts[doc.read_text(errors="replace")].append(name)
        recorded += 1
    if missing:
        print("Unresolved AppImage components:", ", ".join(sorted(missing)), file=sys.stderr)
        index.append("No unique Ubuntu attribution found\n  " + "\n  ".join(sorted(missing)))

    sections = [f"--- {', '.join(names)} ---\n{text}" for text, names in texts.items()]
    common = Path("/usr/share/common-licenses")
    for license_path in sorted(common.glob("*")):
        if license_path.is_file() and not license_path.is_symlink():
            if any(license_path.name in text for text in texts):
                sections.append(f"--- {license_path} ---\n" + license_path.read_text(errors="replace"))
    output.write_text("\n\n".join(index + sections) + "\n", encoding="utf-8")
    print(f"Recorded {recorded} Ubuntu packages. Unresolved files: {len(missing)}.")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: linux-licenses.py <extracted AppImage root> <notices.txt>")
    write_notices(Path(sys.argv[1]), Path(sys.argv[2]))
