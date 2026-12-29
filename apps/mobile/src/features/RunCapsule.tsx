import { useSyncExternalStore } from "react";
import { FloatingCapsule } from "../components/ui";
import { useHost, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { waitingCount } from "./stateLabels";

/** What the thread is doing, above the composer, with the way back to its end. */
export function RunCapsule({
  thread,
  latest,
  action,
  onStop,
  onLatest,
}: {
  readonly thread: string;
  readonly latest: ReturnType<typeof useLatestTurn>;
  /** Shared with the composer, so that neither can send a second change. */
  readonly action: ReturnType<typeof useAction>;
  readonly onStop?: () => void;
  /** Set while the reader is away from the end. */
  readonly onLatest?: () => void;
}) {
  const { machine, live } = useHost();
  const turn = latest?.state === "running" ? latest.turn : undefined;
  const since = useMachineValue((state) => {
    const start = state.runStarts.get(thread);
    return start && start.turn === turn ? start.at : undefined;
  });
  const waiting = useSyncExternalStore(machine.subscribe, () =>
    turn ? waitingCount(machine.threadTurns(thread).byId.values()) : 0,
  );
  const { busy, pending } = action;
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
            onPress: onStop,
            disabled: busy,
            loading: pending === "stop",
          },
        }
      : { label: "Last seen working", live };
  return <FloatingCapsule status={status} onLatest={onLatest} />;
}
