import { useSyncExternalStore } from "react";
import type { MachineClient } from "@crowbar/client-runtime";
import { useHost } from "../layout/session";
import { QueueHeld } from "./queueHeld";

const stores = new WeakMap<MachineClient, Map<string, QueueHeld>>();

function storeFor(machine: MachineClient, thread: string) {
  const threads = stores.get(machine) ?? new Map<string, QueueHeld>();
  stores.set(machine, threads);
  const known = threads.get(thread);
  if (known) return known;
  const created = new QueueHeld(machine, thread);
  threads.set(thread, created);
  return created;
}

export function useQueueHeld(thread: string) {
  const store = storeFor(useHost().machine, thread);
  return useSyncExternalStore(store.subscribe, store.get);
}
