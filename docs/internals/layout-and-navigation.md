# Layout and navigation

Crowbar mobile targets **iPhone, iPhone Duo (foldable), and iPad**. Keeping one codebase clean across compact phones, unfolding screens, and wide tablets depends on one rule: **each layer makes one layout decision, and no layer makes another's.**

The shell is a **native three-column `UISplitViewController`** (sidebar, detail, trailing inspector) with system Liquid Glass bars. Our width class, not UIKit's size class, decides the layout, so the split never collapses on its own: the shell shows and hides columns by props. `layout/split.tsx` is the only file that touches the library's split and sheet APIs.

## The five layers

1. **Router (`apps/mobile/src/router/`).** The navigation stack is the source of truth for what is selected, what is pushed, and which sheet or modal is open. Rotating, folding, unfolding, or resizing re-renders the same stack without losing drafts or reading position. Routes declare their presentation via shared route presets (`page`, `sheet`, `modal`) rather than ad-hoc per-screen options.
2. **Workspace shell (`apps/mobile/src/layout/`).** Owns width-class placement and column geometry:
   - **Compact** (iPhone, folded iPhone Duo, narrow split `< 600pt`): thread list is the root; opening a thread pushes onto the stack; inspectors present as sheets.
   - **Medium** (unfolded iPhone Duo, medium iPad split `600–840pt`): collapsible/floating sidebar beside the active thread; inspectors present as sheets. The sidebar floats over the detail and never squeezes it.
   - **Expanded** (landscape iPhone Duo, wide iPad `>= 840pt`): persistent sidebar beside the active thread, with an optional trailing inspector column for long work output, subagent logs, or changed files.
3. **Feature screens (`apps/mobile/src/features/`).** Place content by semantic role only. A feature screen **never** reads `Platform`, `Dimensions`, or `useWindowDimensions` (`crowbar/no-feature-device-branching`), and never chooses routes, header insets, or column layouts by device size.
4. **Design system (`apps/mobile/src/components/ui/`, `apps/mobile/src/design/`).** Owns safe-area handling, keyboard insets, grouped containers, headers/bars, and touch targets. Platform or native-control splits live here or in layer 5. Leave system bars transparent so their glass and scroll-edge effects work.
5. **Native (`apps/mobile/modules/`, `apps/mobile/src/native/`).** Supplies native UIKit controls where JS chrome falls short (native menus, split-view / bar behavior, native media viewers).

## Selecting versus drilling in

Opening a destination has two distinct intents—do not blur them with raw `navigation.navigate`:

- **Select** switches the active detail view (for example, choosing a thread from the list). On Compact it pushes/replaces cleanly; on Medium/Expanded it updates the detail pane in place without piling duplicate routes onto the stack.
- **Drill in / Present** pushes a deeper view or opens a sheet/modal (`Pair`, `Settings`, inspector detail) so Back or dismiss always returns to the exact prior context.

With nothing open on Medium/Expanded, the top current thread is auto-selected. Auto-selected threads aren't marked read until the user engages with them, and until then a return to Compact closes them.

Use the explicit navigation helpers in `apps/mobile/src/router/navigation.ts`. Direct `navigation.navigate("Thread", ...)` is banned by lint (`crowbar/no-ambiguous-detail-navigation`).

## Traps

- **UIKit reports column changes late, or not at all.** Trust a column's own appear and disappear events, never the split host's inspector-hide event, which is dropped while the column is still in a window. The router stays the source of truth: reconcile UIKit's columns to it, so selection and an open inspector survive a fold.
- **Folding and rotation must preserve state.** Never key the entire workspace on width class or orientation; keep `MachineClient`, unsent drafts, and scroll anchors stable across Compact ↔ Medium ↔ Expanded transitions.
- **Scroll position while streaming and paging.** Following the bottom of a streaming turn must stop the moment the user scrolls up to read earlier content, and loading `Earlier turns` must preserve the visible turn's viewport offset (`maintainVisibleContentPosition`). The transcript's follow threshold is zero on purpose: any tolerance pulls a short drag up back to the end. `Earlier turns` is the list's first row, not its header: the list learns a header's height only after it is on screen and corrects the scroll only once the whole header is above the screen, so the turns would jump whenever it comes or goes.
- **Growth in a short thread.** A thread that doesn't fill the screen rests on the composer, so a row that grows would push the turns above it upward. `hold` in `features/Transcript.tsx` first turns the space above into part of the list's first row and remembers where the held turn stood. The space is then always worked out from that one place, never adjusted step by step, so older turns, the keyboard and late measurements can come in any order. Call `hold` before anything the reader opens in place. A button that removes text above itself, such as Show less, needs `holdBelow` instead, because holding the top of a turn that starts above the screen would carry the reader past what they were looking at.
- **Only UIKit knows where the keyboard is.** Keyboard notifications give its place at rest, so nothing in JS can follow a drag that dismisses it, and a JS animation beside it drifts. `KeyboardPage` places the dock and insets the scroll view behind it natively, in the layout pass UIKit runs inside the keyboard's own animation. A page only follows a keyboard that rose for a field of its own, so a sheet, an alert or a floating keyboard leaves the dock alone.
- **The transcript runs behind the dock, so its frame is not what the reader sees.** `scrollLength` is the whole frame. The height that counts is `visible` in `features/Transcript.tsx`, which leaves out what the dock and the keyboard cover. The list is told the same number with `reportContentInset`, and counts it as content below the last turn. That report comes when the dock comes to rest, after UIKit has moved the turns. In between, the native view alone keeps a short thread on the dock with a top inset, which goes away as the list's own space above the turns catches up.
- **Keyboard reachability.** Every screen with a composer or text input must keep the input and its primary submit/stop action visible above the iOS software keyboard without obscuring the active prompt or draft.
- **A field in a dock card can end up below its edge.** The card shrinks as the keyboard comes up, and a scroll that starts during that movement is cut short. `components/ui/PromptCard.tsx` scrolls to the field again once the keyboard has settled.
- **Who has the keyboard decides what the dock shows.** `components/ui/dockArrangement.ts` is the whole rule, and the dock and its cards size themselves from it. The composer never goes from under someone typing in it: a card that doesn't fit is a chip then, beside the composer if there is no room above it, and tapping the chip puts the keyboard away. In every other case an open card comes first, and the composer steps aside if both don't fit.
- **Sheet races on iOS.** Presenting a second modal or alert while a sheet is still dismissing races UIKit transitions; dismiss cleanly before presenting the next route.
- **The image viewer is a presentation the router cannot see.** The shell owns it, not the transcript row that opened it, because rows unmount. Go through `closeInspectorAndRun` before presenting anything, which closes the viewer too, and open it with `openImages`, which waits for an inspector sheet but leaves the column alone.
