export type MessagePart = { readonly quoted: boolean; readonly text: string };

/** Backticks after backticks on one line are inline code. */
const FENCE = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

/** Everything Markdown ends a line at, so a quote never seems to go on where it does not. */
const LINE_END = /\r\n?|\n/;

/** Each is a text view of its own, and any text can come in here. A person quotes far less often. */
const MOST_PARTS = 50;

/** What the person wrote themselves, or the passage when they only quoted one. */
export function ownWords(message: string) {
  const parts = readParts(message);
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
function readParts(message: string): readonly (MessagePart & { readonly from: number })[] {
  const parts: { quoted: boolean; from: number; lines: string[] }[] = [];
  let fence = "";
  for (const [from, line] of message.split(LINE_END).entries()) {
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
    else parts.push({ quoted, from, lines: [text] });
  }
  if (!parts.some(({ quoted }) => quoted)) return [{ quoted: false, from: 0, text: message }];
  return parts.flatMap(({ quoted, from, lines }) => {
    const kept = quoted ? lines : trimmed(lines);
    return kept.length ? [{ quoted, from, text: kept.join("\n") }] : [];
  });
}

/** The passages a message quotes and what stands between them. After many, the rest stays as written. */
export function messageParts(message: string): readonly MessagePart[] {
  const parts = readParts(message);
  const shown = parts.slice(0, MOST_PARTS - (parts.length > MOST_PARTS ? 1 : 0));
  const next = parts[shown.length];
  const rest = next && trimmed(message.split(LINE_END).slice(next.from)).join("\n");
  return [
    ...shown.map(({ quoted, text }) => ({ quoted, text })),
    ...(rest === undefined ? [] : [{ quoted: false, text: rest }]),
  ];
}
