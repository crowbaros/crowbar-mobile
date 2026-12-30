import type { ChangedFile, FileDiff } from "@crowbar/contracts";

type SampleFile = ChangedFile & {
  readonly diff: string | "binary" | "unavailable";
  readonly truncated?: boolean;
};

const PAGE = 32 * 1024;
const kindOf = { "+": "added", "-": "deleted", "~": "modified" } as const;

function file(mark: keyof typeof kindOf, path: string, ...diff: string[]): SampleFile {
  return { path, kind: kindOf[mark], diff: diff.join("\n") + (diff.length ? "\n" : "") };
}

const board = [
  "@@ -1,9 +1,8 @@",
  ' import { useState } from "react";',
  "-/* The board used to poll. Remove once the feed is live:",
  "-   const every = 30_000; */",
  '+import { subscribe } from "./feed";',
  ' import { Row } from "./Row";',
  " ",
  "-const visibleRows = 6;",
  "+const visibleRows = 8;",
  ' const title = "Départs · 出発 日本 🚆";',
  " ",
  " export function Board({ station }: BoardProps) {",
  "@@ -24,6 +23,8 @@",
  "   return (",
  "     <section aria-label={title}>",
  "-      {rows.slice(0, visibleRows).map((row) => <Row key={row.id} {...row} />)}",
  "+      {rows.slice(0, visibleRows).map((row) => <Row key={row.trip} {...row} />)}",
  '+\t\t\t<Notice when={late} text="Trains towards Harbour East leave from platform 9 until the works at Lake Street end. Allow five more minutes for the walk, follow the blue signs past the ticket hall, and ask the staff at the gate for the lift." />',
  "+      <Clock />",
  "     </section>",
  "   );",
  " }",
];

const time = [
  "@@ -0,0 +1,11 @@",
  "+/** Minutes until a departure, never below zero. */",
  "+export function minutesUntil(departure: Date, now: Date): number {",
  "+  const left = departure.getTime() - now.getTime();",
  "+  return Math.max(0, Math.round(left / 60_000));",
  "+}",
  "+",
  "+export function clock(time: Date): string {",
  '+  const hours = String(time.getHours()).padStart(2, "0");',
  '+  const minutes = String(time.getMinutes()).padStart(2, "0");',
  "+  return `${hours}:${minutes}`;",
  "+}",
];

const clock = [
  "@@ -1,6 +0,0 @@",
  "-// Replaced by src/departures/time.ts",
  "-function pad(n) {",
  "-  return n < 10 ? '0' + n : String(n);",
  "-}",
  "-",
  "-module.exports = { pad };",
  "\\ No newline at end of file",
];

const fares = [
  "@@ -12,4 +12,4 @@",
  '   { id: "centre", price: 240 },',
  '-  { id: "harbour", price: 310 },',
  '+  { id: "harbour", price: 325 },',
  '   { id: "airport", price: 890 },',
  " ];",
];

const routeCard = [
  "@@ -18,7 +18,7 @@",
  "   return (",
  "     <Card>",
  "       <Departure trip={next} />",
  "-      <Text numberOfLines={1}>{next.destination}</Text>",
  "+      <Text numberOfLines={2}>{next.destination}</Text>",
  "       <Platform value={next.platform} />",
  "       <Walk minutes={next.walk} />",
  "     </Card>",
];

const routeCardTest = [
  "@@ -0,0 +1,7 @@",
  '+import { render } from "./render";',
  "+",
  '+test("a long station name wraps onto a second line", () => {',
  '+  const card = render({ destination: "Harbour East and the ferry terminal" });',
  "+  assert.equal(card.lines, 2);",
  "+  assert.equal(card.clipped, false);",
  "+});",
];

export const importFiles = [
  "calendar",
  "routes",
  "stops",
  "transfers",
  "platforms",
  "holidays",
  "fares",
];

function importer(name: string, index: number) {
  return file(
    "~",
    `src/import/${name}.ts`,
    `@@ -${8 + index},4 +${8 + index},${4 + index} @@`,
    ` export async function import_${name}(file: string) {`,
    "-  for (const trip of trips) await readFile(file);",
    "+  const text = await readFile(file);",
    ...Array.from({ length: index }, (_, i) => `+  check(text, ${i + 1});`),
    `   return parse_${name}(text);`,
    " }",
  );
}

const LONG_HUNKS = 57;

/** 2,900 rows in 64 KB, in hunks of changed and kept lines. Four of these are about all that a turn can hold. */
function longDiff(seed: number) {
  const lines: string[] = [];
  for (let hunk = 0; hunk < LONG_HUNKS; hunk++) {
    const start = hunk * 90 + seed + 1;
    lines.push(`@@ -${start},38 +${start},38 @@`);
    for (let i = 0; i < 38; i++) {
      const n = start + i;
      if (i % 19 < 13) {
        lines.push(n % 5 ? ` stop(${n}, "track ${n % 9}");` : ` // zone ${n % 7}, line ${n}`);
      } else if (i % 19 === 13) {
        for (let k = 0; k < 6; k++) lines.push(`-let t${n + k} = at(${(n + k) % 60});`);
        for (let k = 0; k < 6; k++) lines.push(`+let t${n + k} = at(${(n + k + 7) % 60});`);
      }
    }
  }
  return lines;
}

/** The files each thread's changed turn lists, by thread. */
export const sampleDiffs: Record<string, readonly SampleFile[]> = {
  thread: [
    file("~", "src/RouteCard.tsx", ...routeCard),
    file("+", "test/RouteCard.test.ts", ...routeCardTest),
  ],
  work: importFiles.map(importer),
  images: [
    file("~", "src/RouteCard.tsx", ...routeCard),
    file("+", "test/RouteCard.test.ts", ...routeCardTest),
  ],
  attachments: [file("~", "src/RouteCard.tsx", ...routeCard)],
  changes: [
    file("~", "src/departures/Board.tsx", ...board),
    file("+", "src/departures/time.ts", ...time),
    file("-", "src/legacy/clock.js", ...clock),
    { path: "assets/platform.png", kind: "modified", diff: "binary" },
    { path: "data/timetable.json", kind: "modified", diff: "unavailable" },
    file("+", "src/empty.txt"),
    {
      path: "docs/notes.md",
      kind: "added",
      diff: "@@ -0,0 +1,900 @@\n+# Station notes\n+\n+- The clock over gate 2 runs a minute fa",
      truncated: true,
    },
    file("~", "src/fares.ts", ...fares),
  ],
  "changes-long": ["north", "south", "harbour", "airport"].map((region, i) =>
    file("~", `src/timetable/${region}.ts`, ...longDiff(i * 3)),
  ),
};

const bytesOf = (character: string) => {
  const point = character.codePointAt(0)!;
  return point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
};

/** A page as the host cuts it: up to 32 KiB of UTF-8 that ends after a line feed if it holds one. */
export function diffPage({ diff, truncated = false }: SampleFile, offset: number): FileDiff {
  if (diff === "binary" || diff === "unavailable") return { type: diff };
  let at = 0;
  let start = -1;
  let cut = { text: diff.length, offset: 0 };
  let position = 0;
  for (const character of diff) {
    if (at === offset) start = position;
    const next = at + bytesOf(character);
    if (start >= 0 && next - offset > PAGE)
      return {
        type: "text",
        text: diff.slice(start, cut.text),
        next_offset: cut.offset,
        truncated,
      };
    at = next;
    position += character.length;
    if (character === "\n") cut = { text: position, offset: at };
  }
  return { type: "text", text: diff.slice(Math.max(0, start)), next_offset: null, truncated };
}
