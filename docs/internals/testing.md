# Testing and deterministic verification

Verify behavior at the lowest deterministic layer that catches real regressions—not by piling up brittle mocks or waiting on timers.

## Three deterministic tiers

### Tier 1 — Static checks, contracts, and client runtime (`pnpm check`, every PR & CI)

- **Static guardrails:** TypeScript (`tsc --noEmit`), Oxlint + `oxlint-plugin-crowbar`, Oxfmt, `knip`, and React Compiler coverage (`apps/mobile/test/reactCompilerCoverage.test.ts`).
- **Contracts & runtime (`packages/contracts`, `packages/client-runtime`):** Focus on **property-based and state-machine invariants** over repetitive example tables:
  - Protocol schema round-trips, fixture parity against `crowbaros` v1, and scope enforcement.
  - Replay cursor/epoch ordering, resync replacement without losing offline reading history, draft durability and unsaved tracking, read-only enforcement, and revocation teardown.
- **Loopback host integration (Linux with Bubblewrap):** `pnpm exec tsx packages/client-runtime/test/service.ts /path/to/crowbar-remote` exercises real P-256 DPoP signing, HTTP/WS replay, and revocation against the real host binary without tailnet access.

### Tier 2 — Deterministic simulator layout & accessibility audit (`pnpm ios:audit`, local / SSH Mac / agents)

- Runs against PR #3's in-memory sample desktop (`pnpm ios:preview`) and `agent-device`.
- Sweeps affected scenes (or the full matrix with `--scenes all`) across **`Light` + `Dark`** and **Compact (iPhone) + Wide (iPhone Duo / iPad)** viewports, and with `--text-size` and `--orientation` at other text sizes and sideways.
- Running turns are held still by the sample instead of waited for. A sheet hides the preview's marker, so a sheet scene counts only when its title and a control that waits for its data are up, and the plain list was seen just before it.
- A scene can need taps that a link can't do, such as opening the Inspector. `STEPS` in `scripts/ios-audit.ts` lists them. The scene's marker has to be there before the taps and after them, or else the sheet named in its entry, which hides it.
- Asserts deterministic invariants from the native accessibility tree:
  - Foreground app has no JS/RedBox/syntax error screen.
  - Zero clipped fixed-chrome controls at viewport edges.
  - Zero overlapping sibling interactive controls.
  - Zero interactive controls hidden under system bars or the active software keyboard.
  - Interactive touch targets meet the `44×44pt` minimum. One that its scroll area hides in part is reported as `clipped by scrolling` instead.
- Outputs `report.md` and annotated PNGs; `compare --before <dir> --after <dir> --fail-on-regression` gates regressions cleanly. Never commit generated audit artifacts.

### Tier 3 — Deterministic scripted simulator scenarios (`pnpm ios:scenarios`, local / SSH Mac / agents)

- Drives multi-step user journeys on the real iOS Simulator against the deterministic scripted desktop host (no live LLM calls, no network flakiness) and asserts concrete post-action state transitions:
  - `threads-filter` & `threads-swipe-archive`: switching between Current and Archived threads, searching them from the native search bar, and swiping to Archive (with Undo) and Restore rows.
  - `search-messages` & `search-offline`: finding saved messages, paging them, opening one at its turn with the turns between it and the end still missing, and finding the results again after Back; and searching saved threads without a connection until the messages come by themselves.
  - `projects-organize` & `projects-add`: pinning, focusing on and changing a project, archiving it after the host refused an old review, with Undo; and creating a project whose answer is lost without making two, then starting a thread in it.
  - `thread-delete`, `thread-fork` & `thread-finish-title`: keeping a thread at the question and then deleting it from its menu and another from its row, editing a message in a fork whose first answer is lost without making two, and finishing and retitling a thread.
  - `project-action-run` & `project-notes-read`: running a project's action and hearing of its end in the thread, one whose first answer is lost without a second run, stopping one, and reviewing a changed command again; and searching notes and opening the message one came from.
  - `composer-keyboard` & `draft-persistence`: focusing the seeded draft with the composer resting on the software keyboard, and preserving drafts across thread navigation.
  - `commands-autocomplete`: filtering commands and skills between the bar and the composer, and picking one into the draft with the keyboard still up.
  - `stream-stop` & `stream-steer`: stopping a live streaming turn and steering an active turn in place from the docked composer.
  - `activity-take-back` & `activity-stop-one`: taking back one queued message, and stopping one background command of a subagent, while the other message, the other commands, the subagent and the turn go on. The host can't stop a subagent itself.
  - `delegate-open-and-back` & `waits-stop`: steering a delegate, finding its parent at the same place, and stopping a group whose independent delegate goes on; and stopping one wait, keeping Claude Code's jobs at the question, then agreeing.
  - `stream-read-back`: reading back while a turn streams, holding the reading position until it finishes, and returning via `Latest turn`.
  - `stream-earlier-turns`: paging back to the first turn while a turn streams, holding the reading position until it finishes.
  - `prompts-permission`, `prompts-question`, & `prompts-private`: answering permission, structured question, and masked dummy private prompts above the composer and confirming they clear without leaking values.
  - `prompts-collapse`, `prompts-queue`, & `prompts-private-retry`: collapsing prompts to read back without losing answers, stepping through several requests, and sending a private value again after a send that was not confirmed.
  - `thread-paging-and-disclosure`, `work-burst-and-paged-output` & `thread-composer-menu`: opening a work row's loaded text in the Inspector without a second request, folding a long burst with its failure visible, retrying a page of long output, paging `Earlier turns` twice with the visible turn held within 1pt, returning via `Latest turn`, and changing Effort, a switch, Mode and Model from the composer's sheet.
  - `suggestion-take`: putting a suggested message into the composer without sending it, and not being offered it again.
  - `failure-retry`, `failure-choose-model` & `interrupted-confirm`: reading a failure's details, cancelling, continuing instead and sending the message again once, choosing another model without sending anything, and agreeing to a question only the host knows.
  - `thread-rotate`: turning the device to each side and back, with the text's width and the reader's place kept.
  - `turn-images`: loading an image that failed, and opening, paging and closing the full-screen viewer.
  - `changes-review`: going to a changed file's diff, loading one that failed, showing one kind of change, and copying a whole diff.
  - `thread-access-change`: sending nothing while a change of access is under way, and hearing of a refused one after the sheet has closed.
  - `new-thread-copy` & `new-thread-copy-cancel`: starting a thread in a copy of a branch whose first answer is lost and finding its one thread by sending again, and taking a copy back while it is made with the message kept.
  - `quote-into-message`: quoting an answer, commenting on it, and sending both as one message.
  - `composer-attachments`: removing an attachment, keeping the whole draft through a refused upload, sending it, and attaching photos.
  - `copy-whole-text`: copying a message and an answer the host cut, and being asked before only a part is copied.
  - `offline-and-reconnecting`: browsing offline state, choosing `Reconnect` from the navigation bar status, and waiting for `reconnecting` to return to `Live`.
  - `catalog-themes`: toggling `Light` and `Dark` in the Component Catalog.
- **An iPhone, upright, runs them all.** Elsewhere some fail for reasons already known:
  - Upright iPad: `stream-read-back`, `stream-earlier-turns` and `thread-paging-and-disclosure` need a thread longer than the screen, and theirs fits. `threads-swipe-archive` finds a gap of the app: a swipe on a row of the sidebar that lies over the thread opens that thread.
  - Folded iPhone Duo: `thread-rotate` finds a gap of the app: turned back, the thread can stand two lines lower when the end of a long answer was at the top. `quote-into-message` can't type into the system's prompt there.
  - Unfolded iPhone Duo: most fail, because only XCTest can read that screen, and it leaves out menus and scroll areas. Use `ios:audit` and your eyes there.
  - iPhone Duo loses its simulated keyboard or touch now and then. `agent-device` then says "no usable keyboard HID service" or "the display size could not be read", and works again once the simulator has been restarted.
- Leave the app's source alone while scenarios or an audit run, because Metro reloads the app in the middle of one. Don't launch the app on another simulator from the same Metro either: React Native's "Downloading…" window then covers the whole screen for half a second on all of them, and takes a tap meant for the app. Only development builds have it.
- Uses bounded accessibility-state waits—never fixed sleeps.
- Every scenario starts upright and without an alert, so one that fails halfway can't fail those after it. The runner turns the device only if it is sideways.
- **A turn that takes a minute is XCTest, not a frozen app.** UIKit's split view cancels animations as the device turns, Core Animation can report the start of one twice, and XCTest then waits for it to end, on that turn and often on later ones too. `rotate` waits this out and prints a warning, because an app that froze for as long and came back would look the same. To tell the two apart, `sample` the app meanwhile: when it is only XCTest, the main thread waits in its run loop (`mach_msg`), and not on a lock.

## Keep bar

- **Proof is not automatically a permanent test.** Every bug fix needs proof in the PR's Verification section (a repro command, audit report, scenario run, or before/after captures). Delete temporary proof tests before committing unless they clear the keep bar below. Zero new tests is a valid outcome for narrow UI polish.
- **Commit a permanent test only when both hold:**
  1. It catches a realistic regression that TypeScript, schemas, Oxlint, and existing tests miss.
  2. Users would hit it and we would hotfix it—or it guards security/secrets, data loss/corruption, protocol/replay correctness, stuck runs, or layout/navigation invariants.
- **Leave out:** What TypeScript or Zod already guarantees, mock-call mirrors, trivial prop wiring, static copy snapshots, and redundant rows exercising the same branch. When several example tests differ only in inputs, prefer one property test.
- **Extend before adding:** Prefer adding a case to an existing test file or scenario over creating a new standalone test file.

## Anti-flakiness rules (enforced by lint)

- **No real-time waits in tests:** `setTimeout`, `setInterval`, and `timers/promises.setTimeout` / `setInterval` are banned in `*.test.*` (`crowbar/no-real-time-wait-in-tests`) unless explicitly driven by `mock.timers.enable` inside the same test. Single-turn `setImmediate` flushes paired with fake timers are permitted.
- **No polling loops in tests:** `while`/`for` loops awaiting ticks or timers inside tests are banned (`crowbar/no-polling-loop-in-tests`).
- **No wall-clock assertions:** `Date.now()` and `performance.now()` are banned in tests (`crowbar/no-wall-clock-in-tests`). Assert on events, states, and counts.
- **No per-test timeouts or unreasoned skips:** `timeout` options, `.only`, and `.skip` without a tracking reason comment are banned (`crowbar/no-test-timeout-or-unreasoned-skip`).

## Physical device verification

Simulator audits and scenarios cannot establish Secure Enclave hardware signing, real camera QR scanning, Tailscale handoff, or background/sleep recovery. Those remain in [docs/verification.md](../verification.md).
