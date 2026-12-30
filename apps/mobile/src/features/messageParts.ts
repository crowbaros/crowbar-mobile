export type MessagePart = { readonly quoted: boolean; readonly text: string };

/** Backticks after backticks on one line are inline code. */
const FENCE = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

/**
 * Undoes how the host writes quotes into a message: every line of a passage after `> `, and an empty
 * one as `>`. A message without any comes back exactly as it is.
 */
export function messageParts(message: string): readonly MessagePart[] {
  const parts: { quoted: boolean; lines: string[] }[] = [];
  let fence = "";
  for (const line of message.split("\n")) {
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
    const text = lines.join("\n");
    if (quoted) return [{ quoted, text }];
    // The host puts a blank line around each passage.
    const own = text.replace(/^(?:[^\S\n]*\n)+/, "").replace(/(?:\n[^\S\n]*)+$/, "");
    return own.trim() ? [{ quoted, text: own }] : [];
  });
}
