import { useEffect, useSyncExternalStore } from "react";
import type { MachineClient } from "@crowbar/client-runtime";
import type { Instance } from "@crowbar/contracts";
import { useAccess, useMachineValue } from "../layout/session";

type Entry = {
  /** The connection and host the request was made on. Another one has to be asked again. */
  readonly version: string;
  readonly status: "loading" | "ready" | "failed";
  readonly instances: readonly Instance[];
};

const NONE: readonly Instance[] = [];
const KEPT = 8;

/** What each project and thread can choose from, asked once however many screens show it. */
function createChoiceStore(machine: Pick<MachineClient, "request">) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let names = NONE;

  function set(key: string, entry: Entry) {
    entries.delete(key);
    entries.set(key, entry);
    for (const old of entries.keys()) {
      if (entries.size <= KEPT) break;
      entries.delete(old);
    }
    for (const listener of listeners) listener();
  }

  function load(project: string | null, thread: string | null, version: string, again = false) {
    const key = choiceKey(project, thread);
    const known = entries.get(key);
    if (known?.version === version && !(again && known.status === "failed")) return;
    const asked: Entry = { version, status: "loading", instances: known?.instances ?? NONE };
    set(key, asked);
    const settle = (status: "ready" | "failed", instances: readonly Instance[]) => {
      if (entries.get(key) === asked) set(key, { version, status, instances });
    };
    void machine
      .request({ type: "choices", project, thread })
      .then((reply) => {
        if (reply.type !== "choices" || !reply.instances.length) throw new Error();
        names = reply.instances;
        settle("ready", reply.instances);
      })
      .catch(() => settle("failed", NONE));
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (key: string) => entries.get(key),
    /** The newest choices of any thread, for naming what a thread uses before its own arrive. */
    getNames: () => names,
    load,
  };
}

function choiceKey(project: string | null, thread: string | null) {
  return JSON.stringify([project, thread]);
}

const stores = new WeakMap<MachineClient, ReturnType<typeof createChoiceStore>>();

function storeFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const store = createChoiceStore(machine);
  stores.set(machine, store);
  return store;
}

export function useChoices(project: string | null, thread: string | null) {
  const { machine, live, operate } = useAccess();
  const liveGeneration = useMachineValue((state) => state.liveGeneration);
  const epoch = useMachineValue((state) => state.cursor?.epoch);
  const store = storeFor(machine);
  const entry = useSyncExternalStore(store.subscribe, () => store.get(choiceKey(project, thread)));
  const names = useSyncExternalStore(store.subscribe, store.getNames);
  const version = `${liveGeneration}:${epoch ?? ""}`;
  const usable = live && operate;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch available Lever harnesses and models from host
  useEffect(() => {
    if (usable) store.load(project, thread, version);
  }, [store, usable, project, thread, version]);

  const status = entry?.version === version ? entry.status : "loading";
  const instances = usable && entry ? entry.instances : NONE;
  return {
    instances,
    names: instances.length > 0 ? instances : names,
    loading: usable && status === "loading",
    failed: usable && status === "failed",
    retry: () => store.load(project, thread, version, true),
  };
}
