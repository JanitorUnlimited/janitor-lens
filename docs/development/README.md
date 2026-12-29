# Lens developer guide

[Lens for JanitorAI](../../README.md) · [User guide](../guide/README.md) · [Installation](../install/README.md) · [Release guide](../releasing/README.md)

[Editions](#choose-your-edition) · [Linux](#build-from-source-on-linux) · [Windows](#build-from-source-on-windows) · [macOS](#build-from-source-on-macos) · [Development](#development) · [Tests](#tests) · [License](#license)

Lens uses Tauri 2 with WebKitGTK on Linux, Microsoft Edge WebView2 on Windows and WKWebView on macOS. Run the build and test commands from the repository root.

## Choose your edition

| App | Intended use | Bundle ID | Browser proxy |
|---|---|---|---|
| Lens | Everyday use, fresh local profile | `app.janitorlens.client` | `127.0.0.1:8766` |
| Lens Dev | Testing, existing RC2 data | `app.janitorlens.desktop` | `127.0.0.1:8765` |

Both apps can run together. Lens Dev has a purple code icon and a **DEV** marker on the sidebar switch. It retains the former Janitor Lens identity. The two apps have separate data folders, preferences, local proxy tokens and browser profiles. On Linux the editions use different XDG data directories and WebKitGTK profiles. On Windows each app keeps its WebView2 profile in its own local data folder. The public build requests a persistent named WebKit profile on macOS 14 and later. On older systems WebKit uses the app’s default store. Older versions of macOS have not been tested.

Use separate JanitorAI accounts for personal and test chats. Signing into the same JanitorAI account in both apps gives both access to the data on that account, including its chats, summaries and provider profiles. Lens does not copy local data between editions.

## Build from source on Linux

Build on x86-64 Ubuntu with Python 3, the stable Rust toolchain and Node.js 22 or newer with npm. For the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) on Ubuntu 22.04, use the commands below. On Ubuntu 24.04 use `libfuse2t64` in place of `libfuse2`.

```sh
sudo apt update
sudo apt install build-essential curl pkg-config libssl-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev xdg-utils patchelf libfuse2
npm ci
npm run build:linux
```

The public command writes a Debian package and an AppImage to `dist/`. The first build downloads the AppImage packaging tools. Use `npm run build:linux:dev` for Lens Dev. The desktop entries and package names are **Janitor Lens** (`janitor-lens`) and **Janitor Lens Dev** (`janitor-lens-dev`). Choose one format per edition. See the [installation guide](../install/README.md) for launch and update details.

## Build from source on Windows

Use Windows x64 with Node.js 20 or newer, npm, stable Rust for MSVC, the Desktop development with C++ workload and Windows SDK. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). From a fresh checkout, run the following in PowerShell.

```powershell
npm ci
npm run build:windows
```

Run the `Lens-…-Windows-x86_64-setup.exe` package from `dist`. The installer targets the current Windows user. It can download WebView2 if needed. For a separate test edition, run `npm run build:windows:dev`. The installed app checks updates only in the public edition.

## Build from source on macOS

Install Node.js 20 or newer with npm, current stable Rust with Cargo and the Xcode Command Line Tools. To create the public app for your Mac, run these commands from the project root.

```sh
npm ci
npm run build:public
```

Unzip the **Lens** archive in `dist/` and move **Lens.app** to Applications. The updater verifies Lens release signatures. Local macOS builds still use ad hoc code signing and have not been notarized. The packaging script verifies each bundle and archives the generated copy to avoid duplicate apps in Spotlight.

- `npm run build` and `npm run build:dev` build Lens Dev.
- `npm run build:both` builds both archives in sequence.
- `npm run build:mac` builds the public edition for both Mac architectures with both Rust targets installed.
- `npm run dev` opens the development edition. Test changes with a dedicated JanitorAI account.

## Development

Native code lives in `src-tauri/src/`, page scripts in `src-tauri/scripts/`, and local tool pages in `ui/`. Changes to JanitorAI’s page structure, `fetch` calls or message editor may require updates.

Quit Lens Dev to free port 8765, then run `npm run dev`. Lens can stay open. Use WebKit’s **Inspect Element** in debug builds to examine page integration.

Keep personal profiles out of development. Use Lens Dev with a dedicated JanitorAI test account for interactive work. Use temporary profiles and synthetic data for automated tests and public build checks. See [Connect a model](../guide/README.md#connect-a-model) for provider setup.

## Tests

Install the default Playwright browser for your operating system.

| Platform | Command |
|---|---|
| macOS | `npx playwright install webkit` |
| Linux | `npx playwright install --with-deps webkit` |
| Windows | `npx playwright install chromium --only-shell` |

Run `npm test` for Rust and offline browser tests, or `npm run test:ui` for browser tests only. Set `LENS_TEST_BROWSER` to `chromium` or `webkit` to choose the engine explicitly.

To test the native public build in temporary directories, run the following command.

```sh
node scripts/run.cjs cargo test --manifest-path src-tauri/Cargo.toml --features public-build --locked
```

### Test images

In **Lens Dev**, open **Lens tools → Test image paste locally → Use sample → Check image**. Lens verifies conversion to `image_url` without contacting a provider.

To test forwarding in an external browser, first [set up the optional browser proxy](../guide/README.md#optional-browser-proxy) in Lens Dev. Run the local image test, click **Copy message for browser** and paste into the browser chat. Keep Lens Dev open until the request succeeds. The browser displays a marker and may request local network access. The browser test sends the sample to the configured provider and may incur charges.

## License

Copyright © 2026 Lens contributors. Lens is free software under the [GNU General Public License version 3 only](../../LICENSE) (`GPL-3.0-only`), distributed without warranty. The license covers the application. Users retain their rights in their own content. JanitorAI and third-party services have their own terms.

Each release includes the corresponding source and build scripts. See [third-party notices](../../THIRD_PARTY_NOTICES.txt) for component licenses and links to the exact dependency sources. Both documents are in the Windows installation folder, under `Contents/Resources/` on macOS or in the app resources under `usr/lib/` on Linux. See the companion `.AppImage.txt` file for notices about libraries bundled from Ubuntu.
