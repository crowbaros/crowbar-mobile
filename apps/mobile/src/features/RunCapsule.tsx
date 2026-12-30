import { useSyncExternalStore } from "react";
import { FloatingCapsule } from "../components/ui";
import { useHost, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { backgroundCount } from "./activity";
import { useThreadChange } from "./choices";
import { waitingCount } from "./stateLabels";
import { useStops } from "./stops";
import { useQueueHeld } from "./useQueueHeld";

/** What the thread is doing, above the composer, with the way back to its end. */
export function RunCapsule({
  thread,
  latest,
  action,
  onStop,
  onActivity,
  onLatest,
  belowPrompt,
}: {
  readonly thread: string;
  readonly latest: ReturnType<typeof useLatestTurn>;
  /** Shared with the composer, so that neither can send a second change. */
  readonly action: ReturnType<typeof useAction>;
  readonly onStop?: (turn: string) => void;
  /** Shows what waits and what runs beside the turn. */
  readonly onActivity: () => void;
  /** Set while the reader is away from the end. */
  readonly onLatest?: () => void;
  /** Something the Agent waits for is right above, whose buttons must stay clear. */
  readonly belowPrompt: boolean;
}) {
  const { live } = useHost();
  const { stops, supported } = useStops();
  const stopping = useSyncExternalStore(stops.subscribe, () => stops.stopping(thread));
  const turn = latest?.state === "running" ? latest.turn : undefined;
  const since = useMachineValue((state) => {
    const start = state.runStarts.get(thread);
    return start && start.turn === turn ? start.at : undefined;
  });
  const waiting = useMachineValue((state) =>
    live ? waitingCount(thread, state.snapshot.turns) : 0,
  );
  const running = useMachineValue((state) =>
    live ? backgroundCount(thread, state.snapshot.turns) : 0,
  );
  const held = useQueueHeld(latest?.state, waiting);
  const { busy, pending } = action;
  const { change } = useThreadChange(thread);
  const activity = { waiting, running, onPress: supported ? onActivity : undefined };

  // A press that began on Stop turn must not end up stopping what goes on after it.
  function stopOf(
    id: string,
    target: string,
    labels: { title?: string; accessibilityLabel: string },
  ) {
    const underWay = pending === "stop" || (turn === undefined && stopping);
    return (
      onStop && {
        id,
        ...labels,
        onPress: () => onStop(target),
        disabled: busy || underWay || change?.status === "sending",
        loading: underWay,
      }
    );
  }

  function status() {
    if (!live) return turn ? { label: "Last seen working", live } : undefined;
    if (turn) {
      const stop = stopOf(turn, turn, { accessibilityLabel: "Stop turn" });
      return { label: "Working", live, since, activity, stop };
    }
    // What goes on after a turn is only for a host that can also show and stop it.
    if (!latest || !supported) return undefined;
    if (running > 0) {
      // Stopping the latest turn after its end stops all of the thread, and Lever drops its queue.
      const labels =
        waiting > 0
          ? {
              title: `Stop and drop ${waiting}`,
              accessibilityLabel: `Stop all work and drop ${waiting} queued ${waiting === 1 ? "message" : "messages"}`,
            }
          : { accessibilityLabel: "Stop all work" };
      const stop = stopOf(`after ${latest.turn}`, latest.turn, labels);
      // The longer button leaves less room for the name.
      const label = waiting > 0 ? "Background" : "In the background";
      return { label, live, activity, stop };
    }
    return held ? { label: "Waiting to send", live: false, activity } : undefined;
  }

  return <FloatingCapsule status={status()} onLatest={onLatest} ownRow={belowPrompt} />;
}
