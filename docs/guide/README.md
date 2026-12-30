# Lens user guide

[Lens for JanitorAI](../../README.md) · [Installation](../install/README.md) · [Privacy and security](../privacy/README.md) · [Developer guide](../development/README.md)

- **First steps** · [Settings and tabs](#settings-and-tabs) · [Connect a model](#connect-a-model) · [Assign models by task](#assign-models-by-task) · [Using JLLM](#using-jllm)
- **Chat** · [Reading](#chat-layout) · [Context and search](#chat-controls) · [Web references](#web-references) · [Attachments](#add-attachments)
- **Story** · [Dynamic Memory](#dynamic-memory) · [Memory map](#memory-map) · [Tasks](#tasks) · [Trackers](#scene-tracking) · [Inventory](#inventory) · [Illustrations](#illustrate-a-scene)
- **Maintenance** · [Storage](#storage-and-limits) · [Updates](#updating-lens) · [Previous versions](#upgrading-from-janitor-lens) · [Browser proxy](#optional-browser-proxy)

## First launch

Open Lens, sign in to JanitorAI and choose a chat. You can start reading with [JLLM](#using-jllm) or select an existing **Proxy** profile. To add a provider, [connect a model](#connect-a-model). Lens runs on your computer without a separate Lens server.

After signing in, choose **Explore features** on the welcome card or open **Lens Settings → Features** at any time. Choosing either button on the card dismisses it for this account on this device. No tools turn on automatically. Some tools also need to be enabled in the current chat. For example, to track the story clock, enable **Scene trackers**, open **Lens Settings → Trackers → Scene Tracking** in the chat and turn on tracking with **Date & Time** selected.

Each account has its own tabs, chat preferences, model assignments, memory, trackers, files, image settings and reference library. Signing out or changing accounts closes other tabs. Save drafts and edits first. Window size, theme, feature availability and the external browser proxy configuration are shared between accounts within one edition.

Lens follows the language of the JanitorAI page. Russian and English are included. Other site languages use English. Some open editors keep their language until reopened to preserve edits. Messages, custom prompts and generated content stay in the original language.

## Settings and tabs

Click the **Lens Settings** sliders icon in the chat header, open **Lens Settings** from the sidebar or profile menu, or press **⌘,** on Mac or **Ctrl+,** on Windows or Linux. Choose a category on the left. In a narrow window, use the category menu at the top.

| Category | What you can change |
|---|---|
| Appearance | Choose **Original** or **Dark**, set a narrower reading column or switch Story layout off for the current chat. |
| Features | Choose which tools and reading options are available across all tabs. |
| Image generation | Manage creative preferences, writer instructions, art direction presets and the Reference Library. |
| Storage | Manage saved files, story data, settings and web results by chat. Review the shared Reference Library. |
| Tools | Open **Lens tools** for connection status and the optional browser proxy. Lens Dev also includes the offline image test. In a chat, use **Open Toolkit** for avatars and web tools. |
| About Lens | Check the installed version and see where data is stored or sent. |
| Models | Assign models for chat, memory, image prompts and image generation. |
| Context | Set image limits and review pinned or excluded items. |
| Trackers | Configure scene tracking, inventory and automatic story updates. |
| Memory | Open the memory map or manage story tasks. |

The last four categories appear inside a chat when their features are available. To write or edit the recap, open **☰ → Chat Memory** in JanitorAI.

A new installation starts with **Story layout**, **Enhanced Markdown**, **Context controls**, **Continue options** and the avatar switches available. Enable **Scene trackers**, **Inventory**, **Dynamic Memory**, **Image generation** or **Web tools** in **Lens Settings → Features** as needed. Upgrading preserves access to existing tools. Global switches control availability. For example, you still choose which avatars to send in each chat.

<img src="../screenshots/lens-features.png" alt="Lens Settings showing the default reading, story and tool switches" width="772">

Disabling a feature hides its controls and stops its additions to future requests. Lens keeps saved choices, including assigned models, for when you turn it back on. Existing exclusions and image limits stay in effect. With **Dynamic Memory** off, **Chat Memory** shows JanitorAI’s own summary. Branch and deletion safeguards still protect existing local data.

Click the split-pane icon in the upper left or press **⌘⇧S** or **Ctrl+Shift+S** to show or hide the native sidebar. It starts hidden. Lens remembers your choice at regular window widths. In narrow windows, the sidebar closes automatically when you select a chat.

In the sidebar, select a tab by title or click **×** to close any tab, even an inactive one. You can also choose **New Tab** or open **Lens Settings**. To open a conversation in a new tab, click **Continue** or hold ⌘ on macOS or Ctrl on Windows and Linux while clicking a chat link. Lens remembers the main window size and fits it to the available screen space on launch.

The back and forward arrows follow the active tab’s history. In a newly opened conversation with no previous page, the back arrow uses JanitorAI’s own **Back** action.

Lens restores up to 16 tabs and the selected tab after identifying the current account. It keeps safe JanitorAI paths in the account’s `tabs.json` file. It drops query strings and fragments and substitutes the home page for unsupported routes. Tabs share one sign-in. Drafts live in memory only. Closing or reloading a tab or quitting the app can discard a draft.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Show or hide the sidebar | ⌘⇧S | Ctrl+Shift+S |
| Go back or forward in the active tab | ⌘[ or ⌘] | Alt+← or Alt+→ |
| Open or close a tab | ⌘T or ⌘W | Ctrl+T or Ctrl+W |
| Next or previous tab | Ctrl+Tab or Ctrl+Shift+Tab | Ctrl+Tab or Ctrl+Shift+Tab |
| Select tabs 1–8 | ⌘1–⌘8 | Ctrl+1–Ctrl+8 |
| Select the last tab | ⌘9 | Ctrl+9 |
| Reload the active page | ⌘R | Ctrl+R |
| Return to JanitorAI | ⌘J | Ctrl+J |
| Search the current chat | ⌘F | Ctrl+F |
| Open settings | ⌘, | Ctrl+, |

## Connect a model

1. In a chat, open **API Settings → Provider → Proxy**. Under **Proxy configurations**, choose **+ New** or **Edit**.
2. Enter the API base URL or the full chat endpoint. Lens expands a base ending in `/v1` to `/v1/chat/completions`. Enter the key if required, without the `Bearer` prefix. Changing the destination clears the old key.
3. Click **Models** beside the model field to load the provider's catalog. Search by name or ID, then select a default model. If the provider has no `/models` endpoint or a model is missing, enter its ID manually.
4. Choose the profile's prompt in JanitorAI as usual. Click **Add** or **Save**, select the profile, then click **Save** in JanitorAI.

| Provider | Example base URL |
| --- | --- |
| OpenRouter | `https://openrouter.ai/api/v1` |
| rout.my | `https://api.rout.my/v1` |
| DeepSeek | `https://api.deepseek.com` or `https://api.deepseek.com/v1` |

Custom HTTPS base paths work with the picker. For manual model IDs, use a `/v1` base or the full `/chat/completions` URL. Local servers require `localhost` or `127.0.0.1` with a port, such as `http://localhost:1234/v1`. Ports `8765` and `8766` are reserved for the two Lens editions.

For any base URL outside the table, including local servers, verify the address in the native confirmation dialog. Approval lasts until you quit the app.

JanitorAI stores the profile and API key. You can use one profile for several models. Click the star beside a model to add its ID to **Favorites** on this device. **Vision** and **Tools** filters appear when the catalog lists matching models.

### Assign models by task

Open **Lens Settings → Models** in the chat. By default, replies use the active JanitorAI proxy and memories use the same model. To split the work, choose a saved proxy and model for each task here. In **Chat Memory**, both **Generate memories** and **Regenerate** use the saved memory choice automatically.

<img src="../screenshots/lens-settings.png" alt="Lens Settings showing the four model roles" width="744">

| Task | Which provider receives the request |
|---|---|
| Chat | The selected chat provider receives JanitorAI's prepared messages and enabled Lens additions. JanitorAI's global prompt and the prompt of its active profile still apply when Lens sends the reply request to another proxy. |
| Memory generation | The selected memory provider receives the turns, recap excerpts and scene data needed for the draft, with the memory writing instructions. This leaves the chat model and JanitorAI's active profile unchanged. |
| Image prompt | The text model writes a visual prompt in **Describe**. It follows the chat model unless you choose another connection. |
| Image generation | Choose an image model explicitly. It receives the final prompt, output options and any references assigned to it. Lens never calls it during ordinary chat. |

You can share assignments as defaults for other chats using the same active proxy. Chats with their own assignments keep them. If you switch the active proxy in JanitorAI, the chat model you assigned to the previous proxy stops applying. Check **Models** if you remove or replace a saved profile.

Lens saves profile IDs, provider origins and model IDs on this device. Assignments contain no API keys. Lens reads each key from the corresponding JanitorAI profile when needed.

**Capabilities** depend on the provider's catalog and the selected connection. **Supported** means the catalog lists a capability. **Verified** means Lens observed it working for that profile and model. **Not listed** means the catalog omits the capability from a published list. **Unknown** means Lens lacks enough information. You can still select the model. The context window shown here is the model's limit. JanitorAI's **Context size** controls how much chat history it sends.

**Toolkit** shows the same capability labels for the current chat model beside the avatar and web tools. Opening it does not send a test request.

**Check catalog** refreshes provider data without generating a response. **Test tools** and **Test vision** each send one potentially billable request to the selected model only when clicked. Lens uses a random code or an image of colored squares. Your chat, prompts and attachments stay out of these checks. A successful result is remembered locally for 30 days. An inconclusive check leaves the existing status unchanged.

**Upgrading from an earlier version** preserves saved request formats in existing chats. Explicit model assignments use standard chat requests. Use **Reset format** in **Lens Settings → Models** to clear an old format for the current chat. Some older formats cannot use model tools.

### Using JLLM

You can keep JanitorAI's own model for chat. Tabs, themes, chat search and manual edits to the memory map remain available. Automatic tracking, avatar references, web tools and other changes to the outgoing chat request require a compatible proxy. You can still assign a saved proxy for **Memory generation** in **Lens Settings → Models** while chatting with JLLM.

## Chat layout

**Story layout** puts both speakers in one column and marks your turns with a subtle vertical line. JanitorAI’s **Customize** settings still supply the font, text size and colors. To shorten long lines, turn on **Lens Settings → Appearance → Narrow column**. You can switch **Story layout** off for an individual conversation there.

**Edit** and **Delete** stay above the text where JanitorAI offers them. **Continue**, **Regenerate** and **More** stay below. Story hides the rating stars and keeps the reading position steady when earlier attachments load. On smaller screens, the compass opens the available story tools.

**Enhanced Markdown** keeps line breaks within prose and adds space between paragraphs. It also styles dialogue, asides, quotes, scene breaks, lists, tables and code. Your sent and copied text stays intact. Lens uses delayed activity indicators and respects the system’s reduced motion preference.

## Chat controls

Open **Lens Settings → Context** for image limits, resolution and pinned or excluded items. Use **Toolkit** (the wrench beside **+**) for avatars, chat search and web references. These settings apply to the current chat in Lens. They affect requests sent through the desktop provider bridge. JanitorAI still stores the original conversation.

- **Recent images** includes five earlier images by default. Set it to zero to keep only new images, pinned images and any enabled avatar references. **Image resolution** caps the long edge of outgoing attachments and preserves the local originals.
- **Character avatar** and **Persona avatar** are off by default. When enabled, Lens adds a labeled visual reference to each supported request if the webview can read the displayed avatar. Choose a vision model first. References may increase token usage.
- Open **More (⋯)** under a message to copy it, **Pin to context** or **Exclude from context**. A pin beside the name marks a pinned message. Excluded prose folds into a single line. Expand it to read locally or choose **Include** to return it to model requests.
- Use **More → Manage attachments** to pin or exclude individual files. Excluded previews are dimmed. Excluding an attachment takes priority over pinning the whole message. Review both kinds of selection in **Pinned & excluded**. Matching relies on the message ID or text supplied by JanitorAI. An exclusion leaves the original message, summaries and quotes intact.
- Lens applies exclusions by ID even before a row has loaded. If the chat request lacks IDs and Lens cannot identify an excluded turn safely, sending pauses. Load the missing history and try again. If a branch still has unmatched exclusions, open **Lens Settings → Context → Pinned & excluded**, check the branch and exclude any sensitive turns before dismissing the warning.
- **Lens Settings → Tools → Search chat** (also in Toolkit, ⌘F or Ctrl+F) searches the history loaded in the current tab. From a result you can pin or exclude the message and manage its files. **Show in chat** jumps to a rendered message. Older messages may require scrolling first.
- Lens saves chat settings and selected IDs in site storage. Its search index stays in memory. Pins can bring loaded turns back into a shortened request. If an item is unavailable, load its part of the chat again. Check edited, regenerated or duplicated messages when the website changes their IDs or text.
- Hover over, focus or tap the read-only context ring beside Send for the percentage and token counts. Open JanitorAI Settings to expose **Context size** if the ring is dashed. Lens reads conversation counts from JanitorAI when available. An ≈ indicates an estimate from loaded turns, excluding the draft and system prompt. It does not estimate provider billing or expanded attachment costs.
- Click the double arrow under the latest reply to choose **Continue**, **Next action**, **Advance time**, **Expand scene** or **Custom direction…**. Only choosing a direction starts a continuation. Lens adds it to the system instructions for that request. Escape cancels without changing your draft. Turn off **Lens Settings → Features → Continue options** to restore JanitorAI’s one-click action.

<img src="../screenshots/continue.png" alt="Double arrow and the five continuation options in a sample conversation" width="430">

## Web references

Enable **Web tools** in **Lens Settings → Features**, then open **Toolkit → Web**. Both options start off in each chat. Pick Keenable (default) or Tavily. Neither requires a separate key in Lens. Public services can rate-limit requests. Lens waits up to five seconds for each lookup and never switches services automatically.

- **World Knowledge** lets the model choose whether it needs background information. For example, ask about a little-known musician or a neighborhood in a particular era. Lens asks the model to favor details that fit the scene and skip incidental prices and schedules. This requires a model and proxy that support tool calling. One search can return up to three short excerpts and adds one potentially billable model request. Lens buffers the reply while tools are available.
- **Read Links** reads up to two public HTTPS links from your latest message in parallel, even if the model cannot call tools. Lens selects short passages for this reply. When reading links, Lens skips other tool calls for the turn, including inventory checks. Payments that require verification must wait for a later turn.

The selected web service receives the model's search phrase or the URLs you include. Avoid sensitive topics and private links, including shared documents. Your chat provider receives the selected passages. Treat search results as background material and check important details yourself.

Expand **Searched the web** or **Read links** below a reply to see sources or errors. Click a title to open the page in your browser. Lens stores the source list and successful search phrase locally with the saved reply variant. The excerpts stay in a per-chat memory cache for up to an hour. Use the trash icon under **Web** or **Lens Settings → Storage → Clear web cache** to clear this chat’s temporary results and keep the saved source lists.

## Dynamic Memory

[Branches and deletion](#branches-and-message-deletion) · [Tasks](#tasks) · [Story updates](#story-updates) · [Model permissions](#what-the-model-can-change) · [Memory map](#memory-map) · [Timeline](#timeline-and-characters) · [Recall](#recall-in-chat)

Enable **Dynamic Memory** in **Lens Settings → Features**, then open **☰ → Chat Memory** in a chat. Lens replaces the summary editor inside the existing **Memory** tab. You can edit the text by hand or use an OpenAI-compatible proxy to draft new scenes. If Lens cannot identify the site's memory controls, JanitorAI's original editor remains available.

1. Review the existing summary. Lens uses JanitorAI's saved message boundary when available. If an older summary has no boundary and covers everything loaded so far, choose **Start from here**. Otherwise generation starts at the beginning of the loaded conversation.
2. Choose **Generate memories** when a scene ends. **Memory settings → Writing style** changes the instructions for future drafts in this chat. Generation only starts on request. Long conversations can use up to eight model requests per click, each of which may incur charges.
3. Open a scene to edit its prose, title, time, location, participants or tags. **New** and **Edited** mark unsaved changes. **Regenerate** requests a new version of that scene. Compare both versions and choose **Keep original** or **Use revision**. The revision changes only this scene in your draft. **Undo** restores the state before the latest generation, revision, removal or change of starting point.
4. Choose **Save to Janitor**. Lens joins the opening summary and scene paragraphs in chronological order and saves the plain text and last covered message through JanitorAI. Once confirmed, the summary stays in JanitorAI even if you remove Lens. A failed sync leaves a local draft you can retry. If another client changed the summary, compare the versions before choosing one.

The default writing style asks for one short paragraph per memory, grouping related events in chronological order. It leaves precise details in scene metadata where possible. Your custom writing style stays in place. The estimated token count covers the opening summary and all scene paragraphs. It excludes metadata. Provider charges depend on the full requests and responses.

Lens starts with the oldest new messages loaded in this chat. Each batch includes a short recap excerpt, relevant names and aliases, recent relationships, open commitments and available tracker snapshots. If the provider advertises a large enough context window, Lens can send up to 160 turns per batch. With an unknown window, the limit is 64. Long messages can fill the available space sooner. Excluded messages, attachment contents and inventory lists stay out of the request. An unfinished scene can remain for next time. Check generated details before saving. Changing a chat message leaves its saved recap intact.

**Regenerate** uses one provider request, which may incur a charge. It reads the current messages between the scene's saved boundaries and a short excerpt of the preceding recap. Load the original messages and select the saved reply first. To rewrite an entry, keep it until you review the revision.

To remove memories, use **Delete scene** on one entry or **Select** to pick several. Shift-click selects a range. Choose **Delete** and review the estimated token savings, affected links and tasks, archived sources and where generation will resume. Removing scenes from the end moves that starting point back. Removing only earlier scenes leaves it unchanged. One **Undo** restores the whole selection before saving. The original chat messages stay in place.

Lens stores the recap, writing preferences, message boundaries and scene details in the local `trackers.sqlite3` journal. Custom instructions and relevant tracker values go to the selected model during generation.

### Branches and message deletion

When you branch inside Lens, the new chat gets a separate copy of the manual map, notes, tasks, aliases and settings at fork time. Lens matches the loaded path by message order, speaker role and content fingerprint. It transfers complete saved scenes with both boundaries on that path and remaps matching archived dialogue. A scene that crosses the cut stays in the original chat. Load more history if matching is pending. **Continue without inherited scenes** keeps the manual map if the messages can no longer be matched. Later edits in one chat leave the other untouched.

Before a supported message deletion affects saved scenes or trackers, Lens shows the message count, affected memories, changes to tasks and directional relationships, and tracked messages. Expand **Affected scenes** to see their titles. The relationship count takes manual overrides into account.

- **Delete and restore earlier state** removes entire affected scenes. Lens recalculates relationships and tasks from the remaining timeline and the last surviving story snapshot. The last surviving tracker values determine the story clock and inventory. Later surviving scenes and snapshots retain their own recorded values.
- **Delete and keep story state** retains the affected prose and links as background. When deleting the end of the selected path, Lens carries its latest tracked state forward to the surviving end. A surviving alternate reply keeps its own state.
- **Cancel** stops the request. Both deletion options preserve manual entries and overrides. Lens drops archived passages for affected scenes after confirmation. A kept scene without its source can be edited by hand.

Lens uses the confirmed message IDs. For unarchived scenes it estimates membership from the saved ID range. Only explicit lists, ranges and individual IDs supplied by Janitor can be counted in advance. A hidden server-side cascade, deletion on another device or a missing page of history can require manual review. Deleting a whole chat still removes that chat's local journal.

Lens tries to sync the revised prose through the site's summary editor. Open **Chat Memory** to finish syncing if the editor is unavailable or another device edited the summary. While awaiting sync, Lens can replace a single exact copy of the old summary in the provider request. Check the summary manually if a provider template changes its formatting.

### Tasks

Open the checklist in the chat header to view **Tasks** for the whole story. The list and the character cards edit the same entries. Search by character or task, then use **Open**, **Scheduled**, **Deferred** or **Completed** to filter. Commitments from older summaries now appear here as tasks from a saved scene. You can assign an owner, edit the text or mark them complete. The original scene stays in the timeline.

Open **Progress and deadline** to edit the latest details and a deadline in the story’s own words. This deadline does not close the task. Expand **Task history** to read linked scenes and updates available on the selected branch. A recalled scene can include a linked task’s current status and outcome when the audience can access both records.

For a task, set an optional deferral or automatic completion using a story date such as `Day 5 14:30` or `2026-03-15`. Enable **Date & Time** and use the same calendar. A weekday alone or a missing time can leave a deadline waiting for a clearer timestamp. Moving the story clock backward reverses automatic completion. Manual completion remains in effect until you reopen the task. Reaching a deadline changes the task's status without generating a scene, spending inventory or asserting how a character completed it.

### Story updates

To let the model manage the story as you chat, enable **Dynamic Memory** and **Scene trackers** under **Features**, then **Lens Settings → Trackers → Scene Tracking → Story updates**. This option starts off in each chat. It works before the first summary and independently of **Contextual recall** and tool calls.

- A normal reply can create a task for a named character, update the progress or deadline of a listed task, complete it or change a relationship in one direction. For example, Alice can promise to return a key to Bob. Later, handing it back can close the task. An intention alone should leave it open.
- Lens sends a selection of up to 24 active tasks and 12 current relationships to the chat provider. This adds tokens to the same request. The model can update or close only tasks in that selection. It cannot change the schedule, ownership or visibility of an existing task.
- Click a tracker card or choose **⋯ → Scene details** to inspect changes. Review, edit or reopen a task in **Tasks**. Under **All**, expand **Dismissed** to restore an automatic task you removed. Use **Memory map** to review suggested aliases and lock relationships you want to keep fixed.
- Changes take effect when the reply is saved. Selecting a different reply switches its automatic changes too. Invalid commands or a concurrent journal edit can leave a reply without story updates. Check the list if the prose and the recorded outcome differ.

### What the model can change

| Action | Effect in Lens |
|---|---|
| Ordinary saved reply | Updates enabled tracker fields and can add, remove or transfer inventory items through a validated state block. With **Story updates** enabled, the model can also add, update or complete tasks and create, update or end directional relationships. A new story time can activate or complete a scheduled task. |
| Optional tool call | `inventory_search`, `memory_search` and `memory_read` read eligible local data. `web_search` asks the selected service for public background information. These tools share a limit of four calls per reply and cannot write to the journal. |
| Generate memories or regenerate a scene | Proposes prose, time, place, participants, tags, restricted knowledge, directed relationship changes and unresolved commitments. Review and save to apply the draft. |
| Manual editing | You control character profiles, aliases, relationships, notes, manual memories, task ownership, scheduling, completion and visibility. You can lock a relationship to prevent future automatic changes. |

For a short story, start with the recap. Add the clock, location and participants for continuity across scenes. Use tasks for explicit commitments that you want to manage. Inventory is useful when possession or quantity matters. Detailed source archives and lookups help with long histories and exact wording. They remain optional.

### Memory map

Click the connected dots in the top-right corner of a chat to open **Memory map**. It works before the first summary and with scene tracking off.

<img src="../screenshots/memory-map.png" alt="Editable memory map with five characters and directional links" width="810">

1. Choose **Add character** and enter a name. Click a node to open the character’s card. Use **+ Add alias** or click the aliases under the name to edit them. The pencil also lets you edit the character’s name. Search works with either.
2. Drag a character onto another, or choose **Relationships → Add**. The arrow points from the character whose perspective you are editing to the other person. You can enter a new name here. Check **Both directions** for a mutual relationship.
3. Click a link to change or remove it. New edits allow future **Story updates** to change the relationship. Select **Lock against story updates** to keep it fixed. Manual links from earlier releases stay locked until you clear that box and save. Where available, **Use model relationship** or **Use scene relationship** restores the recorded direction. **Related scenes** shows the story behind a character.
4. Choose **Save changes**. The map stays in this chat’s local journal and leaves Janitor’s summary and source archive intact. If Chat Memory has unsaved edits, use **Apply to draft** and save in Chat Memory after reviewing.

When a character goes by another name, **Story updates** or memory generation can propose it under **Suggested aliases**. Click a suggestion to add it to the editor, check that it belongs to the same person, then choose **Done** and save. Suggestions alone do not merge characters or give them access to restricted memories.

#### Backstory, notes and tasks

Select a character and choose **+ Memory**, **+ Note** or **+ Task**. Click **Done** to return to the card, then **Save changes**. You can do this before the first message. Editing the map sends no model requests.

- Use **Memory** to record something that happened. Add an in-story time, location and other participants if known. These events stay separate from the generated timeline and have no source messages.
- Use **Note** for background such as “His sister has been looking for him for five years.” Lens treats earlier character statuses as notes and converts them on the next map save.
- Use **Task** for an intention such as “Buy water and return to camp.” The map shows how many tasks are open. Click the circle to complete a task or reopen it under **Completed tasks**. Deferred and completed tasks leave the active list. Linked memories can still show the task status.

**Linked characters** shows a single entry on several cards. Editing it from any card updates the shared copy. **Visibility** controls how Lens uses it for **Contextual recall** and **Story updates**.

| Visibility | What Lens sends to the model |
|---|---|
| Story context | Relevant background, subject to the recall budget. |
| Selected characters | The entry is eligible only when the last tracked cast is known and every participant appears in **Known by**. |
| Only me | The entry stays local and is excluded from model searches. |

These settings apply to the entry itself. Names, links, messages and the Janitor summary can independently reveal the same information. For a character with a secret title, use their public name on the map and put the title only in a restricted entry.

### Timeline and characters

- Open a scene on the **Timeline**. **Sources** shows the original turns from the local archive or loaded history. **Changes** compares tracker values and inventory quantities for the exact saved reply versions. Missing snapshots mean that some changes may be unavailable.
- Use **Relationships, knowledge & tasks** to correct generated metadata. A link from Alice to Bob only describes Alice's relationship to Bob. A later change replaces that direction. Leave the description empty to end a link. A saved scene can replace or clear the previous list of scene tasks. Lens links recorded task changes to the scene and lets the writer capture other promises in the same scene. Review new tasks for duplicates before saving.
- **Characters** shows the current relationships, open tasks and links back to their scenes. Expand **Relationship map** to follow arrows between characters. Click a name to focus on that character. Use **Character aliases** to group spelling variations. Editing or removing an event recalculates the graph. Existing scenes can be edited directly or individually regenerated to add new fields.

### Recall in chat

All three switches in **Chat Memory → Memory settings** start off. Save changes for the current chat.

- **Contextual recall** uses the latest user text and available Participants, Location and Date & Time trackers. Lens ranks saved events locally by names, keywords, tags, place and in-story time. It can include up to four relevant scenes with current links and commitments, without another model request. The compact data has a budget of about 5,000 characters. For a single exact copy of the saved summary in system or developer text, Lens keeps the opening summary and shortens the remaining chronology to at most 30,000 characters, skipping events already covered. Other versions of the site's text pass through unchanged. The token cost depends on the selected model and language.
- **Allow model lookups** lets a compatible Chat Completions model call `memory_search` to find scenes and map entries by keyword, characters, time, place and tag. The tags `memory`, `note` and `task` select entries by kind. With archived sources, `memory_read` can request original passages from an eligible scene. Results go to the same provider. Memory, inventory and web search share a limit of four tool calls per reply. A search followed by a read can add two paid generation requests. Lens buffers replies while tools are enabled. Memory results have a combined budget of about 20,000 characters per reply. Other formats still get contextual recall. If a proxy rejects tools, turn off lookups. **Memory settings** shows counts for the last recall request in this tab, including searches and source reads.
- **Keep local sources** saves plain dialogue for saved scenes, excluding hidden reasoning blocks, attachments and excluded messages. On first activation, Lens also archives older scenes whose boundaries are loaded. Regenerate a scene to replace its original snapshot. Removing a scene removes its source. Turning this option off and confirming the save clears this chat’s archive. An observed deletion of a source message invalidates that scene's archive. Archives stay on this device.

**Known by** limits recall to scenes where everyone in the current Participants tracker belongs to the specified audience. For the tags `secret` and `private`, an empty audience defaults to the original participants. Without a known cast, restricted memories are skipped. A friendship or a name in a question grants no access. The tag `global` marks public knowledge. These rules guide roleplay. JanitorAI's ordinary summary is still plain text and may contain secrets, as may the recent chat, an opening summary or a reformatted prompt that Lens cannot match. Avoid putting confidential information in a chat.

## Scene tracking

Enable **Scene trackers** in **Features**, then open **Lens Settings → Trackers → Scene Tracking** in a chat. Tracking starts off. Enable it before generating a reply through the Lens provider bridge. **Date & Time** and **Location** follow the fictional scene. **Participants** tracks people present in a scene, skipping people who are only mentioned. Use **Add tracker** for custom instructions, an optional starting value and a display style. A **Range** can show a progress bar. A **List** holds up to 24 short entries, separated by commas in the editor. Each chat can have up to 14 trackers.

- **Scene bar** is the default. Click the time and location in the header to view the current scene and your custom trackers. In narrow windows these details collapse into a compass. Use the people icon to see who is present and the backpack to view or edit the inventory. Both sit beside the scene on the left when space permits. Shortcuts appear when the corresponding trackers are enabled.
- **Hidden** keeps tracker values out of the header and transcript. You can still use the shortcuts. To inspect or correct historical values, click a message’s tracker card or use **⋯ → Scene details** if the card is hidden.
- **Compact per message** shows a line of details. **Expanded** shows a card. **Latest only** shows a single card on the latest tracked message. Chats using the former **Compact** setting start with **Scene bar** after the upgrade. Select **Compact per message** to restore the previous view.
- Changing the display does not change the prompt. Turn a field off to stop sending it and keep its history. Deleting the field clears its values in this chat.

Lens includes enabled fields and relevant snapshots in the same model request. This uses additional tokens. Lens filters the tagged state from streamed and full replies before handing them to the website. Tracking depends on the model following the instructions. Invalid or missing values keep the previous known state. A canceled or incomplete reply does not advance it. Older messages are not automatically analyzed.

Lens links completed replies to the saved message by matching the text. Rewriting a message retains its state. Each alternative reply keeps its own snapshot. Switching replies changes the current trackers, inventory, automatic story updates and model lookups. A new alternative starts with the inventory from before that turn. Sending your next message continues from the chosen reply. Forks observed in Lens inherit settings and can recover matching history. If Janitor changes the text or message identifiers, or a match is ambiguous, check **Scene details**.

Settings, snapshots, message IDs and content fingerprints are stored in the local app data file `trackers.sqlite3`. Original message text is archived only when you enable **Keep local sources** for a chat. The attachment cache is separate. Clearing it preserves trackers. Lens removes a chat's tracker data when it observes a confirmed deletion. The ordinary website and other devices do not sync this database.

### Inventory

Enable **Inventory** in **Lens Settings → Features**, then turn it on in **Scene Tracking**. Click its name to browse categories, set a starting balance or add an item. Use `user` for your persona, `char` for the main character or a name for another owner. Each of the 128 item slots holds a positive whole quantity and up to six optional tags. For example, give two keys the **Access** category and use the tags `home` and `vault` to distinguish them.

Use one name per item. For example, enter **US Dollars** in **Item name**, choose **Currency** and put `usd, $, bucks, cash` in **Tags**. Commas in a name stay part of the name. A model search by name matches part of a name or a whole tag, ignoring case. A tag search requires the whole tag. Give separate balances distinct names. Lens lets the model use the returned item ID to credit, debit or transfer the right balance. If a new currency name matches an existing alias, Lens can reject the change to avoid creating a duplicate.

Lens applies finds, transfers and spending from the hidden state at the end of a saved reply. The whole batch succeeds or fails together. An ambiguous item or insufficient funds leaves the inventory unchanged. The model can ask for specific categories to appear in the next request. A request to show a category also makes it available on the message card when tracker display is enabled.

**Allow model lookups** starts off. Enable it for a chat model and proxy that support function calling. The model can call `inventory_search` to check one owner's items by category, name or tag before answering. Lens sends the matching records to the same provider. An inventory lookup round allows up to four searches and adds one generation request, which may incur additional charges. Memory and web search share that limit when enabled. While live lookups are enabled, Lens waits for the full reply so intermediate calls stay out of chat. If a proxy rejects tools, turn off lookups. Other request formats use next-turn category requests.

To try it, give `user` 15 gold coins in **Currency**, enable lookups and ask to buy an apple for 10 gold coins. Open **Scene details** for the reply. **Model lookups** shows which searches ran. Check the balance and apple in **Inventory**. Regenerate to try a different outcome from the same starting balance. Editing an older snapshot leaves later saved snapshots intact.

With live lookups, Lens requires a matching currency read before accepting a debit. Only structured changes can be checked. If the model narrates a sale but records only a gift, correct the inventory manually. **Participants** tracks presence. **Known by** in Memory can restrict recall for that cast.

## Illustrate a scene

[Art direction](#creative-preferences-and-art-direction) · [Reference Library](#reference-library) · [Variants and storage](#variants-and-storage)

1. Enable **Image generation** in **Features**, then open a chat and select **Lens Settings → Models → Image generation**. Choose a saved proxy and an image model, then click **Save**. You can also assign **Image prompt** to a different text model.
2. Click **Illustrate messages** beside the composer. Select one or more saved messages in any order. Shift-click selects a range. Click **Illustrate** to use the selected passages in story order and attach the picture to the latest one. Escape or **Cancel** returns to the draft. You can also highlight a passage with the mouse and click **Illustrate selection**. For a picture independent of the conversation, use **+ → Create image**.
3. In **Describe**, choose the subject, art direction and aspect ratio. Add references if needed. For a scene, review the earlier message count and expand **Character appearance**. Select the profiles you want to include. For new selections, choose **Describe appearance** and review the saved descriptions.
4. Choose **Write prompt** to ask the text model for a draft. Review and edit the result in **Prompt**. To try another approach, use **Rewrite prompt**, adjust the instructions and choose **Write prompt** again. To skip the writer entirely, start in **Prompt** and enter the final text or select a saved prompt.
5. Check the destination and choose **Generate image** when ready. Writing the draft never starts image generation on its own. Both writing and rendering may incur charges. **Stop** cancels the local request. The provider may still bill for work already started.

<img src="../screenshots/illustrate.png" alt="Illustrating a map with the Object subject and Automatic art direction" width="484">

### Character appearance

**Describe appearance** makes one separate request to the chat model for the checked profiles missing descriptions. A bot with several characters can have several paragraphs. Its description stays separate from your persona. Lens saves the result by account, role and profile ID for reuse across chats on this device. The prompt writer receives only checked visual descriptions. You can uncheck either profile for a single scene.

Use **Edit** to correct a description. After changing a profile in JanitorAI, choose **Regenerate** on its saved description. Review the draft before **Save**. **Cancel** keeps the previous version. The checkbox controls inclusion in this illustration. **Edit → Clear** removes the saved description from all chats on this account. You can regenerate a cleared description individually while keeping the other profiles intact.

You can open Illustrate right after launching Lens. For a character that allows a browser proxy, **Describe appearance** asks JanitorAI to prepare the character context for a separate visual description. It uses the active chat proxy and a single temporary instruction. The preparation leaves the conversation, drafts, reply variants and summary intact. No previous chat reply is required. If the site cannot prepare this request, choose **Add manually**. Model calls may incur charges.

For your default persona, Lens reads the saved appearance from the account profile. Other personas are matched by ID. When the original turn has no persona ID, older scenes offer the **Current persona** unchecked so you can decide whether it belongs there.

The prompt writer receives the selected messages as the scene. Choose **Selected only** for no earlier messages, or include up to 3, 5 or 10 messages before the first selection. Excluded turns are skipped. Only checked, saved visual descriptions are included. Lens can also supply enabled scene trackers and relevant earlier memories.

### Creative preferences and art direction

**Automatic** uses the scene and your request with a neutral prompt. In **Lens Settings → Image generation**, set **Preferred** and **Avoid** for all chats, or choose **This chat** to customize both fields for a conversation. Click **Save**. **Use global preferences** removes the override when saved. Only the prompt writer receives these preferences.

Under **System prompts**, each instruction applies to all chats on this account. Expand either editor, make changes or choose **Restore default instructions**, then click **Save**.

- **Prompt writer instructions** guide how **Write prompt** turns the scene, style and references into an image prompt.
- **Appearance instructions** guide the chat model when you use **Describe appearance** or **Regenerate** for a character or persona. Keep one plain-text paragraph per character. Existing descriptions stay as saved until you edit or regenerate them.

Use **Describe → Art direction → + New** to save a direction with optional references. Choose **Automatic** to start a new direction, or **Edit** to update or copy a saved one. You can also manage directions from **Lens Settings → Image generation**. Lens remembers the direction, aspect ratio, earlier message limit and chosen reference destination per chat. Save recurring instructions and references in a preset. One-time requests and extra images stay with their illustration. Editing an older image leaves your defaults for new scenes in place.

**Prompt → Save preset** saves exact text for reuse. In **Prompt** mode, write any reference instructions directly in the prompt using the numbers shown. Lens skips the writer and trims outer whitespace.

### Reference Library

Choose **References → + Add** to import a PNG, JPEG or WebP file up to 32 MiB, select **Chat avatars** to copy a visible profile image, or choose an existing library image. To import an illustration, open it and choose **••• → Save to library**. Each library copy is re-encoded locally and scaled if necessary to fit 3072 pixels per side and 4 MiB.

When you import a character or persona through **Chat avatars**, Lens fills in **Default instruction** to preserve the character's appearance while letting the scene guide pose, movement, expression and camera angle. You can edit or clear it before saving. Existing library entries keep their own notes.

Choose up to four images and assign each a role. Use **Note** to specify which features to preserve, then click **Apply**. The writer gets the numbered roles and notes. **Send images to** controls where the actual pixels go.

| Destination | When to use it |
|---|---|
| Image model | The writer can compose text using roles and notes without seeing the images. |
| Both models | The writer can inspect previews and the image model can use the library copies. |
| Prompt writer only | A vision-capable writer can describe the images for a renderer that takes text only. |

Check the destinations before sending, especially after changing models. **Write prompt** contacts only the writer. In **Prompt** mode, **Send references to the image model** controls whether the prompt is accompanied by images. If a provider declines the request, Lens does not automatically resubmit it.

The library is shared across chats of the same JanitorAI account on this device. Manage it from **Lens Settings → Image generation → Reference Library**. Deleting a library image can leave a missing reference in a preset or old generation. Choose **References → Edit** to remove or replace it.

### Variants and storage

The writer receives your selected messages in chronological order. Highlighting text sends its surrounding message with the highlight as the focus. For background, Lens includes up to five earlier messages before the first selected turn by default. Choose **Selected only** to omit those messages or set a limit of 3, 5 or 10. Lens skips gaps between nonconsecutive selections. It can also include tracked time, place and participants, plus up to two eligible earlier scenes with memory recall enabled.

Available character and persona descriptions provide appearance details. Lens uses message records to identify the persona in an earlier scene. Descriptions can be missing if the site hides them or Lens cannot match a persona. Lens shortens long excerpts and omits excluded messages, hidden alternatives, later turns and attachment contents. Standalone requests omit the story. The image model receives the final prompt and any references you chose to send it.

Click an illustration and use the arrows to browse its versions. **Set as active** pins the chosen version below the matching message variant. **Hide from chat** removes the inline picture and keeps every version in **+ → Saved images**. Choose **Show in chat** there to restore one.

- **Regenerate** uses the same final prompt and applicable references with the current image model.
- **Reinterpret** opens a draft for another approach to the same moment. The writer receives the previous prompt when you click **Write prompt**. For multi-message illustrations, Lens checks the original selection and asks you to reselect if a source has changed.
- **Edit prompt** lets you revise the final text yourself.
- **•••** offers **Save to library**, **Download** and **Delete** for the current picture. **Retry saving** retries local storage without contacting a model.

Illustrations stay out of ordinary chat requests. Lens stores them with their prompts in `images/.illustrations.sqlite3`. Clearing that chat's cache or confirming chat deletion in Lens removes those copies. The shared `illustration-library.sqlite3`, `illustration-presets.json` and global settings in `illustration-settings.json` survive chat cleanup.

Lens supports providers with an [OpenAI-compatible image generation endpoint](https://developers.openai.com/api/docs/guides/image-generation/) and the [OpenRouter Image API](https://openrouter.ai/docs/guides/overview/multimodal/image-generation). With renderer references, Lens uses `input_references` on OpenRouter and multipart `/images/edits` on other providers. Custom proxies need to support the selected format. Enter the image model ID manually if needed. Try **Auto** if the provider rejects explicit dimensions. Results must be PNG, JPEG or WebP up to 32 MiB and 24 megapixels.

## Add attachments

Click **+** by the persona selector (**+ → Attach files** when image generation is available), drop files into the chat or paste from the clipboard. Click a preview for a full-size image or a plain-text view of a document. Lens sends UTF-8 TXT, MD and Markdown files as labeled text. Each document can contain up to 128 KiB. Each request can include up to 16 documents totaling 256 KiB. Large files can exceed a model's context limit.

### Test images

In a chat, choose a model with image input in **Lens Settings → Models**. Paste with **⌘V** or **Ctrl+V**, wait for the thumbnail and ask the model to read a number visible only in the image. Click × to remove an attachment before sending.

**Lens tools → Last request** shows the provider, time, HTTP status and image count on success. For HTTP 401 check the API key, for 403 check model access, and for 429 check quota or rate limits.

For an offline check in Lens Dev, see [Test images](../development/README.md#test-images).

### Storage and limits

Lens keeps draft attachments in memory while you compose. The thumbnail appears above your text. Clearing the clipboard has no effect. Removing a thumbnail discards that attachment. Unsent files do not survive a reload, closing their tab or quitting Lens.

Lens saves a file on disk when JanitorAI confirms a new message or a saved edit containing it, or when a provider accepts a request that includes it. If JanitorAI saves the message but generation fails, the file stays available for retries. JanitorAI stores a marker such as `{{image:UUID}}` or `{{file:UUID}}` in the message. Lens looks up the file again when that message appears in a model request. The macOS data folders are `~/Library/Application Support/app.janitorlens.client/` for Lens and `~/Library/Application Support/app.janitorlens.desktop/` for Lens Dev. The same identifiers name the data folders under `%LOCALAPPDATA%` on Windows and `$XDG_DATA_HOME` (default `~/.local/share`) on Linux. A linked workspace keeps its original files in `images/`. New workspaces use `accounts/<local ID>/images/`. Keep `accounts.json` with the data it identifies.

Lens uses separate directories and scoped browser storage keys for each account. This is application-level separation. Anyone with access to the same computer user’s files may be able to read local data. Use separate OS logins on a shared machine. There is no Lens cloud or device sync. The public app can request release metadata and signed update files from GitHub. JanitorAI still handles sign-in, its own proxy profiles, messages and saved summaries. Selected providers still receive the request content needed for the features you use.

Open **Lens Settings → Storage → Saved files & story data**. Choose **Manage** beside a conversation and verify the full chat ID. The list includes chats with story data alone. The file total counts shared files once and excludes database overhead. Confirmation shows the file space that can be reclaimed. If files or story records have changed, review the refreshed list before confirming again.

| Option | What Lens removes on this device |
|---|---|
| **Saved files** | Attachments, illustrations and their prompts for this chat. Unsent attachments in its open tabs are discarded too. Other known owners keep shared files. |
| **Story data** | Local memory, archived sources, map, tasks, tracking data, inventory and saved web sources. Finish any story edits first. |
| **Web cache** | Temporary search results and page text for this chat. The saved source lists remain. |
| **All local data** | All of the above plus chat settings, pins and exclusions. Check your exclusions before sending another request. |

Manual removal leaves JanitorAI messages, the synced summary and the shared **Reference Library** intact. A file marker can remain in a message after its local copy is gone. **Storage** remains available when the corresponding tools are switched off. Signing out keeps local data for the next login to the same account.

- Open older chats and forks in Lens before clearing files. Lens learns their references from the history it receives. Older attachments without a known conversation stay under **Unassigned files** until linked or explicitly cleared.
- When JanitorAI confirms a chat deletion in Lens, Lens clears local data for confirmed chats only. It keeps data on ambiguous responses. Closing a tab, signing out or losing access does not clear a chat.
- If you deleted a conversation elsewhere, use **Manage → All local data**. Lens does not poll the account or infer deletion from a missing search result.
- If a cleanup is interrupted, reopen Storage or restart Lens to retry the local steps. The retry does not repeat the deletion on JanitorAI. Open a JanitorAI tab in Lens so it can finish removing per-chat website preferences.

The site can access the editor, paste events and displayed attachments. Providers may process and bill for attachments from earlier turns on subsequent requests.

Lens accepts PNG, JPEG and WebP up to 8 MiB and 24 megapixels each. There is a shared 128 MiB memory budget for draft attachments. Each request allows 16 images and 48 MiB of encoded image data. Lens prioritizes the latest user turn, then pinned turns, then recent history. Unavailable older attachments become placeholders. A missing new attachment stops the request.

## Privacy and security

Lens keeps its own chat files and story database locally. JanitorAI hosts the conversation and the synced recap. Your selected providers receive the data needed for each request. Web tools can send queries or links to a search provider. The public app checks GitHub for updates by default. The [data guide](../privacy/README.md) explains these connections, local storage and how to clear a chat. Omit API keys, private chats and local proxy URLs from bug reports.

## Optional browser proxy

Sign in separately in the browser and keep Lens running.

1. In **Lens tools → Proxy for an external browser**, enter the provider URL ending in `/v1` or `/chat/completions` and click **Save**.
2. Click **Copy URL**. In the browser, create a **Proxy** profile with that **Proxy URL**, provider key and model ID. Keep the local URL private. Update the URL and key when switching providers.

For the Lens Dev image test, follow the [browser test steps](../development/README.md#test-images).

The optional external browser proxy has no JanitorAI account binding. Test images explicitly exported to it from Lens Dev use a separate folder in the Dev workspace (`browser/images/`) outside chat storage. Previously exported markers may require a fresh export.

Use the URL copied from the intended edition. The public app listens on `127.0.0.1:8766` and Lens Dev on `127.0.0.1:8765`. Lens blocks a chat request targeting the other edition’s local proxy. Each edition stores its random identifier and upstream URL in the app configuration. The last request report stays in memory.

## Updating Lens

To check for updates, open **Lens Settings → About Lens → Check for updates in Lens tools**. In **Software updates**, click **Check for updates** if the new version is not already listed.

When a release is available, the sidebar shows a shortcut to the version and release notes. Save drafts and edits, then choose **Update… → Update & restart**. Lens checks the signature and signed version before replacing its macOS bundle or Linux AppImage, launching the Windows installer or requesting authorization for the Debian package. The operation leaves your local profile in place.

Lens checks GitHub Releases for stable versions by default at most once a day. You can turn off **Check GitHub automatically** or request a check at any time. The HTTPS request omits JanitorAI cookies, API keys, chats and local profile identifiers. GitHub still receives ordinary network information such as your IP address.

RC3 and earlier require a [manual upgrade](../install/README.md). **Lens Dev** always updates manually. See the [release guide](../releasing/README.md) for local signing and verification.

## Upgrading from Janitor Lens

Replace the existing RC2 app with [**Lens Dev**](../development/README.md#choose-your-edition). The previous path to its data stays the same. Do not run RC2 and Lens Dev together. The public **Lens** app starts separately without importing the old workspace. The following prompt applies to installations with unassigned data from before RC2.

Sign in to JanitorAI with the account that owns your old data. Lens waits for JanitorAI to identify the signed-in profile before opening its local workspace. If there is unassigned data from a previous version, verify the account ID in the first-run dialog.

- **Link previous data** gives this account access to the entire previous local workspace, including all chats, references and files. Choose it only if all those records belong to this account.
- **Start separately** gives this account an empty workspace. The old data stays on disk and remains available for a different account to claim. The choice is remembered. Lens has no menu for merging or reassigning workspaces.
