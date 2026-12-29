import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHighlighter } from "../src/components/ui/highlight.ts";
import { mayOpenLink, posesAsAnotherSite } from "../src/features/links.ts";

// The parser is the library's C++ with our patch, so the tests run that and not a copy of its rules.
const built = mkdtempSync(join(tmpdir(), "crowbar-markdown-"));
before(() => {
  const cpp = join(import.meta.dirname, "../node_modules/react-native-enriched-markdown/cpp");
  const c = ["enrmrkd.c", "enrmrkd-entity.c"].map((file) => join(cpp, "enrmrkd", file));
  execFileSync("cc", ["-w", "-c", ...c], { cwd: built });
  execFileSync(
    "c++",
    [
      "-std=c++17",
      `-I${join(cpp, "parser")}`,
      `-I${join(cpp, "enrmrkd")}`,
      join(cpp, "parser/MD4CParser.cpp"),
      join(import.meta.dirname, "outline.cpp"),
      "enrmrkd.o",
      "enrmrkd-entity.o",
      "-o",
      "outline",
    ],
    { cwd: built },
  );
});
after(() => rmSync(built, { recursive: true }));

function outline(...lines: string[]) {
  const input = lines.join("\n");
  return execFileSync(join(built, "outline"), { input, encoding: "utf8" }).trimEnd().split("\n");
}

test("only web and email addresses may leave the app", () => {
  for (const url of [
    "https://example.org",
    "HTTP://example.org:8080/a?b=c#d",
    "https://example.org/@handle/é",
    "mailto:station@example.org?subject=Hi",
  ])
    assert.equal(mayOpenLink(url), true, url);
  for (const url of [
    "",
    "crowbar://pair?grant=x",
    "crowbar-dev://preview/thread",
    "javascript:alert(1)",
    "JavaScript:alert(1)//https://example.org",
    "java\nscript:alert(1)",
    "file:///etc/passwd",
    "tel:+15550100",
    "sms:+15550100",
    "data:text/html,https://example.org",
    "//example.org",
    "src/RouteCard.tsx",
    "https:example.org",
    "https:///example.org",
    "https://",
    " https://example.org",
    "https://example.org/a b",
    "https://example.org/\u0000",
    "https://example.org\\@evil.example",
    "https://example.org@evil.example",
    "mailto:",
    "mailto:?bcc=evil@example.org",
  ])
    assert.equal(mayOpenLink(url), false, JSON.stringify(url));
});

test("a link whose words name another site is caught, and one that names its own is not", () => {
  for (const [label, url] of [
    ["https://bank.example", "https://evil.example"],
    ["www.bank.example/login", "https://evil.example/www.bank.example/login"],
    ["Sign in at bank.com.", "https://evil.example/bank.com"],
    ["https://bank.example", "https://bank.example.evil.example"],
    ["https://bank.example@evil.example", "https://evil.example"],
    ["https://ba\u200bnk.example", "https://ba\u200bnk.example"],
    ["help@bank.com", "mailto:help@evil.example"],
    ["bank.com.au", "https://evil.example"],
    ["https://example.org", "mailto:evil@example.org"],
  ])
    assert.equal(posesAsAnotherSite(label, url), true, label);
  for (const [label, url] of [
    ["the timetable", "https://example.org/timetable"],
    ["README.md", "https://github.com/crowbaros/crowbar-mobile"],
    ["Node.js 24.1", "https://nodejs.org"],
    ["example.org", "https://www.example.org/a"],
    ["https://Example.org:8080/a?next=bank.com", "https://example.org:8080/a?next=bank.com"],
    ["(https://example.org).", "https://example.org"],
    ["station@example.org", "mailto:station@example.org"],
  ])
    assert.equal(posesAsAnotherSite(label, url), false, label);
});

test("code in a list becomes a block of its own and the numbers carry on", () => {
  assert.deepEqual(
    outline(
      "1. a",
      "1. b",
      "   ```sh",
      "   x",
      "   ```",
      "   then",
      "1. ```",
      "   y",
      "   ```",
      "1. c",
    ),
    ["1. a", "2. b", "code: x\\n", "then", "3. \u00a0", "code: y\\n", "4. c"],
  );
  assert.deepEqual(outline("> - a", ">   > - b", "> - c", ">   ```", ">   x", ">   ```", "> - d"), [
    "> - ab",
    "> - c",
    "> code: x\\n",
    "> - d",
  ]);
});

test("only a fence at the block's own depth closes it, and an open one ends with its list item", () => {
  assert.deepEqual(outline("- a", "  ```md", "      ```", "  text", "  ```", "- b"), [
    "- a",
    "code:     ```\\ntext\\n",
    "- b",
  ]);
  assert.deepEqual(outline("```md", "1. a", "    ```sh", "    x", "    ```", "```", "After."), [
    "code: 1. a\\n    ```sh\\n    x\\n    ```\\n",
    "After.",
  ]);
  assert.deepEqual(outline("- ```js", "  code", "", "After."), [
    "- \u00a0",
    "code: code\\n\\n",
    "After.",
  ]);
});

test("quotes and lists stop nesting before they leave the screen, and what is in them stays whole", () => {
  const quotes = "> ".repeat(10);
  const inQuotes = (...lines: string[]) =>
    outline(...lines.map((line) => "> ".repeat(98) + line)).map((line) => {
      assert.ok(line.startsWith(quotes) && !line.startsWith(quotes + ">"), line);
      return line.slice(quotes.length);
    });
  assert.deepEqual(inQuotes("| a | b |", "|---|---|", "| 1 | 2 |"), ["| a | b |", "| 1 | 2 |"]);
  assert.deepEqual(inQuotes("- a", "- ```", "  x", "  ```", "", "after"), [
    "- a",
    "- \u00a0",
    "code: x\\n",
    "after",
  ]);
  assert.deepEqual(outline("- ".repeat(9) + "a", "  ".repeat(8) + "- b", "  ".repeat(4) + "- c"), [
    "- a\\nbc",
  ]);
});

test("code keeps its tabs, in a list and beside one", () => {
  assert.deepEqual(
    outline("-\ta", "\t```make", "\tall:", "\t\tgo\tbuild", "\t```", "", "```", "\tx", "```"),
    ["- a", "code: all:\\n\\tgo\\tbuild\\n", "code: \\tx\\n"],
  );
});

test("highlighting a code block as it streams matches highlighting it whole and keeps every character", () => {
  const samples = {
    ts: "/* a\n   b */\nconst x: Map<string, number> = new Map(); // 🐦‍⬛\nconst s = `line\n${x}`;\n\n",
    python: 'def f(a):\n\t"""doc\n\n\tmore"""\n\treturn a + 1\n',
    sh: 'cat <<EOF > "$HOME/x"\nhi $USER\nEOF\nls -la | grep "a\n',
    rust: 'fn main() { /* x\n*/ let s = "a"; let c = \'b; }\n',
    diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n",
    swift: 'let s = """\n a \\(f(1)\n + g(2)) b\n"""\nlet n = 1\n',
    nothing: "<b>\n\tplain\n",
  };
  for (const [language, sample] of Object.entries(samples)) {
    const code = sample.repeat(12);
    const streamed = createHighlighter(language);
    for (let at = 0; at < code.length; at += 7) {
      const spans = streamed(code.slice(0, at), true).flat();
      assert.equal(spans.map((span) => span.text).join(""), code.slice(0, at));
    }
    assert.deepEqual(streamed(code, false), createHighlighter(language)(code, false), language);
  }
});

test("tags, types, functions and decorators get their own colors", () => {
  const kindOf = (language: string, code: string, text: string) =>
    createHighlighter(language)(code, false)
      .flat()
      .find((span) => span.text.trim() === text)?.kind;
  assert.equal(kindOf("html", '<td class="late">8:16</td>', "td"), "type");
  assert.equal(kindOf("html", '<td class="late">8:16</td>', "class"), "function");
  assert.equal(kindOf("ts", "const gate: Gate = open();", "Gate"), "type");
  assert.equal(kindOf("ts", "function open() {}", "open"), "function");
  assert.equal(kindOf("python", "print(1)", "print"), "function");
  assert.equal(kindOf("sh", "echo hi", "echo"), "function");
  assert.equal(kindOf("python", "@dataclass", "@dataclass"), "keyword");
});

test("finished parts of a streaming code block keep their identity", () => {
  const highlight = createHighlighter("ts");
  const code = "const a = 1;\n".repeat(100);
  const before = highlight(code, true);
  const after = highlight(code + "const b = 2;", false);
  assert.ok(before.length > 2);
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(highlight(code + "const b = 2;", false), after);
});

test("hostile code is shown plain instead of being worked on without end", () => {
  const colored = (language: string, code: string) =>
    createHighlighter(language)(code, false).map((chunk) => chunk.some((span) => span.kind));
  assert.deepEqual(colored("yaml", " ".repeat(400) + "key: 1"), [false]);
  assert.deepEqual(colored("yaml", " ".repeat(400) + "x\nkey: 1"), [true]);
  const chunks = colored("ts", "const a = 1;\n".repeat(40_000));
  assert.equal(chunks[0], true);
  assert.equal(chunks.at(-1), false);
});

test("an ordinary settings file, page of data or script is colored to its end", () => {
  const url = "https://service.example.org/api/v1/resources/timetables/stations/board";
  for (const [language, line] of [
    ["env", `SERVICE_TIMETABLE_URL=${url}\n`],
    [
      "yaml",
      "- description: The timetable for one station, with delays and platform changes included\n",
    ],
    ["sql", "INSERT INTO stations (id, name, opened) VALUES (1, 'Lake Street', '2020-01-01');\n"],
  ])
    assert.ok(
      createHighlighter(language)(line.repeat(300), false)
        .at(-1)!
        .some((span) => span.kind),
    );
});
