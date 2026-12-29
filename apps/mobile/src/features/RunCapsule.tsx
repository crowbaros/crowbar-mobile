import { FloatingCapsule } from "../components/ui";
import { useHost, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { useThreadChange } from "./choices";
import { waitingCount } from "./stateLabels";

/** What the thread is doing, above the composer, with the way back to its end. */
export function RunCapsule({
  thread,
  latest,
  action,
  onStop,
  onLatest,
  belowPrompt,
}: {
  readonly thread: string;
  readonly latest: ReturnType<typeof useLatestTurn>;
  /** Shared with the composer, so that neither can send a second change. */
  readonly action: ReturnType<typeof useAction>;
  readonly onStop?: (turn: string) => void;
  /** Set while the reader is away from the end. */
  readonly onLatest?: () => void;
  /** Something the Agent waits for is right above, whose buttons must stay clear. */
  readonly belowPrompt: boolean;
}) {
  const { live } = useHost();
  const turn = latest?.state === "running" ? latest.turn : undefined;
  const since = useMachineValue((state) => {
    const start = state.runStarts.get(thread);
    return start && start.turn === turn ? start.at : undefined;
  });
  const waiting = useMachineValue((state) =>
    turn && live ? waitingCount(thread, state.snapshot.turns) : 0,
  );
  const { busy, pending } = action;
  const { change } = useThreadChange(thread);
  const status = !turn
    ? undefined
    : live
      ? {
          label: "Working",
          live,
          since,
          waiting,
          stop: onStop && {
            id: turn,
            onPress: () => onStop(turn),
            disabled: busy || change?.status === "sending",
            loading: pending === "stop",
          },
        }
      : { label: "Last seen working", live };
  return <FloatingCapsule status={status} onLatest={onLatest} ownRow={belowPrompt} />;
}
