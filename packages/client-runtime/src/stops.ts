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

/** Why it is still there. Unless `unconfirmed`, a read after the host's answer has shown that. */
export type StopFailure =
  | { readonly cause: "refused"; readonly reason: string }
  | { readonly cause: "unanswered" }
  | { readonly cause: "unconfirmed" };

type StopState =
  | { readonly status: "underWay" }
  | { readonly status: "failed"; readonly failure: StopFailure };

/** An end that the person did not ask for. */
export type StopSurprise =
  | {
      readonly status: "failed";
      readonly kind: StopTarget["kind"];
      readonly failure: StopFailure;
    }
  | { readonly status: "missed"; readonly text: string };

type Machine = Pick<MachineClient, "request" | "history" | "getState" | "subscribe">;

interface Entry {
  readonly target: StopTarget;
  /** What a message said, as it is gone from its turn by the time that it was missed. */
  readonly text: string;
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

/** A stop that the host agreed to, with the commands it was for that have yet to end. */
interface ThreadStop {
  readonly thread: string;
  readonly turn: string;
  left: readonly string[];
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

function isOpen(turns: readonly Turn[], target: StopTarget) {
  if (target.kind === "message") return waitingMessage(turns, target) !== undefined;
  return turns
    .filter(({ thread }) => thread === target.thread)
    .flatMap(worksOf)
    .some((work) => work.id === target.id && canStop(work));
}

/**
 * The commands that a stop of `turn` ends. While that is the newest one, the host stops the whole
 * thread, and even a command that Lever gave up on ends. Once a newer turn has begun, the host can
 * have asked only the commands of `turn`, and it doesn't say whether it did.
 */
function endedWith({ thread, turn }: Omit<ThreadStop, "left">, turns: readonly Turn[]) {
  const own = turns.filter((row) => row.thread === thread);
  if (!own.some((row) => BigInt(row.turn) > BigInt(turn)))
    return own.flatMap(worksOf).filter(({ background }) => background);
  return own
    .filter((row) => row.turn === turn)
    .flatMap(worksOf)
    .filter(canStop);
}

/**
 * Messages being taken back and commands being stopped. Answers only say what to wait for: the
 * host's live turn alone ends an entry. One that has ended is no longer in `entries`, so whatever
 * still comes in for it is ignored.
 */
export class Stops {
  private entries = new Map<string, Entry>();
  private threadStops = new Set<ThreadStop>();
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

  get(target: Omit<StopTarget, "turn">): StopState | undefined {
    return this.endsWithThread(target) ? UNDER_WAY : this.entries.get(keyOf(target))?.state;
  }

  private endsWithThread({ kind, thread, id }: Omit<StopTarget, "turn">) {
    return Array.from(this.threadStops).some(
      (stop) => kind === "command" && stop.thread === thread && stop.left.includes(id),
    );
  }

  /** Whether the host still has it, by its own turns. A saved turn can be older. */
  has(target: StopTarget) {
    const { sync, snapshot } = this.machine.getState();
    return sync === "live" && isOpen(snapshot.turns, target);
  }

  /** How many commands have yet to end because their thread was stopped. */
  ending(thread: string) {
    const stops = Array.from(this.threadStops).filter((stop) => stop.thread === thread);
    return new Set(stops.flatMap(({ left }) => left)).size;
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
      .map((target) => this.add(target));
    if (!entries.length) return;
    for (const { target } of entries) this.missedIn.delete(target.thread);
    this.publish();
    for (const entry of entries) if (this.holds(entry)) await this.send(entry);
  }

  /**
   * Stops `turn`, and with it the whole thread if that is the newest one. Its commands can outlast
   * the host's answer. Only those that ran when this was asked for are followed.
   */
  async stopThread(thread: string, turn: string) {
    const running = endedWith({ thread, turn }, this.machine.getState().snapshot.turns);
    await this.machine.request({ type: "stop", thread, turn });
    this.threadStops.add({ thread, turn, left: running.map(({ id }) => id) });
    this.settle();
    this.publish();
  }

  private add(target: StopTarget) {
    const text = waitingMessage(this.machine.getState().snapshot.turns, target)?.text ?? "";
    const entry: Entry = { target, text, step: "waiting", failedReads: 0, state: UNDER_WAY };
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
    if (!this.entries.size && !this.missedIn.size && !this.threadStops.size) return;
    const { sync, transport, snapshot } = this.machine.getState();
    if (transport === "revoked") {
      this.entries.clear();
      this.threadStops.clear();
      this.missedIn.clear();
      return this.publish();
    }
    let changed = false;
    for (const stop of sync === "live" ? this.threadStops : []) {
      const running = endedWith(stop, snapshot.turns).map(({ id }) => id);
      const left = stop.left.filter((id) => running.includes(id));
      if (left.length > 0 && left.length === stop.left.length) continue;
      stop.left = left;
      if (!left.length) this.threadStops.delete(stop);
      changed = true;
    }
    for (const [key, entry] of this.entries) {
      const { target, step, text } = entry;
      // Nothing is sent later than it was asked for, and a saved turn doesn't tell how things stand.
      const unsent = step === "waiting" && sync !== "live";
      if (!unsent && (sync !== "live" || step === "asked")) continue;
      if (!unsent && isOpen(snapshot.turns, target)) {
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
      const failure: StopFailure = !read
        ? { cause: "unconfirmed" }
        : entry.refusal === undefined
          ? { cause: "unanswered" }
          : { cause: "refused", reason: entry.refusal };
      entry.step = "failed";
      entry.state = { status: "failed", failure };
      if (!this.endsWithThread(entry.target)) this.surprised({ ...entry.state, kind });
    }
    this.publish();
  }
}
