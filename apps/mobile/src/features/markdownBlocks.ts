import MarkdownIt from "markdown-it";

const parser = new MarkdownIt({ html: false, linkify: false }).disable([
  "image",
  "link",
  "autolink",
  "table",
]);

export function* markdownBlocks(text: string) {
  const lists: Array<{ next: number } | null> = [];
  let heading = false;
  let marker = "";
  for (const token of parser.parse(text, {})) {
    switch (token.type) {
      case "heading_open":
        heading = true;
        break;
      case "heading_close":
        heading = false;
        break;
      case "ordered_list_open":
        lists.push({ next: Number(token.attrGet("start") ?? 1) });
        break;
      case "bullet_list_open":
        lists.push(null);
        break;
      case "ordered_list_close":
      case "bullet_list_close":
        lists.pop();
        break;
      case "list_item_open": {
        const list = lists.at(-1);
        marker = list ? String(list.next++) + token.markup + "  " : "•  ";
        break;
      }
      case "list_item_close":
        marker = "";
        break;
      case "inline":
      case "fence":
      case "code_block":
        yield { token, heading, marker, indent: Math.max(0, lists.length - 1) };
        marker = "";
        break;
    }
  }
}
