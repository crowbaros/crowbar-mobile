import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { useHost, useMachineValue } from "../layout/session";
import type { TurnRef } from "./disclosures";

/** What the task rows of a conversation need of the screen. From above, because rows outlive a render. */
export const DelegateContext = createContext<{
  /** The delegate that is open beside this conversation. */
  readonly open?: string;
  /** `turn` is where to open it, if not at its end. */
  readonly onOpen: (thread: string, turn?: string) => void;
} | null>(null);

export const useDelegates = () => useContext(DelegateContext);

export function useTurnTasks({ thread, turn }: TurnRef) {
  const { tasks } = useHost().machine;
  return useSyncExternalStore(tasks.subscribe, () => tasks.ofTurn(thread, turn));
}

/** Keeps the tasks of an open thread, and says when they could not be read. */
export function useTaskWatch(thread: string) {
  const { machine, live } = useHost();
  const { tasks } = machine;
  const supported = useMachineValue((state) => state.registration.features.includes("delegation"));
  const status = useSyncExternalStore(tasks.subscribe, () => tasks.status(thread));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- have the desktop send this thread's tasks while it is open
  useEffect(() => {
    if (supported) return tasks.watch(thread);
  }, [tasks, thread, supported]);

  return {
    failed: live && status === "failed",
    retry: () => void tasks.read(thread).catch(() => {}),
  };
}
