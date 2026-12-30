import type { SearchMatch } from "@crowbar/contracts";

/** A turn to open a thread at, and with a `passage` what was found there. */
export type MatchTarget = {
  /** New for every tap, so that the same match can be gone to again. */
  readonly key: number;
  readonly turn: string;
  readonly passage?: Pick<SearchMatch, "part" | "offset" | "excerpt">;
};

let made = 0;

export function matchTarget(turn: string, passage?: MatchTarget["passage"]): MatchTarget {
  if (!passage) return { key: ++made, turn };
  const { part, offset, excerpt } = passage;
  return { key: ++made, turn, passage: { part, offset, excerpt } };
}
