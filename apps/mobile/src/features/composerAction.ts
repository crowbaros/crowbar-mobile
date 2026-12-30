import type { ComposerActionState } from "../components/ui";

export const SEND = "send";
const STEER = "steer";
/** Turns are counted per thread, so a turn alone would also name one of another thread. */
const stopId = (thread: string, turn: string) => `stop:${thread}:${turn}`;

type Moment = {
  /** The turn that is running, if one is. */
  readonly stopTurn: string | undefined;
  /** Connected, and allowed to change threads. */
  readonly live: boolean;
  readonly busy: boolean;
  /** The model, effort or access is changing, so nobody knows yet what a message would run with. */
  readonly changing: boolean;
  /** The host takes no message until access is chosen. */
  readonly blocked: boolean;
};

/** Stops what the person can still take back. Twice does no harm, so it never waits for the moment. */
export const CANCEL = "cancel";

/** What a tap ends: taking in files that were picked, or sending while its files go up or its copy is made. */
export type Cancels = "adding" | "sending" | "copy" | null;

const cancelTitle = (cancels: NonNullable<Cancels>) => `Cancel ${cancels}`;

export function cancelAction(cancels: NonNullable<Cancels>): ComposerActionState {
  return {
    id: CANCEL,
    icon: "xmark",
    label: cancelTitle(cancels),
    tone: "quiet",
    disabled: false,
    loading: false,
    guarded: true,
  };
}

/** Whether a message can go out now, to start a turn or to steer the one that is running. */
function takesMessage({ live, busy, changing, blocked }: Moment): boolean {
  return live && !busy && !changing && !blocked;
}

const loadingLabels: Readonly<Record<string, string>> = { send: "Sending…", stop: "Stopping…" };

/** The one thing the composer's button does now. Steering needs something to say and stopping doesn't. */
export function composerAction({
  thread,
  draft,
  attached,
  cancels,
  pending,
  ...moment
}: Moment & {
  readonly thread: string;
  readonly draft: string;
  /** A file or a quote says enough without any text. */
  readonly attached: boolean;
  readonly cancels: Cancels;
  readonly pending: string | null;
}): ComposerActionState {
  const { stopTurn, live, busy } = moment;
  const hasDraft = draft.trim() !== "" || attached;
  const loadingLabel = pending === null ? undefined : loadingLabels[pending];
  const loading = loadingLabel !== undefined;
  if (cancels && stopTurn === undefined) return cancelAction(cancels);
  if (stopTurn === undefined) {
    return {
      id: SEND,
      icon: "arrow.up",
      label: loadingLabel ?? "Send",
      tone: "accent",
      disabled: !hasDraft || !takesMessage(moment),
      loading,
    };
  }
  const stop = {
    id: stopId(thread, stopTurn),
    title: "Stop turn",
    icon: "stop.fill",
    destructive: true,
  };
  if (cancels) {
    // The run capsule gives way where room is short, so this button must always reach Stop.
    const cancel = { id: CANCEL, title: cancelTitle(cancels), icon: "xmark" };
    return { ...cancelAction(cancels), menu: [cancel, stop] };
  }
  if (hasDraft) {
    return {
      id: STEER,
      icon: "arrow.turn.up.right",
      label: loadingLabel ?? "Steer",
      tone: "accent",
      disabled: !takesMessage(moment),
      loading,
      menu: [{ id: STEER, title: "Steer now", icon: "arrow.turn.up.right" }, stop],
    };
  }
  return {
    id: stop.id,
    icon: stop.icon,
    label: loadingLabel ?? "Stop",
    tone: "quiet",
    disabled: !live || busy,
    loading,
    guarded: true,
    menu: [stop],
  };
}

/**
 * What a tap still means by the time it arrives, which can be after the button was disabled or while
 * its menu is still open. The text is wanted by the Agent whether or not the turn has ended since,
 * but a Stop is only ever for the turn it was shown for.
 */
export function tapped(
  id: string,
  thread: string,
  moment: Moment,
): "send" | "stop" | "cancel" | null {
  const { live, busy, stopTurn } = moment;
  if (id === CANCEL) return "cancel";
  if (id === SEND || id === STEER) return takesMessage(moment) ? "send" : null;
  const stops = live && !busy && stopTurn !== undefined && id === stopId(thread, stopTurn);
  return stops ? "stop" : null;
}
