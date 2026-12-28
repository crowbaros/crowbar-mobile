import type { ReactNode } from "react";
import { View } from "react-native";
import { CodeBlock, Copy, InlineText, styles } from "../components/ui";
import { markdownBlocks } from "./markdownBlocks";

type InlinePart = {
  type: string;
  content: string;
};

type StyledSpan = {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
};

function parseInlineSpans(parts: readonly InlinePart[] | null): StyledSpan[] {
  if (!parts) return [];
  const spans: StyledSpan[] = [];
  let bold = false;
  let italic = false;
  for (const part of parts) {
    switch (part.type) {
      case "strong_open":
        bold = true;
        break;
      case "strong_close":
        bold = false;
        break;
      case "em_open":
        italic = true;
        break;
      case "em_close":
        italic = false;
        break;
      case "code_inline":
        spans.push({ text: part.content, bold, italic, code: true });
        break;
      case "softbreak":
      case "hardbreak":
        spans.push({ text: "\n", bold: false, italic: false, code: false });
        break;
      default:
        spans.push({ text: part.content, bold, italic, code: false });
        break;
    }
  }
  return spans;
}

export function Markdown({ text }: { text: string }) {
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
            <CodeBlock>{token.content.replace(/\n$/, "")}</CodeBlock>
          </View>,
        );
        break;
      case "inline": {
        const spans = parseInlineSpans(token.children);
        blocks.push(
          <Copy key={key} kind={heading ? "label" : "body"} style={{ marginLeft }} selectable>
            {marker}
            {spans.map((span, index) => (
              <InlineText key={index} bold={span.bold} italic={span.italic} code={span.code}>
                {span.text}
              </InlineText>
            ))}
          </Copy>,
        );
        break;
      }
    }
  }
  return <View style={styles.group}>{blocks}</View>;
}
