import { memo, useContext, type ReactNode } from "react";
import { markdownBlocks } from "./markdownBlocks";
import { Text, View } from "react-native";
import { Colors, Copy, fonts, styles } from "../design/theme";

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const c = useContext(Colors);
  const blocks: ReactNode[] = [];
  for (const { token, marker, heading, indent } of markdownBlocks(text)) {
    const key = blocks.length;
    const marginLeft = Math.min(indent, 4) * 12;
    switch (token.type) {
      case "fence":
      case "code_block":
        blocks.push(
          <View key={key} style={{ marginLeft, flexDirection: "row" }}>
            {marker ? <Copy>{marker}</Copy> : null}
            <Copy
              kind="code"
              selectable
              style={{
                flex: 1,
                backgroundColor: c.surface,
                padding: 12,
                borderRadius: 10,
              }}
            >
              {token.content.replace(/\n$/, "")}
            </Copy>
          </View>,
        );
        break;
      case "inline": {
        let bold = false;
        let italic = false;
        blocks.push(
          <Copy
            key={key}
            kind={heading ? "label" : "body"}
            style={{ marginLeft }}
            selectable
          >
            {marker}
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
        break;
      }
    }
  }
  return <View style={styles.group}>{blocks}</View>;
});
