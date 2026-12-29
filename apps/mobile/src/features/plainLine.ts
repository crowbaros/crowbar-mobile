const BLOCK_MARKS = /^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+)+(?:\[[ xX]\]\s+)?/;
// A label and an address may each hold one more pair of their own brackets.
const LINK = /!?\[((?:[^[\]]|\[[^[\]]*\])*)\]\((?:[^()"]|"[^"]*"|\([^()]*\))*\)/y;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

type Mark = { readonly at: number; readonly both: boolean; left: number };

function runLength(text: string, at: number) {
  let end = at + 1;
  while (text[end] === text[at]) end++;
  return end - at;
}

/** Where the code that a run of backticks opens is closed by a run just as long, or -1. */
function codeEnd(text: string, from: number, length: number) {
  for (let at = text.indexOf("`", from); at >= 0; at = text.indexOf("`", at)) {
    const run = runLength(text, at);
    if (run === length) return at;
    at += run;
  }
  return -1;
}

/** Text without its code, link and emphasis marks. A mark that is not clearly one of those stays. */
function plainText(text: string): string {
  const parts: string[] = [];
  const open: Mark[] = [];

  function emphasis(at: number, length: number) {
    const mark = text[at]!;
    const before = text[at - 1] ?? " ";
    const after = text[at + length] ?? " ";
    // `snake_case` and `2*3*4` are more likely names and sums than emphasis.
    const inWord = WORD.test(before) && WORD.test(after) && (mark === "_" || length === 1);
    const opens = /\S/.test(after) && !inWord && (WORD.test(after) || !WORD.test(before));
    const closes = /\S/.test(before) && !inWord && (WORD.test(before) || !WORD.test(after));
    const both = opens && closes;
    let left = length;
    for (let i = open.length - 1; closes && left > 0 && i >= 0; i--) {
      const opener = open[i]!;
      if (parts[opener.at]![0] !== mark) continue;
      // Markdown's own rule, which keeps `src/**/*.ts` as it is.
      if ((both || opener.both) && (opener.left + left) % 3 === 0) continue;
      const taken = Math.min(opener.left, left);
      left -= taken;
      opener.left -= taken;
      parts[opener.at] = mark.repeat(opener.left);
      open.length = opener.left > 0 ? i + 1 : i;
    }
    if (left > 0 && opens) open.push({ at: parts.length, both, left });
    parts.push(mark.repeat(left));
  }

  for (let at = 0; at < text.length;) {
    const char = text[at]!;
    if (char === "\\" && PUNCTUATION.test(text[at + 1] ?? "")) {
      parts.push(text[at + 1]!);
      at += 2;
      continue;
    }
    if (char === "`") {
      const length = runLength(text, at);
      const end = codeEnd(text, at + length, length);
      if (end >= 0) parts.push(text.slice(at + length, end));
      at = end >= 0 ? end + length : at + length;
      continue;
    }
    if (char === "!" || char === "[") {
      LINK.lastIndex = at;
      const link = LINK.exec(text);
      if (link) {
        parts.push(plainText(link[1]!));
        at += link[0].length;
        continue;
      }
    }
    if (char === "*" || char === "_" || (char === "~" && text[at + 1] === "~")) {
      const length = runLength(text, at);
      emphasis(at, length);
      at += length;
      continue;
    }
    parts.push(char);
    at++;
  }

  // The end of a bold opening can be cut off. `**/*.ts` is not one.
  const [first] = open;
  if (first && first.left > 1 && first.at === 0 && WORD.test(parts[1] ?? "")) parts[0] = "";
  return parts.join("");
}

/** A line of Markdown as it reads, without the marks. Empty when it has nothing to read. */
export function plainLine(line: string) {
  if (/^\s*(?:`{3}|~{3})/.test(line)) return "";
  const content = line.replace(BLOCK_MARKS, "");
  return /^[-=*_|:\s]*$/.test(content) ? "" : plainText(content).trim();
}
