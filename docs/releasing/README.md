# Release Lens for Linux, Windows and macOS

Start from one reviewed commit. Keep the version identical in both npm files, both Cargo files and `src-tauri/tauri.conf.json`. The tag is `v` followed by that version. Prerelease versions are for manual testing. The default update channel only offers a published stable version.

## Build locally

Use a Mac with the Xcode Command Line Tools, Rust via rustup and Node.js. Install both target libraries. Fetch all four dependency graphs before checking the bundled notices offline.

```sh
npm ci
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo fetch --locked --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin --target x86_64-apple-darwin --target x86_64-pc-windows-msvc --target x86_64-unknown-linux-gnu
npm run notices:check
npx playwright install webkit
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml --features public-build
npm run build:mac
```

After dependency changes, run `npm run notices`, inspect changes to licenses and source links, and commit the updated notices before building. The generator reviews runtime dependencies for both editions. New dependencies and bundled artwork also need a manual review.

The build produces two ad hoc signed ZIP files in `dist/`. Each contains Lens.app for one architecture. It checks each bundle’s identity, version, executable, resources and signature. [First launch on macOS](../install/README.md) requires a trusted download because these builds have no Developer ID or Apple notarization.

## Linux x86-64

Run [Build Lens for Linux](../../.github/workflows/linux.yml) manually or push the reviewed commit to `build/linux`. The Linux jobs test both editions on Ubuntu 24.04 and package on Ubuntu 22.04. Use the older base to keep the minimum glibc requirement down. The package job checks the binaries, launches both formats under Xvfb and verifies that reinstalling and removing the Debian package preserves the isolated profile.

After the jobs succeed, verify the release commit in GitHub and download the artifacts into `dist/` with the Linux run ID.

```sh
gh run download RUN_ID -n "Lens-Linux-x86_64-$(git rev-parse HEAD)" -D dist
```

Check the `.AppImage.txt` notice file and review any unmatched libraries before distribution. Each format has a separate `.json` build receipt. Keep both receipts locally until signing is complete. The Debian version uses `~rc` so the stable version sorts after the preview. The updater manifest uses SemVer for all platforms.

## Windows x64

Run [Build Lens for Windows](../../.github/workflows/windows.yml) for the same commit, either manually or by pushing the reviewed ref to `build/windows`. The Windows runner checks both editions, tests Chromium, builds the public x64 NSIS installer, installs and launches it on a fresh profile, then checks an in-place upgrade. Wait for both jobs to succeed. No signing key is used in Actions.

From the release commit, download the artifact from that run into `dist/`. Replace RUN_ID with the successful run ID.

```sh
gh run download RUN_ID -n "Lens-Windows-x86_64-$(git rev-parse HEAD)" -D dist
```

Keep both the installer and the matching `.exe.json` build receipt in `dist/` for signing. Check the run and commit on GitHub first. The receipt detects accidental mismatches and alone cannot authenticate a download. Only the installer is distributed.

## Optional native Mac builds on GitHub

Choose **Actions → Build Lens for macOS → Run workflow** on the reviewed ref. The [workflow](../../.github/workflows/macos.yml) creates two temporary build artifacts on separate Mac runners with read-only repository permissions. It has no release key or publishing step. Check both jobs and the exact commit before using their ZIP files. Extract the outer artifact archives into `dist/` if needed. Keep the inner Lens ZIPs intact. The local build above works independently.

## Sign and verify updates locally

Keep the updater key and the matching `.pub` outside the repository. The private file must be readable only by its owner. Keep an offline backup. Only the public key belongs in `tauri.public.conf.json`. For an independent distribution configure your own endpoint and public key before compiling. Existing installations trust their embedded key.

Use a clean `dist/` or check that both ZIPs are from this exact commit. Never sign unreviewed downloads. Set the private key path only on the maintainer’s Mac.

```sh
TAURI_SIGNING_PRIVATE_KEY_PATH="$HOME/.tauri/janitor-lens/updater.key" \
  LENS_RELEASE_NOTES="Describe the changes here" npm run sign:desktop
```

If needed, supply `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` through a local secret manager. Signatures authenticate updates independently of macOS Gatekeeper. The command signs both Mac archives, the Windows installer, the DEB and the AppImage, and writes a single `latest.json`. The release gates install the Mac packages in temporary directories and verify Linux and Windows signatures without executing those packages on the Mac. They reject modified packages and mismatched versions. Windows code signing and Apple notarization remain separate from the Lens updater key. Stop on any failure.

### macOS-only hotfixes

After `npm run build:mac`, use the same local signing environment with `npm run sign:mac` for a release limited to both Mac architectures. This command checks both installers in temporary directories. The manifest contains only the two signed Mac updates. Older Windows and Linux clients may report an update check error until a full desktop release is available. Link to the previous Windows and Linux downloads in the release notes and installation guides.

For a Mac-only draft, omit Windows and Linux from the checksum command and the upload. Include the two ZIPs, two updater archives, two signatures, source ZIP, manifest and checksums. For a full desktop release, follow the sixteen-file procedure below.

## Review a draft

Create a source archive of the same commit and a checksum list. Check the staged files for private data, credentials and development artifacts before uploading.

```sh
version=$(node -p "require('./package.json').version")
git archive --format=zip --prefix="janitor-lens-$version/" -o "dist/Lens-$version-source.zip" HEAD
(cd dist && shasum -a 256 Lens-"$version"-macOS-{arm64,x86_64}.{zip,app.tar.gz,app.tar.gz.sig} Lens-"$version"-Windows-x86_64-setup.exe{,.sig} Lens-"$version"-Linux-x86_64.{deb,deb.sig,AppImage,AppImage.sig,AppImage.txt} "Lens-$version-source.zip" latest.json > SHA256SUMS.txt)
```

Attach these sixteen files to the same draft. Include the source archive with its license, dependency notices, build scripts and lockfiles alongside the binaries. Keep Lens Dev, test profiles and keys local. Verify the tag, target commit, architecture names and digests. Link the [installation](../install/README.md) and [privacy](../privacy/README.md) guides. Test each build on its target hardware with a clean test profile before a stable release. Publishing and changing repository visibility are separate decisions.
