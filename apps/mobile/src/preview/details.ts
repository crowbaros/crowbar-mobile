import type { ThreadDetails, TurnDetails } from "@crowbar/contracts";

export function threadDetails(change: Partial<ThreadDetails> = {}): ThreadDetails {
  return {
    finished: false,
    titling: false,
    last_turn: "done",
    harness: "Codex",
    mark: { kind: "codex", accent: "#7A9CFF" },
    switches: {},
    suggestion: null,
    ...change,
  };
}

export function turnDetails(change: Partial<TurnDetails> = {}): TurnDetails {
  return { started: null, ended: null, failure: null, retry: null, ...change };
}
