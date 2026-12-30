import { useEffect, useState } from "react";
import type { State } from "@crowbar/contracts";

/** Longer than Lever takes to start the next turn, so nothing flashes between two turns. */
const NEXT_TURN_MS = 3000;

/**
 * Whether messages wait although no turn runs. Lever sends the next one by itself after most turns,
 * and no field says when it won't, so apart from an interrupted turn only time can tell.
 */
export function useQueueHeld(newest: State | undefined, waiting: number) {
  const idle = waiting > 0 && newest !== undefined && newest !== "running";
  const [lasted, setLasted] = useState(false);
  if (lasted && !idle) setLasted(false);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a timer tells a held queue from the moment between two turns
  useEffect(() => {
    if (!idle) return;
    const timer = setTimeout(() => setLasted(true), NEXT_TURN_MS);
    return () => clearTimeout(timer);
  }, [idle]);

  return idle && (newest === "interrupted" || lasted);
}
