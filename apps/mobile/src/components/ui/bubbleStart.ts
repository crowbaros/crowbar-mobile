import { LINE_BREAK } from "./composerForm";

/** What was written, or a passage it quotes. */
export type BubblePart = { readonly quoted: boolean; readonly text: string };

/** Measured on an iPhone simulator: reading twice as many for accessibility takes eleven seconds. */
const MOST_LINES = 2000;
const MOST_CHARS = 64 * 1024;
/** Fills ten lines in the widest bubble. */
const START_CHARS = 2000;

const splitsPair = (text: string, at: number) => /[\udc00-\udfff]/.test(text[at] ?? "");
/** An accent, a skin tone or the joiner of an emoji belongs to the letter before it. */
const GOES_ON = /^(?:\p{M}|\u200d|[\u{1f3fb}-\u{1f3ff}])/u;
/** Two of these make a flag. */
const FLAG_HALVES = /[\u{1f1e6}-\u{1f1ff}]*$/u;

function splitsFlag(text: string, at: number) {
  const halves = (end: number) => FLAG_HALVES.exec(text.slice(0, end))![0].length / 2;
  return halves(at) % 2 === 1 && halves(at + 2) === halves(at) + 1;
}

function untilLetter(text: string, most: number) {
  if (text.length <= most) return text;
  let end = most;
  while (
    end > Math.max(0, most - 100) &&
    (splitsPair(text, end) ||
      splitsFlag(text, end) ||
      GOES_ON.test(text.slice(end, end + 2)) ||
      text[end - 1] === "\u200d")
  )
    end--;
  return text.slice(0, end > 0 && splitsPair(text, end) ? end - 1 : end);
}

/**
 * What a bubble that shows only `lines` lines mounts: all of it, so that Select All, Copy and Quote
 * take all, up to a size that is safe. Beyond that they take only this start until the bubble is
 * expanded. The Copy button always has the whole message.
 */
export function bubbleStart(parts: readonly BubblePart[], lines: number): readonly BubblePart[] {
  const chars = parts.reduce((sum, { text }) => sum + text.length, 0);
  const count = parts.reduce((sum, { text }) => sum + text.split(LINE_BREAK).length, 0);
  if (count <= MOST_LINES && chars <= MOST_CHARS) return parts;
  const start: BubblePart[] = [];
  // One line on top reaches under the fade at the end.
  let left = lines + 1;
  let room = START_CHARS;
  for (const { quoted, text } of parts) {
    if (left <= 0 || room <= 0) break;
    const shown = untilLetter(text, room).split(LINE_BREAK, left);
    start.push({ quoted, text: shown.join("\n") });
    left -= shown.length;
    room -= text.length;
  }
  return start;
}
