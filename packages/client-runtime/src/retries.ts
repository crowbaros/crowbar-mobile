import type { Retry, Turn } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { RefusedError } from "./errors.ts";
import type { StopFailure } from "./stops.ts";

type RetryTarget = Pick<Turn, "thread" | "turn">;

type RetryState =
  | { readonly status: "underWay" }
  /** Nothing was sent, because the host has a question first. */
  | { readonly status: "asks"; readonly ask: string }
  | { readonly status: "failed"; readonly failure: StopFailure };

type Machine = Pick<MachineClient, "request" | "history" | "getState" | "subscribe">;

interface Entry {
  readonly target: RetryTarget;
  /** What the offer warned of when this was asked for. The host asks by itself without one. */
  readonly warning: Retry["warning"];
  /**
   * `asked` waits for the host's answer, and `agreed` for the offer to end. `doubtful` needs a read,
   * because a refusal or a lost answer doesn't say how things stand. `reading` waits for it.
   */
  step: "asked" | "agreed" | "doubtful" | "reading" | "over";
  refusal?: string;
  /** The snapshot that was there as the host agreed. */
  agreedIn?: number;
  failedReads: number;
  state: RetryState;
}

/** Any change to the list of threads can cut a read off. One that fails can also reconnect. */
const MOST_READS = 3;
const UNDER_WAY: RetryState = { status: "underWay" };
const keyOf = ({ thread, turn }: RetryTarget) => JSON.stringify([thread, turn]);

/**
 * Messages being sent again. The host takes one only while its turn has an offer, so the end of the
 * offer ends an entry, whoever retried. A turn that is absent proves nothing: a host that has
 * restarted leaves it out until the thread is read.
 */
export class Retries {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly machine: Machine,
    private readonly failed: (failure: StopFailure) => void = () => {},
  ) {
    machine.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(target: RetryTarget): RetryState | undefined {
    return this.entries.get(keyOf(target))?.state;
  }

  /** What the host offers at this moment. A saved turn can be older. */
  offer(target: RetryTarget) {
    if (this.machine.getState().sync !== "live" || !this.takes(target)) return undefined;
    return this.find(target)?.details?.retry;
  }

  /** What the host asked instead of sending the message. */
  asked(target: RetryTarget) {
    const state = this.get(target);
    return state?.status === "asks" ? state.ask : undefined;
  }

  forget(target: RetryTarget) {
    if (this.asked(target) === undefined) return;
    this.entries.delete(keyOf(target));
    this.publish();
  }

  /** `repeat` says that the person agreed to the question. Settles with the host's answer. */
  async send(target: RetryTarget, repeat: boolean): Promise<"sent" | "asks" | "ended" | "failed"> {
    const { scopes, features } = this.machine.getState().registration;
    const offer = this.offer(target);
    if (!offer || !scopes.includes("lever:operate") || !features.includes("history"))
      return "ended";
    if (this.get(target)?.status === "underWay") return "ended";
    const { thread, turn } = target;
    const { warning } = offer;
    const entry: Entry = { target, warning, step: "asked", failedReads: 0, state: UNDER_WAY };
    this.entries.set(keyOf(target), entry);
    this.publish();
    try {
      const reply = await this.machine.request({ type: "retry", thread, turn, repeat });
      if (reply.type === "confirm_retry") {
        entry.step = "over";
        entry.state = { status: "asks", ask: reply.ask };
      } else if (reply.type === "sent" || reply.type === "queued") {
        entry.step = "agreed";
        entry.agreedIn = this.machine.getState().snapshotVersion;
      } else entry.step = "doubtful";
    } catch (error) {
      entry.step = "doubtful";
      if (error instanceof RefusedError) entry.refusal = error.message;
    }
    const answered = this.holds(entry);
    // First, or a question that a new warning has overtaken would flash up.
    this.settle();
    if (this.holds(entry)) this.publish();
    if (entry.agreedIn !== undefined) return "sent";
    // That warning is then what to ask, so it doesn't matter that the entry ended just now.
    if (entry.state.status === "asks") return answered && this.offer(target) ? "asks" : "ended";
    return this.holds(entry) ? "failed" : "ended";
  }

  /** An archived thread keeps its offers, but the host refuses them. */
  private takes({ thread }: RetryTarget) {
    return this.machine
      .getState()
      .snapshot.threads.some(({ id, archived }) => id === thread && !archived);
  }

  private find({ thread, turn }: RetryTarget) {
    return this.machine
      .getState()
      .snapshot.turns.find((row) => row.thread === thread && row.turn === turn);
  }

  /** False once it has ended or was asked for anew. */
  private holds(entry: Entry) {
    return this.entries.get(keyOf(entry.target)) === entry;
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    if (!this.entries.size) return;
    const { sync, transport, snapshotVersion } = this.machine.getState();
    if (transport === "revoked") {
      this.entries.clear();
      return this.publish();
    }
    if (sync !== "live") return;
    for (const entry of this.entries.values()) {
      const { target, warning, step, state, agreedIn } = entry;
      const turn = this.find(target);
      const now = turn?.details?.retry;
      // Once Lever has compared the files, its warning says more than what it asked before.
      const outdated = state.status === "asks" && now?.warning !== warning;
      const over = step === "over" && (!now || outdated);
      if (!this.takes(target) || (turn && !now) || over) {
        this.entries.delete(keyOf(target));
        this.publish();
      } else if (step === "doubtful" || (step === "agreed" && agreedIn !== snapshotVersion))
        if (entry.failedReads < MOST_READS) void this.read(entry);
        else this.conclude(entry, false);
    }
  }

  private async read(entry: Entry) {
    entry.step = "reading";
    const { thread } = entry.target;
    // The newest page, because the host looks for an offer anew only for that one.
    const read = await this.machine.history(thread, undefined, true).then(
      () => true,
      () => false,
    );
    if (!this.holds(entry)) return;
    if (read && this.machine.getState().sync === "live") return this.conclude(entry, true);
    if (!read) entry.failedReads++;
    entry.step = "doubtful";
    this.settle();
  }

  private conclude(entry: Entry, read: boolean) {
    if (!this.offer(entry.target)) this.entries.delete(keyOf(entry.target));
    else {
      const { refusal, agreedIn } = entry;
      const failure: StopFailure =
        !read || agreedIn !== undefined
          ? { cause: "unconfirmed" }
          : refusal === undefined
            ? { cause: "unanswered" }
            : { cause: "refused", reason: refusal };
      entry.step = "over";
      entry.state = { status: "failed", failure };
      this.failed(failure);
    }
    this.publish();
  }
}
