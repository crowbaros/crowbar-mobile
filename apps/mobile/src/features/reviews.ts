import type { ChangeKind, Turn } from "@crowbar/contracts";
import type { ReviewPlace } from "../components/ui";

type TurnRef = Pick<Turn, "thread" | "turn">;

export type Review = {
  readonly filter: "all" | ChangeKind;
  /** Files by their place in the host's list. */
  readonly folded: ReadonlySet<number>;
  /** The file last asked for. `id` tells two requests for the same one apart. */
  readonly jump: { readonly file: number; readonly id: number } | null;
};

const MAX_TURNS = 100;
const UNTOUCHED: Review = { filter: "all", folded: new Set(), jump: null };

/**
 * How the reader left each turn's changes. The pane is mounted anew between column and sheet, and its bar shows the
 * same filter, so neither of them holds this.
 */
export function createReviews() {
  const turns = new Map<string, Review>();
  const places = new Map<string, ReviewPlace>();
  const listeners = new Set<() => void>();
  let jumps = 0;
  const keyOf = ({ thread, turn }: TurnRef) => JSON.stringify([thread, turn]);

  function keep<Value>(map: Map<string, Value>, key: string, value: Value) {
    map.delete(key);
    map.set(key, value);
    for (const oldest of map.keys()) {
      if (map.size <= MAX_TURNS) break;
      map.delete(oldest);
    }
  }

  const get = (turn: TurnRef) => turns.get(keyOf(turn)) ?? UNTOUCHED;

  function set(turn: TurnRef, change: Partial<Review>) {
    keep(turns, keyOf(turn), { ...get(turn), ...change });
    for (const listener of listeners) listener();
  }

  function without(folded: ReadonlySet<number>, file: number) {
    return new Set(Array.from(folded).filter((other) => other !== file));
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get,
    setFilter: (turn: TurnRef, filter: Review["filter"]) => set(turn, { filter }),
    toggle(turn: TurnRef, file: number) {
      const { folded } = get(turn);
      set(turn, {
        folded: folded.has(file) ? without(folded, file) : new Set(folded).add(file),
      });
    },
    /** Shows a file from its top, whatever hid it. */
    jumpTo(turn: TurnRef, file: number, kind: ChangeKind) {
      const { filter, folded } = get(turn);
      places.delete(keyOf(turn));
      set(turn, {
        filter: filter === kind ? filter : "all",
        folded: without(folded, file),
        jump: { file, id: ++jumps },
      });
    },
    place: (turn: TurnRef) => places.get(keyOf(turn)) ?? null,
    /** Tells nobody, since only a pane that opens later reads it. */
    setPlace: (turn: TurnRef, place: ReviewPlace) => keep(places, keyOf(turn), place),
  };
}
