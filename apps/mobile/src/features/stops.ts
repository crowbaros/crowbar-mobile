import { useSyncExternalStore } from "react";
import {
  Stops,
  type MachineClient,
  type StopSurprise,
  type StopTarget,
} from "@crowbar/client-runtime";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useMachineValue } from "../layout/session";
import { openingWords } from "./content";

const named = (text: string) => {
  const words = openingWords(text);
  return words ? `“${words}”` : "A message";
};

/** Names the messages, because by now they are gone from where they waited. */
export function missedLabel(texts: readonly string[]) {
  return texts.length === 1
    ? `${named(texts[0]!)} is no longer waiting. It went out or was taken back, so check the conversation.`
    : `${texts.map(named).join(", ")} are no longer waiting. They went out or were taken back, so check the conversation.`;
}

type Failure = Omit<Extract<StopSurprise, { status: "failed" }>, "status">;

/** Without an answer it can have worked, so only what still shows is said. */
function failureLabel({ kind, reason }: Failure) {
  if (reason === undefined) return kind === "message" ? "Still waiting" : "Still running";
  return kind === "message" ? "Not taken back" : "Not stopped";
}

const problemOf = (failure: Failure) =>
  `${failureLabel(failure)}. ${failure.reason ?? "No answer came from your machine."}`;

const stores = new WeakMap<MachineClient, Stops>();

function stopsFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = new Stops(machine, (surprise) =>
    announcePoliteHint(
      surprise.status === "missed" ? missedLabel([surprise.text]) : problemOf(surprise),
    ),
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
  const failure: Failure | undefined =
    live && target && state?.status === "failed"
      ? { kind: target.kind, reason: state.reason }
      : undefined;
  return {
    offered: offered && open,
    underWay: live && state?.status === "underWay",
    /** `problem` in a word or two. */
    alert: failure && failureLabel(failure),
    problem: failure && problemOf(failure),
    ask: () => {
      if (target) void stops.ask([target]);
    },
  };
}
