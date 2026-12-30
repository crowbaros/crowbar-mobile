import assert from "node:assert/strict";
import test from "node:test";
import {
  changedWords,
  copyLines,
  createPainter,
  encodeRows,
  parseDiff,
  syntaxKinds,
} from "../src/components/ui/diffDocument.ts";
import { splitPath } from "../src/components/ui/visibleText.ts";

type Row = { marker: string; number: number | null; word: string | null; text: string };

/** What the native view reads out of the text it is given. */
function drawn(diff: string): Row[] {
  const encoded = encodeRows(parseDiff(diff));
  if (!encoded) return [];
  return encoded.split("\n").map((row) => {
    const [marker, number, start, end, text, ...rest] = row.split("\t");
    assert.deepEqual(rest, [], "display text must not hold a tab");
    return {
      marker,
      number: number ? Number(number) : null,
      word: start ? text.slice(Number(start), Number(end)) : null,
      text,
    };
  });
}

test("every line of a diff keeps its text, number and marker, however lines end and wherever it was cut", () => {
  const texts = [
    "",
    "a\tb",
    "\tconst é = 1;",
    "🚢".repeat(450),
    "x".repeat(399) + "🚢y",
    "@@ -1 +1 @@",
  ];
  const endings = ["\n", "\r\n", "\r"];
  const kinds = [" ", "-", "+", "+", "-", " ", "+"];
  let diff = "";
  const expected: { marker: string; number: number; source: string; whole: string }[] = [];
  for (const [hunk, start] of [10, 400].entries()) {
    diff += `@@ -${start},4 +${start + hunk},5 @@\n`;
    let [before, after] = [start, start + hunk];
    for (const [i, marker] of kinds.entries()) {
      const source = texts[(i + hunk) % texts.length];
      const whole = source + endings[(i + hunk) % endings.length];
      diff += marker + whole;
      expected.push({ marker, number: marker === "-" ? before : after, source, whole });
      if (marker !== "+") before++;
      if (marker !== "-") after++;
    }
  }
  diff += "\\ No newline at end of file\n";

  for (let cut = 0; cut <= diff.length; cut++) {
    const source = diff.slice(0, cut);
    const content = parseDiff(source);
    const lines = drawn(source).reduce<Row[]>((whole, row) => {
      if (row.marker === "~") whole.at(-1)!.text += row.text;
      else whole.push(row);
      assert.ok(row.text.length <= 400, "a row is one bitmap");
      return whole;
    }, []);
    const code = lines.filter(({ marker }) => marker !== "@" && marker !== "\\");
    for (const [i, { marker, number }] of code.entries())
      assert.deepEqual([marker, number], [expected[i].marker, expected[i].number], `cut at ${cut}`);
    for (const [i, { text }] of code.slice(0, -1).entries())
      assert.equal(text.replace(/ +/g, " "), expected[i].source.replace(/\t/g, " "));
    const both = code.some((r) => r.marker === "+") && code.some((r) => r.marker === "-");
    const copied = copyLines(content, 0, content.rows.length - 1);
    const whole = expected.slice(0, Math.max(0, code.length - 1));
    assert.ok(
      copied.startsWith(whole.map((line) => (both ? line.marker : "") + line.whole).join("")),
      `cut at ${cut}`,
    );
  }
  const { added, deleted } = parseDiff(diff);
  assert.deepEqual([added, deleted], [6, 4]);
  assert.equal(drawn(diff).at(-1)?.text, "No newline at end of file");
});

test("hidden characters that reorder or break text are drawn in code and names, and copied as they are", () => {
  const bidi = "\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069";
  for (const hidden of [...bidi, "\u2028", "\u0007", "\u0085"]) {
    const line = `if (admin${hidden}) {}`;
    const diff = `@@ -0,0 +1 @@\n+${line}\n`;
    assert.equal(drawn(diff)[1].text, "if (admin\ufffd) {}", hidden.codePointAt(0)?.toString(16));
    assert.equal(copyLines(parseDiff(diff), 0, 1), line);
    assert.deepEqual(splitPath(`s${hidden}c/report${hidden}txt.js`), {
      name: "report\ufffdtxt.js",
      folder: "s\ufffdc",
    });
  }
});

test("copied lines keep the file's own line endings", () => {
  for (const ending of ["\n", "\r\n", "\r"]) {
    const diff = `@@ -1,2 +1,2 @@${"\n"}-a${ending}-b${ending}@@ -9 +9 @@${"\n"} c\n\\ No newline at end of file\n`;
    const content = parseDiff(diff);
    assert.equal(copyLines(content, 1, content.rows.length - 1), `a${ending}b${ending}c`);
  }
});

test("a header that is none is drawn without its tabs, which part the fields of a row", () => {
  assert.equal(drawn("@@\t-1\t+1 @@\n a\n")[0].text, "@@  -1  +1 @@");
});

test("a header with numbers nobody can count to keeps its text and numbers no line", () => {
  for (const number of ["9".repeat(10), "9".repeat(400)]) {
    const header = `@@ -${number},2 +1,2 @@`;
    const rows = drawn(`@@ -1 +1 @@\n a\n${header}\n-b\n+c\n`).filter(
      ({ marker }) => marker !== "~",
    );
    assert.ok(header.startsWith(rows[2].text) && rows[2].text.length > 10);
    assert.deepEqual(
      rows.map(({ marker, number: shown }) => [marker, shown]),
      [
        ["@", null],
        [" ", 1],
        ["@", null],
        ["-", null],
        ["+", null],
      ],
    );
  }
});

test("a change of line endings alone says so, and nothing else does, however the diff was cut", () => {
  const note = ", only line endings changed";
  const says = (diff: string) => drawn(diff)[0]?.text.endsWith(note) ?? false;
  const only = [
    "@@ -1,2 +1,2 @@\n-a\r\n-b\r\n+a\n+b\n",
    "@@ -1,2 +1,2 @@\n-a\r+a\r\n b\n",
    "@@ -1 +1 @@\n-a\r\n+a\n",
    "@@ -1,3 +1,3 @@\n-a\r\n+a\n b\n-c\r\n+c\n",
  ];
  for (const diff of only) {
    assert.ok(says(diff), JSON.stringify(diff));
    // The rest could hold any other change.
    for (let cut = 0; cut < diff.length; cut++)
      assert.ok(!says(diff.slice(0, cut)), JSON.stringify(diff.slice(0, cut)));
  }
  for (const diff of [
    "@@ -1,2 +1,2 @@\n-a\r\n-b\r\n+a\n+c\n",
    "@@ -1,2 +1 @@\n-a\r\n-b\r\n+a\n",
    "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n",
    "@@ -1 +1 @@\n a\r\n",
    "@@ -1,2 +1,2 @@\n-run()\r\n check()\n+run()\n",
    "@@ -1 +1 @@\n-foo\n+foo",
    "@@ -1 +1 @@\n-\n+",
  ])
    assert.ok(!says(diff), JSON.stringify(diff));
});

test("changed words match the desktop, and longer runs are only paired where the lines are alike", () => {
  const words = (...lines: string[]) =>
    drawn(["@@ -1,9 +1,9 @@", ...lines, ""].join("\n"))
      .slice(1)
      .map(({ word }) => word);
  assert.deepEqual(
    words(" context", "-The ferry leaves at dawn.", "+The ferry leaves at noon.", " context"),
    [null, "dawn", "noon", null],
  );
  assert.deepEqual(words("-Un café froid.", "+Un café chaud."), ["froid", "chaud"]);
  assert.deepEqual(words("-one", "-two", "+three"), [null, null, null]);
  assert.deepEqual(words("-one", "+two", "+three"), [null, null, null]);
  assert.deepEqual(words("-  one", "+  two"), [null, null], "a whole line needs no mark");
  assert.deepEqual(words("-const a = 1;", "-const b = 2;", "+const a = 20;", "+return total;"), [
    "1",
    null,
    "20",
    null,
  ]);
  assert.equal(changedWords("海", "海岸"), null);
  assert.deepEqual(changedWords("🚢 ferry", "⛴ ferry"), [0, 2]);
  assert.deepEqual(changedWords("🚢 ferry", "🚣 ferry"), [0, 2], "half of a character is no word");
});

test("colors of one side don't leak into the other, and painting in pieces equals painting at once", () => {
  const body = Array.from({ length: 300 }, (_, i) => ` const line${i} = "text"; // ${i}`);
  const diff = [
    "@@ -1,302 +1,302 @@",
    "-/* an old comment",
    "+const fresh = 1;",
    ...body,
    "@@ -900 +900 @@",
    "+const last = 2;",
    "",
  ].join("\n");
  const content = parseDiff(diff);
  function paint(views: readonly (readonly [number, number])[]) {
    const spans = new Set<string>();
    const queue: (() => void)[] = [];
    const painter = createPainter(
      content,
      "ts",
      (sent) => {
        for (let i = 0; i < sent.length; i += 4) {
          const [row, start, length, kind] = sent.slice(i, i + 4);
          spans.add(`${row} ${syntaxKinds[kind]} ${content.rows[row].text.substr(start, length)}`);
        }
      },
      (run) => void queue.push(run),
    );
    for (const [first, last] of views) {
      painter.show(first, last);
      queue.shift()?.();
    }
    for (let run = queue.shift(); run; run = queue.shift()) run();
    return spans;
  }
  const end = content.rows.length - 1;
  const whole = paint([[0, end]]);
  assert.ok(whole.has("2 keyword const"), "the added line is code, not the old comment");
  assert.ok(whole.has(`1 comment /* an old comment`));
  assert.ok(whole.has(`${end} keyword const`));
  assert.deepEqual(
    [
      ...paint([
        [0, 5],
        [40, 80],
        [200, 220],
        [10, 20],
        [0, end],
      ]),
    ].sort(),
    [...whole].sort(),
  );
  const jumped = paint([[end, end]]);
  assert.ok(jumped.has(`${end} keyword const`));
  assert.ok(!paint([[0, 5]]).has(`${end} keyword const`), "what is far away is not read");
});
