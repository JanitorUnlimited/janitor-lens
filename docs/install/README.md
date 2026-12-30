# Install Lens

[Lens for JanitorAI](../../README.md) · [По-русски](README.ru.md) · [User guide](../guide/README.md) · [Privacy and security](../privacy/README.md)

For a first install, open **Assets** in [Lens 0.6.4 for macOS](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.4) or [Lens 0.6.2 for Windows and Linux](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.2).

Windows and Linux users may see an update check error while the latest release only includes macOS. You can keep using 0.6.2.

## Update Lens

1. Open **Lens Settings → About Lens → Check for updates in Lens tools**.
2. Under **Software updates**, click **Check for updates** if the new version is not already listed. You can check manually at any time, even if Lens has already checked today.
3. Review the release notes and save your drafts and edits. Choose **Update… → Update & restart**. Lens checks the package signature and version before installing.
4. Reopen **About Lens** after the restart. Check that the version matches the release for your platform. Your local profile stays in place.

The public edition checks for stable releases automatically at most once a day. Installation requires confirmation. Lens Dev and RC3 or earlier require manual upgrades.

## Linux x86-64

Choose **one** package for your Intel or AMD computer. Compare `sha256sum filename` with the entry in `SHA256SUMS.txt` before installation. Stop if the hashes differ.

### Debian package

On Ubuntu or a compatible system with WebKitGTK 4.1, download the `.deb`. Run this command from the download directory.

```sh
sudo apt install ./Lens-0.6.2-Linux-x86_64.deb
```

Launch **Janitor Lens** from the applications menu or run `janitor-lens`. Stable updates use the Polkit system dialog to authorize installation. If it is unavailable, quit Lens and install the new DEB manually with `apt`. To remove the application, run `sudo apt remove janitor-lens`.

### AppImage

Save the `.AppImage` in a writable folder such as `~/Applications`. Open a terminal there and run the following commands.

```sh
chmod +x Lens-0.6.2-Linux-x86_64.AppImage
./Lens-0.6.2-Linux-x86_64.AppImage
```

If you see a FUSE error, append `--appimage-extract-and-run` to the launch command. See [AppImage’s FUSE guide](https://docs.appimage.org/user-guide/troubleshooting/fuse.html). For manual updates, quit Lens and replace the old file. Give the new file execute permission.

Both formats use the same [local profile](../privacy/README.md). Quit Lens before switching formats. The app checks only for stable releases and keeps the installed package format. Use **Ctrl+,** for settings or **Ctrl+F** to search a chat. Sign in to JanitorAI and [connect a model](../guide/README.md#connect-a-model) on first use.

## Windows x64

1. On the [Lens 0.6.2 release page](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.2), open **Assets** and download the file ending in `-Windows-x86_64-setup.exe`. Use the x64 build on an Intel or AMD PC.
2. The installer has no Windows publisher certificate. Verify the release source and compare the value from `Get-FileHash .\Lens-…-setup.exe -Algorithm SHA256` in PowerShell with the digest for the exact file. Substitute your downloaded filename. If the digest differs or Windows reports a threat, stop. Leave system protection enabled.
3. Run the installer for your Windows account. The setup may need internet access to install the [Microsoft Edge WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution). If a managed PC blocks installation, contact its administrator.
4. Launch **Lens** from Start and sign in to JanitorAI. Open settings with **Ctrl+,** and search a chat with **Ctrl+F**. [Connect a model](../guide/README.md#connect-a-model) to get started.

For manual upgrades, save pending edits, quit Lens and run the new installer in the same directory. A standalone copy of `lens.exe` cannot self-update. Profile files are separate from the installation directory. See [local storage](../privacy/README.md).

## macOS

Lens uses a local macOS signature. It has no Apple Developer ID signature or Apple notarization. **Install only a build whose source you trust.** Lens runs the JanitorAI website and can read chat content and proxy settings.

### Choose your download

Open ** → About This Mac** and check [which processor you have](https://support.apple.com/en-us/116943). On the [Lens 0.6.4 release page](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.4), expand **Assets** and select the ZIP for your Mac.

| About This Mac | File ending |
|---|---|
| Chip · Apple M series | `-macOS-arm64.zip` |
| Processor · Intel | `-macOS-x86_64.zip` |

Choose a file starting with `Lens-` for everyday use. `Lens-Dev-` is the test edition. The updater uses the `.app.tar.gz`, `.sig` and `latest.json` files. If there is no matching ZIP, wait for a release that provides one.

<details>
<summary>Verify the ZIP before opening it</summary>

In Terminal, type `shasum -a 256`, add a space, drag in the downloaded ZIP and press Return. Compare the first 64 characters of the output with the [SHA-256 digest shown by GitHub](https://github.blog/changelog/2025-06-03-releases-now-expose-digests-for-release-assets/) for that exact file. A match confirms that you have the file uploaded to the release. If the values differ, stop.

</details>

### First launch

1. Double-click the ZIP in Finder, move **Lens.app** to **Applications** and open it there.
2. If macOS cannot verify the developer, check the source of the download again. If you trust this copy, open **System Settings → Privacy & Security**. Under **Security**, find the message about **Lens**, click **Open Anyway** and confirm. This exception applies to that app. [Apple’s instructions](https://support.apple.com/en-us/102445)
3. Sign in to JanitorAI. To use a model provider, follow [Connect a model](../guide/README.md#connect-a-model).

**Stop if macOS reports that the app is damaged or will harm your Mac.** Keep Gatekeeper enabled. On a managed Mac, contact your administrator if opening the app is restricted.

### Manual updates on Mac

Quit Lens and replace **Lens.app** in the same Applications folder. Keep the same edition to use its existing local profile. If you use **Lens Dev.app**, update it separately.
