import type { MachineClient } from "@crowbar/client-runtime";

const TICK_MS = 320;

/** Ticks as a running answer grows. The first look at a turn is silent, however far along it is. */
export function followStream(
  machine: Pick<MachineClient, "getState" | "subscribe" | "threadTurns">,
  thread: string,
  tick: () => void,
) {
  let seen: { readonly turn: string; readonly length: number } | undefined;
  let last = -Infinity;
  function look() {
    if (machine.getState().sync !== "live") {
      seen = undefined;
      return;
    }
    const { ids, byId } = machine.threadTurns(thread);
    const latest = byId.get(ids.at(-1) ?? "");
    if (latest?.state !== "running") {
      seen = undefined;
      return;
    }
    const { turn, answer } = latest;
    const grew = seen?.turn === turn && answer.length > seen.length;
    seen = { turn, length: answer.length };
    if (!grew || Date.now() - last < TICK_MS) return;
    last = Date.now();
    tick();
  }
  look();
  return machine.subscribe(look);
}
