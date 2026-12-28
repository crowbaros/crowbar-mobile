# Design and UX

**Creative North Star:** CrowbarOS's *"Quiet surface. Sharp mind."* delivered with first-class native iOS ergonomics.

## Appearance and tokens

Crowbar mobile supports **System, Light, and Dark** appearances. (Warm Paper is intentionally excluded from mobile so every surface stays crisp across iOS Light and Dark.)

- Define all colors in `apps/mobile/src/design/tokens.ts` by semantic role—never raw hex/rgb literals in screens (`crowbar/no-raw-colors`):
  - Surfaces: `bg.canvas`, `bg.surface`, `bg.elevated`
  - Ink: `text.primary`, `text.muted`, `text.onAccent`
  - Structure & focus: `border.subtle`, `border.strong`, `focus`
  - Signal: `accent`, `agent`, `status.live`, `status.warn`, `status.danger`
- **Flexible typography and quiet surfaces:** Start from CrowbarOS Nullkeel neutrals and typography, but keep font families (`fonts.body`, `fonts.label`, `fonts.bold`, `fonts.mono`) and surface contrast tokens swappable so CrowbarOS's expanding font catalog and iOS legibility needs slot in without rewriting feature screens.
- Dark mode is designed on its own (deep blue-black canvas, lifted surfaces, quiet borders, slightly tempered accents), never an inverted light palette.

## Hierarchy and craft

- **One primary action per view.** Only the primary action gets a filled accent treatment. Everything else recedes through color and weight before shrinking size.
- **Group with space before boxes.** Avoid boxes inside boxes. Separate regions with one primary mechanism (background shift, subtle hairline, or spacing—not all three at once).
- **Spacing scale:** 4pt base (`4, 8, 12, 16, 24, 32`). Space between groups is at least twice the space inside a group.
- **Contrast and touch targets:** Minimum 4.5:1 for text (including muted text carrying meaning), 3:1 for icons, borders, and focus rings; minimum `44×44pt` touch targets for interactive controls; respect iOS Dynamic Type without clipping.
- **Copy:** Sentence case for headings, labels, and actions. Verbs that name the action (*"Archive thread"*, *"Forget machine"*, never *"OK"*). Errors state what happened and what to do next without blaming the user.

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
- Every primitive state (default, pressed, selected, disabled, loading, error) must be visible in the `catalog` preview scene and pass `pnpm ios:audit` in both Light and Dark.
