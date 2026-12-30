import { useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { useTheme } from "../design/tokens";
import { FloatingCapsule } from "../components/ui";
import { useHost, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { backgroundCount } from "./activity";
import { useThreadChange } from "./choices";
import { waitingCount } from "./stateLabels";
import { useStops } from "./stops";
import { useQueueHeld } from "./useQueueHeld";
import { useToday } from "./useToday";
import { useWaits } from "./Waits";
import { waitingLabel } from "./waitWords";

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
  /** `rest` when the turn is over and only what goes on after it is stopped. */
  readonly onStop?: (turn: string, rest?: "rest") => void;
  /** Shows what waits and what runs beside the turn. */
  readonly onActivity: () => void;
  /** Set while the reader is away from the end. */
  readonly onLatest?: () => void;
  /** Something the Agent waits for is right above, whose buttons must stay clear. */
  readonly belowPrompt: boolean;
}) {
  const { machine, live } = useHost();
  const { mode } = useTheme();
  const { stops, supported } = useStops();
  const ending = useSyncExternalStore(stops.subscribe, () => stops.ending(thread));
  // Nothing has reached the thread yet, so the turn can still be stopped.
  const uploading = useSyncExternalStore(
    machine.outbox.subscribe,
    () => machine.outbox.get("thread:" + thread)?.status === "uploading",
  );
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
  const held = useQueueHeld(thread);
  const { busy, pending } = action;
  const { change } = useThreadChange(thread);
  const { waits: known = [], supported: hasWaits } = useWaits(thread);
  const today = useToday();
  const waits = live ? known.length : 0;
  const onPress = supported || hasWaits ? onActivity : undefined;
  const activity = { waiting, running, waits, onPress };

  // A press that began on Stop turn must not end up stopping what goes on after it.
  function stopOf(id: string, accessibilityLabel: string, onPress: () => void) {
    // Another one than was stopped keeps the button: the host may have stopped a single turn.
    const underWay = pending === "stop" || (turn === undefined && running > 0 && ending >= running);
    return (
      onStop && {
        id,
        accessibilityLabel,
        onPress,
        disabled: busy || underWay || (change?.status === "sending" && !uploading),
        loading: underWay,
      }
    );
  }

  /**
   * Stops all of the thread after its latest turn, and Lever drops its queue then. A newer turn
   * would limit the stop to `after`, so what is true now counts, also when the question is answered.
   */
  function stopRest(after: string, agreedTo = 0) {
    const { turns } = machine.getState().snapshot;
    if (machine.threadTurns(thread).ids.at(-1) !== after || !backgroundCount(thread, turns)) return;
    const waits = waitingCount(thread, turns);
    if (waits === 0 || waits === agreedTo) return onStop?.(after, "rest");
    const messages = waits === 1 ? "The queued message" : `The ${waits} queued messages`;
    Alert.alert(
      "Stop all work?",
      `${messages} won’t be sent. To stop only a command, open the counts beside Stop.`,
      [
        { text: "Stop all work", style: "destructive", onPress: () => stopRest(after, waits) },
        { text: "Cancel", style: "cancel" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  function status() {
    if (!live) return turn ? { label: "Last seen working", live } : undefined;
    if (turn) {
      const stop = stopOf(turn, "Stop turn", () => onStop?.(turn));
      return { label: "Working", live, since, activity, stop };
    }
    // What goes on after a turn is only for a host that can also show and stop it.
    if (latest && supported && running > 0) {
      const stop = stopOf(`after ${latest.turn}`, "Stop all work", () => stopRest(latest.turn));
      return { label: "In the background", live, activity, stop };
    }
    if (latest && supported && held) return { label: "Waiting to send", live: false, activity };
    const label = waits > 0 && waitingLabel(known, today);
    return label ? { label, live: false, activity } : undefined;
  }

  return <FloatingCapsule status={status()} onLatest={onLatest} ownRow={belowPrompt} />;
}
