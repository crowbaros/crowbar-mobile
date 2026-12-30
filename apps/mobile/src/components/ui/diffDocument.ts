import { createLineReader, workBudget, type SyntaxKind } from "./highlight";
import { visibleText } from "./visibleText";

type DiffRowKind = "hunk" | "context" | "added" | "deleted" | "note";

/** `start` and `end` are in the diff's text, without the line's marker and its ending. */
type DiffLine = { readonly kind: DiffRowKind; readonly start: number; readonly end: number };

/** What is drawn as one row: a line, or a piece of a very long one. */
type DiffRow = {
  /** Index into `lines`. */
  readonly line: number;
  /** Where this row starts in its line's display text. */
  readonly at: number;
  readonly number: number | null;
  readonly text: string;
  /** The changed words, as a range of `text`. */
  readonly word: Range | null;
};

type Range = readonly [start: number, end: number];

export type DiffContent = {
  readonly source: string;
  readonly lines: readonly DiffLine[];
  readonly rows: readonly DiffRow[];
  /** Line indexes, both included. The header is left out. */
  readonly hunks: readonly { readonly first: number; readonly last: number }[];
  readonly added: number;
  readonly deleted: number;
};

// Lever compares files of up to 16,384 lines. Longer numbers would lose digits, or not be numbers at all.
const HEADER = /^@@ -(\d{1,9})(?:,(\d{1,9}))? \+(\d{1,9})(?:,(\d{1,9}))? @@/;
const TAB_WIDTH = 4;
/** One row is one bitmap, and a minified file can be a single line of 64 KB. */
const ROW_LENGTH = 400;
const LONGEST_RUN = 64;

const kinds: Readonly<Record<string, DiffRowKind>> = {
  "@": "hunk",
  "+": "added",
  "-": "deleted",
  "\\": "note",
};

const markers: Readonly<Record<DiffRowKind, string>> = {
  hunk: "@",
  context: " ",
  added: "+",
  deleted: "-",
  note: "\\",
};

function displayText(text: string) {
  const safe = visibleText(text);
  if (!safe.includes("\t")) return safe;
  let shown = "";
  for (const [index, part] of safe.split("\t").entries()) {
    if (index > 0) shown += " ".repeat(TAB_WIDTH - (shown.length % TAB_WIDTH));
    shown += part;
  }
  return shown;
}

/** The desktop's label for a hunk's place in the old and the new file. */
function hunkLabel(header: RegExpExecArray) {
  const lines = (start: string, count = "1") => {
    if (Number(count) === 0) return null;
    if (Number(count) === 1) return `Line ${start}`;
    return `Lines ${start}–${Number(start) + Number(count) - 1}`;
  };
  const before = lines(header[1], header[2]);
  const after = lines(header[3], header[4]);
  if (before && after && before !== after) return `${before} → ${after}`;
  return before ?? after ?? header[0];
}

const isHigh = (unit: number) => unit >= 0xd800 && unit < 0xdc00;
const isLow = (unit: number) => unit >= 0xdc00 && unit < 0xe000;

/** How much two lines have in common at their start, and then at their end, in whole characters. */
function commonEnds(line: string, other: string) {
  const shorter = Math.min(line.length, other.length);
  let prefix = 0;
  while (prefix < shorter && line[prefix] === other[prefix]) prefix++;
  if (prefix > 0 && isHigh(line.charCodeAt(prefix - 1))) prefix--;
  let suffix = 0;
  while (suffix < shorter - prefix && line.at(-1 - suffix) === other.at(-1 - suffix)) suffix++;
  if (suffix > 0 && isLow(line.charCodeAt(line.length - suffix))) suffix--;
  return { prefix, suffix };
}

function characterClass(character: string) {
  if (/[\p{L}\p{M}\p{N}_]/u.test(character)) return "word";
  return /\s/.test(character) ? "space" : "other";
}

/** Grows a range to the whole words, or runs of spaces or signs, at its two ends. */
function wholeWords(line: string, start: number, end: number): Range {
  const at = (index: number) => {
    const low = index > 0 && isLow(line.charCodeAt(index));
    return String.fromCodePoint(line.codePointAt(low ? index - 1 : index)!);
  };
  const first = characterClass(at(start));
  while (start > 0 && characterClass(at(start - 1)) === first) start--;
  const last = characterClass(at(end - 1));
  while (end < line.length && characterClass(at(end)) === last) end++;
  return [start, end];
}

/** The words of `line` that are not in `other`, or null when that is nothing or all of it. */
export function changedWords(line: string, other: string): Range | null {
  const { prefix, suffix } = commonEnds(line, other);
  const end = line.length - suffix;
  if (prefix >= end) return null;
  const [from, to] = wholeWords(line, prefix, end);
  return line.slice(0, from).trim() || line.slice(to).trim() ? [from, to] : null;
}

/** In a longer run, lines are paired only by their order, so a pair must also look like one. */
function alike(line: string, other: string) {
  const { prefix, suffix } = commonEnds(line, other);
  return (prefix + suffix) * 3 >= Math.max(line.length, other.length);
}

function wordChanges(lines: readonly DiffLine[], shown: readonly string[]) {
  const words = new Map<number, Range | null>();
  let removed: number[] = [];
  let added: number[] = [];
  function settle() {
    if (removed.length === added.length && removed.length <= LONGEST_RUN) {
      for (const [index, before] of removed.entries()) {
        const after = added[index];
        if (removed.length > 1 && !alike(shown[before], shown[after])) continue;
        words.set(before, changedWords(shown[before], shown[after]));
        words.set(after, changedWords(shown[after], shown[before]));
      }
    }
    removed = [];
    added = [];
  }
  for (const [index, { kind }] of lines.entries()) {
    if (kind === "note") continue;
    if (kind === "added") added.push(index);
    else if (kind !== "deleted" || added.length) settle();
    if (kind === "deleted") removed.push(index);
  }
  settle();
  return words;
}

/** Where only the ends of the lines differ, both sides look the same. A hunk that the host may have cut says nothing. */
function onlyEndings(source: string, header: DiffLine, lines: readonly DiffLine[]) {
  const without = (other: DiffRowKind) =>
    lines.filter(({ kind }) => kind !== other && kind !== "note");
  const [before, after] = [without("added"), without("deleted")];
  const counts = HEADER.exec(source.slice(header.start - 1, header.end));
  const whole =
    before.length === Number(counts?.[2] ?? 1) &&
    after.length === Number(counts?.[4] ?? 1) &&
    // Its last line can be cut too, even between the two characters of its ending.
    (lines.at(-1)!.end < source.length - 2 || source.endsWith("\n"));
  const text = ({ start, end }: DiffLine) => source.slice(start, end);
  const ending = ({ end }: DiffLine) => /\r?\n?/.exec(source.slice(end, end + 2))![0];
  return (
    whole &&
    before.length === after.length &&
    before.every((line, i) => text(line) === text(after[i])) &&
    before.some((line, i) => ending(line) !== ending(after[i]))
  );
}

/** Reads a whole unified diff. The host can cut it anywhere, also within its first line. */
export function parseDiff(source: string): DiffContent {
  const lines: DiffLine[] = [];
  const shown: string[] = [];
  const numbers: (number | null)[] = [];
  const hunks: { first: number; last: number }[] = [];
  let open: { first: number; last: number } | null = null;
  let next: { old: number; new: number } | null = null;
  let added = 0;
  let deleted = 0;

  function read(start: number, end: number) {
    const kind = kinds[source[start]] ?? "context";
    const index = lines.length;
    if (kind === "hunk") {
      const header = HEADER.exec(source.slice(start, end));
      // Without a header that can be read, the lines below it have no numbers.
      next = header && { old: Number(header[1]), new: Number(header[3]) };
      open = null;
      // The host can cut a diff within its last header.
      if (!header && end === source.length) return;
      lines.push({ kind, start: start + 1, end });
      shown.push(header ? hunkLabel(header) : displayText(source.slice(start, end)));
      numbers.push(null);
      return;
    }
    const marked = start < end && source[start] === markers[kind];
    lines.push({ kind, start: marked ? start + 1 : start, end });
    shown.push(
      kind === "note"
        ? "No newline at end of file"
        : displayText(source.slice(marked ? start + 1 : start, end)),
    );
    numbers.push(next && kind !== "note" ? (kind === "deleted" ? next.old : next.new) : null);
    if (kind === "added") added++;
    if (kind === "deleted") deleted++;
    if (next && kind !== "note") {
      if (kind !== "added") next.old++;
      if (kind !== "deleted") next.new++;
    }
    if (open) open.last = index;
    else hunks.push((open = { first: index, last: index }));
  }

  let start = 0;
  // A line can also end at a lone carriage return, with the next marker right behind it.
  for (const ending of source.matchAll(/\r\n|\n|\r/g)) {
    read(start, ending.index);
    start = ending.index + ending[0].length;
  }
  if (start < source.length) read(start, source.length);

  for (const { first, last } of hunks) {
    const header = lines[first - 1];
    if (header?.kind === "hunk" && onlyEndings(source, header, lines.slice(first, last + 1)))
      shown[first - 1] += ", only line endings changed";
  }
  const words = wordChanges(lines, shown);
  const rows = shown.flatMap((text, line) =>
    split(text).map(([from, to]): DiffRow => {
      const word = words.get(line);
      const inRow = word && word[0] < to && word[1] > from;
      return {
        line,
        at: from,
        number: from === 0 ? numbers[line] : null,
        text: text.slice(from, to),
        word: inRow ? [Math.max(word[0], from) - from, Math.min(word[1], to) - from] : null,
      };
    }),
  );
  return { source, lines, rows, hunks, added, deleted };
}

function split(text: string): Range[] {
  const pieces: Range[] = [];
  let from = 0;
  do {
    let to = Math.min(from + ROW_LENGTH, text.length);
    if (to < text.length && isHigh(text.charCodeAt(to - 1))) to--;
    pieces.push([from, to]);
    from = to;
  } while (from < text.length);
  return pieces;
}

/**
 * The rows for the native view, one a line: marker, number, start and end of the changed words, text, with a tab
 * between them. A row that continues the one above has `~` for its marker. Display text holds no tab or newline.
 */
export function encodeRows({ lines, rows }: DiffContent): string {
  return rows
    .map(({ line, at, number, text, word }) => {
      const marker = at > 0 ? "~" : markers[lines[line].kind];
      return `${marker}\t${number ?? ""}\t${word?.[0] ?? ""}\t${word?.[1] ?? ""}\t${text}`;
    })
    .join("\n");
}

/** Whole lines as they are in the file, with its line endings. Markers are only kept where both sides are in the range. */
export function copyLines(content: DiffContent, firstRow: number, lastRow: number): string {
  const { source, lines, rows } = content;
  const first = rows[firstRow]?.line ?? 0;
  const last = rows[lastRow]?.line ?? lines.length - 1;
  const copied = lines
    .slice(first, last + 1)
    .filter(({ kind }) => kind !== "hunk" && kind !== "note");
  const both = ["added", "deleted"].every((side) => copied.some(({ kind }) => kind === side));
  return copied
    .map(({ kind, start, end }, index) => {
      const line = (both ? markers[kind] : "") + source.slice(start, end);
      if (index === copied.length - 1) return line;
      return line + (source.startsWith("\r\n", end) ? "\r\n" : source[end]);
    })
    .join("");
}

/** In the order of the colors that the native view gets. */
export const syntaxKinds = [
  "keyword",
  "string",
  "number",
  "comment",
  "function",
  "type",
] as const satisfies readonly SyntaxKind[];

const ROWS_BEFORE = 60;
const ROWS_AFTER = 120;
const LINES_PER_STEP = 40;

/**
 * Colors the rows around those on screen. A mode has to read a hunk from its start, so it reads on a few lines at a
 * time and lets touches through in between. The two sides of a hunk have a reader each, or a comment that was only
 * opened in the old file would color the new one.
 */
export function createPainter(
  { lines, rows, hunks }: DiffContent,
  language: string,
  /** Row, start, length and index into `syntaxKinds`, one span after the other. */
  send: (spans: number[]) => void,
  later: (run: () => void) => void = (run) => void setTimeout(run, 0),
) {
  const budget = workBudget(2);
  const readers = hunks.map(({ first }) => ({
    next: first,
    before: createLineReader(language, budget),
    after: createLineReader(language, budget),
  }));
  const firstRows: number[] = [];
  for (const [index, { line, at }] of rows.entries()) if (at === 0) firstRows[line] = index;
  let wanted: Range = [0, -1];
  let waiting = false;
  let stopped = false;

  function paint(line: number, reader: (typeof readers)[number], spans: number[]) {
    const { kind } = lines[line];
    if (kind === "note") return;
    const pieces: DiffRow[] = [];
    let row = firstRows[line];
    for (; rows[row]?.line === line; row++) pieces.push(rows[row]);
    const text = pieces.map((piece) => piece.text).join("");
    if (kind === "context") reader.before(text, () => {});
    const read = kind === "deleted" ? reader.before : reader.after;
    read(text, (start, end, color) => {
      if (!color) return;
      for (const [index, { at, text: part }] of pieces.entries()) {
        const from = Math.max(start, at);
        const to = Math.min(end, at + part.length);
        if (from < to)
          spans.push(firstRows[line] + index, from - at, to - from, syntaxKinds.indexOf(color));
      }
    });
  }

  function step() {
    waiting = false;
    if (stopped) return;
    const [first, last] = wanted;
    const index = hunks.findIndex(
      (hunk, i) =>
        hunk.last >= first && hunk.first <= last && readers[i].next <= Math.min(last, hunk.last),
    );
    if (index < 0) return;
    const reader = readers[index];
    const end = Math.min(last, hunks[index].last, reader.next + LINES_PER_STEP - 1);
    const spans: number[] = [];
    for (; reader.next <= end; reader.next++) paint(reader.next, reader, spans);
    if (spans.length) send(spans);
    schedule();
  }

  function schedule() {
    if (waiting) return;
    waiting = true;
    later(step);
  }

  return {
    show(firstRow: number, lastRow: number) {
      const first = rows[Math.max(0, firstRow - ROWS_BEFORE)];
      const last = rows[Math.min(rows.length - 1, lastRow + ROWS_AFTER)];
      if (!first || !last) return;
      wanted = [first.line, last.line];
      schedule();
    },
    stop() {
      stopped = true;
    },
  };
}
