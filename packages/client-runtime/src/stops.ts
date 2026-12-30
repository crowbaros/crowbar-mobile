import type { Turn, Work } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { RefusedError } from "./errors.ts";

/** One message that waits, or one command that runs beside its turn. */
export interface StopTarget {
  readonly kind: "message" | "command";
  readonly thread: string;
  readonly turn: string;
  readonly id: string;
}

type StopState =
  | { readonly status: "underWay" }
  /** It is still there. `reason` is the host's own, when it gave one. */
  | { readonly status: "failed"; readonly reason?: string };

/** An end that the person did not ask for. */
export type StopSurprise =
  | { readonly status: "failed"; readonly kind: StopTarget["kind"]; readonly reason?: string }
  | { readonly status: "missed"; readonly text: string };

type Machine = Pick<MachineClient, "request" | "history" | "getState" | "subscribe">;

interface Entry {
  readonly target: StopTarget;
  /** What a message said, as it is gone from its turn by the time that it was missed. */
  readonly text: string;
  /** Its whole thread was stopped, which also ends a command that Lever gave up on. */
  readonly withThread: boolean;
  /**
   * `waiting` has not been sent. `asked` waits for the host's answer, and `agreed` for the end that
   * the host agreed to. `doubtful` needs a read, because a refusal or a lost answer doesn't say how
   * things stand. `reading` waits for it.
   */
  step: "waiting" | "asked" | "agreed" | "doubtful" | "reading" | "failed";
  refusal?: string;
  failedReads: number;
  state: StopState;
}

/** Any change to the list of threads can cut a read off. */
const MOST_READS = 3;
const UNDER_WAY: StopState = { status: "underWay" };
const keyOf = ({ kind, thread, id }: Omit<StopTarget, "turn">) =>
  JSON.stringify([kind, thread, id]);

/** Lever writes this over the command's output, and then refuses every further stop of it. */
const GAVE_UP = "The harness hasn’t stopped this command.";

export function canStop({ background, preview }: Pick<Work, "background" | "preview">) {
  return Boolean(background) && !preview.startsWith(GAVE_UP);
}

function worksOf({ rows }: Turn): Work[] {
  return rows.flatMap((row) => {
    if (row.type === "work") return [row.work];
    if (row.type !== "subagent") return [];
    return row.items.flatMap((item) => (item.type === "work" ? [item.work] : []));
  });
}

function waitingMessage(turns: readonly Turn[], { thread, id }: StopTarget) {
  return turns
    .filter((turn) => turn.thread === thread)
    .flatMap(({ queued }) => queued)
    .find((item) => item.id === id && item.state === "queued");
}

function isOpen(turns: readonly Turn[], target: StopTarget, withThread = false) {
  if (target.kind === "message") return waitingMessage(turns, target) !== undefined;
  return turns
    .filter(({ thread }) => thread === target.thread)
    .flatMap(worksOf)
    .some((work) => work.id === target.id && (withThread ? work.background : canStop(work)));
}

/**
 * Messages being taken back and commands being stopped. Answers only say what to wait for: the
 * host's live turn alone ends an entry. One that has ended is no longer in `entries`, so whatever
 * still comes in for it is ignored.
 */
export class Stops {
  private entries = new Map<string, Entry>();
  private missedIn = new Map<string, readonly string[]>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly machine: Machine,
    /** Hears of each one once, however many places show it. */
    private readonly surprised: (surprise: StopSurprise) => void = () => {},
  ) {
    machine.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(target: Omit<StopTarget, "turn">) {
    return this.entries.get(keyOf(target))?.state;
  }

  /** Whether the host still has it, by its own turns. A saved turn can be older. */
  has(target: StopTarget) {
    const { sync, snapshot } = this.machine.getState();
    return sync === "live" && isOpen(snapshot.turns, target);
  }

  /** Whether commands of a stopped thread have yet to end. */
  stopping(thread: string) {
    return Array.from(this.entries.values()).some(
      ({ target, withThread }) => withThread && target.thread === thread,
    );
  }

  /** Messages that had stopped waiting before they could be taken back, and may have gone out. */
  missed(thread: string) {
    return this.missedIn.get(thread);
  }

  forgetMissed(thread: string) {
    if (this.missedIn.delete(thread)) this.publish();
  }

  async ask(targets: readonly StopTarget[]) {
    const { registration } = this.machine.getState();
    const { scopes, features } = registration;
    if (!scopes.includes("lever:operate") || !features.includes("commands")) return;
    const entries = targets
      .filter((target) => this.has(target) && this.get(target)?.status !== "underWay")
      .map((target) => this.add(target, "waiting"));
    if (!entries.length) return;
    for (const { target } of entries) this.missedIn.delete(target.thread);
    this.publish();
    for (const entry of entries) if (this.holds(entry)) await this.send(entry);
  }

  /** The host agreed to stop the whole thread, which its commands can outlast for a while. */
  followStop(thread: string) {
    const { sync, snapshot } = this.machine.getState();
    if (sync !== "live") return;
    for (const turn of snapshot.turns.filter((row) => row.thread === thread))
      for (const { id, background } of worksOf(turn))
        if (background) this.add({ kind: "command", thread, turn: turn.turn, id }, "agreed", true);
    this.publish();
  }

  private add(target: StopTarget, step: Entry["step"], withThread = false) {
    const text = waitingMessage(this.machine.getState().snapshot.turns, target)?.text ?? "";
    const entry: Entry = { target, text, withThread, step, failedReads: 0, state: UNDER_WAY };
    this.entries.set(keyOf(target), entry);
    return entry;
  }

  /** False once it has ended, was dropped, or was asked for anew. */
  private holds(entry: Entry) {
    return this.entries.get(keyOf(entry.target)) === entry;
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  private async send(entry: Entry) {
    const { kind, thread, id } = entry.target;
    entry.step = "asked";
    try {
      await this.machine.request(
        kind === "message"
          ? { type: "unqueue", thread, queued: id }
          : { type: "stop_command", thread, work: id },
      );
      entry.step = "agreed";
    } catch (error) {
      entry.step = "doubtful";
      if (error instanceof RefusedError) entry.refusal = error.message;
    }
    this.settle();
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    if (!this.entries.size && !this.missedIn.size) return;
    const { sync, transport, snapshot } = this.machine.getState();
    if (transport === "revoked") {
      this.entries.clear();
      this.missedIn.clear();
      return this.publish();
    }
    let changed = false;
    for (const [key, entry] of this.entries) {
      const { target, step, withThread, text } = entry;
      // Nothing is sent later than it was asked for, and a saved turn doesn't tell how things stand.
      const unsent = step === "waiting" && sync !== "live";
      if (!unsent && (sync !== "live" || step === "asked")) continue;
      if (!unsent && isOpen(snapshot.turns, target, withThread)) {
        if (step === "doubtful") void this.read(entry);
        continue;
      }
      this.entries.delete(key);
      changed = true;
      if (target.kind === "message" && step !== "agreed" && step !== "waiting") {
        this.missedIn.set(target.thread, [...(this.missedIn.get(target.thread) ?? []), text]);
        this.surprised({ status: "missed", text });
      }
    }
    if (changed) this.publish();
  }

  private async read(entry: Entry) {
    entry.step = "reading";
    const { kind, thread, turn } = entry.target;
    // Anew, because a read from before the answer can still show what was true then.
    const read = await this.machine.history(thread, String(BigInt(turn) + 1n), true).then(
      () => true,
      () => false,
    );
    if (!this.holds(entry)) return;
    if (this.machine.getState().sync !== "live" || (!read && ++entry.failedReads < MOST_READS)) {
      entry.step = "doubtful";
      return this.settle();
    }
    // The host refuses a command that has already been asked to stop, and that one ends.
    if (read && kind === "command" && entry.refusal !== undefined) entry.step = "agreed";
    else {
      entry.step = "failed";
      entry.state = { status: "failed", reason: entry.refusal };
      this.surprised({ ...entry.state, kind });
    }
    this.publish();
  }
}
