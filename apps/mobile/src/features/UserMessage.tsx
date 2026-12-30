import type { ReactNode } from "react";
import { View } from "react-native";
import type { Attachment, MessagePart, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { MessageBubble, SelectionMenu } from "../components/ui";
import { useExpanded, type TurnRef } from "./disclosures";
import { FailedMessageMenu, MessageMenu } from "./forking";
import { MatchNote, useMatchIn } from "./MatchNote";
import { messageParts } from "./messageParts";
import { useQuote } from "./quoting";
import { SentAttachments } from "./SentAttachments";
import { CopyTextButton, useTextCopy, type CopySource } from "./TurnCopy";

// Long enough that the shortened bubble always hides something, even at its widest.
function isLong(text: string) {
  return text.length > 1200 || text.split("\n", 17).length > 16;
}

export function UserMessage({
  turn,
  source,
  attachments = [],
  row = "message",
  part,
  failed,
  onExpand,
  onShorten,
  children,
}: {
  readonly turn: TurnRef;
  readonly source: CopySource;
  readonly attachments?: readonly Attachment[];
  /** Names this message within the turn. */
  readonly row?: string;
  /** How the host names it. A message that still waits has no name yet. */
  readonly part?: MessagePart;
  /** The turn it began, if that failed. */
  readonly failed?: Turn;
  readonly onExpand?: () => void;
  readonly onShorten?: () => void;
  readonly children?: ReactNode;
}) {
  const { text } = source;
  const [open, setOpen] = useExpanded(turn, row);
  const copy = useTextCopy(turn, source, "message");
  const quote = useQuote();
  const passage = useMatchIn(turn, part);
  const fallback = <CopyTextButton copy={copy} place="beside" />;
  const menu = { turn, part, source, copy, fallback };
  const action = failed ? (
    <FailedMessageMenu {...menu} failed={failed} />
  ) : (
    <MessageMenu {...menu} />
  );
  const bubble = (
    <SelectionMenu title={copy.title} onSelect={copy.run} onQuote={quote}>
      <MessageBubble
        parts={messageParts(text)}
        expanded={isLong(text) ? open : undefined}
        onExpandedChange={(next) => {
          if (next) onExpand?.();
          else onShorten?.();
          setOpen(next);
        }}
        action={text ? action : null}
      >
        {children}
      </MessageBubble>
    </SelectionMenu>
  );
  if (attachments.length === 0 && !passage) return bubble;
  return (
    <View style={{ gap: spacing.sm }}>
      {attachments.length > 0 && <SentAttachments turn={turn} attachments={attachments} />}
      {passage && <MatchNote passage={passage} />}
      {text.trim() || children ? bubble : null}
    </View>
  );
}
