<h1 align="center"><img src="src-tauri/icons/icon.png" width="54" align="middle" alt=""> Lens for JanitorAI</h1>

<p align="center">
  A free, unofficial desktop app for JanitorAI.<br>
  Save scenes as memories, track what your characters carry, and illustrate your favorite moments.
</p>

<p align="center">
  <strong><a href="https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.4">Download for macOS</a></strong> ·
  <strong><a href="https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.2">Windows &amp; Linux</a></strong> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/guide/README.md">User guide</a> ·
  <a href="README.ru.md" lang="ru">Русский</a>
</p>

![A cat in chain mail asks a robot shopkeeper for a bonus. Beside the chat illustration, the inventory lists a fish, a tiny brass bell and three catnip left.](docs/screenshots/knight-at-the-shop.webp)

<p align="center"><strong>The fish cost five catnip. The bell was a gift.</strong><br>
Open Inventory to see what the knight took home.</p>

## Dynamic Memory

**Who is Sir Wiscus?** He's your brother and a regular at the shop. Open the [memory map](docs/guide/README.md#memory-map) to see how the characters know each other, edit a relationship, or revisit the scene where they met.

<p align="center">
  <img src="docs/screenshots/sir-wiscus.webp" width="71%" alt="Memory map linking Sir Wiscus to his brother and the shopkeeper">
  <img src="docs/screenshots/scene-timeline.webp" width="27%" alt="Sunday at the shop on the timeline, from buying the fish to receiving the bell">
</p>

Enable [Dynamic Memory](docs/guide/README.md#dynamic-memory) in **Lens Settings → Features**. When a scene ends, open **☰ → Chat Memory → Generate memories**. Review the draft, rewrite a passage or regenerate just one scene.

**Save to Janitor** keeps a plain recap in JanitorAI, so you can still read it outside Lens. With [contextual recall](docs/guide/README.md#recall-in-chat) enabled, Lens can bring relevant scenes back into the conversation.

## A living world

Track time, location and who's present. Add a [custom tracker](docs/guide/README.md#scene-tracking) for anything from hunger to mana. A compatible model can update the [inventory](docs/guide/README.md#inventory) as you play. With [Story updates](docs/guide/README.md#story-updates) enabled, it can also change relationships and open or complete tasks. You can correct these changes in the chat.

<details>
<summary>Look inside the knight's backpack and check Sir Wiscus's quest</summary>

<p align="center">
  <img src="docs/screenshots/inventory.webp" width="48%" alt="The knight's inventory with three catnip, one fish and a brass bell">
  <img src="docs/screenshots/story-tasks.webp" width="43%" alt="The task list includes Sir Wiscus's quest to recover the king's crown">
</p>

</details>

## Illustrate your story

Choose [Illustrate messages](docs/guide/README.md#illustrate-a-scene) beside the message box and select one or more turns. Add an avatar as a reference, preview the prompt and edit it before generating. Try another version or remove the picture without changing the dialogue.

<details>
<summary>See how the knight's avatar became the reference for the shop scene</summary>

<p align="center"><img src="docs/screenshots/knight-reference.webp" width="440" alt="The Illustrate window with a short scene description and the knight's avatar as a reference"></p>

</details>

## Your chat, your way

- **Read and navigate.** Open chats in tabs, switch to a [narrow reading column](docs/guide/README.md#chat-layout) or search loaded messages with <kbd>Ctrl</kbd> + <kbd>F</kbd> or <kbd>⌘</kbd> + <kbd>F</kbd>.
- **Shape the next reply.** [Pin a clue or exclude an aside](docs/guide/README.md#chat-controls) from context. Use the double arrow to advance time or expand a scene.
- **Bring in references.** [Attach images or text files](docs/guide/README.md#add-attachments), share avatars or enable [web search and link reading](docs/guide/README.md#web-references).
- **Choose your models.** [Assign different models](docs/guide/README.md#assign-models-by-task) to chat, memory, image prompts and illustrations.

## Quick start

Open **Assets** in [Lens 0.6.4 for macOS](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.4) or [Lens 0.6.2 for Windows and Linux](https://github.com/JanitorUnlimited/janitor-lens/releases/tag/v0.6.2). Select your platform below for installation instructions and details about macOS and Windows signing warnings.

| Platform | Download and install |
| --- | --- |
| [macOS](docs/install/README.md#macos) | Unzip the Apple silicon or Intel ZIP and move Lens to Applications. |
| [Windows x64](docs/install/README.md#windows-x64) | Run the EXE installer. |
| [Linux x86-64](docs/install/README.md#linux-x86-64) | Install the DEB or make the AppImage executable. |

1. Sign in to **JanitorAI** and open an existing chat. Lens follows the site's language and supports English and Russian.
2. Select your existing profile or [connect a model](docs/guide/README.md#connect-a-model) under **API Settings → Provider → Proxy**.
3. Open **Lens Settings → Features** and enable the tools you want. To try the backpack, enable **Scene trackers** and **Inventory**, then turn both on in **Trackers → Scene Tracking** for that chat.
4. For illustrations, enable **Image generation** and select an image model in **Lens Settings → Models**. You can also choose a separate model for memory there.

**Using JLLM?** You can skip the proxy for tabs, chat search, reading settings and manual map edits. Automatic tracking and web tools need a compatible chat proxy. Memory generation and illustrations can use [separate providers](docs/guide/README.md#using-jllm). Providers may charge for requests.

## Privacy and updates

Lens keeps files and detailed story records on your device. There is no separate Lens account or server. JanitorAI stores chats, proxy profiles including API keys, and recaps you save there. Your selected providers receive the inputs for each request. You can [clear local data for one chat](docs/privacy/README.md#clear-one-chat).

Lens [checks GitHub for updates](docs/guide/README.md#updating-lens) by default and asks before installing. [Privacy and security](docs/privacy/README.md) · [Optional browser proxy](docs/guide/README.md#optional-browser-proxy)

## Support Lens

[Report a bug or suggest an improvement](https://github.com/JanitorUnlimited/janitor-lens/issues). If you enjoy Lens and want to support development, you can buy me a coffee.

[![Support Lens on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/S5P82DD18E)

[Build from source](docs/development/README.md) · [GPL-3.0-only](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
