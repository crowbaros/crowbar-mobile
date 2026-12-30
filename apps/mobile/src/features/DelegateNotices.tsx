import type { Thread } from "@crowbar/contracts";
import { Button, Copy, Notice } from "../components/ui";
import { useMachineValue } from "../layout/session";
import { waitingDelegates } from "./delegates";
import { threadTitle } from "./threadTitle";

/** Where a delegate got its work, for whoever did not come from there. */
export function ParentLink({
  thread: { delegation },
  onOpen,
}: {
  readonly thread: Thread;
  readonly onOpen: (thread: string, turn: string) => void;
}) {
  const parent = useMachineValue((state) =>
    state.snapshot.threads.find(({ id }) => id === delegation?.thread),
  );
  if (!delegation) return null;
  const turn = `Parent turn ${delegation.turn}`;
  if (!parent)
    return (
      <Copy kind="note" style={{ textAlign: "center" }}>
        {`${turn} · Parent unavailable`}
      </Copy>
    );
  return (
    <Button
      title={`${turn} · ${threadTitle(parent)}`}
      icon="arrow.turn.left.up"
      variant="ghost"
      size="compact"
      onPress={() => onOpen(parent.id, delegation.turn)}
    />
  );
}

/** From the list alone, because the turn that gave the work can be far back and not here. */
export function WaitingDelegates({
  thread,
  open,
  onOpen,
}: {
  readonly thread: string;
  /** The delegate that is open beside this shows its request itself. */
  readonly open?: string;
  readonly onOpen: (thread: string) => void;
}) {
  const threads = useMachineValue((state) => state.snapshot.threads);
  const waiting = waitingDelegates(threads, thread).filter(({ id }) => id !== open);
  const [first] = waiting;
  if (!first) return null;
  const asks = first.pending.length > 0;
  const more = waiting.length > 1 ? ` · ${waiting.length - 1} more` : "";
  return (
    <Notice
      tone={asks ? "warn" : "info"}
      text={`${asks ? "Waiting for you" : "Waiting on desktop"} · ${threadTitle(first)}${more}`}
      action={
        <Button title="Open" variant="ghost" size="compact" onPress={() => onOpen(first.id)} />
      }
    />
  );
}
