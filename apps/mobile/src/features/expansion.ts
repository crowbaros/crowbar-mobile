import type { Turn } from "@crowbar/contracts";

const MAX_TURNS = 100;

/** An open group may name the first item it shows instead of `true`, which shows them all. */
export type Opened = boolean | string;

/** Which transcript rows are open. Kept here because rows unmount when scrolled away. */
export function createExpansion() {
  const turns = new Map<string, ReadonlyMap<string, Opened>>();
  const listeners = new Set<() => void>();
  const turnKey = ({ thread, turn }: Pick<Turn, "thread" | "turn">) =>
    JSON.stringify([thread, turn]);

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Undefined until the row is first opened or closed. */
    get: (turn: Pick<Turn, "thread" | "turn">, row: string) => turns.get(turnKey(turn))?.get(row),
    set(turn: Pick<Turn, "thread" | "turn">, row: string, open: Opened) {
      const key = turnKey(turn);
      const rows = new Map(turns.get(key)).set(row, open);
      turns.delete(key);
      turns.set(key, rows);
      for (const oldest of turns.keys()) {
        if (turns.size <= MAX_TURNS) break;
        turns.delete(oldest);
      }
      for (const listener of listeners) listener();
    },
  };
}
