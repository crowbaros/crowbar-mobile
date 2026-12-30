import type { MachineClient } from "@crowbar/client-runtime";
import type { Turn } from "@crowbar/contracts";

/**
 * Whether the host forks from this turn's reply. One that a fork took over only in part is `done`, but
 * it has no end.
 */
export const isReply = (turn?: Turn) =>
  turn?.state === "done" && Boolean(turn.answer.trim()) && turn.details?.ended !== null;

type Machine = Pick<MachineClient, "threadTurns" | "history" | "getState">;

/** The newest completed reply, if the turns at hand reach the thread's end without a gap. */
export function knownReply(machine: Pick<Machine, "threadTurns" | "getState">, thread: string) {
  const { ids, byId } = machine.threadTurns(thread);
  const count = machine.getState().snapshot.threads.find(({ id }) => id === thread)?.history?.turns;
  for (let back = 0; count !== undefined && back < ids.length; back++) {
    const id = ids[ids.length - 1 - back]!;
    if (id !== String(count - back)) return undefined;
    if (isReply(byId.get(id))) return id;
  }
  return undefined;
}

/** Reads back through the thread for as long as it takes. */
export async function latestReply(
  machine: Machine,
  thread: string,
): Promise<{ readonly turn: string } | { readonly problem: string }> {
  const turn = knownReply(machine, thread) ?? (await findReply(machine, thread).catch(() => null));
  if (turn) return { turn };
  return {
    problem:
      turn === null
        ? "Could not read this thread. Nothing was forked. Try again."
        : "This thread has no completed reply to fork from.",
  };
}

async function findReply(machine: Machine, thread: string): Promise<string | undefined> {
  let before: string | undefined;
  do {
    before = await machine.history(thread, before);
    const { ids, byId } = machine.threadTurns(thread);
    const found = ids.filter((id) => isReply(byId.get(id))).at(-1);
    // Turns from before a gap can be at hand too, and a newer reply can be in the gap.
    if (found && (!before || BigInt(found) >= BigInt(before))) return found;
  } while (before);
  return undefined;
}
