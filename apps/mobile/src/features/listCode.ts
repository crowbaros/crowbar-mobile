type Item = {
  readonly start: number;
  readonly content: number;
  readonly number: number;
  readonly delimiter: string;
  split: boolean;
};

const MARKER = /^(?:([-*+])|(\d{1,9})([.)]))(?: +|$)/;
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;

function closes(line: string, fence: string) {
  const text = line.trim();
  return text.length >= fence.length && text === fence[0].repeat(text.length);
}

/** Removes the list's own indentation from a line of code. Tabs past it are the code's and stay tabs. */
function dedent(line: string, indent: number) {
  let column = 0;
  let at = 0;
  while (column < indent && (line[at] === " " || line[at] === "\t")) {
    column += line[at] === "\t" ? 4 - (column % 4) : 1;
    at++;
  }
  return " ".repeat(Math.max(0, column - indent)) + line.slice(at);
}

/**
 * Moves fenced code out of list items to the top level, where the renderer can give it a real code
 * block; inside a list it can only draw plain text. The rest of a split item is dedented to match and
 * numbering carries on. Each line depends only on the lines before it, so a streaming answer never
 * rearranges what is already on screen.
 */
export function liftListCode(markdown: string): string {
  if (!/^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+|[ \t]+)(?:```|~~~)/m.test(markdown)) return markdown;
  const out: string[] = [];
  let items: Item[] = [];
  let fence: { readonly run: string; readonly indent: number; readonly lifted: boolean } | null =
    null;

  for (const raw of markdown.split("\n")) {
    if (fence) {
      if (closes(raw, fence.run)) {
        out.push(...(fence.lifted ? [raw.trim(), ""] : [raw]));
        fence = null;
      } else {
        out.push(dedent(raw, fence.indent));
      }
      continue;
    }
    const line = raw.replace(/^[ \t]+/, (space) => space.replace(/\t/g, "    "));
    if (!line.trim()) {
      out.push(line);
      continue;
    }
    let column = line.search(/\S/);
    const closed = items.filter((item) => item.content > column);
    items = items.filter((item) => item.content <= column);
    let sibling = closed.find((item) => item.start === column);
    const base = items.filter((item) => item.split).at(-1)?.content ?? 0;
    let prefix = " ".repeat(column - base);
    let rest = line.slice(column);

    for (let marker = MARKER.exec(rest); marker; marker = MARKER.exec(rest)) {
      const [text, bullet, digits, delimiter] = marker;
      const continues = sibling?.split && sibling.delimiter === (bullet ?? delimiter);
      const number = digits ? (continues ? sibling!.number + 1 : Number(digits)) : 0;
      const width =
        text.length > 0 && text.length < rest.length ? text.length : text.trim().length + 1;
      items.push({
        start: column,
        content: column + width,
        number,
        delimiter: bullet ?? delimiter,
        split: false,
      });
      prefix += digits ? text.replace(digits, String(number)) : text;
      column += text.length;
      rest = rest.slice(text.length);
      sibling = undefined;
    }

    const opened = FENCE.exec(rest);
    if (opened && (items.length > 0 || column < 4)) {
      const lifted = items.length > 0;
      fence = { run: opened[1] ?? opened[2], indent: lifted ? column : 0, lifted };
      if (lifted) {
        for (const item of items) item.split = true;
        if (prefix.trim()) out.push(prefix.trimEnd());
        out.push("", rest);
        continue;
      }
    }
    out.push(prefix + rest);
  }
  return out.join("\n");
}
