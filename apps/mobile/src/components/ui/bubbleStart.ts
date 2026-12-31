import { LINE_BREAK } from "./composerForm";

/** What was written, or a passage it quotes. */
export type BubblePart = { readonly quoted: boolean; readonly text: string };

/**
 * UIKit lays out every line as a bubble opens, more than once. On an iPhone simulator that stops the app
 * for 0.4 seconds at 2,000 short lines, 1.8 at 5,000 and 33 at 21,800, but for 0.2 at 64 KB of long ones.
 */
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

/** Whether a bubble can hold all of a message. A larger one is read in the Inspector. */
export function fitsBubble(parts: readonly BubblePart[]) {
  const chars = parts.reduce((sum, { text }) => sum + text.length, 0);
  const count = parts.reduce((sum, { text }) => sum + text.split(LINE_BREAK).length, 0);
  return count <= MOST_LINES && chars <= MOST_CHARS;
}

/**
 * What a bubble that shows only `lines` lines mounts: all of a message that fits, so that Select All,
 * Copy and Quote take all. Of a larger one they take only this start. The Copy button always has the
 * whole message.
 */
export function bubbleStart(parts: readonly BubblePart[], lines: number): readonly BubblePart[] {
  if (fitsBubble(parts)) return parts;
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
