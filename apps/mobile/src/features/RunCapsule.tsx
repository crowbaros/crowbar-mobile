import { FloatingCapsule } from "../components/ui";
import { useHost, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { backgroundCount } from "./activity";
import { useThreadChange } from "./choices";
import { queueHeld, waitingCount } from "./stateLabels";
import { useStops } from "./stops";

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
  const { supported } = useStops();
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
  const { busy, pending } = action;
  const { change } = useThreadChange(thread);
  const activity = { waiting, running, onPress: supported ? onActivity : undefined };

  // A press that began on Stop turn must not end up stopping what goes on after it.
  function stopOf(id: string, target: string, accessibilityLabel: string) {
    return (
      onStop && {
        id,
        accessibilityLabel,
        onPress: () => onStop(target),
        disabled: busy || change?.status === "sending",
        loading: pending === "stop",
      }
    );
  }

  function status() {
    if (!live) return turn ? { label: "Last seen working", live } : undefined;
    if (turn)
      return { label: "Working", live, since, activity, stop: stopOf(turn, turn, "Stop turn") };
    if (!latest) return undefined;
    // Stopping the latest turn after its end stops what still runs in the background.
    if (running > 0)
      return {
        label: "In the background",
        live,
        activity,
        stop: stopOf(`after ${latest.turn}`, latest.turn, "Stop all work"),
      };
    if (waiting > 0 && queueHeld(latest.state))
      return { label: "Waiting to send", live: false, activity };
    return undefined;
  }

  return <FloatingCapsule status={status()} onLatest={onLatest} ownRow={belowPrompt} />;
}
