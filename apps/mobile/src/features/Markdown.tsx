import { useRef } from "react";
import { Alert, Linking } from "react-native";
import type { MarkdownCodeBlock, MarkdownLinkOccurrence } from "react-native-enriched-markdown";
import { clipboard, FencedCode, Prose } from "../components/ui";
import { useTheme } from "../design/tokens";
import { useExpanded, type TurnRef } from "./disclosures";
import { mayOpenLink, posesAsAnotherSite } from "./links";

function CodeInAnswer({
  block,
  turn,
  rowKey,
  onResize,
}: {
  readonly block: MarkdownCodeBlock;
  readonly turn?: TurnRef;
  readonly rowKey?: string;
  readonly onResize?: () => void;
}) {
  const [wrapped, setWrapped] = useExpanded(turn, `${rowKey}:${block.id}`);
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
  turn,
  rowKey,
  onResize,
}: {
  readonly text: string;
  /** Only for text that is still arriving: it hides half-written links, tables and fences. */
  readonly streaming?: boolean;
  /** With `rowKey` names this text, so wrapped code blocks survive the row unmounting. */
  readonly turn?: TurnRef;
  readonly rowKey?: string;
  readonly onResize?: () => void;
}) {
  const { mode } = useTheme();
  const links = useRef<readonly MarkdownLinkOccurrence[]>([]);

  function show(title: string, message: string, url: string, onOpen?: () => void) {
    Alert.alert(
      title,
      `${message}\n\n${url}`,
      [
        ...(onOpen ? [{ text: "Open link", onPress: onOpen }] : []),
        { text: "Copy address", onPress: () => void clipboard.write(url) },
        { text: "Close", style: "cancel" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  function open({ url }: { readonly url: string }) {
    const refuse = () =>
      show("Link not opened", "Crowbar only opens web and email links. This one points to:", url);
    if (mayOpenLink(url)) Linking.openURL(url).catch(refuse);
    else refuse();
  }

  function press({ url }: { readonly url: string }) {
    const poses = links.current.some(
      (link) => link.url === url && posesAsAnotherSite(link.label, url),
    );
    if (poses && mayOpenLink(url))
      show("Check this link", "Its text names another address. It opens:", url, () =>
        open({ url }),
      );
    else open({ url });
  }

  return (
    <Prose
      markdown={text}
      streaming={streaming}
      onLinkPress={press}
      onLinksChange={(next) => {
        links.current = next;
      }}
      linkMenu={{
        ".": [
          { text: "Open link", icon: "arrow.up.right", onPress: open },
          {
            text: "Copy address",
            icon: "doc.on.doc",
            onPress: ({ url }) => void clipboard.write(url),
          },
        ],
      }}
      renderCode={(block) => (
        <CodeInAnswer block={block} turn={turn} rowKey={rowKey} onResize={onResize} />
      )}
    />
  );
}
