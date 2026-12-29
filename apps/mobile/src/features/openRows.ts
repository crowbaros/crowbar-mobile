import { useContext, useState } from "react";
import { SessionContext } from "../layout/session";

const limit = 200;
// Keyed by machine client, so another machine starts clean. Holds row keys only, never host text.
const opened = new WeakMap<object, Set<string>>();

/** Which rows the reader opened. A transcript row unmounts when it scrolls away and must come back as it was. */
export function useRowOpen(key: string | undefined) {
  const machine = useContext(SessionContext)?.machine;
  const [open, setOpen] = useState(
    () => machine !== undefined && key !== undefined && Boolean(opened.get(machine)?.has(key)),
  );

  function change(next: boolean) {
    setOpen(next);
    if (!machine || key === undefined) return;
    const keys = opened.get(machine) ?? new Set<string>();
    opened.set(machine, keys);
    keys.delete(key);
    if (!next) return;
    keys.add(key);
    if (keys.size > limit) keys.delete(keys.values().next().value!);
  }

  return [open, change] as const;
}
