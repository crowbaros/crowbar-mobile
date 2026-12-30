import { spacing } from "../../design/tokens";

/** Who has the keyboard. */
export type DockFocus = "composer" | "prompt" | null;

export const DOCK_GAP = spacing.sm;
export const CHIP_HEIGHT = 44;
/** A line of a suggested message, and the space above and below its two lines. */
export const CHIP_LINE = 20;
export const CHIP_PADDING = spacing.sm;
export const CARD_HEADER = 44;
const STATUS_HEIGHT = 44;
/** Around a card's buttons, above and below. */
const FOOTER_PADDING = spacing.md + spacing.lg;

/** At larger text the buttons of a card stand on top of each other. */
export const stacksButtons = (fontScale: number) => fontScale >= 1.4;

/** A line of the text that says what a card is about. */
export const leastText = (fontScale: number) => Math.max(44, 23 * fontScale);

/** The status line of a card with the gap below it. Its text grows to twice its size at most. */
export const statusHeight = (fontScale: number) => 20 * Math.min(fontScale, 2) + 12;

/** The header, a line of text and one whole button. A card with less than this isn't worth showing. */
export function leastCard(fontScale: number) {
  // Large text breaks most labels in two.
  const lines = fontScale >= 2 ? 2 : 1;
  const button = Math.max(44, 20 * fontScale * lines + 16);
  return CARD_HEADER + leastText(fontScale) + FOOTER_PADDING + button;
}

/**
 * What the thread is doing gives way to a long draft where a keyboard leaves little room. It would
 * reach into the bar at the top, and the composer's own button can stop the turn too.
 */
export const hasStatusRoom = (room: number, composer: number) =>
  composer + DOCK_GAP + STATUS_HEIGHT <= room;

/**
 * A suggested message goes only where a line of the conversation it is about stays in view, which it
 * doesn't above a keyboard on a phone held sideways.
 */
export const hasSuggestionRoom = (room: number, fontScale: number) =>
  Math.max(CHIP_HEIGHT, 2 * CHIP_LINE * fontScale + 2 * CHIP_PADDING) +
    2 * (DOCK_GAP + leastText(fontScale)) +
    2 * spacing.md <=
  room;

/** About six rows. More would hide the conversation that a command is about. */
const MENU_MOST = 336;

/** Around the rows of the menu, so that a highlight follows the curve of the glass. */
export const MENU_INSET = 6;

/**
 * What the menu may take between the composer and the bar, and its gap to the composer. Above a
 * keyboard on a phone held sideways only `tight` rows fit, with one line each and hardly a gap. When
 * not even one of those does, there is no menu.
 */
export function menuRoom({
  room,
  composer,
  fontScale,
}: {
  readonly room: number;
  /** The height of the whole capsule. */
  readonly composer: number;
  readonly fontScale: number;
}) {
  const left = room - composer;
  const height = Math.min(left - 2 * DOCK_GAP, MENU_MOST);
  if (height >= 40 * fontScale + 12 + 2 * MENU_INSET)
    return { height, gap: DOCK_GAP, tight: false };
  const most = left - spacing.xs;
  if (most < Math.max(44, 22 * fontScale + 12)) return null;
  return { height: most, gap: spacing.xs, tight: true };
}

/** Up to this height the dock may take all the room there is, as it must above a keyboard. */
const ALWAYS = 420;
const SHARE = 0.7;

/**
 * Who gets the room between the bars and the keyboard. The composer never goes from under someone
 * typing in it, so a card that doesn't fit beside it is a chip until the keyboard goes. In every
 * other case an open card comes first, and the composer steps aside when both don't fit.
 */
export function arrangeDock({
  room,
  composer: composerHeight,
  fontScale,
  focus,
  collapsed,
}: {
  readonly room: number;
  /** The height of all that is below the card, or 0 when there is none. */
  readonly composer: number;
  readonly fontScale: number;
  readonly focus: DockFocus;
  /** The person put the card away. */
  readonly collapsed: boolean;
}) {
  const taken = composerHeight > 0 ? composerHeight + DOCK_GAP : 0;
  const left = room - taken;
  const least = leastCard(fontScale);
  // A field needs room for what it asks, not just for itself.
  const together = left >= (focus === "prompt" ? Math.max(least, ALWAYS) : least);
  const card = !collapsed && (together || focus !== "composer");
  const composer = !card || together;
  // Part of the conversation stays in view wherever there is room for it.
  const cap = stacksButtons(fontScale) ? room : Math.max(room * SHARE, Math.min(room, ALWAYS));
  const height = composer ? Math.max(cap - taken, Math.min(least, left)) : cap;
  return {
    card,
    composer,
    /** What the card may take. */
    height,
    /** The buttons stay put under the text. Without room for that, they scroll with it. */
    pinned: height >= least,
    /** The chip goes above the composer, or next to it where a keyboard leaves room for no more. */
    chip: left >= CHIP_HEIGHT ? ("above" as const) : ("beside" as const),
  };
}
