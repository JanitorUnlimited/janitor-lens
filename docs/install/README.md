# Install Lens on macOS

[По-русски](README.ru.md) · [Privacy and security](../privacy/README.md)

Lens RC5 uses a local macOS signature. It has no Apple Developer ID signature or Apple notarization. **Install only a build whose source you trust.** Lens runs the JanitorAI website and can read chat content and proxy settings.

## Choose your download

Open ** → About This Mac** and check [which processor you have](https://support.apple.com/en-us/116943). On the [Lens releases page](https://github.com/JanitorUnlimited/janitor-lens/releases), expand **Assets** and select the ZIP for your Mac.

| About This Mac | File ending |
|---|---|
| Chip · Apple M series | `-macOS-arm64.zip` |
| Processor · Intel | `-macOS-x86_64.zip` |

Choose a file starting with `Lens-` for everyday use. `Lens-Dev-` is the test edition. The updater uses the `.app.tar.gz`, `.sig` and `latest.json` files. If there is no matching ZIP, wait for a release that provides one.

<details>
<summary>Verify the ZIP before opening it</summary>

In Terminal, type `shasum -a 256`, add a space, drag in the downloaded ZIP and press Return. Compare the first 64 characters of the output with the [SHA-256 digest shown by GitHub](https://github.blog/changelog/2025-06-03-releases-now-expose-digests-for-release-assets/) for that exact file. A match confirms that you have the file uploaded to the release. If the values differ, stop.

</details>

## First launch

1. Double-click the ZIP in Finder, move **Lens.app** to **Applications** and open it there.
2. If macOS cannot verify the developer, check the source of the download again. If you trust this copy, open **System Settings → Privacy & Security**. Under **Security**, find the message about **Lens**, click **Open Anyway** and confirm. This exception applies to that app. [Apple’s instructions](https://support.apple.com/en-us/102445)
3. Sign in to JanitorAI. To use a model provider, follow [Connect a model](../../README.md#connect-a-model).

**Stop if macOS reports that the app is damaged or will harm your Mac.** Keep Gatekeeper enabled. On a managed Mac, contact your administrator if opening the app is restricted.

## Updating an existing installation

Save your drafts and any pending edits. In **Lens Settings → About Lens**, choose **Check for updates in Lens tools**. Review the release notes before selecting **Update & restart**. The app verifies the update signature and version before installation.

For manual upgrades, quit Lens and replace the same edition in Applications. This keeps its local profile. Use this method for Lens Dev, RC3 and earlier, and preview builds that the stable channel does not offer. A private repository or draft alone cannot serve updates to the app.
