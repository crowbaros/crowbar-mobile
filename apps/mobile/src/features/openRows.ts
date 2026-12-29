import { useContext, useState, useSyncExternalStore } from "react";
import { SessionContext } from "../layout/session";

const limit = 200;

function createOpenRows() {
  const keys = new Set<string>();
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    has: (key: string) => keys.has(key),
    set(key: string, open: boolean) {
      keys.delete(key);
      if (open) keys.add(key);
      if (keys.size > limit) keys.delete(keys.values().next().value!);
      for (const listener of listeners) listener();
    },
  };
}

// Keyed by machine client, so another machine starts clean. Holds row keys only, never host text.
const machines = new WeakMap<object, ReturnType<typeof createOpenRows>>();

function rowsOf(machine: object) {
  const rows = machines.get(machine) ?? createOpenRows();
  machines.set(machine, rows);
  return rows;
}

/** Which rows the reader opened. A transcript row unmounts when it scrolls away and must come back as it was. */
export function useRowOpen(key = "") {
  const machine = useContext(SessionContext)?.machine;
  const [unscoped] = useState(createOpenRows);
  const rows = machine && key ? rowsOf(machine) : unscoped;
  const open = useSyncExternalStore(rows.subscribe, () => rows.has(key));
  return [open, (next: boolean) => rows.set(key, next)] as const;
}
