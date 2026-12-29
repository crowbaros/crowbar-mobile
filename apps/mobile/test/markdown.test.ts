import test from "node:test";
import assert from "node:assert/strict";
import { createHighlighter } from "../src/components/ui/highlight.ts";
import { mayOpenLink } from "../src/features/links.ts";
import { liftListCode } from "../src/features/listCode.ts";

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

test("code in a list moves to the top level exactly as written, and the list carries on", () => {
  assert.equal(
    liftListCode(
      [
        "1. Install",
        "   ```sh",
        "   if true; then",
        "     pnpm install",
        "   fi",
        "   ```",
        "   Then wait.",
        "   - nested",
        "",
        "1. ```ts",
        "   const a = `1. b`;",
        "   ```",
        "1. Done",
      ].join("\n"),
    ),
    [
      "1. Install",
      "",
      "```sh",
      "if true; then",
      "  pnpm install",
      "fi",
      "```",
      "",
      "Then wait.",
      "- nested",
      "",
      "2.",
      "",
      "```ts",
      "const a = `1. b`;",
      "```",
      "",
      "3. Done",
    ].join("\n"),
  );
});

test("code in a list keeps its own tabs and loses only the list's indentation", () => {
  assert.equal(
    liftListCode("- a\n\n  ```make\n  all:\n  \tgo build\n  ```\n"),
    "- a\n\n\n```make\nall:\n\tgo build\n```\n\n",
  );
  assert.equal(
    liftListCode("1. a\n\t```make\n\tall:\n\t\tgo\tbuild\n\t```"),
    "1. a\n\n```make\nall:\n\tgo\tbuild\n```\n",
  );
});

test("lists without code, and list-like lines inside top-level code, are left alone", () => {
  const text =
    "3. First\n   - detail\n     1) nested\n1. final\n\n```md\n- item\n  ```sh\n  x\n```\n\n> - quote\n>   ```\n>   y\n>   ```";
  assert.equal(liftListCode(text), text);
});

test("lifting code never rearranges the lines a streaming answer has already completed", () => {
  const text =
    "- a\n    - b\n        ```py\n        x = 1\n\n          y\n        ```\n        after\n    - c\n\n      more\n- d\n  ~~~\n  z\n  ~~~\n";
  const whole = liftListCode(text);
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
    const lines = liftListCode(text.slice(0, at)).trimEnd();
    assert.ok(whole.startsWith(lines), JSON.stringify(lines));
  }
  assert.ok(whole.includes("\n```py\nx = 1\n\n  y\n```\n"));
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
