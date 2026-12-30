import {
  compareThreads,
  type Cursor,
  type Event,
  type QueuedState,
  type Snapshot,
  type Turn,
} from "@crowbar/contracts";

export interface View {
  snapshot: Snapshot;
  cursor: Cursor | null;
}

export function compareTurns(a: Turn, b: Turn) {
  if (a.thread !== b.thread) return a.thread < b.thread ? -1 : 1;
  if (a.turn === b.turn) return 0;
  return BigInt(a.turn) < BigInt(b.turn) ? -1 : 1;
}

export function ordered(snapshot: Snapshot): Snapshot {
  return {
    projects: snapshot.projects,
    threads: [...snapshot.threads].sort(compareThreads),
    turns: [...snapshot.turns].sort(compareTurns),
  };
}

export function turnKey({ thread, turn }: Pick<Turn, "thread" | "turn">) {
  return JSON.stringify([thread, turn]);
}

/** `ids` keeps its identity until the thread gains or loses a turn, however its turns change. */
export interface ThreadTurns {
  readonly ids: readonly string[];
  readonly byId: ReadonlyMap<string, Turn>;
}

export function turnsByThread(
  turns: readonly Turn[],
  previous?: ReadonlyMap<string, ThreadTurns>,
): ReadonlyMap<string, ThreadTurns> {
  const threads = new Map<string, Map<string, Turn>>();
  for (const turn of turns) {
    const known = threads.get(turn.thread);
    if (known) known.set(turn.turn, turn);
    else threads.set(turn.thread, new Map([[turn.turn, turn]]));
  }
  return new Map(
    Array.from(threads, ([thread, byId]) => {
      const ids = Array.from(byId.keys());
      const old = previous?.get(thread)?.ids;
      const same = old?.length === ids.length && old.every((id, i) => id === ids[i]);
      return [thread, { ids: same ? old : ids, byId }];
    }),
  );
}

const onTheWay = new Set<QueuedState>(["queued", "steering", "confirming", "going"]);

/**
 * Something of the turn still runs or waits, by the rule the host has for it. Its snapshots hold all
 * such turns, so in a saved one that a snapshot lacks, that has ended.
 */
export function isUnderWay({ state, queued, rows }: Turn) {
  return (
    state === "running" ||
    queued.some((item) => onTheWay.has(item.state)) ||
    rows.some((row) => {
      if (row.type === "work") return row.work.state === "running";
      if (row.type === "compaction") return row.state === "running";
      return (
        row.type === "subagent" &&
        (row.state === "running" ||
          row.items.some((item) => item.type === "work" && item.work.state === "running"))
      );
    })
  );
}

/**
 * A saved turn without the offer to send it again. The offer can have ended meanwhile, and a host
 * that has just restarted leaves such turns out of its snapshot until the thread is read.
 */
export function withoutOffer(turn: Turn): Turn {
  return turn.details?.retry ? { ...turn, details: { ...turn.details, retry: null } } : turn;
}

export function mergeTurns(snapshot: Snapshot, incoming: Turn[]): Snapshot {
  const turns = new Map(snapshot.turns.map((turn) => [turnKey(turn), turn]));
  for (const turn of incoming) turns.set(turnKey(turn), turn);
  return { ...snapshot, turns: Array.from(turns.values()).sort(compareTurns) };
}

/** Threads whose latest turn failed. v1 threads carry no failed state of their own. */
export function failedThreads({ turns }: Snapshot): ReadonlySet<string> {
  const latest = new Map<string, Turn>();
  for (const turn of turns) {
    const current = latest.get(turn.thread);
    if (!current || compareTurns(turn, current) > 0) latest.set(turn.thread, turn);
  }
  return new Set(
    Array.from(latest.values()).flatMap((turn) => (turn.state === "failed" ? [turn.thread] : [])),
  );
}

/** Drops the start of every turn that is no longer running. */
export function runningStarts<Start extends { readonly turn: string }>(
  starts: ReadonlyMap<string, Start>,
  { turns }: Snapshot,
): ReadonlyMap<string, Start> {
  const running = new Map(
    turns.flatMap((row) => (row.state === "running" ? [[row.thread, row.turn] as const] : [])),
  );
  const kept = Array.from(starts).filter(([thread, { turn }]) => running.get(thread) === turn);
  return kept.length === starts.size ? starts : new Map(kept);
}

export function apply(snapshot: Snapshot, event: Event): Snapshot | undefined {
  switch (event.type) {
    case "projects":
      return { ...snapshot, projects: event.projects };
    case "threads": {
      const removed = new Set(event.removed);
      const records = new Map(snapshot.threads.map((thread) => [thread.id, thread]));
      for (const id of removed) records.delete(id);
      for (const thread of event.threads) records.set(thread.id, thread);
      return {
        ...snapshot,
        threads: Array.from(records.values()).sort(compareThreads),
        turns: snapshot.turns.filter((turn) => !removed.has(turn.thread)),
      };
    }
    case "commands_changed":
      return snapshot;
    case "turn":
      return mergeTurns(snapshot, [event.turn]);
    case "answer_delta":
    case "turn_changes": {
      const turns = [...snapshot.turns];
      const i = turns.findIndex((turn) => turn.thread === event.thread && turn.turn === event.turn);
      if (i < 0) return event.type === "answer_delta" ? undefined : snapshot;
      const old = turns[i];
      turns[i] =
        event.type === "answer_delta"
          ? { ...old, answer: old.answer + event.text }
          : { ...old, changes: event.summary };
      return { ...snapshot, turns };
    }
  }
}

export function follows(previous: Cursor | null, next: Cursor) {
  return (
    previous !== null &&
    previous.epoch === next.epoch &&
    BigInt(previous.sequence) + 1n === BigInt(next.sequence)
  );
}

export function reached(current: Cursor | null, target: Cursor) {
  return (
    current !== null &&
    current.epoch === target.epoch &&
    BigInt(current.sequence) >= BigInt(target.sequence)
  );
}
