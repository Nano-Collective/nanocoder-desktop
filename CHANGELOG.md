# @nanocollective/nanocoder-desktop

# 0.1.0-alpha.0

- Show each thread's own model. With Nanocoder 1.32.0 a model or provider change applies to one thread, so the model control now says "this thread" and each thread keeps its own model instead of showing the last one chosen anywhere in the project. Older Nanocoder builds keep the project-wide wording. Builds are now also checked against the bundled Nanocoder on Linux, macOS and Windows, with a recorded answer for each supported version.
- Show only the agent's lines in the review. With Nanocoder 1.32.0 or later, a file edited in the last turn opens as the changes the agent made, compared with the copy Nanocoder kept before its first edit, even when you had already changed the same file. "Every change" shows the full Git diff beside it. When Nanocoder cannot tell the edits apart, for example for a binary file or a snapshot it no longer keeps, the review shows the full diff and says why.
- Match the approved revision-4 design across the workspace: the sidebar and project switcher, header thread actions, conversation and composer, approval shelf, one shared dialog shell, first launch, saved-session import and recovery pages. Render Markdown tables, strikethrough and task lists inertly. Let a view-only thread retry its own saved session, and offer a new thread after a failed process.
- Show another project's running, waiting, finished or failed turn in the sidebar, with a notification when the window is in the background, and ask before quitting or closing a window with an unfinished turn.
- Recover crashed Nanocoder processes with bounded retries, close idle sessions safely, and review redacted diagnostics before exporting an exact captured snapshot.

Keep recovery tied to the selected stored project, finish session preparation after an initial retry, and preserve conversation and historical failures. Diagnostics fail closed to recognised metadata, including after an initialisation crash.
- Ask the user before the agent submits a form, downloads, types into a password or payment field, or clicks something that looks like a purchase or deletion in the in-app browser, with a card in the chat. Let the agent use a public site only in normal mode, with public sites turned on and after the user allows that site for the chat or always. Add stop, take control and an activity list for the agent in the browser tab.
- Let the agent use the in-app browser on local addresses: open a page, go back or reload, wait for it, read it as labelled text with element references, take a screenshot, click, type and scroll, all while the user can see the browser. Form submissions, downloads, file choosers, password and payment fields, and purchase or delete actions are refused with the reason until desktop approvals arrive, and a page cannot send data or leave localhost during an agent action.
- Make the in-app browser safer and more useful. Pages can no longer open file pickers or new windows, downloads ask where to save and are listed, each project can use its own, a shared, a named or an incognito browser profile, a profile's data can be cleared, and the current page can be opened in the system browser after a confirmation.
- Open localhost addresses in the in-app browser from the terminal and from chat, with a button in the terminal for the newest dev server address, and send the browser's current page address and title to the next message.
- Add the in-app browser tab to the workbench. It has an address bar with back, forward, reload and stop, shows the page origin and whether it is secure, and opens only localhost pages unless public sites are turned on. A redirect or link to a public site stops and asks first.
- Ship the Node.js and Nanocoder the app runs with. A packaged app now carries a pinned Node.js 22 and Nanocoder 1.32.0 with their checksums verified at build time, runs them without searching the machine's `PATH`, and so works on a computer with neither installed. `NANOCODER_DESKTOP_CLI` and `NANOCODER_DESKTOP_NODE` still choose another runtime, which is checked and warned about like before.
- Add the responsive app shell and show ACP readiness from the supervised process state, including after removing and re-adding the same project folder.
- Show Nanocoder's approval choices with keyboard focus and scoped shortcuts, and allow cancelling a turn while approval is pending.
- Persist desktop settings and bounded window/panel state in a local SQLite metadata store, with migration backups and corruption recovery.
- Add recent projects with canonical folder paths, native execution-sensitive trust summaries and moved-folder location. Refuse changed trust summaries and never resume a cached session from a project's former working directory.
- Search and star available models, choose reasoning effort when supported, and compare modes before switching. Type @ to attach a project file, or paste or drop an image straight into a draft and edit it when needed.

See the active provider beside the model and distinguish permission levels from review modes. Open Details to inspect file changes, context use, previous agents and project tools.
- Read HTML replies directly in chat. Switch between highlighted code and a preview, expand it for a closer look, or copy the original source. Previews use the app's theme and do not run scripts or load external resources.
- Edit image attachments in both chats. Draw, pin comments, remove a plain background, erase or resize a copy before sending.
- Stream replies with a softer reveal and a glowing Stop control. Spot local browser links by their globe and open a larger preview of a recently sent image from the chat.

If a project image changes after its thumbnail appears, Desktop asks you to reattach it rather than sending a different picture.
- Review and edit Nanocoder answers before sending. A compatible CLI can ask several questions together and accept custom text. Older versions keep their fixed choices in the same panel.
- Select text or code in an assistant reply and choose Cite. Attach an optional comment, save the quote at the caret or send it with your draft. Follow the inline link back to the source or open the passage in a fresh side chat.
- Run the same prompt in two trusted worktrees from Thread details. Choose models where supported and compare the replies and elapsed times.
- Give each desktop Nanocoder session its own connection to the desktop's browser tool server, on the loopback address with a fresh secret per session that is revoked when the session ends. Its first tool lets the agent see which page the in-app browser shows for the project, labelled as page data. Nanocoder 1.32.0 or later is needed; older builds keep working without it.
- Edit files in the preview and save with Cmd or Ctrl+S. A save keeps the file's encoding and is refused if the file changed on disk since it was opened. Images (PNG, JPEG, GIF, WebP, BMP, ICO and AVIF) now show in the preview instead of a binary notice, and an open file takes over the workspace with a show chat button to return.

Choose the reasoning effort beside the model when Nanocoder offers it. Message times show as a 12-hour clock, token usage, cost and duration below responses are hidden unless turned on in Settings, the terminal starts by itself, a zoom indicator with a reset button appears when the window is zoomed, an untouched new thread no longer adds a row to the rail, and trust messages can be dismissed.
- Harden the shipped app. Turn off the Electron fuses that let an environment variable or a debugger make the app run other code (`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, `--inspect`), load the app only from its archive, with an integrity check on macOS and Windows, and give file pages no extra privileges. The installers are checked on every platform by installing, launching and removing them.
- Dictate English into the main or side chat on supported Macs with macOS 26 or later. Use the microphone to start, the checkmark to insert the text or Escape to discard it. Hold the microphone button or press and hold Space while it has focus for push-to-talk. Live text appears in the input while listening. Add technical terms under Appearance in Settings. Recordings finish after two minutes. The draft stays editable before you send it.
- Add a files and review panel. Browse the project one folder at a time, preview text with highlighting, and see Git's real status and diffs, with the files the last turn edited labelled. Attach a file or a comment on selected diff lines to the next message, open files in your editor, and let Nanocoder read project files through a checked, read-only handler. Nothing here edits, stages or commits.
- Find text in the loaded conversation or an open text diff with Cmd or Ctrl+F, keep failed-turn rows anchored beside their turn after a snapshot, split long streaming Markdown into memoised settled blocks, bound cached thread views and drop unsent attachments when a thread or project is removed.
- Find active and archived project threads from the command palette by title.
- Find text in terminal scrollback or the current browser page with Cmd or Ctrl+F. Use Enter and Shift+Enter to move through matches, and Escape to return focus to the terminal or page.
- Add skippable first-run steps before the workspace: a welcome screen, preferences for theme, body font and default mode, and a profile with avatar, name and role. New projects now start in the default mode chosen there. Profiles that already have a project, saved settings or a filled-in local profile go straight to the workspace.
- Add confirmed local Git actions to Review, including staging files, committing, switching branches and creating isolated worktrees. Open pull requests and checks on GitHub.
- Run threads and side chats independently in the same project. Switching chats, answering questions and cancelling a turn no longer require other chats to finish. Threads in one folder still share its files.

Keep typing in one chat when another asks for approval. Views of the same question share answers, and stopping before a message is sent keeps the draft and attachments.

When switching projects, the message box waits for the selected chat so that typing cannot land in the previous draft.

On compatible versions of Nanocoder, temporary providers stay in the chat that added them. A new side chat needs a thread of its own before adding one.
- Retune the light theme to white surfaces, near-black text and the #0000EE accent, and add a theme button to the header. Remove shadows from menus, dialogs and toasts, give the header files button a line icon, and keep each custom button's own colours on hover so text stays readable and no stray borders appear.
- Add a local profile with a name, an optional role and a square avatar. Settings has a new profile section: upload a PNG or JPEG, or randomise a generated pixel avatar. The profile stays on this device.
- Review and schedule local task plans in Settings and keep project notes in Thread details. Plans and notes last until reload or quit.

In Thread details, check chat context usage, remove attachments, insert session commands and open project instructions, skill definitions and MCP configuration.
- Turn Nanocoder's own browser tool off in desktop sessions by default, so the agent has one browser that follows the desktop's rules. A checkbox in the browser tab turns it back on for later chats and explains that it then follows Nanocoder's own approvals, not the desktop's settings. A session whose Nanocoder does not confirm the tool is off is refused with the reason.
- Open recognised project files from transcript tool locations and `file://` plan URIs into Review (when changed) or File preview at the requested line, add a bounded `Cmd/Ctrl+P` project file picker that leaves terminal input untouched, and reload stale collapsed folders in the file tree when they are re-expanded.
- Add a project terminal with explicit start, stop, restart and clear, bounded memory-only scrollback, and keyboard and screen-reader access. Keep reported Nanocoder command activity separately labelled and display-only.
- Choose a provider beside the model menu and set effort inside the model list. Add provider presets with a compatible Nanocoder runtime. Improve syntax colours in Files and support Ruby, Kotlin, Swift and shell scripts.
- Add providers through a graphical wizard in either chat on compatible Nanocoder versions. Use preset defaults with a key, discover models or add and remove model IDs as tags and choose a first model before sending. Check the API key with the first selected model before saving and let users retry a failed check without losing their choices.
- Queue a memory-only follow-up while a turn is running so it sends once on natural completion or stays held for review on cancel, failure or reload, and recall earlier prompts in the loaded thread with ArrowUp and ArrowDown on an empty draft.
- Run Nanocoder separately for each project, refuse unsupported versions, and explain unavailable features.
- Add dark and light UI foundations, a bundled Fira Code font, shared controls and reduced-motion support to the technical-gate screen.
- Add a keyboard command palette, shortcut sheet and polite, queued notifications.
- Preview and start SSH or Docker shells from terminal options in a trusted project. Files and chat stay local.
- Keep chats from disappearing, and warn when they might. Where Nanocoder supports it, a chat's session is now pinned after it is opened or answers, so Nanocoder's clean-up does not delete it. A chat that could still expire shows "deleted in N days" in the thread list in its last week, and the notice for a chat whose history is gone now states Nanocoder's real limits and points to its session settings. An app that is killed during a turn now reliably comes back with that chat interrupted and ready to continue.
- Ask Nanocoder to schedule work in a project chat. Edit the proposed instructions and timing before approving. Manage plans in Settings > Scheduled tasks or from Thread details > Automations in the latest run. Each run starts a new chat, and schedules clear on reload or quit.
- Compose project-scoped thread controls, memory-only conversations and editable drafts. Connect without opening history, save the real session identity before the first turn, and route approvals and cancellation through the owning thread.
- Add a sectioned workspace settings dialog opened from the sidebar footer and command palette, covering live system theme switching, browser defaults and profiles with explicit in-app versus Nanocoder browser scope wording, read-only session retention details, optional terminal auto-start, and the shared keyboard shortcuts list.
- Switch between project folders and one thread list, filter by workspace or status, and pin, snooze or settle threads without archiving them. Open a project from the compact sidebar and choose its icon, pixel sprite or first two letters in Settings → Projects. Settings → Sessions includes searchable archived chats and an optional Auto-settle rule with a preview and Undo.

Select your sidebar profile to see today's turns, chats and reported tokens by hour, or look back through the last seven days. This uses the existing opt-in local Usage history.
- Open Usage in the sidebar to see activity in the loaded thread and a chart of the latest token counts Nanocoder reported. Keyboard shortcuts remain available in Settings, in the command palette and with the question mark key.
- Add standalone threads that are not tied to a project folder. They run in an empty folder the app keeps in its data folder, have no project files, Git, checkpoints, terminal or desktop browser, and start in the default mode from Preferences. Nanocoder's own browser tool follows its setting. That folder is trusted without asking while it is empty and Nanocoder 1.32.0 or later has never trusted it; folders you pick still ask.
- Pick the provider and model for a new thread before its first message, when Nanocoder offers the model list without a session. The thread then starts on that choice. The sidebar collapse tab now slides in smoothly over the browser page, the browser page fills the panel edge to edge, and the full screen panel keeps the browser's toolbar spacing. Adds a manual testing checklist for release candidates.
- Stash and restore text drafts per thread with Cmd/Ctrl+S. Stashes survive a window reload and expire when you quit the app.
- Ship complete third-party notices. Every build now lists each open source package it includes, with its licence and the licence text, for the desktop and for the bundled Node.js and Nanocoder, including Nanocoder's own copyright and MIT licence. The notices are generated from what is actually bundled, and the build fails on a package with no licence or a licence the project has not accepted.
- Inspect the selected thread and its local Git changes from the header. Reopen Files, Review or Browser with one workbench button beside the independent terminal drawer.
- Branch from a previous prompt as an editable draft, search loaded project conversations and preview or restore a text file from a connected thread's checkpoints.
- Notify for the active project when it needs approval, finishes or fails while the window is unfocused, and clear active-project attention when the window regains focus without changing thread selection or composer state.
- Attach images, mark a browser capture and review the result before sending. Jump between prompts with the conversation timeline and bookmark turns for this session.
- Show where to start in a new thread and arrive straight in standalone threads on a clean launch. An empty thread now centres its message box under the Nano Collective logo and "What should we work on?", over a still dithered NC mark, with a workspace switcher and "Open a project folder" action. On Nanocoder 1.32.0 or later with no saved projects, launching lands in a standalone thread with **Threads** above **Projects** in the sidebar and project-only tools hidden. While Nanocoder has no provider yet, a "Connect a provider" strip below the message box opens provider setup when the runtime supports it, or points to `/settings providers` in a terminal otherwise. The sidebar shows your profile above Usage and Settings and opens it in Settings, the Projects heading has a button that adds a folder straight from the folder picker, and Runtime settings explain that Nanocoder keeps providers, models and keys, and how to add a provider.
- Set keyboard shortcuts for the command palette, new threads, files, review, browser and terminal in Settings. Use F6 and Shift+F6 to move between visible workspace regions, or Cmd/Ctrl+F6 to return to the workspace from a focused browser page.

- Accept the distinct exit code that newer Nanocoder builds use for a directory trust refusal, so a development build that has it can still pass the trust check.
- Name the chat input and the browser profile form for screen readers. The main message form and the form for adding a browser profile were announced as unnamed groups. They are now "composer" and "new browser profile".
- Keep manual edits made after an agent turn finishes out of "agent changes" in Review. The desktop now keeps a bounded in-memory end-of-turn copy of each touched file so "agent changes" compares Nanocoder's pre-edit snapshot with the end-of-turn copy. When the file changes on disk afterwards, Review notes that and offers "since the turn snapshot" for the live comparison.
- Commit structural replay identities and safe subagent metadata before replacing a thread's readable history.

Keep the old prefix on storage failure, retry only the saved session, and stop treating synthetic historical tool completion as proven success.
- A refused attachment now keeps the capitals in its reason. A file that is not valid UTF-8 is refused with "UTF-8" and "Latin-1" as written, and a file over 1 MiB with "MiB", where all of it used to be lower-cased.
- Bound saved-history replay to its exact session and safe memory limits. Keep sending and controls unavailable until its committed prefix is displayed, retain unqueued drafts, and explain retryable or missing-history failures.
- Keep the memory used by each thread bounded over a long session, and stop looking through every thread in the project for each streamed update.
- The in-app browser now applies the public sites setting to embedded frames. A localhost page can no longer show a public site in an `iframe`, `object` or `embed`, or through a frame that redirects, while public sites are off, and during an agent action a frame must also pass the agent's site rules. The agent is refused a click on an element that is or lands in a frame, where it used to click blind.
- Data a page sends a few seconds after the agent's click or typing, from a timer or a debounced autosave, now asks for approval like data sent during the action.
- Data a page sends through its service worker during an agent action is now held and asked about, like a request the page sends itself. Worker requests used to pass the in-app browser's request filter unchecked.
- The in-app browser now blocks navigation to private and link-local IP addresses and local network names even when “Allow public sites” is on. Local development servers still work on `localhost`, `127.0.0.1` and `[::1]`.
- Show the error for an address that is not valid even after the browser refused an earlier one. The old notice, for example "example.com is a public site", stayed on screen in place of the error, and came back after it was dismissed and another address was entered, still offering to open the address the user had moved on from. An address that is not valid now clears the earlier refusal.
- Stop browser page changes from re-rendering the whole app. Each navigation, title change or agent action in the in-app browser re-rendered the conversation, thread list and every panel. Now only the browser panel and the settings dialog follow the browser's state.
- Open multiple browser tabs with independent history, page titles and site icons.
- Add the main-owned browser view foundation: a sandboxed view with its own persistent storage for each project, no access to desktop APIs, permissions denied, and only localhost pages allowed for now. It has no interface yet.
- Update the bundled HTML parser dependencies to fix excessive CPU use and stack overflows when converting deeply nested pages to Markdown.
- Restore composer editing after closing the command palette or shortcut sheet.
- Cancelling a message while its thread is still being prepared no longer stops the project's Nanocoder process, and the unused session it created is deleted. The process is stopped only if the preparation has not finished 10 seconds after the cancel.
- Stop the project's Nanocoder process when it has not ended a cancelled turn after 10 seconds, show the turn as interrupted with the reason, and let the project start again instead of staying busy.
- Keep Plan selected when opening the model picker before the first message. Selecting the checked mode again now renews an expired choice.

Keep permission choices, agent questions and follow-up drafts compact in both chats. Show one cancel control and keep drafts available while a decision is pending.

Show numeric replies ending in a full stop as text. Wrap tool details, put errors above their inputs and let users copy each snippet. If the request limit stops a turn after a failed local read, offer a link to review the file before attaching it to the next message. Keep turn controls compact. Running titles shimmer across the sidebar and interrupted titles turn amber. Show one Copy button for the whole answer after streaming finishes. It briefly shows a tick without moving the conversation. Code blocks have a separate copy control at the right edge.

Prefer project files over matching files in hidden folders. Markdown previews wrap by default and the Wrap button shows when wrapping is on.

Show live actions with small icons and a moving blue accent. Group consecutive successful reads, searches and commands while keeping their details searchable. Show a numbered plan and fold completed work above the final answer with its duration when available. Pause Side chat scrolling when you scroll up to read earlier messages.

Keep the chat start time and each answer’s completion time beside Copy after reopening a thread. Label older chats with their last activity when the original start is unavailable.

Count archive ages in local calendar days, including across daylight saving changes.

Keep the file preview and unsaved edits beside chat when leaving full screen. Show parent folders in the file header, keep external actions in file details and add a picker when the open tabs no longer fit.
- Open Changes from the right workbench or show and hide it from thread details, without a separate row of tabs above chat. The thread title no longer repeats the mode selected in the message box. Context usage now appears below the message box on the right, and thread menus match project menus in the sidebar.
- Show one compact startup indicator above the message input and reserve recovery actions for when they are needed.
- Stop typing in the composer from re-rendering the whole app. Every keystroke re-rendered the conversation, thread list, sidebar and every panel. Now only the composer follows the draft.
- Tell the user when saved data was set aside. If the database was corrupt or truncated, the desktop moved it aside and started empty without saying anything, so the projects looked like they had vanished. The welcome page now says that the saved projects, threads and settings could not be read and names the folder they were moved to.
- Stop building the dialog data and the command palette results on every render while no dialog or palette is open.
- Type to jump in the model, mode and browser profile dropdowns. Typing the start of an option's name now moves to the next option that starts with it, several letters typed together narrow the match, and a closed dropdown opens on the match without changing the value until you press Enter. In a list too long to show at once, the highlighted option now scrolls into view, with the arrow keys as well.
- Stop "open in editor" from running a file. With the system default editor, a file marked executable, or a script, program or shortcut such as `setup.command`, `.bat`, `.js` or `.lnk`, was run instead of opened. It is now refused with a message that suggests revealing it or choosing an editor in settings.
- A Nanocoder or Node.js inside the opened project is now refused with a message that names the path, says why and says what to do, and the recovery box no longer offers a retry that cannot succeed.
- Preview name, role and avatar changes in Profile settings, then choose Save changes or Discard. Show folder notices below the new thread heading and align the outlined Open a project folder action with the project list.
- A thread that cannot be resumed after a Nanocoder crash no longer takes the project down with it. The process stays ready for other threads, and retry no longer repeats the failed resume.
- Keep the toolbar and preview in place when scrolling long file lists with Git status labels. Keep the selected file in view when the preview opens.
- Stop file tree and review changes from re-rendering the whole app. Listing, expanding or previewing a file, or a refresh of the changes, re-rendered the conversation, thread list and every panel. Now only the files and review panels follow their own state.
- Show Windows names that cannot be opened as unreadable in the file tree. A file or folder called `CON`, `aux.txt` or `name.` (possible only when made outside Windows Explorer) was listed like any other, and opening it failed with "That path is not valid inside a project". The tree now flags it as unreadable, and opening it, or an agent reading it, says "Windows cannot open a file or folder with this name".
- Show bounded subagent progress cards, attributed approvals and whole-turn stop without inventing child controls or successful execution results.
- Add a floating workspace sidebar with compact, hidden and narrow-window layouts, sidebar preferences and a profile menu. Use the sidebar button, Control+Command+B on macOS or Ctrl+B on Windows and Linux to cycle through full, compact, hidden, compact and full. Skip compact mode and adjust transparency in Appearance. Light mode uses frosted blue panels, and the pixel NC mark fits below the draft. Refresh workspace icons, show live plan progress above the composer and open Git changes directly from chat.

Open Browser, Terminal, Files, Diff, GitHub pull requests, Subagents and Side chat from the right panel. Standalone chats can view subagent runs, start side chats and open a folder for project tools. Keep model, mode and attachment menus beside their controls, and explain how to configure a provider when Nanocoder returns no models.
- Review a project's resolved folder and settings in a dedicated trust window before opening it. Cancel is the default, and changed settings require a fresh decision.
- Follow the live transcript without pulling readers away from earlier content, add a jump-to-latest control, and copy original message or fenced-code text.
- Keep a long thread working once it has 10,000 turns or tool calls. Every later tool update used to fail and cancel the turn, and a saved session that long failed to open when the desktop had no ledger for it yet. Later turns and tool calls now run and show as usual without a durable identity, so after a resume their outcome shows as unknown.
- A chat whose catch-up read failed now retries it and resumes the live stream, instead of staying frozen until another event arrives, and it no longer holds an unbounded number of waiting events.
- Show a red cross beside the role choices in setup and profile settings to clear the selected role.
- Place the native window controls inside setup and the workspace. Open at up to 1400 × 916 pixels to fit the available desktop.
- Mark unfinished thread metadata as interrupted after desktop restart, keeping saved identities and titles without reviving old approval requests.
- Keep files attached during a running turn in the next draft after the turn completes or is cancelled, clearing only the attachments sent with each message.
- Say when a message is too long before it is sent. A message over 100,000 characters used to be sent anyway, and the turn then failed with "Invalid request" and marked the thread failed. The composer now shows "message is over 100,000 characters" and keeps Send off until the draft is shorter, and the thread stays ready.
- Commit live turn and tool identities with safe subagent metadata before publishing their events.

Keep known failures and interruptions truthful across structural replay, and refuse partial tool or terminal publication when metadata cannot commit.
- See reported tokens and estimated costs by provider, model and thread over 7 or 30 days with optional, device-only usage history. The loaded thread's reports and context remain available without recording.
- Make the main process more robust. Quitting during a turn now cancels it instead of waiting the full five seconds, and quitting after Nanocoder has exited sends it nothing. Ten minutes of stable running restores automatic crash recovery. A turn that ends withdraws any approval it left open. Agent runs left unfinished by a crash are marked interrupted. A failed rollback no longer hides a corrupt database from recovery. Listing threads no longer discards a pending mode choice.
- Keep runtime discovery working after a recent project folder is moved or deleted.
- Keep failed theme saves in the active notification layer when the palette or shortcut sheet is reopened.
- Keep the thread title readable in a narrow window. At the smallest window width the header actions left the title about 26px, so the title disappeared and the "more" button was drawn over the status badge. Below 780px the actions now move to their own row under the title, and wider windows look the same as before.
- Refuse case-aliased project runtimes, recover cleanly from failed session resumes, and cancel hidden approvals when the app renderer detaches.
- Add project-wide model controls, acknowledged thread modes, cancel-default native yolo confirmation and a multiline composer without preparing a session before the first message.
- Serialise thread preparation with control hooks and safely resume a session when its ready offers or acknowledged live mode are unavailable.
- Keep the command palette from opening over a question from Nanocoder, and send Cmd/Ctrl+K typed in the terminal to the shell. Opening or closing the side panel while the app is still starting is no longer undone by the saved panel state, and panel changes are still saved when that state cannot be read.
- Keep a saved sidebar, side panel or terminal size between the smallest and largest size you can drag them to. A saved size that was too small, for example 1, shrank the sidebar to about 17px, and the resize handle reported the unclamped value. The sizes are now limited on both ends when they are applied.
- Name the default body font after the font each platform renders, so Settings shows platform default · Inter on Linux and Windows instead of SF Pro.
- Show a files icon beside the other header buttons, offer only the other theme in the command palette, shorten the model placeholder in the composer, explain the browser settings on hover, and say how to start a stopped terminal.
- Announce turn states and bounded finished responses politely without reading each streamed token, moving focus or duplicating modal approval speech.
- Preserve generated thread titles accepted during prompt preparation, recovery and turn completion without replacing newer metadata.
- Keep the earlier pending thread mode usable when yolo confirmation is cancelled.
- Report a project whose folder was replaced by a file as changed instead of available. The sidebar and project list showed such a project as normal, while opening it, browsing its files and sending a prompt all failed with unrelated messages. It now shows the same "folder changed" state as other changed project roots.
- Keep the projects dialog inside the window when the list of recent projects is long. The list scrolls between the title and `add project folder…`, which stays visible and clickable. Other dialogs also stay inside the window and scroll when they are taller than it, including the running thread notice with a long thread title.
- Allow Nanocoder 1.31.x development builds through an explicit CLI override only
after an isolated ACP trust check. Published 1.31.0 remains unsupported, and normal
project trust consent is unchanged. Raise the minimum to 1.32.0 when released.
- Add the Nanocoder Desktop application icon to packaged builds and visible development windows.
- Show the latest search in one expandable row with call and failure counts. Keep the full lookup history available and show when an approved call returned output. Remove the duplicate running badge and partial tool totals during delegation. Show a single whole-turn stop action on the active subagent.
- Quieter interface: one keyboard-only focus ring with no second ring inside the composer, plain-word header actions with a hover and open state, a flat project switcher, a selected thread shown by its fill alone, solid borders on disabled controls, and a rounded send pill. Larger type and controls throughout, a resizable sidebar, side panel and terminal, custom dropdowns for model, mode and browser profile, and line icons in place of text glyphs. Panels close with a cross, the browser opens narrower, threads show a status dot, the composer drops its helper text, and the terminal opens taller. The browser view now follows its region when content above it changes size.
- Warn when leaving with an unfinished turn would discard unsent drafts or queued or held follow-ups.
- Align the Review toolbar, group Git actions and wrap long lines by default in the read-only diff. Turn Wrap off to scroll horizontally while line numbers stay in view.
- Redact more secrets from Nanocoder's captured diagnostics. `Cookie` and `Set-Cookie` values, `key=` query values, headers that end in `-key` (such as `Ocp-Apim-Subscription-Key`) `privateKey` values and the lines of a private key (including a PGP private key block) between its header and footer used to stay readable in the diagnostics view. They now show as `[redacted]`. Names such as `primary_key` and `sort-key` are left alone, and a stray mention of a key header no longer blanks the lines after it.
- Redact the home directory from Nanocoder's captured diagnostics however a Windows path is spelled. Paths printed with doubled backslashes, with forward slashes, inside JSON or as `file:///` addresses used to keep the user name, and the same gap hid the startup record (process ID and project folder) from the diagnostics view. Each of those spellings now becomes `~`, including `file:///` addresses whose account name is percent-encoded (`#`, `?`, `%`, spaces, non-ASCII characters and an encoded drive colon). Redaction also no longer throws for an unusual account name.
- Redact secrets and remove control, zero-width and bidi characters from thread titles. The automatic title is the start of the first prompt and is stored and listed, so a pasted token was kept in plain text. A title that Nanocoder sends, or that comes with an imported session, gets the same cleaning. The automatic title is also now cut on a character boundary, so an emoji at the end is no longer split into a replacement character.
- Refresh project model controls when the current ready Nanocoder session reports a valid config change, without another controls read. Ignore malformed, empty, replayed, replaced and disposed notifications, and retain pending modes and config uncertainty.
- Add the release flow. Merging the version pull request now builds installers for macOS (arm64 and x64), Windows and Linux, checks each with the packaged smoke test, and publishes them with their SHA-256 checksums as a GitHub prerelease. The release notes say the build is pre-v0.1 and unsigned.
- Protect file saves, profiles, backups and drafts during interruptions. Keep project, model, browser, terminal, Git and retention state in sync. Recover from connection, window and dictation failures. Show streamed text as it arrives and keep the Latest button clear of the conversation.
- Remember each project's built-in workbench tabs and active tab in memory during the app run when switching projects, without carrying file tabs, side chats, terminal output or browser state across projects.
- Keep the files and review panels working when you switch back to a project. While the project was reopening, the panels could ask for its files during the moment it was marked untrusted, show "Trust and open the project before browsing its files", and never ask again. The panels now wait until the project has finished opening.
- Show when the previous turn was interrupted after reopening a saved chat, even when the connection is ready for a new message.
- Keep known tool outcomes when a thread with several turns that made no tool calls is reopened, instead of showing every tool as unknown.
- Reopen the saved project at start-up, so the terminal and the browser work for it after a relaunch instead of refusing it.
- Remove cancelled approval payloads from retained memory snapshots when the renderer detaches, so reopening cannot revive hidden permission cards.
- Allow explicit Retry after an inconclusive development-build trust preflight
without accepting an unverified runtime. Keep definitive rejections cached,
fence stale results across projects and preserve native project trust consent.
- Offer **Go to draft** after adding a comment in expanded Review. The diff stays open until you choose to reveal and focus the draft.
- Runtime settings show `development build` during development, `packaged build` for an unversioned package, and the exact version for releases. Runtime refusals identify the Nanocoder CLI or Node.js executable that cannot be used from inside the project folder.
- When Nanocoder cannot be found, the welcome page, the project rail, the projects dialog and the command palette offer one setup step instead of a dead end. A development build says `set up Nanocoder` and explains how to install it or point the app at a copy; a packaged build says `repair bundled runtime`. Declining Nanocoder's trust prompt now shows the folder as not trusted, with `review trust again` and `choose another folder`, instead of a failure alert.
- Refuse project-local runtimes in two-dot-prefixed folders and renderer files that escape through symlinks.
- Offer saved Nanocoder sessions for explicit import in their exact project root. Import desktop metadata only, preserve existing thread ownership and archive state, and resume history only when the user opens the imported thread.

Keep focus in the composer if the user moves there during import. Keyboard-only focus return stays within the project that began the import.
- Show the active project scope in command palette thread search, match title words in any order, and offer an All projects search across local thread titles from the empty state and scope bar.
- Keep reported usage and outcomes within their own turn, including turns with no agent answer.
- Show compact, typed file tiles in sent chat messages without changing which files can be attached.
- Centre the loading indicator when switching chats, omit the saved history placeholder and give Files and Review the same full-screen controls as other panels. Keep Git actions and file rows compact on wide screens.

Combine file and picture attachments under one plus button in both chats.

Show colour-coded file types and folder icons in the project tree and review. Keep the Files scrollbar at the panel edge and leave room around compact project notices. Hide the shortcut hint and rely on automatic updates while file watching is active.
- Keep the header usable in a narrow window. The window can no longer be made narrower than 640 pixels, because below about 560 pixels the header actions, such as the command palette, left the window. A project name too long for the header is now cut with an ellipsis instead of overlapping the controls beside it.
- Keep Settings dropdowns open when the settings page scrolls.
- Settings keeps your place. Closing capabilities or diagnostics opened from the runtime section goes back to that section with focus on the button that opened it. An unsaved default browser address stays while you switch sections and is marked `unsaved changes` until you save it. `reset shortcuts to defaults` is unavailable while the shortcuts already match the defaults, and a reset that changes them offers `undo` for five seconds.
- Use the workspace header and collapsible sidebar in Settings. Resizing the sidebar keeps its width in both views. The expanded sidebar stays at least 260 pixels wide.
- The font and review filter choices use the shared dropdown, an approval card no longer draws a second focus ring, and a panel resize handle no longer stays lit after a drag that ends over the browser view. Every wait now shows a small spinner: file and diff reads, the file tree, file search, Git status, saved sessions, settings, the browser, the terminal, opening a project, undo, and a thread restoring its saved history.
- Serialise thread mutations with mode, config and prompt preparation while keeping offline metadata actions available.

Keep permission answers and cancellation with their active turn, and prevent late history confirmations or ACP acknowledgements from mutating a replaced scope.
- Keep the message field, Send button and transcript visible when opening the terminal in a short window.
- Explain in Side chat that you can send your draft when the other turn in the project ends.
- Browse project folders in the sidebar without leaving the current conversation. Keep the project ready notice out of the message history.
- Right-click a sidebar thread or use its three dots to organise and manage it without switching chats. The message box now shows the project's chosen icon instead of a folder and no longer repeats the keyboard shortcuts.
- Restore split view when hiding the sidebar leaves enough room for both chat and the workbench (420 px + 440 px), and keep the sidebar toggle visible in the header without hovering the edge.
- Stage or unstage selected lines in a Git diff while keeping other edits in the same file out of the commit.
- Show a spinner while Nanocoder starts or stops.
Click the active project name or folder to toggle its sessions. Hover anywhere in the open sidebar to reveal the collapse button.
- Show streamed reasoning, tool details, reported usage and custom command suggestions with safe Markdown and ordered rendering batches.
- Stop a streaming reply from re-rendering the whole app. Every streamed update re-rendered the sidebar, thread list, header and every panel along with the conversation. Now only the conversation and the parts that read it follow the reply.
- Add bounded metadata-only thread identities and atomic replay staging as a foundation for durable resume.

Refuse malformed Nanocoder session identities before saving, importing or accepting replay, without changing valid Unicode IDs.
- Stop the review from running commands configured inside a submodule. Git status and diff no longer look inside a submodule's work tree, where filter drivers and text conversion commands from the submodule's own config were not switched off. A submodule now shows in the review only when it moves to another commit.
- Stop a repository's Git filter drivers from running when the desktop reads status and diffs. Git runs a driver's clean command to compare a file with the index, so `status` and `diff` now switch off every `clean`, `smudge` and `process` command that the repository or your Git configuration defines. Files kept in a filter such as Git LFS can show as changed in the review panel. A repository that defines a filter driver with an `=` in its name is refused, because Git cannot switch that driver off.
- Show ANSI colours and the cursor in the project terminal. They were dropped because the strict style policy blocked the styles the terminal library injects.
- Keep appending terminal output once it passes the scrollback cap instead of repainting the whole buffer on every chunk, so long build or server logs no longer pin the CPU or throw a reader scrolled back to the end.
- Stop terminal output from re-rendering the whole app. A running process such as a dev server re-rendered the conversation and thread list on every chunk of output, even with the terminal closed. Now only the terminal panel updates with its output.
- Add five-second Undo for archiving, renaming, or removing a thread from the desktop.
- Keep long thread titles inside the project rail without hiding their state glyph or selected rule during keyboard navigation.
- Trust a new folder with what Nanocoder itself reports. With Nanocoder 1.32.0 or later, the trust prompt shows Nanocoder's own summary of what the folder will run, and trusting saves exactly the version of the folder you were shown. If the folder changes while the prompt is open, it is not trusted and you are asked again. Saving trust no longer starts Nanocoder in the folder, so nothing the project defines runs before you say yes. Older builds keep the previous trust launch.
- Distinguish missing saved history from retryable resume failures. Keep missing threads view-only with a clear notice and desktop recovery actions. Retry the same saved thread explicitly without sending its draft or creating a replacement session.
- Follow a running turn as Nanocoder reports reasoning, commands, tools and replies. The conversation shows elapsed time, reported plan progress and context usage when available, and pauses its animation while waiting for an answer.
- Keep the changed-file list and selected review diff visible together. Open a sole change automatically, preserve valid selections and per-file comment drafts, and virtualise the capped 5,000-row diff model with stable keyboard, comment and screen-reader coordinates.
- Use the folder icon for recent projects on the welcome screen and align the empty thread message with the archived label in the sidebar.
- Use the full window height for chat and a tabbed workspace. Open files, side chats, changes, a page or the terminal from New tab. Size the terminal before its shell starts. Simplify browser options, soften pointer focus and smooth panel transitions.

Right-click a file or folder to copy its path or name. Wrap long lines and save edits from the editor toolbar. Remove the routine search result limit reminder.

Start the workspace on an empty tab, group new side chats under their original conversation and keep the message input visible while a saved chat reconnects.

Restore true-colour terminal text and backgrounds in both themes.

Keep folders in a stable order, pin favourites and remove folders from the sidebar without deleting chats or files. Right-click chats for actions. Restore sending and history controls after a reload and list chats after the first prompt. Shorten the workspace header and square off the browser viewport.

Choose a model before sending in main and side chats. Find archived threads in the project menu.

Smooth streaming replies, expand selected diffs and wrap New tab shortcuts in narrow panels. Separate nested chat highlights.
- Refine borders, dividers and corners across the workspace and setup. Keep the background pattern clear of controls and outline selected options in both themes.
- Group threads and project actions in the sidebar, start drafts inline, and choose body and code fonts in Settings. Permission requests now share a decision sheet above the draft. Files search opens in the workbench, Git diffs expand beneath each file, and the terminal fits beside the browser preview.
- Use consistent controls in settings and tasks, improve tab navigation and keep side chat compact in expanded panels. Side chats now support images, annotations and project file attachments.
