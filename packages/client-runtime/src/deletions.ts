import type { Snapshot, Thread } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { refusalOf } from "./errors.ts";

export type Deletion =
  /** Lever has the request, or it is on its way. While `slow`, Lever has said that it takes long. */
  | { readonly status: "deleting"; readonly slow: boolean }
  /** Lever deletes it once the thread's windows on the desktop have closed. */
  | { readonly status: "waiting" }
  | { readonly status: "failed"; readonly reason: string };

/** The list no longer has the thread, or Lever has told with a `warning` what it could not clean up. */
export type Deleted = { readonly title: string; readonly warning: string | null };

type Machine = Pick<MachineClient, "request" | "refresh" | "getState" | "subscribe">;

interface Entry {
  readonly title: string;
  /** None once the windows have closed. Either Lever deletes the thread now, or somebody kept it. */
  state?: Deletion;
  /** The connection Lever last said something on. */
  connection?: number;
  /** The thread has shown that it waits for windows. It takes a moment to, and may never do so. */
  closing?: boolean;
  /** It has worked since, which keeps it. */
  worked?: boolean;
}

const WAITING = "Waiting on desktop";
const STILL_DELETING = new Set([
  "Lever is still deleting this thread.",
  "This thread is being deleted.",
]);
const DELETING: Deletion = { status: "deleting", slow: false };

function find({ threads }: Snapshot, id: string): Thread | undefined {
  return threads.find((thread) => thread.id === id);
}

/**
 * Threads that this app asked Lever to delete. A request goes out once and never again by itself. The
 * list of threads alone says that one is gone, and its answer can come before that or after.
 */
export class Deletions {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private states: ReadonlyMap<string, Deletion> = new Map();

  constructor(
    private readonly machine: Machine,
    /** Hears of each thread once, and of a warning besides. Nothing else can show either. */
    private readonly done: (deleted: Deleted) => void = () => {},
  ) {
    machine.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** A new map with every change. */
  all = () => this.states;

  forget(id: string) {
    if (this.states.get(id)?.status !== "failed") return;
    this.entries.delete(id);
    this.publish();
  }

  /** The person has confirmed it, perhaps long after the question came up. */
  async ask(id: string): Promise<void> {
    const { sync, snapshot } = this.machine.getState();
    const thread = find(snapshot, id);
    const state = this.states.get(id);
    // Lever doesn't say when a slow delete fails, so only another request can tell.
    if (!thread || (state?.status === "deleting" && !state.slow)) return;
    const entry: Entry = { title: thread.title || "Untitled thread", state: DELETING };
    this.entries.set(id, entry);
    if (sync !== "live") return this.fail(entry, "Not connected. The thread was not deleted.");
    this.publish();
    try {
      const reply = await this.machine.request({ type: "delete", thread: id });
      if (reply.type !== "deleted") throw new Error("Unexpected reply.");
      if (reply.warning) this.done({ title: entry.title, warning: reply.warning });
    } catch (error) {
      if (this.entries.get(id) !== entry) return;
      const refusal = refusalOf(error);
      if (refusal !== undefined) return this.refused(entry, refusal);
      // What the host has done by now shows in what it sends next.
      await this.machine.refresh();
      if (this.entries.get(id) === entry)
        this.fail(
          entry,
          "No answer came from your machine. If the thread was deleted, it disappears here.",
        );
    }
  }

  /** Calls off a delete that waits for windows. */
  async keep(id: string): Promise<void> {
    const entry = this.entries.get(id);
    await this.machine.request({ type: "archive", thread: id, archived: false });
    if (!entry || this.entries.get(id) !== entry) return;
    this.entries.delete(id);
    this.publish();
  }

  private refused(entry: Entry, reason: string) {
    const waits = reason === WAITING;
    if (!waits && !STILL_DELETING.has(reason)) return this.fail(entry, reason);
    entry.state = waits ? { status: "waiting" } : { status: "deleting", slow: true };
    entry.connection = this.machine.getState().liveGeneration;
    this.publish();
    this.settle();
  }

  private fail(entry: Entry, reason: string) {
    entry.state = { status: "failed", reason };
    this.publish();
  }

  private publish() {
    this.states = new Map(
      Array.from(this.entries).flatMap(([id, { state }]) => (state ? [[id, state]] : [])),
    );
    for (const listener of this.listeners) listener();
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    if (!this.entries.size) return;
    const { sync, transport, snapshot, liveGeneration } = this.machine.getState();
    let changed = transport === "revoked";
    if (changed) this.entries.clear();
    for (const [id, entry] of this.entries) {
      const thread = find(snapshot, id);
      if (!thread) {
        this.entries.delete(id);
        changed = true;
        if (entry.state?.status !== "failed") this.done({ title: entry.title, warning: null });
      } else if (sync === "live" && this.follow(id, entry, thread, liveGeneration)) changed = true;
    }
    if (changed) this.publish();
  }

  /**
   * Lever says nothing when a delete ends without success, so that has to show in the thread. New work
   * keeps a thread, and what Lever said on an earlier connection no longer counts.
   */
  private follow(id: string, entry: Entry, { working, history }: Thread, connection: number) {
    entry.worked ||= working;
    if (entry.connection === undefined) {
      // Lever's answer can come after what it led to.
      entry.closing ||= history?.closing;
      return false;
    }
    if (!working && history?.closing && entry.state?.status === "waiting") {
      entry.closing = true;
      entry.connection = connection;
      return false;
    }
    if (entry.worked || entry.connection !== connection) return this.entries.delete(id);
    if (!entry.closing || !entry.state) return false;
    entry.state = undefined;
    return true;
  }
}
