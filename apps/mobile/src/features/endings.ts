import { useSyncExternalStore } from "react";
import {
  Endings,
  type EndingTarget,
  type MachineClient,
  type StopFailure,
} from "@crowbar/client-runtime";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useMachineValue } from "../layout/session";

function problemOf(failure: StopFailure) {
  if (failure.cause === "refused") return failure.reason;
  // The host can have asked for it all the same.
  return failure.cause === "unanswered"
    ? "Stop not confirmed. No answer came from your machine."
    : "Stop not confirmed. Check the thread before trying again.";
}

const stores = new WeakMap<MachineClient, Endings>();

function endingsFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = new Endings(machine, (_, failure) => announcePoliteHint(problemOf(failure)));
  stores.set(machine, created);
  return created;
}

function useStopsOf(kind: EndingTarget["kind"]) {
  const { machine, live, operate, transport } = useAccess();
  const supported = useMachineValue(
    ({ registration: { features } }) =>
      features.includes("delegation") && (kind === "wait" || features.includes("commands")),
  );
  const offered = supported && operate && live && transport !== "revoked";
  return { endings: endingsFor(machine), live, offered };
}

/** How the stop of a wait or a group stands. */
export function useEnding({ kind, thread, id }: EndingTarget) {
  const { endings, live, offered } = useStopsOf(kind);
  const target = { kind, thread, id };
  const state = useSyncExternalStore(endings.subscribe, () => endings.get(target));
  return {
    offered,
    underWay: state?.status === "underWay",
    problem: live && state?.status === "failed" ? problemOf(state.failure) : undefined,
    ask: () => void endings.ask(target),
  };
}

/** The same for the tasks of a group. `ask` takes the one that was chosen, which can have started since. */
export function useTaskEndings(thread: string, ids: readonly string[]) {
  const { endings, live } = useStopsOf("task");
  const get = (id: string) => endings.get({ kind: "task", thread, id });
  const underWay = useSyncExternalStore(endings.subscribe, () =>
    ids.filter((id) => get(id)?.status === "underWay").join(" "),
  );
  const problem = useSyncExternalStore(endings.subscribe, () => {
    const failed = ids.map(get).find((state) => state?.status === "failed");
    return failed?.status === "failed" ? problemOf(failed.failure) : undefined;
  });
  return {
    underWay: underWay ? underWay.split(" ") : [],
    problem: live ? problem : undefined,
    ask: (id: string) => void endings.ask({ kind: "task", thread, id }),
  };
}
