# Manual testing and smoke testing checklist

Hand checks for Nanocoder Desktop before a release candidate or a final testing pass. Every item starts unchecked. Tick it only after you have done it in the running app and seen the stated result. Requirement IDs in brackets point to `planning/`.

- Status: Draft
- Scope: pre-v0.1, unsigned builds
- Record for each run: date, platform and OS version, app version, Nanocoder version, build type (dev, `package:dir`, installer), tester

## How to use this file

- Run section 1 first (set-up) and section 2 (smoke test). If a smoke item fails, stop and fix before the deeper sections.
- Use two projects for most checks: one Git repository and one plain folder with no Git. Keep a third small project that has never been opened.
- Run the sections marked "both themes" once in dark (default) and once in light. Run layout checks at about 1240, 1020 and 840 px window widths.
- Where a check needs a real model, use a real provider. Where it only needs a scripted reply, `pnpm qa:launch` (fake Nanocoder) is enough.
- Note any failure with the item number, what you saw, and the platform.

---

## 1. Set-up and environment

### 1.1 Prerequisites

- [ ] Node 22 or later is installed (`node -v`).
- [ ] pnpm 11 is installed (`pnpm -v`).
- [ ] Git is installed and `git --version` works.
- [ ] A Nanocoder `dist/cli.js` is available (for `pnpm test:acp` and `NANOCODER_CLI`).
- [ ] `pnpm install` finishes with no errors and no lockfile change (`git status` is clean afterwards).
- [ ] A provider (API key or local model) is configured in Nanocoder for the real-model checks.

### 1.2 Test fixtures to prepare

- [ ] A Git repository with: a staged file, an unstaged edit, an untracked file, a renamed file, a deleted file, a binary file change and a file with spaces in its name.
- [ ] A plain folder with no `.git`.
- [ ] A folder with a symlink pointing outside the project root.
- [ ] A folder with more than 2,000 entries in one directory.
- [ ] A text file just under 1 MiB, one just over 1 MiB, one just over 256 KiB, and one binary file (NUL byte in the first 8 KiB).
- [ ] Files in these encodings: UTF-8, UTF-8 with BOM, UTF-16, Latin-1, plus one with CRLF line endings.
- [ ] A file name with unusual characters (spaces, Unicode, very long name).
- [ ] A small local web app or `python3 -m http.server` that serves a page on `localhost`.
- [ ] A local test page with a form (text field, password field, submit button, file input, download link).

### 1.3 Automated gates (run once, confirm green)

- [ ] `pnpm test:all` passes (format, types, lint, unit tests, Knip, audit).
- [ ] `pnpm test:ava` passes and coverage is at or above 80% of lines.
- [ ] `pnpm test:e2e` passes (or the known platform skips only).
- [ ] `pnpm test:acp` passes with `NANOCODER_CLI` set.
- [ ] `pnpm notices:check` passes.
- [ ] `pnpm check:bundle-age` reports nothing unexpected.
- [ ] `pnpm tokens:generate` leaves no diff in the generated CSS.

---

## 2. Smoke test (about 15 minutes)

The shortest path that proves the app is alive. Run on every build.

### 2.1 Launch

- [ ] The app starts with `pnpm dev` (or the packaged app) and a window appears within 3 seconds (`PERF-01`).
- [ ] No error dialog, blank window or crash on first run.
- [ ] A fresh profile opens on the first-run steps (welcome, preferences, profile). Skip on any step, or enter workspace on the last, opens the workspace, and the steps do not show again.
- [ ] A profile that already has a project, a saved setting or a filled-in local profile opens straight on the workspace.
- [ ] After a corrupt store is set aside, the app opens on the workspace with the recovery notice, not on the first-run steps.
- [ ] With reduced motion on, the first-run background holds still.
- [ ] A default mode chosen in the first-run preferences is the mode of the first thread in a project added afterwards.
- [ ] A name typed on the profile step and then skipped is not saved and does not appear in settings.
- [ ] The window title, menu and Dock/taskbar entry show the correct app name.
- [ ] The title bar shows an ACP status badge and the pre-v0.1 wording.
- [ ] No console errors in the renderer on start-up (check with DevTools in dev builds only).

### 2.2 Open a project

- [ ] "Add project" opens the native folder picker.
- [ ] Cancelling the picker changes nothing and shows no error.
- [ ] Choosing the Git repository adds it to the project list.
- [ ] A never-trusted folder shows the native trust confirmation before anything runs (`DEC-30`).
- [ ] After confirming trust, the ACP badge reaches ready.

### 2.3 One chat turn

- [ ] "New thread" creates a thread in the rail.
- [ ] Typing a message and pressing send streams a reply in order.
- [ ] The turn ends and the thread returns to Ready.
- [ ] The reply renders Markdown correctly (headings, lists, code block).

### 2.4 One approval

- [ ] Ask the agent to edit a file. An approval card appears in the composer shelf.
- [ ] Allow once applies the edit; the file on disk changes.
- [ ] A second edit request with Reject once leaves the file unchanged.

### 2.5 Files, review, terminal, browser

- [ ] The Files panel lists the project tree.
- [ ] Opening a text file shows a highlighted preview.
- [ ] The Review panel lists the edited file with the real Git diff.
- [ ] The terminal starts a shell in the project root and `pwd` prints the root.
- [ ] The browser tab loads a `localhost` page.

### 2.6 Quit and relaunch

- [ ] Quitting the app leaves no `nanocoder`, shell or helper process running (`ps aux | grep -i nanocoder`).
- [ ] Relaunching shows the project and the thread in the rail.
- [ ] Opening the thread restores its history and a follow-up message works.

---

## 3. Window, shell and layout

### 3.1 Layout (both themes)

- [ ] In Automatic with no saved resize, the sidebar panel is 306 px at 1280 px and 248 px at 1240 px.
- [ ] At 1020 px and 840 px, the 62 px compact rail shows projects, Search and Settings, with no filter or archive shortcut.
- [ ] Below 768 px, Escape closes the temporary drawer and returns focus to Show sidebar.
- [ ] Above 840 px an open workbench (files, review, browser) sits beside the chat.
- [ ] At 840 px and below the workbench takes the chat canvas and a back-to-chat action appears.
- [ ] At exactly 839 px and 841 px the switch happens at the right point.
- [ ] The composer stays pinned at the bottom; the transcript scrolls independently.
- [ ] No horizontal page scroll at any width.
- [ ] Project navigation stays reachable at every width.
- [ ] Resizing the window while streaming does not break the layout.

### 3.2 Project switcher and rail

- [ ] Project options → Manage projects lists recent projects, add and locate actions. Each compact icon opens its project's chats.
- [ ] Two projects with the same folder name are distinguishable (canonical root shown or searchable).
- [ ] Switch between Projects and Threads, including Working. Neither switching views nor filtering changes the open chat.
- [ ] Check blue running, green completed, yellow approval and red failure dots on chats only. Verify the accessible state and the separate selection highlight.
- [ ] Settings → Sessions searches archived chats and restores one to its original project.
- [ ] Check project settings from the context menu, choose a sprite, letters or a symbol, then save, undo and reload. Other folders keep their icons.
- [ ] Clicking a background chat opens its project without answering its approval (`CHAT-22`). Folding the group hides its chat rows and dots.

### 3.3 Themes

- [ ] Dark is the default on a fresh profile.
- [ ] The theme button switches dark and light, and the choice survives a restart.
- [ ] Palette actions "dark theme" and "light theme" work.
- [ ] Text is readable and focus rings are visible in both themes.
- [ ] Terminal ANSI colours and the cursor render in both themes.
- [ ] Hover and selected colours look correct in both themes.
- [ ] With the OS set to reduced motion, transitions and toasts do not animate.

### 3.4 Command palette and shortcuts

- [ ] `Cmd+K` (macOS) or `Ctrl+K` (other) opens the palette.
- [ ] Typing filters actions; exact labels rank first.
- [ ] Unavailable actions stay visible with a reason and cannot run.
- [ ] Arrow keys move through all rows, including unavailable ones; Enter runs the selected available action.
- [ ] Long project lists scroll the selection into view while the search input stays fixed.
- [ ] Escape closes the palette from the empty search too; the close button and backdrop also close it.
- [ ] Focus returns to the control that opened it (or the palette button if that was removed).
- [ ] `?` outside a text field opens the shortcut sheet; typing `?` in the composer does not.
- [ ] Shortcut labels are correct for the platform (key names off macOS).
- [ ] IME composition (for example Japanese input) does not close the overlay or run commands.
- [ ] Palette commands: add project, open recent, locate moved project, technical session folder, themes, shortcut sheet.
- [ ] While a project request is pending, project commands are disabled.

### 3.5 Notifications (toasts)

- [ ] A toast never takes focus.
- [ ] Toasts show one at a time, about 2.4 s each.
- [ ] A theme-save failure announces through the same toast region without moving focus.

---

## 4. Projects and trust

- [ ] Adding a folder stores its canonical (real) path; adding it through a symlink does not create a duplicate.
- [ ] Re-adding an existing project selects it instead of duplicating.
- [ ] Recent projects persist across restarts and order by last use.
- [ ] An untrusted folder shows only its tree name and a bounded read-only summary until trusted (`SEC-17`).
- [ ] The trust dialog is native, names the folder, and cancel is the default.
- [ ] Declining trust leaves the folder untrusted and starts no Nanocoder session.
- [ ] Accepting trust runs the short trust launch; later launches do not pass any trust flag (`DEC-30`).
- [ ] A folder trusted outside the desktop is detected and the app does not re-ask unnecessarily.
- [ ] Moving or renaming a project folder on disk shows a locate-first state; "Locate" lets you pick the new folder and metadata follows.
- [ ] Deleting a project folder on disk shows a clear missing-folder state, not a crash.
- [ ] Replacing a folder with a different one at the same path is detected (open is refused until located).
- [ ] Revoking trust (via Nanocoder) makes the next open ask again.
- [ ] A project path containing spaces, Unicode or a trailing dot works.
- [ ] Removing a project from the desktop asks for native confirmation (cancel default) and leaves the folder and Nanocoder history on disk.
- [ ] Opening two projects at once keeps their threads, approvals and terminals separate.

---

## 5. Nanocoder process and ACP

### 5.1 Finding and launching Nanocoder

- [ ] In a packaged build, the bundled Node and Nanocoder are used and nothing is found through `PATH` (`REL-02`).
- [ ] `NANOCODER_DESKTOP_CLI` and `NANOCODER_DESKTOP_NODE` (absolute paths) override the bundled ones.
- [ ] A relative path in either variable is refused with a clear message.
- [ ] A runtime inside the project's own `node_modules` is refused (`SEC-05`).
- [ ] A Nanocoder older than the minimum version shows a visible refusal with the version (`ACP-04`).
- [ ] A newer, untested Nanocoder shows a warning but works.
- [ ] A non-Nanocoder binary or a script that prints non-ACP text on stdout ends the connection with an error rather than hanging.

### 5.2 Status badge

- [ ] The badge shows ready only when the selected project's process is ready.
- [ ] Killing the Nanocoder child (`kill <pid>`) changes the badge to exited with the real exit code when present.
- [ ] A signal-only exit shows no invented code.
- [ ] A failed provider turn (bad API key) shows a failed turn but the process badge stays ready.
- [ ] After reconnecting, the badge returns to ready.
- [ ] Switching projects shows each project's own state.

### 5.3 Capability gates

- [ ] Features not advertised by Nanocoder (for example agent changes, per-session model) show a disabled reason, not a silent hole.
- [ ] Gates differ correctly between Nanocoder 1.31.x and 1.32.0.

### 5.4 Recovery

- [ ] A crashed child offers a retry; retry restores the session and history.
- [ ] Repeated crashes stop after the crash-loop limit and show a clear final state.
- [ ] An idle project's process closes after the idle period and reopens on the next prompt.
- [ ] Recovery tools show captured diagnostics for review; nothing is exported until you choose a destination.
- [ ] The exported diagnostics file matches exactly what was reviewed and contains no provider keys or prompts (`SEC-08`).
- [ ] Diagnostics expire after their window and cannot be exported afterwards.
- [ ] Nanocoder's stderr shows in the UI only for its own `[nanocoder]` message.

---

## 6. Chat and sessions

### 6.1 Threads and states

- [ ] New thread starts in New, then Ready once the session is open.
- [ ] While a turn runs the thread shows Running.
- [ ] A pending approval shows WaitingApproval.
- [ ] A stopped turn shows Interrupted with the stop reason.
- [ ] A failed turn shows Failed with a retry that stays in the same thread.
- [ ] A thread whose saved history cannot be loaded shows ViewOnly with its recovery notice and no composer (`CHAT-09`).
- [ ] The composer is hidden, disabled or editable according to state; drafts survive switching threads in memory.
- [ ] Draft text is not persisted to disk after quitting (`DATA-04`).

### 6.2 Sending and streaming

- [ ] Multiline input works (Shift+Enter or the documented key); Enter sends.
- [ ] An empty message cannot be sent.
- [ ] Streaming text appears in order with no flicker or duplicated chunks.
- [ ] During a 100 updates per second stream, typing and scrolling stay responsive (`PERF-04`).
- [ ] Auto-scroll follows new text unless you scroll up; scrolling up stops the follow.
- [ ] Very long replies and very long single lines do not freeze the UI.
- [ ] Markdown renders inertly: links, images and raw HTML in agent text cannot load remote content or run script.
- [ ] Code blocks have a copy control that works.
- [ ] Tool calls show their name, status and result in the stream.
- [ ] Usage (tokens or cost) shows when Nanocoder reports it.
- [ ] Opening the sidebar profile leaves history off until enabled in Usage. With history enabled, check today's chat and turn counts, reported tokens by hour, partial reporting, the previous six days and the edit pencil in both themes.
- [ ] Slash commands advertised by Nanocoder appear as suggestions when typing `/`; selecting one fills the draft.
- [ ] `ask_user` questions show selectable options and the chosen answer is sent back.

### 6.3 Stop, cancel and busy

- [ ] Stop cancels a streaming turn and returns the thread to Interrupted or Ready.
- [ ] Stop during a pending approval cancels the turn and withdraws the card.
- [ ] While A runs, start B and a side chat in the same project. Both can finish while A continues. Cancel one without stopping a sibling. Only a simultaneous prompt on that same thread is refused with BUSY.
- [ ] Two different projects can run turns at the same time.
- [ ] Stop reasons (cancelled, max tokens, refusal) show distinct wording.

### 6.4 Modes

- [ ] A new thread starts in the project default mode (normal, or the default mode chosen in the first-run preferences before the project was added) via `session/set_mode` before its first prompt (`DEC-31`).
- [ ] The mode list matches the modes Nanocoder offers (`availableModes`).
- [ ] Switching mode takes effect on the next turn and the UI shows the live mode.
- [ ] Choosing yolo shows the native confirmation with cancel as the default; cancelling keeps the old mode.
- [ ] yolo is never restored after a restart; the thread comes back in the default mode.
- [ ] Setting yolo as a project default is refused or confirmed as the rules say.
- [ ] A mode change that Nanocoder does not acknowledge is refused, not shown as applied.

### 6.5 Model controls

- [ ] The model picker lists only models Nanocoder offered.
- [ ] Changing the model applies to the thread (per-session where `perSessionModel` is advertised) and is reflected in the header.
- [ ] Model and mode controls are disabled while a turn is running.
- [ ] Without `perSessionModel`, a model change is shared across sessions and the UI says so.
- [ ] A config change that cannot be undone in the same process shows the uncertainty reason.

### 6.6 Approvals

- [ ] An approval card shows the tool, its target and every option Nanocoder offered.
- [ ] Only offered options can be chosen; the answer is sent as request id plus option id.
- [ ] Focus moves to the card when it appears and returns to the previous control when answered.
- [ ] Keyboard shortcuts for approval options are request-scoped and listed in the shortcut sheet.
- [ ] Several queued approvals are answered in order and focus returns once.
- [ ] Reloading the window with a pending approval cancels it; the next turn still works.
- [ ] Closing the last window (macOS) with a pending approval cancels it; reopening works.
- [ ] A failed answer shows an error and leaves the card usable.
- [ ] No approval is ever given automatically (except by an explicit yolo or auto-accept mode).

### 6.7 Titles, rename, archive, delete

- [ ] A new thread gets a generated title after the first exchange.
- [ ] Renaming a thread wins over any later generated title (`CHAT-12`).
- [ ] Rename uses the in-app dialog; empty and over-long titles are handled.
- [ ] Archiving moves the thread to the archive and unarchiving restores it.
- [ ] "Remove from desktop" asks for native confirmation, cancel default, Escape cancels, and keeps Nanocoder's history.
- [ ] "Delete history" asks for a separate native confirmation, cancel default, and really deletes the saved session.
- [ ] Actions are refused (with a reason) on a thread that is running.

### 6.8 Resume, replay and import

- [ ] Quitting and relaunching restores the thread list from desktop metadata.
- [ ] Opening an old thread resumes the same Nanocoder session; a follow-up shows the model remembers earlier context (the code word test).
- [ ] Replay of a 200-message thread is usable within 2 seconds after it ends (`PERF-03`).
- [ ] Replayed history matches what was shown before quitting (order, tool calls, approvals).
- [ ] Saved sessions made by Nanocoder in the terminal for the exact same root are offered for import; sessions for other roots are not.
- [ ] Importing never auto-selects the thread, sends a prompt or changes a draft.
- [ ] A session that fails to resume shows the recovery notice with a retry that keeps the same thread.
- [ ] Resume of an unknown session fails cleanly.

### 6.9 Background turns (`CHAT-22`)

- [ ] Start a long turn in project A, switch to project B: A appears in the "in the background" section as running.
- [ ] When A needs approval, the section marks it and (if the window is not focused) an OS notification appears with generic text only.
- [ ] When A finishes or fails, the marker and a toast update.
- [ ] Quitting or closing a window with an unfinished turn asks first; cancel keeps the app open.
- [ ] Notifications contain no message, file or tool content.

### 6.10 Retention (`CHAT-23`, `DEC-45`)

- [ ] Nanocoder's reported retention limits show in the UI.
- [ ] A thread near the retention limit shows a warning in any open project.
- [ ] Pinning a thread removes the warning and marks it in the list.
- [ ] A thread already deleted by Nanocoder shows the view-only wording.

### 6.11 Attachments and context

- [ ] "Insert file into composer" adds a resource that rides with the next message only and is then forgotten.
- [ ] A linked attachment and an embedded attachment both reach the agent (check in the reply).
- [ ] A file outside the project root cannot be attached.
- [ ] Attachments are not written to disk by the desktop.

---

## 7. Subagents

- [ ] A delegated task shows a flat run card with reported progress.
- [ ] Progress shown is only what Nanocoder reports; no invented steps.
- [ ] An approval from a subagent shows its source hint but is still answered through the normal card.
- [ ] Stop on the card cancels the whole turn (not just the subagent) and the card says so.
- [ ] Card focus and keyboard use work.
- [ ] Replaying a thread with subagent runs shows the same cards.
- [ ] Without subagent support the UI falls back truthfully.

---

## 8. File browser

### 8.1 Tree

- [ ] The tree loads one folder at a time (lazy).
- [ ] Expanding a folder with more than 2,000 entries shows the first 2,000 and a clear limit message (`LIMIT`).
- [ ] `.git` is hidden.
- [ ] Git-ignored files are marked as ignored.
- [ ] A symlink pointing outside the root is marked and is not followed or previewable.
- [ ] A symlink inside the root works as expected.
- [ ] Names with spaces, Unicode, bidirectional-override characters and very long names display safely.
- [ ] Windows reserved names and case-only differences do not break the tree (on those platforms).
- [ ] Manual refresh reloads the visible folders.
- [ ] Creating, editing or deleting a file in another app updates the tree within about 300 ms of the debounce.
- [ ] A burst of changes (for example `git checkout`) falls back to a limited refresh without freezing.

### 8.2 Keyboard model

- [ ] Arrow keys move, Right expands, Left collapses, Enter opens, Home and End jump.
- [ ] Type-ahead moves to matching names.
- [ ] Focus is visible and the tree has a name and role for assistive tech.
- [ ] Tab leaves the tree (no trap).

### 8.3 Preview

- [ ] A text file under 1 MiB previews within 500 ms (`PERF-06`).
- [ ] A text file over 1 MiB shows metadata and "open in editor" instead of content.
- [ ] A file over 256 KiB shows without syntax highlighting.
- [ ] A binary file shows a binary notice (NUL in the first 8 KiB).
- [ ] Encoding labels are correct for UTF-8, BOM, UTF-16 and Latin-1, and the file on disk is never rewritten.
- [ ] CRLF files display correctly.
- [ ] Syntax highlighting looks right for several languages in both themes.
- [ ] CodeMirror loads lazily (first preview slightly slower, later ones instant).
- [ ] Editing in the preview is not possible (read-only) or follows the documented behaviour.

### 8.4 Handoff

- [ ] "Open in editor" opens the file in the configured editor, at the right absolute path.
- [ ] "Reveal in file manager" reveals the file or folder.
- [ ] A path outside the project (tampered) is refused.
- [ ] "Add to composer" inserts the file as a resource.

### 8.5 Safety

- [ ] A symlink escape (link to `/etc/passwd` or a sibling folder) cannot be previewed or listed (`SEC-03`).
- [ ] A file swapped for a symlink between list and preview is refused (post-open identity check).
- [ ] The agent's `fs/read_text_file` requests outside the root are refused; inside the root they are answered within limits (`ACP-11`).

---

## 9. Git review

### 9.1 Detection

- [ ] A Git project shows the review panel and which `git` binary is used (`GIT-01`).
- [ ] A non-Git project shows review disabled with a reason; the file browser still works (`GIT-13`).
- [ ] With no usable `git` (rename it on PATH) the panel explains clearly; on macOS a stub `git` is detected.

### 9.2 Status and diffs

- [ ] Status lists staged, unstaged, untracked, renamed, added and deleted entries, one row per path.
- [ ] Renamed rows show the old path.
- [ ] Staged and unstaged filters work (`GIT-03`).
- [ ] A text diff renders as a unified diff with line numbers within the 1 MiB limit.
- [ ] A diff over 1 MiB shows `LIMIT` with "Open in editor".
- [ ] Binary, rename, add and delete states show without a text diff.
- [ ] Files with spaces and newlines in names appear correctly.
- [ ] A submodule, an in-progress merge and a detached HEAD do not break the panel.
- [ ] A repository with more than 5,000 changes shows "N more not shown".
- [ ] A very large repository returns status or `LIMIT` within 5 seconds (`PERF-07`).
- [ ] Line-ending-only changes are displayed honestly.
- [ ] Diff output contains no ANSI escape sequences even if Git config forces colour.

### 9.3 Refresh

- [ ] The review refreshes on file changes, when a turn completes, and on manual refresh (`GIT-06`).
- [ ] An index lock held by another Git process shows a retryable error.

### 9.4 Turn labelling

- [ ] After the agent edits files, those files carry a "touched this turn" label (`GIT-05`).
- [ ] A change you make yourself outside the agent appears without the label (`SP-08`).
- [ ] With Nanocoder `autoCommit` on, the review shows the commits made during the turn (HEAD before and after, `GIT-12`).
- [ ] Labels reset on the next turn.

### 9.5 Agent changes view

- [ ] With Nanocoder 1.32.0 the review opens a touched file on "agent changes" and offers "every change" beside it (`GIT-09`).
- [ ] A file the agent created shows every line as added.
- [ ] A file you also edited separates your edit from the agent's.
- [ ] A file with no net change says so.
- [ ] While a turn is running, or with an older Nanocoder, the view falls back to the full diff with a stated reason (`GIT-10`).
- [ ] Binary and oversized files fall back with a reason.
- [ ] No snapshot is ever created or modified by the desktop (check `.nanocoder/timeline` is untouched by viewing).

### 9.6 Review comments

- [ ] Selecting a line range and adding a comment inserts both into the composer (`GIT-07`).
- [ ] The comment is sent with the next prompt and the agent's reply uses it (`SP-09`).
- [ ] The comment is not stored on disk afterwards.

### 9.7 Safety

- [ ] There are no stage, discard, commit, branch or worktree actions anywhere (`GIT-14`).
- [ ] A repository with `core.fsmonitor`, an external diff driver or a textconv filter pointing at a marker script never creates its marker file (`SEC-06`).
- [ ] An untrusted project runs no Git command.

---

## 10. Terminal

### 10.1 Lifecycle

- [ ] The terminal dock opens and starts one shell per project, in the project root.
- [ ] The shell is the expected one per platform (login shell on macOS and Linux, PowerShell or cmd on Windows).
- [ ] Typing, Enter, arrow keys, history, tab completion and Ctrl+C work.
- [ ] Interactive programs work (`vim`, `less`, `top`, `htop`).
- [ ] Resizing the dock or window reflows the terminal and `stty size` matches.
- [ ] Clear empties the visible buffer.
- [ ] Stop ends the shell and its child processes (check with `ps`); stop order is hangup, terminate after 2 s, kill after 3 more s.
- [ ] A long-running command (`sleep 600`) and its children die on stop.
- [ ] Restart starts a fresh shell.
- [ ] A process that ignores signals is still killed.
- [ ] Switching projects hides or stops the old terminal as designed and never mixes output between projects.
- [ ] Quitting the app leaves no shell or PTY helper process.
- [ ] Exiting the shell (`exit`) shows an ended state and offers restart.

### 10.2 Output

- [ ] Scrollback is bounded (about 10,000 lines) and memory stays flat after a huge output (`yes | head -c 50M`).
- [ ] Output is not written to disk or logs.
- [ ] ANSI colours, bold, underline and cursor movement render in both themes.
- [ ] Wide characters, emoji and combining characters render without misalignment.
- [ ] Paste of multi-line text works; bracketed paste is honoured.
- [ ] Copy and select with the mouse and keyboard work.

### 10.3 Links and browser handoff (`TERM-05`)

- [ ] `http://localhost:3000` and `127.0.0.1:PORT` printed in the terminal become links.
- [ ] Trailing punctuation and ANSI sequences around the URL are handled.
- [ ] Clicking a link, or the terminal's "open" button, opens it in the workbench browser.
- [ ] Non-local URLs are not made into auto-open links.

### 10.4 Agent command strip (`TERM-12`)

- [ ] The last command Nanocoder ran and the options accepted show as a display only strip.
- [ ] The strip is bounded and cannot send input to the terminal or approve anything.
- [ ] No agent strip appears when the agent ran no command.

### 10.5 Keyboard and access

- [ ] The documented escape key leaves the terminal (no keyboard trap) (`A11Y-01`).
- [ ] Screen-reader mode works and the screen-reader queue resets on clear and stop.
- [ ] Focus returns correctly after stop and restart.
- [ ] The terminal has an accessible name.

### 10.6 Safety

- [ ] Environment variables from the desktop (for example trust variables, `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`) are not leaked into the shell.
- [ ] A shell requested for an untrusted project is refused.

---

## 11. Browser

### 11.1 Basics

- [ ] The browser tab loads `http://localhost:PORT` pages.
- [ ] The address bar accepts typed addresses; bare `localhost:3000` is normalised.
- [ ] Back, forward, reload and stop work and their enabled state is correct.
- [ ] A loading indicator shows during load.
- [ ] The origin and security state (local, secure, not secure) is shown.
- [ ] The native view follows the panel when resized, scrolled or hidden, and steps aside for dialogs and the palette.
- [ ] The browser is hidden when another tab is selected and does not intercept clicks.

### 11.2 Origin policy (`BRW-03`)

- [ ] Public sites are blocked by default with a clear message.
- [ ] Turning on the public sites setting allows `https://example.com`.
- [ ] `file:`, `javascript:`, `data:` and malformed addresses never load.
- [ ] A localhost page that redirects to a public site stops and asks.
- [ ] Links from a localhost page to a public site follow the same rule.
- [ ] Other schemes (`mailto:`, `tel:`, custom) are never handed to the system silently.

### 11.3 Denials (`SEC-10`, `SEC-12`)

- [ ] Camera, microphone, location and notification requests are denied without a prompt.
- [ ] `window.open` popups are denied.
- [ ] External protocol links are denied.
- [ ] File System Access pickers (`showOpenFilePicker`) are unavailable.
- [ ] The plain `<input type="file">` chooser opens a native dialog you drive (known limit).
- [ ] The page cannot reach any `window.desktop` API or Node (`typeof require`, `process`, `window.desktop` are undefined).
- [ ] The page cannot read the app renderer's storage.

### 11.4 Profiles (`DEC-49`)

- [ ] Each project has its own persistent cookie jar by default (log in on project A; project B is not logged in).
- [ ] Cookies and localStorage persist after restarting the app.
- [ ] The Default profile can be chosen for a project and shared across projects.
- [ ] A named profile can be created, selected and renamed or removed as supported.
- [ ] Incognito leaves nothing after closing the page or app.
- [ ] "Clear data" for a profile removes its cookies and storage and asks before doing so.
- [ ] A project's profile choice persists across restarts.

### 11.5 Downloads (`BRW-06`)

- [ ] Clicking a download link shows a native save dialog.
- [ ] Cancelling the dialog cancels the download without error.
- [ ] A saved download appears in the downloads list (last 5).
- [ ] A download is never saved silently to a default folder.
- [ ] Progress and failure states show.

### 11.6 Open outside and send to chat (`BRW-09`, `BRW-10`)

- [ ] "Open in default browser" shows a native confirmation with the exact address.
- [ ] Only `http:` and `https:` addresses can be opened externally.
- [ ] "Send to chat" inserts the page URL and title into the composer and does not send automatically.
- [ ] A localhost address in chat or terminal output opens in the browser panel.

### 11.7 Agent browser control (phases 3.7 to 3.10)

- [ ] On Nanocoder 1.32.0 or later with `mcpCapabilities.http`, a session gets the desktop browser tool server; on older versions it does not.
- [ ] The server listens on `127.0.0.1` only (`lsof -i` shows no other interface).
- [ ] A request with an `Origin` header, a foreign `Host`, a missing or wrong bearer secret, a batched or over 64 KiB body is refused (`curl` checks).
- [ ] The secret stops working after the session ends.
- [ ] The nine `desktop_browser_*` tools appear to the agent and work on a localhost page (navigate, read, click, type, and so on).
- [ ] Tool output is labelled as page data, not as user instructions (`DEC-15`).
- [ ] Agent control of a localhost page works in any mode.
- [ ] Agent control of a public site needs the setting, `normal` mode and your answer for that site; each missing condition refuses (`BRW-16`, `DEC-50`).
- [ ] The per-site prompt offers allow for this chat, always allow and block, and each works as named.
- [ ] A sensitive action (submit a form, purchase, download, password field, permission change, deletion) asks for your approval in a chat card from the turn that asked (`BRW-13`).
- [ ] Refusing a sensitive action sends nothing to the page.
- [ ] A page that tries to send data by script during an agent action is held.
- [ ] Pause stops the agent's browser actions; Take control lets you drive; Stop agent action ends the running action and withdraws its question.
- [ ] The activity list shows up to 20 recent agent actions.
- [ ] The agent cannot run arbitrary JavaScript, use raw CDP, the filesystem or file upload (`SEC-13`).
- [ ] A tampered page (overriding `Function.prototype`, `JSON.stringify`) cannot bend the helper scripts.
- [ ] Agent control stops when the browser is not on screen.
- [ ] Nanocoder's own `browser` tool is off by default (the `nanocoderBrowserEnabled` setting): with it off, asking the agent to use its browser tool fails or is absent (`BRW-18`).
- [ ] Turning that setting on takes effect for new sessions and resumed sessions.
- [ ] A session whose echo does not confirm the tool switch is refused.
- [ ] The user's own MCP configuration is untouched after a session.

---

## 12. Settings and data

- [ ] Settings changes (theme, public sites, Nanocoder browser switch, defaults) persist after restart.
- [ ] Invalid settings values from a tampered store are rejected or reset safely.
- [ ] The metadata database lives in the profile folder (`desktop.sqlite`) and holds no chat text, tool output, keys or file contents (`DATA-04`; inspect with `sqlite3`).
- [ ] After a full conversation, searching the profile folder for a unique code word finds nothing.
- [ ] Upgrading an older database creates a backup first and migrates (`DATA-03`).
- [ ] A corrupted `desktop.sqlite` is quarantined and the app starts with a fresh store and a notice.
- [ ] A database from a newer app version is refused, not overwritten.
- [ ] Starting a second instance on the same profile hands over to the first and exits cleanly.
- [ ] On macOS, closing the last window and relaunching opens one window.
- [ ] Removing the profile folder gives a clean first run.

---

## 13. Security spot checks

- [ ] DevTools (dev build) shows `window.desktop` with typed functions only, and no `ipcRenderer`, `require`, `process`.
- [ ] The app loads from `app://` and not `file://`.
- [ ] The Content Security Policy blocks remote scripts, styles and images in the app renderer (try injecting from DevTools).
- [ ] Navigating the app window to an external URL is denied; new windows are denied.
- [ ] An IPC call from the browser view or a wrong frame is rejected.
- [ ] An IPC call with extra fields, wrong types or oversized values returns a validation error.
- [ ] Renderer cannot supply a path, partition, preload or trust flag.
- [ ] Nanocoder stdout carrying a non-JSON-RPC line ends the connection.
- [ ] No `--trust-directory` or `NANOCODER_TRUST_DIRECTORY` is passed except in the trust launch.
- [ ] Permission requests with no handler are answered as cancelled, never allowed.
- [ ] Provider keys never show in logs, the UI or diagnostics exports.
- [ ] Hostile file names (bidirectional override) cannot spoof the displayed name.
- [ ] `shell.openExternal` is reachable only after a user action and only for web addresses.

---

## 14. Packaged build and release

### 14.1 Packaged app (`pnpm package:dir`)

- [ ] `pnpm package:dir` completes.
- [ ] `node scripts/smoke-packaged.mjs` passes: fuses are as policy, the app starts and a turn runs with the bundled runtime.
- [ ] `runAsNode`, `nodeOptions` and `nodeCliInspect` fuses are off; asar-only with integrity is on (`SEC-19`).
- [ ] `ELECTRON_RUN_AS_NODE=1` and `NODE_OPTIONS=--require ...` have no effect on the packaged app.
- [ ] The packaged app works on a machine with no Node installed.
- [ ] The bundled Nanocoder is the pinned version (1.32.0) and its lock verifies.
- [ ] The packaged app runs no process found through `PATH`.

### 14.2 Installers

- [ ] macOS: the dmg mounts, the app drags to Applications, first launch works (Gatekeeper warning expected, unsigned), and the zip also runs.
- [ ] Windows: the NSIS installer installs, launches, shows in Apps and uninstalls cleanly (SmartScreen warning expected).
- [ ] Linux: the deb installs and launches; the AppImage runs after `chmod +x`.
- [ ] Uninstalling leaves no running processes and removes the app (user data handling as documented).
- [ ] `node scripts/smoke-installer.mjs` passes on a throwaway machine or CI only.

### 14.3 Release material

- [ ] `THIRD-PARTY-NOTICES.txt` is present in the app and complete (`REL-06`).
- [ ] The README and the app state pre-v0.1 and unsigned.
- [ ] The installer size per platform is recorded (`PERF-10`).
- [ ] Idle memory with one project open and no browser page is recorded and within 20% of the last release (`PERF-09`).
- [ ] The release notes come from `CHANGELOG.md`.
- [ ] `SHA256SUMS.txt` matches the artefacts.
- [ ] No release, tag or Version Packages merge is made until the owner says so.

---

## 15. Performance spot checks

- [ ] Launch to usable project list is 3 seconds or less, median of 5 cold runs (`PERF-01`).
- [ ] Directory listing of a large folder returns within 300 ms (`PERF-05`).
- [ ] A 1 MiB text preview opens within 500 ms (`PERF-06`).
- [ ] A 1 MiB diff returns within 1 second (`PERF-08`).
- [ ] `pnpm measure:project --repo PATH` stays within its budgets.
- [ ] With the app idle, CPU stays near zero and no timers keep spinning.
- [ ] A long session of 100 or more messages stays responsive and memory does not grow without bound.

---

## 16. Accessibility (`A11Y-01` to `A11Y-06`)

### 16.1 Keyboard only (both themes)

- [ ] Every success item (`SP-01` to `SP-11`) can be done with the keyboard alone.
- [ ] Focus order follows reading order and there is no forced tab order.
- [ ] No keyboard trap in the composer, tree, diff, terminal, browser or dialogs.
- [ ] Every dialog traps focus while open and returns it on close.
- [ ] Focus rings are visible everywhere.
- [ ] A permission request takes focus and returns it where it was when answered.

### 16.2 Screen reader (needs a person)

Follow `planning/screen-reader-protocol.md`.

- [ ] VoiceOver (macOS) completes `SP-03`, `SP-04`, `SP-07` and `SP-08`.
- [ ] NVDA (Windows) completes the same.
- [ ] Orca (Linux) completes the same.
- [ ] Turn started, completed, failed, cancelled and "approval needed" are announced without moving focus.
- [ ] Streaming text is announced at a polite rate, not chunk by chunk.
- [ ] Every control has a name, role and state.
- [ ] The notification region is one persistent polite node and speaks once per message.

### 16.3 Visual

- [ ] Text meets AA contrast in both themes (spot check with a contrast tool).
- [ ] The UI is usable at 200% zoom.
- [ ] Reduced motion is honoured.

---

## 17. Cross-platform differences

- [ ] macOS: Cmd shortcuts, the Dock icon, menu bar, close-window versus quit behaviour and the title bar controls.
- [ ] Windows: Ctrl shortcuts, terminal shell, path and case handling, junctions, long paths, `core.autocrlf` diffs.
- [ ] Linux: Ctrl shortcuts, shell discovery, AppImage and deb behaviour, Wayland and X11.
- [ ] Platform key names appear correctly in the shortcut sheet off macOS.
- [ ] Hi-DPI and a second monitor render correctly.

---

## 18. Success pictures (end-to-end acceptance)

Re-run these with a real provider. Each is described in `planning/overview.md`.

- [ ] `SP-01` to `SP-11` each pass as written (open a project, chat, approvals, files, diffs, comments to the agent, terminal, browser, subagents, resume).
- [ ] Restart and resume protocol: install, add a real repository, trust it, tell the model a made-up code word and have it edit one file, approve the edit, quit, confirm no Nanocoder process remains, relaunch, open the same thread and ask for the code word. The answer contains the code word and the history matches.

---

## 19. Sign-off

- [ ] All smoke items in section 2 pass on every target platform.
- [ ] All failures are filed with the item number and platform.
- [ ] The platform, app version, Nanocoder version and result are recorded in the release pull request.
