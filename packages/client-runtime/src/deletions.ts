import type { Snapshot, Thread } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { RefusedError } from "./errors.ts";

export type Deletion =
  /** Lever has the request, or it is on its way. While `slow`, Lever has said that it takes long. */
  | { readonly status: "deleting"; readonly slow: boolean }
  /** Lever deletes it once the thread's windows on the desktop have closed. */
  | { readonly status: "waiting" }
  /** Lever has said so, and the list has yet to show it. */
  | { readonly status: "deleted" }
  | { readonly status: "failed"; readonly reason: string };

/** The thread is gone. `warning` is what Lever could not clean up. */
export type Deleted = { readonly title: string; readonly warning: string | null };

type Machine = Pick<MachineClient, "request" | "refresh" | "getState" | "subscribe">;

interface Entry {
  readonly title: string;
  state: Deletion;
  /** The connection Lever last said something on. */
  connection?: number;
  /** The thread has shown that it waits for windows, so the end of that is the end of this. */
  closing?: boolean;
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
    /** Hears of each thread once, and again of a warning that came after its thread had gone. */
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

  isGone(id: string) {
    return this.states.get(id)?.status === "deleted";
  }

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
      this.answered(id, entry, reply.warning);
    } catch (error) {
      if (this.entries.get(id) !== entry) return;
      if (error instanceof RefusedError) return this.refused(entry, error.message);
      // What the host has done by now shows in what it sends next.
      await this.machine.refresh();
      if (this.entries.get(id) === entry)
        this.fail(
          entry,
          "No answer came from your machine. If the thread was deleted, it disappears here.",
        );
    }
  }

  private answered(id: string, entry: Entry, warning: string | null) {
    if (this.entries.get(id) !== entry) {
      // The list was first and has said it. Only the warning is news.
      if (warning) this.done({ title: entry.title, warning });
      return;
    }
    this.done({ title: entry.title, warning });
    entry.state = { status: "deleted" };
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
    this.states = new Map(Array.from(this.entries, ([id, { state }]) => [id, state]));
    for (const listener of this.listeners) listener();
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    if (!this.entries.size) return;
    const { sync, transport, snapshot, liveGeneration } = this.machine.getState();
    const before = this.entries.size;
    if (transport === "revoked") this.entries.clear();
    for (const [id, entry] of this.entries) {
      const thread = find(snapshot, id);
      if (!thread) {
        this.entries.delete(id);
        if (entry.state.status !== "deleted" && entry.state.status !== "failed")
          this.done({ title: entry.title, warning: null });
      } else if (sync === "live" && this.gaveUp(entry, thread, liveGeneration))
        this.entries.delete(id);
    }
    if (this.entries.size < before) this.publish();
  }

  /** Lever says nothing when a delete ends without success, so that has to show in the thread. */
  private gaveUp(entry: Entry, { history }: Thread, connection: number) {
    if (entry.connection === undefined) return false;
    const closing = Boolean(history?.closing);
    if (entry.state.status === "waiting") {
      if (entry.closing && !closing) return true;
      entry.closing = closing;
      return !closing && entry.connection !== connection;
    }
    return entry.state.status === "deleting" && entry.connection !== connection;
  }
}
