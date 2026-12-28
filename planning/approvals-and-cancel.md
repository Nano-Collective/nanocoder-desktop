# Approvals and cancel

Implementation notes for phase 1.7 and U.6 from [work list #17](https://github.com/Nano-Collective/nanocoder-desktop/issues/17).

- Status: Draft
- Last updated: 2026-12-26

Requirements: `CHAT-06`, `ACP-10`, `CHAT-07`, `ACP-09`, `CHAT-21`, `A11Y-02`. Visual decisions remain in [`DESIGN.md`](../DESIGN.md), which follows the approved mockup where they differ (`DEC-41`).

## Permission ownership

Nanocoder supplies the title, option IDs, kinds and labels. `PermissionBroker` remains the main-process authority: only an offered option on a waiting request counts. Unknown IDs, duplicate answers and closed requests are refused. With no permission handler, the ACP client answers cancelled, never allowed.

For permissions, the renderer forwards only the request ID and the offered option ID. It never records a remembered policy, fabricates options or interprets text as permission. The same rule applies to older versions of Nanocoder that ask questions via permission requests.

Main adds one display-only question hint (`DEC-41`). It marks a permission request as a question only when the request matches the exact shape Nanocoder uses for `ask_user`: the same tool call announced this turn with kind `other`, a question and 2 to 6 string options in its raw input, and option ids `answer-0` to `answer-(N-1)` in order, all `allow_once` and named as their labels. The ids are 0-based, as Nanocoder sends them. Nanocoder reports no tool name, so this is recognition from shape, not a reported fact. A request that does not match stays an ordinary approval. The hint never adds, renames or reorders an option, never changes an option ID, and never lets the renderer answer. Known limit: a question whose text or option label contains a control or format character, such as a newline, or is over its size bound (2048 bytes for the question, 512 bytes per label), gets no hint and stays an ordinary approval card. That fails closed: the same options still answer through the same check. Its security review is required before merge.

The pinned Nanocoder `fc01e239` offers Allow/allow_once and Deny/reject_once for protected tools. All four ACP option kinds are covered with the fake fixture. The desktop does not invent allow-always or reject-all controls when Nanocoder does not offer them.

## Card and keyboard behaviour

`ApprovalRequests` accepts shared `PermissionRequestInfo` values, the shared mode, a busy flag, an optional fallback-focus ref and an `onAnswer` callback with the shared permission-answer signature. It contains no direct desktop bridge call. ThreadService can bind the callback to `answerThreadPermission` later.

The card keeps the design's warning border, 2.2-second pulse and reduced-motion refusal of animation. Its named non-modal alert dialog takes focus without choosing a default button. The title reads "approval required", with a meta line "Nanocoder · {tool} · {mode} mode". The tool is the name before the colon in Nanocoder's reported title (`execute_bash: ls` gives `execute_bash`); when no name is reported, the meta line omits it rather than showing a placeholder. Nanocoder's title follows as escaped command text, then a note that the choice is sent to Nanocoder and that approval does not guarantee success. A subagent request adds its source line.

Options retain their labels and success/reject variants. Keys 1 to 9 select only an offered option while its card has focus. Repeated, modified, empty and multi-character key events are ignored. Other controls do not share these shortcuts. Additional options remain native buttons reached with Tab and Enter.

One origin is retained across the request queue. Focus moves to the oldest remaining request, then returns to the original control once it is available. If that control has disappeared or remains disabled, it falls back to the composer. A busy composer is not focused until it becomes enabled. Changing project unmounts the old queue without moving focus back into it.

Neither taking nor returning focus interrupts work in the other chat. For example, typing `1` in a main-chat answer cannot select a newly arrived side-chat permission. If both panes show the same question, both use the same live draft. Withdrawing a request closes only that request, without sending an answer or showing a receipt.

Taking focus scrolls the whole card into view, not just its inner dialog. A token-based scroll margin keeps the border and pulse clear of the stream edge, including after earlier turns have filled the stream.

Focus recovery also runs after an answer settles and after any request-array change, including same-size queue replacement. A refused answer leaves the request pending, re-enables its options and recovers focus if disabling the selected button left it on the body.

Native palette and shortcut dialogs keep focus while open. Incoming approvals are announced by count only through the dialog's pre-existing polite region, without request titles, labels or IDs. Only the non-inert layer's notification region is active. After the dialog closes, a waiting approval takes focus, or a cancelled queue returns focus to its original control or composer. Explicitly opening an overlay from an approval and closing it returns to that exact approval control; Escape never chooses an option.

`.approval-key-hints .ui-key-hint` uses full-opacity muted ink. `DESIGN.md` retires the 55% key-hint style, so this is no longer a deviation (`DEC-41`).

## Question panel

Main and side chats show one non-modal question panel in place of the composer. Legacy questions remain option-only. With a compatible Nanocoder, Desktop advertises `elicitation.form` and handles `elicitation/create` for the active turn's session. Main accepts one to six sequential `qN` string enums with two to six options each. An optional `qN_other` string permits up to 2,000 characters of custom text. Malformed or unsupported requests are cancelled. Main validates exactly one answer per question before returning the form. Neither form responses nor custom answers can resolve permission requests.

Choose an option, or type a custom answer when offered. Arrow keys move focus. Fixed choices use number shortcuts; custom-enabled questions use Alt plus the number so typing digits is safe. Escape or the chevron folds the panel without sending. Choices and drafts stay in memory for that request across thread switches. Back revisits a step. Review shows all answers; Edit, Cancel and Save affect one answer at a time. Only Submit resolves the request. Cancelling the turn discards pending questions. Ordinary approvals and schedule proposals keep their separate controls.

The existing display hint is still a shape check, not proof of the tool's identity. No authority follows from the hint. A legacy selection still has to match the offered option in main.

## Cancel

The `cancelThread()` bridge sends only desktop project/thread IDs on `threads:cancel`. Main cancels only that thread's preparation or active turn. Renderer-supplied session IDs, extra fields and malformed scopes are rejected before the service runs. An unknown thread is refused; an idle thread is a local no-op. The strict schemas and service-invocation refusal tests live in `source/main/ipc/workspace.ts` and its adjacent spec.

If Stop arrives before dispatch, the result includes `preDispatch: true`. The composer keeps unsent attachments and the model choice, and restores the text unless the user has started a new draft. A turn already sent to Nanocoder does not put its attachments back into the draft.

Cancellation reuses `ProjectSupervisor.cancel`, which cancels pending permissions and waits for the turn to settle. A cancelled turn is shown as interrupted, not successful or failed. If Nanocoder has not ended the turn 10 seconds after the cancel, the supervisor ends it as cancelled itself, stops only that thread's process (which may still be acting on the turn) and shows why in the recovery notice; the next start is an ordinary one. The cancel control remains available during approval, and the composer becomes usable again afterwards.

A cancel that arrives while a thread is still being prepared, before its prompt is sent, keeps that thread's process running (`ACP-18`). The step in flight (process start, `session/new`, resume, mode or hook) is allowed to finish, nothing is sent, and the thread is shown as interrupted. A resume that finishes this way shows its saved history. A session created by this preparation has had no turn, and Nanocoder 1.32.0 does not save one until it has, so the desktop deletes it and the thread keeps no session ID; the next message creates a new one. If Nanocoder cannot delete it, the ID stays with the thread, so it is never offered for import. If the step has not finished 10 seconds after the cancel, the desktop abandons it and stops the process.

The temporary `sendPrompt`, `answerPermission`, `cancelPrompt` and legacy event bridge are retired. ThreadService owns prompt, approval and cancel routing. Its tests retain scoped forwarding, offered-option refusals, cancellation during preparation and the requirement to await supervisor settlement.

## Verification

Logic and refusal work follows red, green, refactor. Main tests cover missing context, strict extra-field refusal, scoped forwarding and waiting for settlement. Built-app tests cover all offered kinds and exact selected IDs, fixed choices and reviewed custom answers, pending and non-pending cancellation, queue focus, focus return, shortcut refusals and repeated-turn card geometry. The hand-back report records exact red/green commands and evidence.

Use fake Nanocoder only for visual QA, taking `/tmp/nc-m1-qa.lock` before the launcher. Capture both themes at 1240, 1020 and 840px, with a focused card and after answering, plus accessibility audits. Save safe captures under `.qa/wave-3/approvals/`; stop the printed launcher PID, verify port 9333 is clear, then release the lock. Known design contrast gaps remain reported, not silently changed.

macOS QA recorded all twelve states, asserting `app://renderer/index.html` before each audit. Dark focused cards and every answered state had no violations. Light focused cards retained the documented title (3.88:1) and allow-label (4.35:1) contrast gaps. Full-opacity key hints measured 5.834:1 in dark and 5.295:1 in light. These known design gaps are not an AA waiver; independent security review remains required.

`DEC-41` moves the approval title and allow/reject labels to on-surface ink. Calculated from the tokens, the title is 11.46:1 in light and 12.13:1 in dark, and the labels are 12.46:1 and 13.51:1 in light and dark on the shelf panel. The old title and allow-label gaps are therefore closed by token change, not by waiver. The rendered recheck in the UI verifier's captures still has to confirm these figures.
