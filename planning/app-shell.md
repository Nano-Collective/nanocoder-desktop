# App shell

Implementation notes for U.2 from [work list #17](https://github.com/Nano-Collective/nanocoder-desktop/issues/17).

- Status: Draft
- Last updated: 2026-12-20

Visual decisions remain in [`DESIGN.md`](../DESIGN.md). The M1 workspace follows the user-approved revision-4 overhaul (`DEC-40`).

## Composition

`source/renderer/app-shell.tsx` owns compact project/thread navigation, the conversation header, independently scrolling transcript, pinned composer and optional workbench/bottom slots. Ordinary React children fill the slots; no capability or authority moves into the renderer. Unused later slots mount nothing and show no placeholder.

The first sidebar row is the Nano Collective mark and collapse control. Projects or Threads, add folder and project options sit above Search, filter and new thread. Manage projects retains recent-root and locate actions. Background work appears once, on its own chat row rather than in a second list (`CHAT-22`). A chat opens in its own project; the accessible name and description report its state. Archive search and restore live in Settings → Sessions. The full footer keeps Usage and Settings beside the profile. Select the profile for today's activity or use the pencil there to edit it.

The default sidebar column includes a 12px left inset. It measures 318px above 1240 CSS pixels, 260px from 1024 to 1240 and 74px in automatic compact mode from 768 to 1023. Smaller windows use a temporary drawer. A 5px gutter separates the sidebar and the conversation. When there is room for a 440px panel and a 420px conversation, the workbench occupies a full-height column alongside the chat header, notices, conversation and terminal. At 840px and below the panel occupies the conversation canvas. The same takeover applies above 840px when the sidebar leaves too little room. The terminal shares the chat column and fits the available height. Navigation commands reveal the requested destination in either layout.

## First run

`source/renderer/onboarding.tsx` shows three skippable steps in place of the workspace while `onboardingCompleted` is false and no project exists: welcome, preferences (theme, body font and default mode, saved as they change; a project added later starts in that mode) and profile (avatar, name and optional role through the local profile; the avatar and role save as they change, the name on finishing, and skipping drops a typed name). A returning profile reads only its settings before the workspace opens. Finishing or skipping saves the flag, and migration 018 sets it for a profile that already has a project, a saved setting or a filled-in local profile (a name, a role or an uploaded image). Enter takes each step's main action unless focus is on a control. The background is the NC mark as an ordered-dither glow on a canvas (`halftone.ts`), dimmed behind the step content so text there only ever sits on the surface or primary soft. It holds still under reduced motion.

## ACP status

`supervisor-state.ts` consumes existing project-scoped supervisor events. The state index retains canonical-root identity when an exit clears the agent, rejects old/duplicate sequences and inconsistent project IDs, and tombstones removed projects against stale replay. Root lookup ignores those tombstones, so adding the same folder under a new project ID uses the new project's state. Sequences remain scoped to each project, not compared across project IDs.

Runtime in Settings derives ACP ready/exited from the selected project's current supervisor state, not its historical connect result or prompt error. Only ready with an agent produces ready. A stopped/failed process with a reported exit produces exited, showing the actual numeric code when present. Signal-only exits do not invent a code. Other states show no ACP claim. A real ready event after reconnect restores ready. A failed provider turn does not itself imply that the process exited.

Thread details groups information for the selected conversation in the header. The workbench button opens the launcher or returns to the last selected tab. In a project the launcher offers Browser, Terminal, Files, Diff, Pull requests, Subagents and Side chat. Diff opens Review. Pull requests uses the existing GitHub action. The launcher shows the configured tool shortcuts. Browser remains available before project trust.

Standalone threads can open Subagents and Side chat. The launcher disables project tools, omits file and URL search and offers to open a project folder (DEC-62). Subagents shows the current thread's reported runs. The control to stop the whole turn stays in the conversation (SUB-04). Hiding the workbench keeps side-chat drafts. Switching projects restores built-in project tabs for the current app run without moving file tabs, side chats, terminal output or browser state across projects (UI-12).

The header shows turn status during work, approvals, failures, interruptions and view-only history. An idle conversation leaves this space empty. Settings → Runtime shows the independent process status.

## Tests and QA

Pure state tests are beside the reducer. Built-app tests cover real child exit, provider errors, cancelled selection, project isolation and replay on reopen. Logic follows red, green, refactor; the hand-back report records each test's red and green run.

Layout tests cover 1240, 1020, 840 and the exact 839/841 breakpoint, pinned composer, overflow, independently scrolling content and unused-slot absence in both themes. Keyboard checks retain project/thread, composer and Nanocoder approval focus assertions, with the switcher added to the actual order. Native focus and screen-reader acceptance remain separate platform QA.

Captures use the hidden Electron wrapper, fake Nanocoder and temporary profiles, without port 9333. All approved rendered token pairings pass AA without the old design exceptions. See [foundations](ui-foundations.md).
