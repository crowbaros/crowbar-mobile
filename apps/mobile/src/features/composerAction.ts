import type { ComposerActionState } from "../components/ui";

const SEND = "send";
const STEER = "steer";
const stopId = (turn: string) => `stop:${turn}`;

/** The one thing the composer's button does now. Steering needs a draft and stopping needs none. */
export function composerAction({
  draft,
  stopTurn,
  live,
  pending,
  busy,
  blocked = false,
}: {
  readonly draft: string;
  /** The turn that is running, if one is. */
  readonly stopTurn: string | undefined;
  readonly live: boolean;
  readonly pending: string | null;
  readonly busy: boolean;
  /** The host would refuse the next turn until something else is chosen. */
  readonly blocked?: boolean;
}): ComposerActionState {
  const hasDraft = draft.trim() !== "";
  const loading = pending === "send" || pending === "stop";
  if (stopTurn === undefined) {
    return {
      id: SEND,
      icon: "arrow.up",
      label: loading ? "Sending…" : "Send",
      tone: "accent",
      disabled: !live || !hasDraft || busy || blocked,
      loading,
    };
  }
  const stop = {
    id: stopId(stopTurn),
    title: "Stop turn",
    icon: "stop.fill",
    destructive: true,
  };
  if (hasDraft) {
    return {
      id: STEER,
      icon: "arrow.turn.up.right",
      label: loading ? "Sending…" : "Steer",
      tone: "accent",
      disabled: !live || busy,
      loading,
      menu: [{ id: STEER, title: "Steer now", icon: "arrow.turn.up.right" }, stop],
    };
  }
  return {
    id: stop.id,
    icon: stop.icon,
    label: loading ? "Stopping…" : "Stop",
    tone: "quiet",
    disabled: !live || busy,
    loading,
    guarded: true,
    menu: [stop],
  };
}

/**
 * What a tap still means by the time it arrives. The text is wanted by the Agent whether or not the
 * turn has ended since, but a Stop is only ever for the turn it was shown for.
 */
export function tapped(
  id: string,
  { draft, stopTurn }: { readonly draft: string; readonly stopTurn: string | undefined },
): "send" | "stop" | null {
  if (id === SEND || id === STEER) return draft.trim() ? "send" : null;
  return stopTurn !== undefined && id === stopId(stopTurn) ? "stop" : null;
}
