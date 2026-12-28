import { memo, useContext, type ReactNode } from "react";
import MarkdownIt from "markdown-it";
import { Text, View } from "react-native";
import { Colors, Copy, fonts, styles } from "../design/theme";

const parser = new MarkdownIt({ html: false, linkify: false }).disable([
  "image",
  "link",
  "autolink",
  "table",
]);

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const c = useContext(Colors);
  const blocks: ReactNode[] = [];
  let heading = false;
  let bullet = false;
  for (const token of parser.parse(text, {})) {
    const key = blocks.length;
    switch (token.type) {
      case "heading_open":
        heading = true;
        break;
      case "heading_close":
        heading = false;
        break;
      case "list_item_open":
        bullet = true;
        break;
      case "fence":
      case "code_block":
        blocks.push(
          <Copy
            key={key}
            kind="code"
            selectable
            style={{
              backgroundColor: c.surface,
              padding: 12,
              borderRadius: 10,
            }}
          >
            {token.content.replace(/\n$/, "")}
          </Copy>,
        );
        break;
      case "inline": {
        let bold = false;
        let italic = false;
        blocks.push(
          <Copy key={key} kind={heading ? "label" : "body"} selectable>
            {bullet ? "•  " : ""}
            {token.children?.map((part, index) => {
              switch (part.type) {
                case "strong_open":
                  bold = true;
                  return null;
                case "strong_close":
                  bold = false;
                  return null;
                case "em_open":
                  italic = true;
                  return null;
                case "em_close":
                  italic = false;
                  return null;
                case "code_inline":
                  return (
                    <Text key={index} style={[styles.code, { color: c.focus }]}>
                      {part.content}
                    </Text>
                  );
                case "softbreak":
                case "hardbreak":
                  return "\n";
                default:
                  return (
                    <Text
                      key={index}
                      style={{
                        fontFamily: bold ? fonts.bold : undefined,
                        fontStyle: italic ? "italic" : "normal",
                      }}
                    >
                      {part.content}
                    </Text>
                  );
              }
            })}
          </Copy>,
        );
        bullet = false;
        break;
      }
    }
  }
  return <View style={styles.group}>{blocks}</View>;
});
