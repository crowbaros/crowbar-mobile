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
  | { readonly status: "missed" };

type Machine = Pick<MachineClient, "request" | "history" | "getState" | "subscribe">;

interface Entry {
  readonly target: StopTarget;
  state: StopState;
  /** `unsure` has no answer that settles it, so the turn is read again. */
  step: "asked" | "agreed" | "unsure" | "reading" | "failed";
  refusal?: string;
  /** How many reads failed while live, which any change to the list of threads can cause. */
  failedReads: number;
}

const MOST_READS = 3;

const UNDER_WAY: StopState = { status: "underWay" };
const keyOf = ({ kind, thread, id }: Omit<StopTarget, "turn">) =>
  JSON.stringify([kind, thread, id]);

/** Lever writes this over the command's output, and then refuses every further stop of it. */
const GAVE_UP = "The harness hasn’t stopped this command.";

export function canStop({ background, preview }: Pick<Work, "background" | "preview">) {
  return Boolean(background) && !preview.startsWith(GAVE_UP);
}

function isOpen(turns: readonly Turn[], { kind, thread, id }: StopTarget) {
  const stops = (work: Work) => work.id === id && canStop(work);
  return turns.some(
    (turn) =>
      turn.thread === thread &&
      (kind === "message"
        ? turn.queued.some((item) => item.id === id && item.state === "queued")
        : turn.rows.some((row) =>
            row.type === "work"
              ? stops(row.work)
              : row.type === "subagent" &&
                row.items.some((item) => item.type === "work" && stops(item.work)),
          )),
  );
}

/**
 * Messages being taken back and commands being stopped. The host's `ok` only means that it has
 * asked, so each stays under way until its turn says otherwise, whichever rows are on screen.
 */
export class Stops {
  private entries = new Map<string, Entry>();
  private missedIn = new Set<string>();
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

  /** A message had stopped waiting before it could be taken back, and may have gone out. */
  missed(thread: string) {
    return this.missedIn.has(thread);
  }

  forgetMissed(thread: string) {
    if (this.missedIn.delete(thread)) this.publish();
  }

  async ask(targets: readonly StopTarget[]) {
    const { sync, registration, snapshot } = this.machine.getState();
    const { scopes, features } = registration;
    if (sync !== "live" || !scopes.includes("lever:operate") || !features.includes("commands"))
      return;
    const asked: Entry[] = [];
    for (const target of targets) {
      if (!isOpen(snapshot.turns, target) || this.get(target)?.status === "underWay") continue;
      const entry: Entry = { target, state: UNDER_WAY, step: "asked", failedReads: 0 };
      this.entries.set(keyOf(target), entry);
      this.missedIn.delete(target.thread);
      asked.push(entry);
    }
    if (!asked.length) return;
    this.publish();
    for (const entry of asked) await this.send(entry);
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  private async send(entry: Entry) {
    const { kind, thread, id } = entry.target;
    try {
      await this.machine.request(
        kind === "message"
          ? { type: "unqueue", thread, queued: id }
          : { type: "stop_command", thread, work: id },
      );
      entry.step = "agreed";
    } catch (error) {
      entry.step = "unsure";
      if (error instanceof RefusedError) entry.refusal = error.message;
    }
    this.settle();
  }

  private settle() {
    if (!this.entries.size && !this.missedIn.size) return;
    const { sync, transport, snapshot } = this.machine.getState();
    if (transport === "revoked") {
      this.entries.clear();
      this.missedIn.clear();
      return this.publish();
    }
    // A saved turn can be older than the stop.
    if (sync !== "live") return;
    let changed = false;
    for (const [key, entry] of this.entries) {
      const { step, target } = entry;
      if (step === "asked" || step === "reading") continue;
      if (!isOpen(snapshot.turns, target)) {
        this.entries.delete(key);
        // A refused message had left before, whatever a read made of it since.
        const left = step === "unsure" || (step === "failed" && entry.refusal !== undefined);
        if (left && target.kind === "message") {
          this.missedIn.add(target.thread);
          this.surprised({ status: "missed" });
        }
        changed = true;
      } else if (step === "unsure") void this.reread(entry);
    }
    if (changed) this.publish();
  }

  private async reread(entry: Entry) {
    entry.step = "reading";
    const { kind, thread, turn } = entry.target;
    // Anew, because a read from before the answer can still show what was true then.
    const read = await this.machine.history(thread, String(BigInt(turn) + 1n), true).then(
      () => true,
      () => false,
    );
    const { sync, snapshot } = this.machine.getState();
    if (
      sync !== "live" ||
      (!read && ++entry.failedReads < MOST_READS) ||
      !isOpen(snapshot.turns, entry.target)
    )
      entry.step = "unsure";
    // The host refuses a command that somebody has already asked to stop.
    else if (kind === "command" && entry.refusal !== undefined) entry.step = "agreed";
    else {
      entry.step = "failed";
      entry.state = { status: "failed", reason: entry.refusal };
      this.surprised({ ...entry.state, kind });
    }
    this.settle();
    this.publish();
  }
}
