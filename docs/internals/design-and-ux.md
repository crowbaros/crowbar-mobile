# Design and UX

**Creative North Star:** CrowbarOS's _"Quiet surface. Sharp mind."_ delivered with first-class native iOS ergonomics.

Crowbar targets **iOS 26 and later**. The platform supplies the chrome (Liquid Glass) and the type (San Francisco); CrowbarOS supplies the accents, the calm, and the copy. This is the direction for all new work. Screens built before it move over in their own issues, so check the code for what exists today.

## Appearance and tokens

Crowbar mobile supports **System, Light, and Dark** appearances. (Warm Paper is intentionally excluded from mobile so every surface stays crisp across iOS Light and Dark.)

- Define all colors in `apps/mobile/src/design/tokens.ts` by semantic role—never raw hex/rgb literals in screens (`crowbar/no-raw-colors`). Pick a token for its role, not because its value happens to match.
- **Accents are CrowbarOS's and carry meaning.** Ice/Teal (`accent`: `#49D7E8` dark, `#086A78` light) marks the primary action, selection, and live state. Orchid (`agent`: `#E781D2` dark, `#981E87` light) marks the Agent and nothing else. Neither is decoration.
- Dark mode is designed on its own (deep blue-black canvas, lifted surfaces, quiet borders, slightly tempered accents), never an inverted light palette.

- The `diff` tokens are for diffs only. Syntax colors keep 4.5:1 on the line fills but not on the word fills, so changed words are drawn in `text.primary`. A `+` or `−` stands beside every colored line.

## Glass and content surfaces

- **Glass is for chrome that floats over content:** navigation bars, the sidebar, toolbars, the composer, and floating capsules. **Content stays opaque:** transcripts, list rows, cards, and code use the `bg` roles so long reading never depends on what scrolls behind.
- Prefer the glass UIKit gives standard bars, sidebars, and sheets. Do not paint an opaque or tinted background over them. For custom chrome use a native glass effect, never a JS blur or a translucent view posing as glass.
- The `glass` tokens are tints and edges for that native effect, not a material by themselves. Never stack glass on glass.
- Text and icons that carry meaning on glass use `text.primary` (or `text.onAccent` on `glass.prominent`). `text.muted` falls below 4.5:1, and the accent, agent, and status colors can fall below 3:1, when bright content passes behind them in Dark or dark content in Light. Never let color on glass be the only signal: pair it with a label in `text.primary`, or give it an opaque surface.
- Draw custom glass with `GlassSurface`, and put pieces that part or merge in one `GlassGroup`. Dissolve a piece with `visible`, never with opacity: UIKit stops drawing glass inside a faded view. Do not clip interactive glass, because its highlight grows past its edge.
- When Reduce Transparency is on, custom glass falls back to an opaque pair: `glass.solid` with `text.primary`, and for prominent controls `accent` with `text.onAccent`. Never put `text.onAccent` on `glass.solid`. System chrome handles this itself.

## Typography

- Use the system faces: **SF Pro** for interface and prose, **SF Mono** (`ui-monospace`) for code, commands, and paths. Do not bundle fonts; system type needs no loading gate and brings optical sizing and script coverage with it.
- System faces share one family name, so weight must be set explicitly. Spread a whole `typography` role (`...typography.label`) rather than setting `fontFamily` alone.
- Text scales with Dynamic Type. Never turn off font scaling to protect a layout; let the row wrap, stack, or grow.

## Hierarchy and craft

- **One primary action per view.** Only the primary action gets a filled accent treatment. Everything else recedes through color and weight before shrinking size.
- **Group with space before boxes.** Avoid boxes inside boxes. Separate regions with one primary mechanism (background shift, subtle hairline, or spacing—not all three at once).
- **Spacing scale:** 4pt base (`4, 8, 12, 16, 24, 32`). Space between groups is at least twice the space inside a group.
- **Contrast and touch targets:** Minimum 4.5:1 for text (including muted text carrying meaning), 3:1 for icons, borders, and focus rings; minimum `44×44pt` touch targets for interactive controls; respect iOS Dynamic Type without clipping.
- **Copy:** Sentence case for headings, labels, and actions. Verbs that name the action (_"Archive thread"_, _"Forget machine"_, never _"OK"_). Errors state what happened and what to do next without blaming the user.

## Conversation text

- The Agent's prose is full width with no box. What the person wrote sits in a quiet bubble on the trailing side.
- **Prose and code have separate selections.** One native selection runs through neighboring paragraphs, headings and lists. It ends at a code block, table, quote or note box, because the renderer draws each of those in its own view. A code block has its own selection, because it scrolls sideways and has a Copy button for the whole block.
- Code inside a list item is moved out to the top level, since the renderer can only draw plain text inside a list. The numbering carries on after it. The patched parser does this on its finished tree: do not rewrite Markdown source in JS, because every rule such a rewrite gets wrong corrupts code.
- **A diff is selected by whole lines.** A long press takes a line and a drag extends it. Copy leaves the `+` and `−` off unless the lines hold both sides, so that code pastes as code. A file's header has Copy path and Copy diff in its long-press menu.
- Keep what a reader opened in a transcript row outside the row, because rows unmount when they scroll away. `features/expansion.ts` holds it per turn for every kind of row.
- **A long message opens in place, and one too large for that in the Inspector.** `fitsBubble` decides by lines as well as by size: a bubble doesn't scroll by itself, so UIKit lays out all of it, and tens of thousands of short lines stop the app for half a minute.
- **Copy gives the source of the whole message or answer.** When the host cut it, the rest is read first. If that fails, the reader is asked before a part is copied. The newest copy wins, and one that is still loading is dropped when its thread, machine or access goes. There is no separate "Copy as Markdown", because the source is Markdown.
- **Only the run capsule above the composer says that a turn is working, or what goes on after it:** background commands that still run, messages that Lever hasn’t sent for some seconds, or, when nothing else goes on, what will wake the thread later. After a turn, its Stop asks first if that would drop queued messages. During a turn one tap stops it and drops them too, as on the desktop. The transcript says how a turn ended. Its clock runs from when this device saw the turn start, or else from the start the host names, and never changes from one to the other. Without a live connection the capsule says `Last seen working`, with no time and no Stop.
- A long press on text belongs to selection, so whole-text Copy joins the selection's own menu. Do not put a context menu interaction over a message or an answer. What else can be done with one is in a quiet `…` button (`MoreButton`): in place of the copy control beside a message, and after the controls below a reply. Where nothing can be forked, the copy control stays.
- A state from the protocol reaches the screen only through the typed records in `features/stateLabels.ts` (connection states: `layout/connection.ts`).

## Banned "button soup" anti-patterns

The original prototype built every screen out of one generic `<Action>` button. Never repeat that pattern:

- **List rows are rows, not buttons.** Thread items, project groups, and settings entries use inset grouped list rows with clear title/metadata hierarchy, subtle trailing indicators, and native swipe actions—never stacked rounded button blocks.
- **Filters and modes are segmented controls or native menus, not rows of toggle buttons.** Use native segmented controls or `UIMenu` popovers.
- **Pickers are native `UIMenu` or sheets, not inline expanding button accordions.** Selecting Harness, Model, Effort, Mode, or Project never pushes the page down with a vertical stack of buttons.
- **Folded work, reasoning, subagents, and changed files are quiet disclosure rows** (compact status indicator + concise title + disclosure chevron), opening inline detail or an inspector sheet—not accented action buttons.
- **Header chrome uses native navigation bar items and icons (SF Symbols)**, including a native `...` overflow menu for secondary thread actions, never custom text buttons jammed into headers.

## Primitive ownership

- All reusable UI primitives live in `apps/mobile/src/components/ui/`.
- Feature screens in `apps/mobile/src/features/` compose those primitives and **never** import raw `Pressable`, `Text`, or `TextInput` from `react-native` (`crowbar/no-raw-ui-primitives`) or override primitive surface/border/radius styles ad-hoc (`crowbar/no-primitive-restyle`).
- Add a thin native Expo module under `apps/mobile/modules/` when React Native cannot match native iOS feel (native `UIMenu`, segmented control, image viewer, composer editor).
- Every semantic token and primitive state (default, pressed, selected, disabled, loading, error) must be visible in the `catalog` preview scene and pass `pnpm ios:audit` in both Light and Dark.
