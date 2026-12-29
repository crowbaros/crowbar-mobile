import {
  c,
  cpp,
  csharp,
  dart,
  java,
  kotlin,
  objectiveC,
  scala,
} from "@codemirror/legacy-modes/mode/clike";
import { css, less, sCSS } from "@codemirror/legacy-modes/mode/css";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { go } from "@codemirror/legacy-modes/mode/go";
import { javascript, json, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { python } from "@codemirror/legacy-modes/mode/python";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { html, xml } from "@codemirror/legacy-modes/mode/xml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { StringStream, type StreamParser } from "@codemirror/streamparser";
import type { ThemeTokens } from "../../design/tokens";

type SyntaxKind = keyof ThemeTokens["syntax"];
type CodeSpan = { readonly text: string; readonly kind?: SyntaxKind };
/** A run of lines. An unchanged one keeps its identity while code after it streams in. */
export type CodeChunk = readonly CodeSpan[];

type Language = readonly [label: string, parser: StreamParser<unknown>, ...names: string[]];

const languages: readonly Language[] = [
  ["TypeScript", typescript, "ts", "typescript", "mts", "cts"],
  ["TSX", typescript, "tsx"],
  ["JavaScript", javascript, "js", "javascript", "mjs", "cjs"],
  ["JSX", javascript, "jsx"],
  ["JSON", json, "json", "jsonc", "json5"],
  ["Python", python, "py", "python", "python3"],
  ["Rust", rust, "rs", "rust"],
  ["Go", go, "go", "golang"],
  ["Swift", swift, "swift"],
  ["Kotlin", kotlin, "kt", "kotlin", "kts"],
  ["Java", java, "java"],
  ["C", c, "c", "h"],
  ["C++", cpp, "cpp", "c++", "cc", "cxx", "hpp"],
  ["C#", csharp, "cs", "csharp", "c#"],
  ["Objective-C", objectiveC, "objc", "objective-c", "objectivec"],
  ["Scala", scala, "scala"],
  ["Dart", dart, "dart"],
  ["Ruby", ruby, "rb", "ruby"],
  ["Lua", lua, "lua"],
  ["Shell", shell, "sh", "bash", "zsh", "shell", "shellscript", "console", "shell-session"],
  ["PowerShell", powerShell, "ps1", "powershell", "pwsh"],
  ["HTML", html, "html"],
  ["XML", xml, "xml", "svg", "plist"],
  ["CSS", css, "css"],
  ["SCSS", sCSS, "scss"],
  ["Less", less, "less"],
  ["YAML", yaml, "yaml", "yml"],
  ["TOML", toml, "toml"],
  ["INI", properties, "ini", "properties", "conf", "env", "dotenv"],
  ["SQL", standardSQL, "sql", "postgres", "postgresql", "sqlite", "mysql"],
  ["Diff", diff, "diff", "patch"],
  ["Dockerfile", dockerFile, "dockerfile", "docker"],
];

const byName = new Map(
  languages.flatMap((language) => language.slice(2).map((name) => [name as string, language])),
);

function languageFor(fence: string) {
  return byName.get(fence.toLowerCase());
}

export function languageLabel(fence: string): string {
  return languageFor(fence)?.[0] ?? (fence || "Code");
}

// The names the modes above return, which are not all CodeMirror tag names.
const kinds: Readonly<Record<string, SyntaxKind>> = {
  keyword: "keyword",
  self: "keyword",
  // Decorators, attributes and preprocessor lines.
  meta: "keyword",
  string: "string",
  character: "string",
  quote: "string",
  inserted: "string",
  number: "number",
  atom: "number",
  comment: "comment",
  def: "function",
  builtin: "function",
  property: "function",
  propertyName: "function",
  attribute: "function",
  macroName: "function",
  tag: "type",
  type: "type",
  qualifier: "type",
  header: "type",
  deleted: "type",
};

function kindOf(style: string | null): SyntaxKind | undefined {
  for (const tag of style?.split(" ") ?? []) {
    const [name, ...modifiers] = tag.split(".");
    if (modifiers.includes("function") || modifiers.includes("standard")) return "function";
    if (Object.hasOwn(kinds, name)) return kinds[name];
  }
}

const chunkLines = 32;
// Minified code: a mode's patterns can take quadratic time on one enormous line.
const longestLine = 1000;
// The YAML mode's key pattern slows with the fourth power of a run of spaces: 400 of them took seconds.
const slowYaml = /\s{24}|.{200}/;
// Work is counted in characters a mode may have looked at. Each token costs a fixed amount, the rest of its line,
// which is as far as a mode can look, and more the longer it is, because some patterns take quadratic time in a
// long word. Modes that read a value one character at a time come to about 13,000 for a line of 100.
const tokenWork = 80;
const maxWork = 4_000_000;

type MutableSpan = { text: string; kind?: SyntaxKind };

function append(spans: MutableSpan[], text: string, kind?: SyntaxKind) {
  const last = spans.at(-1);
  if (last && (last.kind === kind || !text.trim())) last.text += text;
  else if (text) spans.push({ text, kind });
}

/**
 * Highlights one code block as it grows. A mode's state cannot be copied safely, so each line is read once,
 * in order, when it is finished; the line still being written is plain. That makes a streamed block come out
 * the same as a settled one. Past the block's work budget the rest is plain.
 */
export function createHighlighter(fence: string) {
  const parser = languageFor(fence)?.[1];
  let shown: { code: string; growing: boolean; chunks: readonly CodeChunk[] } | undefined;
  let done = "";
  let state: unknown;
  let work = 0;
  let lines = 0;
  let chunks: CodeChunk[] = [];
  let open: MutableSpan[] = [];

  function restart() {
    done = "";
    state = parser?.startState?.(2);
    work = 0;
    lines = 0;
    chunks = [];
    open = [];
  }

  function colorLine(text: string) {
    const skip = text.length > longestLine || (parser === yaml && slowYaml.test(text));
    if (!parser || skip || work > maxWork) return append(open, text);
    if (!text) return parser.blankLine?.(state, 2);
    const stream = new StringStream(text, 4, 2);
    let stuck = 0;
    try {
      while (!stream.eol() && work <= maxWork) {
        work += tokenWork + text.length - stream.pos;
        const style = parser.token(stream, state);
        if (stream.pos === stream.start) {
          if (++stuck < 10) continue;
          stream.next();
        }
        stuck = 0;
        work += (stream.pos - stream.start) ** 2 / 8;
        append(open, stream.current(), kindOf(style));
        stream.start = stream.pos;
      }
    } catch {
      state = parser.startState?.(2);
    }
    append(open, text.slice(stream.start));
  }

  restart();
  return function highlight(code: string, growing: boolean): readonly CodeChunk[] {
    if (shown?.code === code && shown.growing === growing) return shown.chunks;
    if (!code.startsWith(done)) restart();

    const end = growing ? code.lastIndexOf("\n") + 1 : code.length;
    for (let at = done.length; at < end;) {
      const newline = code.indexOf("\n", at);
      colorLine(code.slice(at, newline < 0 ? end : newline));
      if (newline >= 0) append(open, "\n");
      at = newline < 0 ? end : newline + 1;
      if (++lines % chunkLines === 0) {
        chunks.push(open);
        open = [];
      }
    }
    done = code.slice(0, end);

    const tail = open.map((span) => ({ ...span }));
    append(tail, code.slice(end));
    shown = { code, growing, chunks: tail.length > 0 ? [...chunks, tail] : [...chunks] };
    if (!growing) restart();
    return shown.chunks;
  };
}
