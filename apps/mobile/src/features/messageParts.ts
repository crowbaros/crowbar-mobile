export type MessagePart = { readonly quoted: boolean; readonly text: string };

/** Backticks after backticks on one line are inline code. */
const FENCE = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

/** Everything Markdown ends a line at, so a quote never seems to go on where it does not. */
const LINE_END = /\r\n?|\n/;

/** What the person wrote themselves, or the passage when they only quoted one. */
export function ownWords(message: string) {
  const parts = messageParts(message);
  const own = parts.filter(({ quoted }) => !quoted);
  return (own.length ? own : parts).map(({ text }) => text).join("\n\n");
}

/** Without the blank lines that the host puts around each passage. */
function trimmed(lines: readonly string[]) {
  let from = 0;
  let to = lines.length;
  while (from < to && !lines[from]!.trim()) from++;
  while (to > from && !lines[to - 1]!.trim()) to--;
  return lines.slice(from, to);
}

/**
 * Undoes how the host writes quotes into a message: every line of a passage after `> `, and an empty
 * one as `>`. A message without any comes back exactly as it is.
 */
export function messageParts(message: string): readonly MessagePart[] {
  const parts: { quoted: boolean; lines: string[] }[] = [];
  let fence = "";
  for (const line of message.split(LINE_END)) {
    const quoted = fence === "" && (line === ">" || line.startsWith("> "));
    if (!quoted) {
      const [, ticks, info, tildes, note] = FENCE.exec(line) ?? [];
      const marks = ticks ?? tildes ?? "";
      const rest = info ?? note ?? "";
      if (fence === "") fence = marks;
      else if (marks.startsWith(fence) && rest.trim() === "") fence = "";
    }
    const last = parts.at(-1);
    const text = quoted ? line.slice(2) : line;
    if (last?.quoted === quoted) last.lines.push(text);
    else parts.push({ quoted, lines: [text] });
  }
  if (!parts.some(({ quoted }) => quoted)) return [{ quoted: false, text: message }];
  return parts.flatMap(({ quoted, lines }): MessagePart[] => {
    const kept = quoted ? lines : trimmed(lines);
    return kept.length ? [{ quoted, text: kept.join("\n") }] : [];
  });
}
