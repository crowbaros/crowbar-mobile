/** What was written, or a passage it quotes. */
export type BubblePart = { readonly quoted: boolean; readonly text: string };

/** More than ten lines hold, even in the widest bubble with the smallest text. */
const CHARS_IN_LINES = 2000;

/**
 * What a bubble that shows only `lines` lines has to mount. iOS lays out every line of a text view,
 * also those out of sight, and any text can come in here: ten thousand of them stop the app.
 */
export function bubbleStart(parts: readonly BubblePart[], lines: number): readonly BubblePart[] {
  // Every part takes a line or more. One line on top reaches under the fade at the end.
  return parts.slice(0, lines + 1).map(({ quoted, text }) => ({
    quoted,
    text: text
      .slice(0, CHARS_IN_LINES)
      .split("\n", lines + 1)
      .join("\n"),
  }));
}
