import { useEffect, useSyncExternalStore } from "react";
import type { MachineClient } from "@crowbar/client-runtime";
import { useAccess, useMachineValue } from "../layout/session";
import { choiceKey, choiceVersion, createChoiceStore, NONE } from "./choiceStore";
import { createThreadChanges } from "./threadChanges";

type Stores = {
  readonly choices: ReturnType<typeof createChoiceStore>;
  readonly changes: ReturnType<typeof createThreadChanges>;
};

const stores = new WeakMap<MachineClient, Stores>();

function storesFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = { choices: createChoiceStore(machine), changes: createThreadChanges(machine) };
  stores.set(machine, created);
  return created;
}

export function useThreadChange(thread: string) {
  const { changes } = storesFor(useAccess().machine);
  const change = useSyncExternalStore(changes.subscribe, () => changes.get(thread));
  return { changes, change };
}

/** Threads that a message or a change is on its way to. */
export function useThreadsUnderWay() {
  const { changes } = storesFor(useAccess().machine);
  return useSyncExternalStore(changes.subscribe, changes.underWay);
}

/** `fresh` asks again even if the answer is known, and keeps that one until the new one is here. */
export function useChoices(project: string | null, thread: string | null, fresh = false) {
  const { machine, live, operate } = useAccess();
  const version = useMachineValue(choiceVersion);
  const { choices: store } = storesFor(machine);
  const entry = useSyncExternalStore(store.subscribe, () => store.get(choiceKey(project, thread)));
  const names = useSyncExternalStore(store.subscribe, store.getNames);
  const usable = live && operate;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch available Lever harnesses and models from host
  useEffect(() => {
    if (usable) store.load(project, thread, fresh);
  }, [store, usable, project, thread, version, fresh]);

  const status = entry?.version === version ? entry.status : "loading";
  const known = entry?.instances ?? NONE;
  return {
    /** What may be chosen from and sent with. Empty until the host has answered on this connection. */
    instances: usable && status === "ready" ? known : NONE,
    /** What this project or thread last offered, to look at but not to choose from. */
    known,
    /** For naming what is in use, before its own choices arrive. */
    names: known.length > 0 ? known : names,
    loading: usable && status === "loading",
    asking: usable && Boolean(entry?.asking),
    failed: usable && status === "failed",
    retry: () => store.load(project, thread, true),
    /** `instances` as they are when called. */
    now: () => store.ready(project, thread),
  };
}
