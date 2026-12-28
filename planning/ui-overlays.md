# Workspace overlays

- Status: implemented for U.12 in issue #17
- Last updated: 2026-12-22

Visual design: see [`DESIGN.md`](../DESIGN.md).

On 2026-12-22 the test suite was cut to about a third of its lines to shorten CI. Tests named here that are no longer in the tree are at commit [`566c698`](https://github.com/Nano-Collective/nanocoder-desktop/tree/566c6984c96b0180b85b0b391a49e3366391b37b).

## Behaviour

The renderer owns the command palette, keyboard shortcut sheet and notification
queue. Main handles [focus leaving the native browser page](features/browser.md#keyboard-focus).

- While another modal dialog is open, such as an ask_user question, the global
  shortcuts do nothing, even when focus has left that dialog, so the palette
  never opens on top of it. `⌘K` or `Ctrl+K` inside the terminal goes to the
  shell, not the palette.
- With no modal dialog open, `⌘F` on macOS or `Ctrl+F` elsewhere follows
  focus. Xterm handles the chord from its focused input. The native browser
  content handles it through main's `before-input-event`. The single global
  `keydown` handler routes browser chrome to page Find and an open text diff
  to diff Find. Focus outside those panels, including the composer, opens the
  loaded conversation Find bar (closing a covering workbench at 840px and
  below). The shortcut sheet describes Find by focus, and the command palette
  exposes `find in conversation` and `find in open diff`. Find data is held
  in memory and stays out of storage and logs.

- The default palette binding is `⌘K` on macOS or `Ctrl+K` elsewhere. Query words filter
  labels and keywords, with exact labels before prefixes, label words and
  keywords. Equal matches keep their original order.
- With an empty query, the palette lists up to five recent non-archived
  threads followed by existing actions. Unavailable
  actions remain visible with their reason and cannot run. Arrow keys include
  unavailable rows so their reasons can be read. Enter runs the selected
  available action.
- The sidebar Search button and keyboard shortcut open the same palette.
  Search follows the sidebar project filter, otherwise it starts in the
  current project in Projects view and across projects in Threads view.
  The renderer matches words in any order without regard to case. When a project is open,
  the search input and empty state name that project, and when more than one
  project is saved the scope control and empty state offer an **All projects**
  search. **All projects** searches local thread metadata (titles and project names, never
  conversation bodies) across saved projects and labels each matching thread
  with its project; opening a thread in another project switches to that
  project and opens the thread. Results are grouped as active threads, archived
  threads and matching actions, in that order. The selected thread is marked as
  current; opening it changes selection only and does not rename, archive or
  create anything. A single flattened result order drives arrow-key movement,
  pointer highlighting and Enter, including across group boundaries. Archived
  results appear only for a non-empty matching query. The highlighted result
  follows its identity through live title, order and archive changes; if it
  disappears, selection returns to the first result. Greek final and medial
  sigma are equivalent when matching titles.
- Opening an active thread closes the palette and focuses the editable composer
  after selection settles. Opening an archived thread keeps it archived and
  focuses the conversation region instead. Escape still closes the palette and
  returns focus to its opener. Thread metadata actions keep their own command
  keywords and do not inherit the selected title.
  Focus waits for the open request to settle, yields to pending approvals and
  is cancelled by subsequent keyboard or pointer navigation. At narrow widths,
  selecting a thread closes the workbench so the conversation is visible.
  If opening a thread needs the running-turn notice, it replaces the palette
  inside the same native modal rather than closing and reopening it.
  With long project lists, selection scrolls into view while the search input
  and close control stay above the scrolling results.
- `?` opens the shortcut sheet outside text fields. Typing `?` in a message,
  command search or editable field does not open it.
- Keys used during IME composition, including composing Escape and legacy
  key-code 229, do not close an overlay or execute a command.
- Native modal dialogs keep the background inert. Escape closes from every
  control, including an empty search. The close button and backdrop also close.
  Focus returns to the original control, or the palette button if that control
  was removed or disabled (`A11Y-01`, `A11Y-03`). Return waits for the native
  close event and respects focus already recovered by a pending approval.
  Editable fields release premature native focus until that event; their
  draft, caret selection and slash suggestions are preserved.
- Theme actions save through the existing settings method before changing the
  renderer. Success is announced only after the setting is saved. `system`
  follows live operating-system colour-scheme changes and stays synchronised
  across the command palette and settings dialog.
- The workspace settings dialog opens from the sidebar footer beside
  Usage, and from the command palette, inside the
  same native modal shell with Escape dismissal and focus return. It exposes
  eight sections (profile, appearance, projects, browser, sessions, terminal, runtime and shortcuts),
  reuses the existing settings store, browser service, terminal lifecycle and
  shared shortcuts list without adding a second source of authority, and
  states beside the browser controls that public browsing applies only to the
  desktop's in-app browser while Nanocoder's own browser follows Nanocoder's
  approval policy (`RISK-12`).
  Capabilities and diagnostics opened from its runtime section open over
  Settings in the same modal. Closing them goes back to Settings with its
  section, unsaved edits and focus on the control that opened them; Escape
  then closes Settings and returns focus to its original opener. A replacement
  such as the palette drops that return, and a diagnostics capture that
  finishes after the user has moved on is dropped rather than opened over what
  they did next. An unsaved default browser address
  stays while the user switches sections, is marked `unsaved changes` beside
  the field and on the browser tab, and is saved only with save.
- Workspace notifications sit below the conversation header. Visible notices reserve space above the canvas and the native browser. An empty region uses zero layout height.
  A persistent polite, atomic live region
  announces one queued notification at a time. Each has 2400ms to read before
  its 180ms exit. An injected clock tests time without sleeps. Reduced motion
  disables the transition.
- Thread changes show a separate Undo action until the five-second deadline
  issued by main ([#66](https://github.com/Nano-Collective/nanocoder-desktop/issues/66)).
  `Cmd/Ctrl+Z` can run the latest Undo while the workspace owns the shortcut.
  A modal dialog keeps the shortcut, and switching projects dismisses the
  previous project's Undo notices.
  The next composer keypress or edit returns the shortcut to the text field
  while the toast button remains available. A failed restore is announced in
  the active notification region.
- Notification regions remain mounted outside and inside the native dialog.
  Only the non-inert layer is active. While an overlay is open, its region
  announces the waiting approval count without request content, and focus
  stays in the overlay. Closing it lets the pending approval recover focus.
  Browser tests prove region identity before and after the text change;
  VoiceOver delivery remains part of the manual accessibility checklist.
- Theme-save failures use that same active polite region, without a separate
  alert in the inert background. Deferred-save tests cover a closed overlay
  and either reopened modal, with one message, the original region and no
  focus change.

The action set adds a project folder, opens a recent project, locates a moved
project, opens the existing technical-session folder flow, switches to dark or
light theme, and opens the keyboard shortcut sheet. Project commands use
`useProjects` callbacks (`CHAT-01`, `CHAT-02`). Missing or replaced folders keep
their open command visible with a locate-first reason. A pending project request
disables every project command. Canonical roots distinguish projects with the
same name and are searchable, without passing any new paths to main.

## Keyboard shortcuts and region focus

Issue [#74](https://github.com/Nano-Collective/nanocoder-desktop/issues/74) (`DEC-53`, `DATA-09`, `A11Y-01` to `A11Y-03`).

### Settings

Settings' Shortcuts section captures a chord by keyboard for each of these six
commands, names the owner when a chord is already assigned or reserved, and
offers a reset to the defaults. The reset is unavailable, with a note saying
why, while every binding already matches the defaults. A reset that changes
bindings offers Undo for five seconds, the same window as thread Undo, even if
the user visits another section meanwhile. Changing a binding withdraws it.
`Mod` is Command on macOS and Control elsewhere.

| Command | Default |
|---|---|
| Command palette | `Mod+K` |
| New thread | `Mod+N` |
| Toggle files | `Mod+Shift+O` |
| Toggle review | `Mod+Shift+D` |
| Toggle browser | `Mod+Shift+B` |
| Toggle terminal | `Mod+Shift+J` |

The shared keyboard model parses chords and supplies the platform labels for
Settings, the header and the shortcut sheet. Bindings save through the existing
settings path as `keyboardBindings` and take effect after a successful save.
Panel chords use the same actions and visibility rules as the panel buttons.

Reserved keys retain their owners: `Enter` and `Shift+Enter` in the composer,
`Escape` for dismissal, `1` to `9` for the focused approval request,
`Ctrl+Shift+Tab` for terminal escape, and the region navigation keys below.
Find (`Mod+F`), Go to file (`Mod+P`), Undo (`Mod+Z`), draft stash/restore
(`Mod+S`) and the shortcut sheet (`?`) keep their current scopes. Capture and
routing respect IME composition.

One button cycles the workspace sidebar from full to compact to hidden, then through compact back to full. Control+Command+B on macOS and Ctrl+B on Windows and Linux follow the same cycle. A saved binding for the same chord takes priority. The shortcut leaves editor and terminal input alone.

The Nano Collective logo stays above the controls in compact mode. When the sidebar is hidden, the logo moves into the title bar beside **Show sidebar**. Compact navigation has Search, projects and Settings. Choose individual icons or one project picker under Appearance. Each project opens a flyout with its threads, a new-thread action and a way back to the full sidebar.

Settings → Projects lists folders. The menu or context menu on a project opens **Project settings** for just that project, as does the gear in its compact flyout. The locally generated default is a coloured symbol. Search symbols, choose a colour, use an offline PalletFace sprite or show the first two letters. Save applies the choice to that project ID only. Cancel drops edits, Reset previews the default, and Undo reverses a save. Standalone retains its conversation symbol.

In Appearance, turning off Use compact sidebar switches directly between full and hidden at desktop widths. With it on, Appearance offers Automatic, Full and Compact layouts. Automatic switches to icons below 1024 CSS pixels. Below 768 CSS pixels, the button opens a temporary modal drawer. Escape dismisses the drawer and returns focus to the button. The drawer does not change the saved desktop preference.

The Appearance transparency slider adjusts the sidebar background from opaque to the full glass effect and defaults to 12%. macOS uses the native sidebar material. Windows and Linux blend the tint over a local backdrop. Reduced transparency, forced colours and the narrow drawer keep the sidebar opaque.

### Region focus

`F6` cycles forward through the thread rail, transcript, composer, visible
workbench and visible terminal. `Shift+F6` reverses the cycle. Skip regions that
are hidden, including content covered by a narrow workbench. Each region has an
intentional focus target. Restore its last useful control if it can still take
focus, otherwise use the first useful tabbable control or the region root.
The terminal lands on its input when available. An open modal keeps focus and
suspends the cycle. Escape retains the existing dismissal and focus return.

In [native browser content](features/browser.md#keyboard-focus), ordinary `F6`
stays with the page. `Cmd/Ctrl+F6` continues the shell cycle from the workbench.
Add `Shift` to go in the other direction.

## Verification

`source/renderer/overlay-model.spec.ts` covers matching, ranking, grouped
thread results, empty projects, one flattened keyboard-selection order,
disabled refusal, focus return and notification timing.
`e2e/overlays.e2e.ts` covers built-app keyboard actions, settings persistence,
native picker cancellation, unavailable-runtime refusal, all three widths in
both themes, reduced motion and notification focus/live-region behaviour.
`e2e/palette-threads.e2e.ts` covers current-project and all-projects title
search, any-order word matching, scoped empty states, active and
archived groups, pointer/arrow selection, Enter, Escape, composer or
conversation focus, empty-query action behaviour and command keywords.
The same suite covers the modal running-turn notice, approval shortcut ownership,
delayed-open focus cancellation, live selection identity, unavailable-result
semantics, labelled groups and long unbroken titles in both themes.

This supports the overlay portions of `A11Y-01` and `A11Y-03`; it does not claim
screen-reader acceptance or completion of whole-app accessibility requirements.

## Approved overlay presentation (DEC-40)

The 520px elevated shell is vertically centred within 40px viewport margins, with 15px corners and an 80% surface scrim. Palette rows keep one active pointer/keyboard selection. Empty results collapse the combobox popup semantics and expose the no-results status. The shortcut sheet names implemented bindings only, including multiline input and request-scoped offered approval options. Quiet notifications sit near the lower centre of the conversation and retain the persistent non-focusing polite regions and clock-driven timing. Renderer rename uses the same shell; all destructive/trust/history/diagnostics confirmations remain native and main-owned.

A dialog on this shell that is taller than the window keeps its title and footer in view and scrolls its body between them, so **add project folder** stays reachable with a long recent projects list ([#213](https://github.com/Nano-Collective/nanocoder-desktop/issues/213)). The running thread notice, whose title can wrap onto many lines, scrolls as a whole instead.
