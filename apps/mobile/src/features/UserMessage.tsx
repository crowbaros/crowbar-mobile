import type { ReactNode } from "react";
import { MessageBubble, SelectionMenu } from "../components/ui";
import { useExpanded, type TurnRef } from "./disclosures";
import { CopyTextButton, useTextCopy, type CopySource } from "./TurnCopy";

// Long enough that the shortened bubble always hides something, even at its widest.
function isLong(text: string) {
  return text.length > 1200 || text.split("\n", 17).length > 16;
}

export function UserMessage({
  turn,
  source,
  row = "message",
  onExpand,
  onShorten,
  children,
}: {
  readonly turn: TurnRef;
  readonly source: CopySource;
  /** Names this message within the turn. */
  readonly row?: string;
  readonly onExpand?: () => void;
  readonly onShorten?: () => void;
  readonly children?: ReactNode;
}) {
  const { text } = source;
  const [open, setOpen] = useExpanded(turn, row);
  const copy = useTextCopy(turn, source, "message");
  return (
    <SelectionMenu title={copy.title} onSelect={copy.run}>
      <MessageBubble
        text={text}
        expanded={isLong(text) ? open : undefined}
        onExpandedChange={(next) => {
          if (next) onExpand?.();
          else onShorten?.();
          setOpen(next);
        }}
        action={text ? <CopyTextButton copy={copy} place="beside" /> : null}
      >
        {children}
      </MessageBubble>
    </SelectionMenu>
  );
}
