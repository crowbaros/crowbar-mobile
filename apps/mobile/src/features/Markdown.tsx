import { Alert, Linking } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { MarkdownCodeBlock } from "react-native-enriched-markdown";
import { FencedCode, Prose } from "../components/ui";
import { useTheme } from "../design/tokens";
import { mayOpenLink } from "./links";
import { liftListCode } from "./listCode";
import { useRowOpen } from "./openRows";

function CodeInAnswer({
  block,
  rowKey,
  onResize,
}: {
  readonly block: MarkdownCodeBlock;
  readonly rowKey?: string;
  readonly onResize?: () => void;
}) {
  const [wrapped, setWrapped] = useRowOpen(rowKey && `${rowKey}:${block.id}`);
  return (
    <FencedCode
      key={block.language}
      code={block.code}
      language={block.language}
      growing={!block.isComplete}
      wrapped={wrapped}
      onWrappedChange={(next) => {
        onResize?.();
        setWrapped(next);
      }}
    />
  );
}

export function Markdown({
  text,
  streaming,
  rowKey,
  onResize,
}: {
  readonly text: string;
  /** Only for text that is still arriving: it hides half-written links, tables and fences. */
  readonly streaming?: boolean;
  /** Names this text within the machine, so wrapped code blocks survive the row unmounting. */
  readonly rowKey?: string;
  readonly onResize?: () => void;
}) {
  const { mode } = useTheme();

  function explain(url: string) {
    Alert.alert(
      "Link not opened",
      `Crowbar only opens web and email links. This one points to:\n\n${url}`,
      [
        { text: "Copy address", onPress: () => void Clipboard.setStringAsync(url) },
        { text: "Close", style: "cancel" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  function open({ url }: { readonly url: string }) {
    if (mayOpenLink(url)) Linking.openURL(url).catch(() => explain(url));
    else explain(url);
  }

  return (
    <Prose
      markdown={liftListCode(text)}
      streaming={streaming}
      onLinkPress={open}
      linkMenu={{
        ".": [
          { text: "Open link", icon: "arrow.up.right", onPress: open },
          {
            text: "Copy address",
            icon: "doc.on.doc",
            onPress: ({ url }) => void Clipboard.setStringAsync(url),
          },
        ],
      }}
      renderCode={(block) => <CodeInAnswer block={block} rowKey={rowKey} onResize={onResize} />}
    />
  );
}
