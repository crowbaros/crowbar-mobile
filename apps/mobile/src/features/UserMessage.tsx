import type { ReactNode } from "react";
import { MessageBubble } from "../components/ui";
import { useRowOpen } from "./openRows";

// Long enough that the shortened bubble always hides something, even at its widest.
function isLong(text: string) {
  return text.length > 1200 || text.split("\n", 17).length > 16;
}

export function UserMessage({
  text,
  rowKey,
  onExpand,
  onShorten,
  children,
}: {
  readonly text: string;
  readonly rowKey: string;
  readonly onExpand?: () => void;
  readonly onShorten?: () => void;
  readonly children?: ReactNode;
}) {
  const [open, setOpen] = useRowOpen(`${rowKey}:message`);
  return (
    <MessageBubble
      text={text}
      expanded={isLong(text) ? open : undefined}
      onExpandedChange={(next) => {
        if (next) onExpand?.();
        else onShorten?.();
        setOpen(next);
      }}
    >
      {children}
    </MessageBubble>
  );
}
