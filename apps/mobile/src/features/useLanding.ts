import { useEffect, useState } from "react";
import { useAway, useHost, useMachineValue } from "../layout/session";
import type { MatchTarget } from "../router/match";
import { turnAfter } from "./turnGaps";

/** `left`: the reader went on elsewhere before the turn could be read. */
type Problem = "gone" | "failed" | "left";

/**
 * Brings the turn of a match here before the transcript is shown at it. `at` is the match that the
 * transcript has gone to. It stays that, so nothing that comes in later goes there again. `next` is
 * the turn it is about to go to. That waits while the newest page is `starting`, because the page
 * drops saved turns, and puts others below a match that until then looks like the end.
 */
export function useLanding(
  thread: string,
  match: MatchTarget | undefined,
  turnIds: readonly string[],
  starting: boolean,
) {
  const { machine, live } = useHost();
  const away = useAway();
  const snapshotVersion = useMachineValue((state) => state.snapshotVersion);
  const [at, setAt] = useState<MatchTarget>();
  const [missed, setMissed] = useState<{ readonly key: number; readonly problem: Problem }>();
  const open = match && match.key !== at?.key ? match : undefined;
  const miss = open && missed?.key === open.key ? missed : undefined;
  const next = miss ? undefined : open;
  if (next && !starting && turnIds.includes(next.turn)) setAt(next);
  const wanted = live ? next : undefined;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read the turn of a match from the desktop, and again when the connection or the snapshot it was asked under has gone
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const { key, turn } = wanted;
    machine.history(thread, turnAfter(turn, 1)).then(
      () => {
        // Of the turns here, the snapshot has only those the desktop still has.
        const { turns } = machine.getState().snapshot;
        if (current && !turns.some((row) => row.thread === thread && row.turn === turn))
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
    next: next?.turn,
    reading: next !== undefined && !away,
    problem: !open
      ? undefined
      : away && miss?.problem !== "gone"
        ? ("away" as const)
        : miss?.problem,
    retry: () => setMissed(undefined),
    /** The reader went on in the transcript they were shown instead, so nothing may take them from there. */
    giveUp: () => {
      if (next) setMissed({ key: next.key, problem: "left" });
    },
  };
}
