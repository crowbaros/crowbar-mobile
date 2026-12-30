import type { MachineClient } from "./client.ts";
import { RefusedError } from "./errors.ts";
import type { StopFailure } from "./stops.ts";
import { isActive } from "./tasks.ts";

/** A wait, a task that has not started, or every unfinished task of a group. */
export interface EndingTarget {
  readonly kind: "wait" | "task" | "group";
  readonly thread: string;
  readonly id: string;
}

export type EndingState =
  | { readonly status: "underWay" }
  | { readonly status: "failed"; readonly failure: StopFailure };

type Machine = Pick<MachineClient, "request" | "getState" | "subscribe" | "tasks">;

interface Entry {
  readonly target: EndingTarget;
  /** As in `Stops`: an answer only says what to wait for, and the host's own records end an entry. */
  step: "asked" | "agreed" | "doubtful" | "reading" | "failed";
  refusal?: string;
  failedReads: number;
  state: EndingState;
  /** Lets go of the tasks that tell how it stands. */
  readonly release?: () => void;
  /** The view that was last known to be about this one. */
  view: string;
  /** The host has done it, so what is still there is another with the same ID. */
  done?: boolean;
}

const MOST_READS = 3;
const UNDER_WAY: EndingState = { status: "underWay" };
const keyOf = ({ kind, thread, id }: EndingTarget) => JSON.stringify([kind, thread, id]);

/**
 * Waits, tasks and groups that the person ended. Each is asked for once and never again by itself: a
 * session's jobs that were started since have the ID of the ones that were ended.
 */
export class Endings {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly machine: Machine,
    /** Hears of each failure once. */
    private readonly failed: (target: EndingTarget, failure: StopFailure) => void = () => {},
  ) {
    machine.subscribe(() => this.settle());
    machine.tasks.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(target: EndingTarget): EndingState | undefined {
    return this.entries.get(keyOf(target))?.state;
  }

  /** Whether the host still has it. Undefined while nobody knows. */
  private stands({ kind, thread, id }: EndingTarget): boolean | undefined {
    const { snapshot } = this.machine.getState();
    if (!snapshot.threads.some((row) => row.id === thread)) return false;
    if (kind === "wait")
      return snapshot.waits?.some((wait) => wait.id === id && wait.thread === thread);
    const tasks = this.machine.tasks.all(thread);
    if (kind === "task")
      return tasks?.some((task) => task.id === id && task.state === "starting" && !task.child);
    return tasks?.some((task) => task.group === id && isActive(task) && !task.independent);
  }

  /** Does nothing without the feature, the scope or a live connection, or if it is under way. */
  async ask(target: EndingTarget) {
    const { sync, registration } = this.machine.getState();
    const { scopes, features } = registration;
    const needed = target.kind === "wait" ? (["delegation"] as const) : endsTasks;
    if (sync !== "live" || !scopes.includes("lever:operate")) return;
    if (!needed.every((feature) => features.includes(feature)) || !this.stands(target)) return;
    if (this.get(target)?.status === "underWay") return;
    const { kind, thread, id } = target;
    // It could end more than anybody has seen.
    if (kind === "group" && !this.machine.tasks.isWhole(thread, id)) return;
    const release = kind === "wait" ? undefined : this.machine.tasks.watch(thread);
    const state = UNDER_WAY;
    const view = this.view();
    const entry: Entry = { target, step: "asked", failedReads: 0, state, release, view };
    this.entries.set(keyOf(target), entry);
    this.publish();
    try {
      await this.machine.request(
        kind === "wait"
          ? { type: "end_wait", thread, wait: id }
          : kind === "task"
            ? { type: "withdraw_task", thread, task: id }
            : { type: "stop_group", thread, group: id },
      );
      entry.done = kind === "wait";
      // A snapshot that came meanwhile can be from before the end, or have another in its place.
      entry.step = entry.done && entry.view !== this.view() ? "doubtful" : "agreed";
    } catch (error) {
      entry.step = "doubtful";
      if (error instanceof RefusedError) entry.refusal = error.message;
    }
    this.settle();
  }

  private view() {
    const { liveGeneration, snapshotVersion } = this.machine.getState();
    return `${liveGeneration}/${snapshotVersion}`;
  }

  /** False once it has ended, was dropped, or was asked for anew. */
  private holds(entry: Entry) {
    return this.entries.get(keyOf(entry.target)) === entry;
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    if (!this.entries.size) return;
    const { sync, transport } = this.machine.getState();
    if (transport === "revoked") {
      for (const { release } of this.entries.values()) release?.();
      this.entries.clear();
      return this.publish();
    }
    if (sync !== "live") return;
    let changed = false;
    for (const [key, entry] of this.entries) {
      const { target, step } = entry;
      const stands = this.stands(target);
      // Lever ends a wait before it agrees, so one that a later view has is another with the same ID.
      const another = target.kind === "wait" && step === "agreed" && entry.view !== this.view();
      if (stands === false || (stands && another)) {
        this.entries.delete(key);
        entry.release?.();
        changed = true;
      } else if (step === "doubtful") void this.read(entry);
    }
    if (changed) this.publish();
  }

  /** Whether it still stands by what the host says now. */
  private async readAgain({ target }: Entry): Promise<boolean | undefined> {
    if (target.kind !== "wait") {
      await this.machine.tasks.read(target.thread);
      return this.stands(target);
    }
    const reply = await this.machine.request({ type: "waits" });
    if (reply.type !== "waits") throw new Error("Unexpected reply.");
    // Its event can come after the reply.
    return reply.waits.some(({ id, thread }) => id === target.id && thread === target.thread);
  }

  private async read(entry: Entry) {
    entry.step = "reading";
    const stands = await this.readAgain(entry).catch(() => undefined);
    if (!this.holds(entry)) return;
    const { sync } = this.machine.getState();
    if (sync !== "live" || (stands === undefined && ++entry.failedReads < MOST_READS)) {
      entry.step = "doubtful";
      return this.settle();
    }
    if (stands === false) {
      entry.step = "agreed";
      entry.view = this.view();
      return this.settle();
    }
    if (stands && entry.done) {
      this.entries.delete(keyOf(entry.target));
      return this.publish();
    }
    const failure: StopFailure =
      stands === undefined
        ? { cause: "unconfirmed" }
        : entry.refusal === undefined
          ? { cause: "unanswered" }
          : { cause: "refused", reason: entry.refusal };
    entry.step = "failed";
    entry.state = { status: "failed", failure };
    entry.release?.();
    this.failed(entry.target, failure);
    this.publish();
  }
}

const endsTasks = ["delegation", "commands"] as const;
