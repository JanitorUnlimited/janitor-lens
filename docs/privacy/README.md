# Lens privacy and security

[Lens for JanitorAI](../../README.md) · [По-русски](README.ru.md) · [Installation](../install/README.md) · [User guide](../guide/README.md)

Lens opens the live JanitorAI website. It has no separate Lens account or cloud sync service. **Local storage does not make the conversation private from JanitorAI or the providers you use.** Only connect services you trust.

## What leaves your device

| Destination | What the service receives |
|---|---|
| JanitorAI | Sign-in, messages, proxy profiles including configured API keys, and the plain recap when you choose **Save to Janitor**. Messages can contain file markers such as `{{image:UUID}}`. The site can access the editor, paste events and displayed attachments. |
| Model providers | The API key for their profile and the inputs for each request. Chat context can include earlier files, enabled avatars, memory, trackers and tool results. Summarizing can send selected turns, earlier recap passages, character names, aliases, relevant tasks and tracker data to a separate model. |
| Illustration providers | **Describe appearance** sends the selected character context and/or persona description to the chat model. **Write prompt** sends the scene, instructions, checked visual descriptions and enabled context (earlier messages, tracker values and relevant memories) to the prompt writer. Review the draft before sending the final prompt to the image generator. **Send images to** controls which models receive reference images. |
| Web tools | When enabled, Keenable or Tavily receives the model’s search query or links selected for reading. Queries may reveal story details. Avoid sharing private links. Lens returns excerpts to the chat model and can save sources with the reply. |
| GitHub | Lens checks for stable releases by default at most once a day. GitHub receives ordinary network information such as your IP address. The update request omits chat data, JanitorAI cookies, keys and local profile IDs. |

Verify each provider address under **API Settings → Provider → Proxy** before entering a key or loading a model catalog. Check assignments under **Lens Settings → Models**. Providers set their own retention and billing policies. **Exclude from context** changes future chat requests. Information may still appear in a recap or another message, and prior transmissions cannot be recalled.

To disable background checks, open **Lens Settings → About Lens → Check for updates in Lens tools** and turn off **Check GitHub automatically**. Installing an update requires confirmation. Lens Dev updates manually.

## What stays on your device

On Linux, both formats use `$XDG_DATA_HOME` (default `~/.local/share`). Under it, Lens stores its profile in `app.janitorlens.client/` and Lens Dev uses `app.janitorlens.desktop/`. Each has a separate `WebKitGTK/` directory for browser data. Moving an AppImage leaves the profile on the original computer. Save your edits and quit before switching package formats. Removing the executable or Debian package leaves the local profile intact.

On Windows and macOS, Lens stores local story records, files and preferences under `%LOCALAPPDATA%` on Windows or `~/Library/Application Support/` on macOS, in `app.janitorlens.client/` for Lens or `app.janitorlens.desktop/` for Lens Dev. WebView2 on Windows and WebKit on macOS keep site data and sign-in sessions. The Windows browser profile is in the edition’s `WebView2` subfolder. Tabs in one edition share the login. Signing into the same JanitorAI account in both editions gives both access to that account’s online data.

Lens does not add encryption to local files or databases. Use separate OS logins on shared computers. The optional [browser proxy](../guide/README.md#optional-browser-proxy) is independent of JanitorAI logins. Its local URL includes a secret. Keep it out of screenshots and bug reports.

Draft attachments stay in memory until JanitorAI confirms the message or edit, or a provider accepts the request. Closing the tab discards unsent files. Imports into the **Reference Library** are saved immediately and shared across that account’s chats.

Opening **Character appearance** can load the persona list from JanitorAI. **Regenerate** can refresh the signed-in profile or persona list before describing the selected persona. When you select a character and click **Describe appearance**, Lens can ask JanitorAI to prepare the character context for the active browser proxy. This preparation uses the current chat and character identifiers, a temporary instruction and an empty history and recap. JanitorAI may include its own instructions or scenario in the character context. The chat model receives the appearance instructions you set in **Image generation** and the selected inputs. If you keep the default, Lens uses its built-in instructions. The local appearance cache stores only the resulting descriptions and your edits. They survive individual chat deletion. Remove a saved description across this account’s chats under **Illustrate → Character appearance → Edit → Clear**.

## Clear one chat

Open older forks first so Lens can identify shared files. Go to **Lens Settings → Storage → Saved files & story data → Manage** and verify the chat.

- **Saved files** removes local attachments, illustrations and their prompts. Other known chats keep shared copies.
- **Story data** clears local memory, archived sources, the map, tasks, trackers, inventory and saved web sources.
- **Web cache** clears temporary search results and page text.
- **All local data** also resets chat settings, pins and exclusions. Review exclusions before sending again.

Signing out keeps local records. Lens cleans up a chat when it sees JanitorAI confirm deletion. If you deleted it elsewhere, use **All local data**. Local cleanup preserves JanitorAI messages, their file markers and the synced recap. Manage shared references separately in **Lens Settings → Image generation → Reference Library**.
