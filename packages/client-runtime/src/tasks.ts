import type { Cursor, Reply, Request, Task } from "@crowbar/contracts";

export interface TaskGroup {
  readonly id: string;
  readonly tasks: readonly Task[];
}

export type TasksStatus = "reading" | "ready" | "failed";

interface Kept {
  readonly task: Task;
  /** Where in the host's stream this record is from. Older than all others before a new start. */
  readonly sequence: bigint;
}

interface Entry {
  /** Undefined while there is no connection to read it with. */
  status?: TasksStatus;
  /** By ID, oldest group first. */
  tasks: Map<string, Kept>;
  turns: ReadonlyMap<string, readonly TaskGroup[]>;
  /** Tasks from events alone are not shown, because nobody knows what is missing beside them. */
  shown: boolean;
  /** Groups whose every task a reply of this connection gave. */
  whole: ReadonlySet<string>;
  /** The reply that gave them is ahead of the events, which can still tell of what a stop would end. */
  ahead?: Cursor;
  readonly watches: Set<object>;
  /** The newest read. What comes in for any other is out of date. */
  reading?: object;
  waiting: { readonly resolve: () => void; readonly reject: (reason: unknown) => void }[];
}

const NEVER = -1n;
const none: readonly TaskGroup[] = [];

export const isActive = ({ state }: Pick<Task, "state">) =>
  state === "starting" || state === "working";

function same(a: Task | undefined, b: Task) {
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function started({ tasks }: TaskGroup) {
  return tasks.map((task) => BigInt(task.started)).reduce((a, b) => (b < a ? b : a));
}

/** Gives a turn the same groups again until one of its tasks changes. */
function byTurn(
  tasks: Iterable<Kept>,
  previous: ReadonlyMap<string, readonly TaskGroup[]>,
): ReadonlyMap<string, readonly TaskGroup[]> {
  const turns = new Map<string, Map<string, Task[]>>();
  for (const { task } of tasks) {
    const groups = turns.get(task.turn) ?? new Map<string, Task[]>();
    turns.set(task.turn, groups);
    groups.set(task.group, [...(groups.get(task.group) ?? []), task]);
  }
  return new Map(
    Array.from(turns, ([turn, groups]) => {
      const next = Array.from(groups, ([id, own]) => ({
        id,
        tasks: own.sort((a, b) => a.position - b.position),
      })).sort((a, b) => Number(started(a) - started(b)));
      const old = previous.get(turn);
      const unchanged =
        old?.length === next.length &&
        old.every(
          (group, i) =>
            group.id === next[i]!.id &&
            group.tasks.length === next[i]!.tasks.length &&
            group.tasks.every((task, at) => task === next[i]!.tasks[at]),
        );
      return [turn, unchanged ? old : next];
    }),
  );
}

/**
 * The work that threads gave to delegates. Reading a thread's tasks also starts its `task` events, for
 * as long as the host keeps this connection's state. Nothing is kept on disk.
 */
export class Tasks {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly host: {
      live(): boolean;
      /** Whether every event up to there has come. */
      reached(cursor: Cursor): boolean;
      request(request: Request): Promise<Reply>;
    },
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Oldest group first. The same array until one of its tasks changes. */
  ofTurn(thread: string, turn: string): readonly TaskGroup[] {
    const entry = this.entries.get(thread);
    return (entry?.shown && entry.turns.get(turn)) || none;
  }

  /**
   * Whether every task of the group is here, and everything else that Lever knew by then. It makes a new
   * group at once and then tells of its tasks one by one, so an event never says so.
   */
  isWhole(thread: string, group: string): boolean {
    const entry = this.entries.get(thread);
    return entry !== undefined && !entry.ahead && entry.whole.has(group);
  }

  /** Call after each event. */
  caughtUp() {
    let any = false;
    for (const entry of this.entries.values()) {
      if (!entry.ahead || !this.host.reached(entry.ahead)) continue;
      entry.ahead = undefined;
      any = true;
    }
    if (any) this.tell();
  }

  /** Every task that was read, or undefined before that. */
  all(thread: string): Task[] | undefined {
    const entry = this.entries.get(thread);
    return entry?.shown ? Array.from(entry.tasks.values(), ({ task }) => task) : undefined;
  }

  status(thread: string): TasksStatus | undefined {
    return this.entries.get(thread)?.status;
  }

  /** Keeps all of a thread's tasks here. Call the result when the thread is left. */
  watch(thread: string): () => void {
    const entry = this.entry(thread);
    const watch = {};
    entry.watches.add(watch);
    const { status } = entry;
    if (status === undefined || status === "failed" || this.lacks(entry))
      void this.run(thread, entry);
    return () => {
      entry.watches.delete(watch);
    };
  }

  /** Reads anew, so that the result is true of a time after this call. Rejects if that failed. */
  read(thread: string): Promise<void> {
    const entry = this.entry(thread);
    const done = new Promise<void>((resolve, reject) => {
      entry.waiting.push({ resolve, reject });
    });
    void this.run(thread, entry);
    return done;
  }

  changed(thread: string, task: Task, sequence: string) {
    const entry = this.entries.get(thread);
    // Another device asked for the tasks of this thread.
    if (!entry) return;
    const at = BigInt(sequence);
    const old = entry.tasks.get(task.id);
    if (old && old.sequence >= at) return;
    const kept = { task: old && same(old.task, task) ? old.task : task, sequence: at };
    entry.tasks.set(task.id, kept);
    if (kept.task === old?.task) return;
    entry.turns = byTurn(entry.tasks.values(), entry.turns);
    if (entry.shown) this.tell();
    if (!old && entry.status === "ready" && entry.watches.size) void this.run(thread, entry);
  }

  /** The thread was removed. */
  forget(thread: string) {
    const entry = this.entries.get(thread);
    if (!entry) return;
    this.entries.delete(thread);
    this.drop(entry);
    this.tell();
  }

  /**
   * For a connection that is live again, or a new snapshot. The host may have stopped sending events,
   * and its sequence can begin anew. What was read stays up until it has been read again.
   */
  startOver() {
    if (!this.entries.size) return;
    for (const [thread, entry] of this.entries) {
      for (const [id, { task }] of entry.tasks) entry.tasks.set(id, { task, sequence: NEVER });
      entry.whole = new Set();
      entry.ahead = undefined;
      if (entry.watches.size || entry.waiting.length) void this.run(thread, entry);
      else this.entries.delete(thread);
    }
    this.tell();
  }

  /** Nothing that was read may stay. An open thread is read again if access comes back. */
  clear() {
    const entries = Array.from(this.entries);
    if (!entries.length) return;
    this.entries.clear();
    for (const [thread, entry] of entries) {
      if (entry.watches.size) this.entry(thread, entry.watches);
      this.drop(entry);
    }
    this.tell();
  }

  private entry(thread: string, watches = new Set<object>()) {
    const known = this.entries.get(thread);
    if (known) return known;
    const created: Entry = {
      tasks: new Map(),
      turns: new Map(),
      shown: false,
      whole: new Set(),
      watches,
      waiting: [],
    };
    this.entries.set(thread, created);
    return created;
  }

  private drop(entry: Entry) {
    entry.reading = undefined;
    this.settle(entry, new Error("These tasks are no longer available."));
  }

  private settle(entry: Entry, failure?: unknown) {
    const { waiting } = entry;
    entry.waiting = [];
    for (const { resolve, reject } of waiting) {
      if (failure) reject(failure);
      else resolve();
    }
  }

  /**
   * To the oldest group. The host pages by when groups were made, and an old turn can still give work
   * away, so a page says nothing about which turns are complete.
   */
  private async run(thread: string, entry: Entry) {
    if (!this.host.live()) {
      entry.status = undefined;
      entry.reading = undefined;
      return this.settle(entry, new Error("Wait for this machine to reconnect."));
    }
    const reading = {};
    entry.reading = reading;
    entry.status = "reading";
    this.tell();
    // Of each page the newest group comes first.
    let read: Kept[] = [];
    let before: string | null = null;
    let first: bigint | undefined;
    let last: Cursor | undefined;
    try {
      do {
        const reply = await this.host.request({ type: "tasks", thread, before });
        if (entry.reading !== reading) return;
        if (reply.type !== "tasks" || reply.thread !== thread) throw new Error("Unexpected reply.");
        if (before !== null && reply.before !== null && BigInt(reply.before) >= BigInt(before))
          throw new Error("Invalid page of tasks.");
        const sequence = BigInt(reply.cursor.sequence);
        first ??= sequence;
        last = reply.cursor;
        read = [...reply.tasks.map((task) => ({ task, sequence })).reverse(), ...read];
        before = reply.before;
      } while (before !== null);
    } catch (error) {
      if (entry.reading !== reading) return;
      entry.reading = undefined;
      // Without a connection nothing has failed. The next one reads it again.
      entry.status = this.host.live() ? "failed" : undefined;
      this.settle(entry, error);
      return this.tell();
    }
    this.commit(entry, read, first);
    entry.ahead = this.host.reached(last) ? undefined : last;
    entry.reading = undefined;
    entry.status = "ready";
    this.settle(entry);
    this.tell();
    if (entry.reading === undefined && entry.watches.size && this.lacks(entry))
      void this.run(thread, entry);
  }

  /** An event told of a group that no reply has given whole. */
  private lacks({ status, tasks, whole }: Entry) {
    return (
      status === "ready" && Array.from(tasks.values()).some(({ task }) => !whole.has(task.group))
    );
  }

  /** Records that the read lacks stay only if they came `after` its first page was made. */
  private commit(entry: Entry, read: readonly Kept[], after: bigint) {
    const old = entry.tasks;
    const next = new Map<string, Kept>();
    for (const kept of read) {
      const known = old.get(kept.task.id);
      if (known && known.sequence > kept.sequence) next.set(kept.task.id, known);
      else if (known && same(known.task, kept.task)) {
        next.set(kept.task.id, { task: known.task, sequence: kept.sequence });
      } else next.set(kept.task.id, kept);
    }
    for (const [id, kept] of old) {
      if (!next.has(id) && kept.sequence > after) next.set(id, kept);
    }
    // Lever adds no task to a group that it has made.
    entry.whole = new Set(read.map(({ task }) => task.group));
    entry.tasks = next;
    entry.turns = byTurn(next.values(), entry.turns);
    entry.shown = true;
  }

  private tell() {
    for (const listener of this.listeners) listener();
  }
}
