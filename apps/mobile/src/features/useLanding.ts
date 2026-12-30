import { useEffect, useState } from "react";
import { useAway, useHost, useMachineValue } from "../layout/session";
import type { MatchTarget } from "../router/match";
import { turnAfter } from "./turnGaps";

/** `left`: the reader went on elsewhere before the turn could be read. */
type Problem = "gone" | "failed" | "left";

/**
 * Brings the turn of a match here before the transcript is shown at it. `at` is the match that the
 * transcript has gone to. It stays that, so nothing that comes in later goes there again.
 */
export function useLanding(
  thread: string,
  match: MatchTarget | undefined,
  turnIds: readonly string[],
) {
  const { machine, live } = useHost();
  const away = useAway();
  const snapshotVersion = useMachineValue((state) => state.snapshotVersion);
  const [at, setAt] = useState<MatchTarget>();
  const [missed, setMissed] = useState<{ readonly key: number; readonly problem: Problem }>();
  const open = match && match.key !== at?.key ? match : undefined;
  const miss = open && missed?.key === open.key ? missed : undefined;
  if (open && !miss && turnIds.includes(open.turn)) setAt(open);
  const wanted = open && !miss && live ? open : undefined;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read the turn of a match from the desktop, and again when the connection or the snapshot it was asked under has gone
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const { key, turn } = wanted;
    machine.history(thread, turnAfter(turn, 1)).then(
      () => {
        if (current && !machine.threadTurns(thread).byId.has(turn))
          setMissed({ key, problem: "gone" });
      },
      () => {
        const { sync, snapshot } = machine.getState();
        // Without a connection it is read again once there is one.
        if (!current || sync !== "live") return;
        const known = snapshot.threads.some(({ id }) => id === thread);
        setMissed({ key, problem: known ? "failed" : "gone" });
      },
    );
    return () => {
      current = false;
    };
  }, [machine, thread, wanted, snapshotVersion]);

  return {
    at,
    reading: open !== undefined && !miss && !away,
    problem: !open
      ? undefined
      : away && miss?.problem !== "gone"
        ? ("away" as const)
        : miss?.problem,
    retry: () => setMissed(undefined),
    /** The reader went on in the transcript they were shown instead, so nothing may take them from there. */
    giveUp: () => {
      if (open && !miss) setMissed({ key: open.key, problem: "left" });
    },
  };
}
