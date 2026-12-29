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

/** Whether a message can go out now, to start a turn or to steer the one that is running. */
function takesMessage({ live, busy, changing, blocked }: Moment): boolean {
  return live && !busy && !changing && !blocked;
}

const loadingLabels: Readonly<Record<string, string>> = { send: "Sending…", stop: "Stopping…" };

/** The one thing the composer's button does now. Steering needs a draft and stopping needs none. */
export function composerAction({
  thread,
  draft,
  pending,
  ...moment
}: Moment & {
  readonly thread: string;
  readonly draft: string;
  readonly pending: string | null;
}): ComposerActionState {
  const { stopTurn, live, busy } = moment;
  const hasDraft = draft.trim() !== "";
  const loadingLabel = pending === null ? undefined : loadingLabels[pending];
  const loading = loadingLabel !== undefined;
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
export function tapped(id: string, thread: string, moment: Moment): "send" | "stop" | null {
  const { live, busy, stopTurn } = moment;
  if (id === SEND || id === STEER) return takesMessage(moment) ? "send" : null;
  const stops = live && !busy && stopTurn !== undefined && id === stopId(thread, stopTurn);
  return stops ? "stop" : null;
}
