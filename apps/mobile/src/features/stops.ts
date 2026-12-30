import { useSyncExternalStore } from "react";
import {
  Stops,
  type MachineClient,
  type StopSurprise,
  type StopTarget,
} from "@crowbar/client-runtime";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useMachineValue } from "../layout/session";

export const MISSED =
  "That message is no longer waiting. It went out or was taken back, so check the conversation.";

function problemOf({ kind, reason }: Omit<Extract<StopSurprise, { status: "failed" }>, "status">) {
  const what = kind === "message" ? "Not taken back" : "Not stopped";
  return `${what}. ${reason ?? "No answer came from your machine."}`;
}

const stores = new WeakMap<MachineClient, Stops>();

function stopsFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = new Stops(machine, (surprise) =>
    announcePoliteHint(surprise.status === "missed" ? MISSED : problemOf(surprise)),
  );
  stores.set(machine, created);
  return created;
}

/** Whether this device can take messages back and stop single commands on this host. */
export function useStops() {
  const { machine, live, operate } = useAccess();
  const supported = useMachineValue((state) => state.registration.features.includes("commands"));
  return { stops: stopsFor(machine), supported, offered: supported && operate && live, live };
}

/** How the stop of one thing stands. Without a target there is nothing to stop. */
export function useStop(target: StopTarget | undefined) {
  const { stops, offered, live } = useStops();
  const state = useSyncExternalStore(stops.subscribe, () => target && stops.get(target));
  // A saved turn on screen can still show what has ended, until the thread is read again.
  const open = useMachineValue(() => target !== undefined && stops.has(target));
  return {
    offered: offered && open,
    underWay: live && state?.status === "underWay",
    problem:
      live && target && state?.status === "failed"
        ? problemOf({ kind: target.kind, reason: state.reason })
        : undefined,
    ask: () => {
      if (target) void stops.ask([target]);
    },
  };
}
