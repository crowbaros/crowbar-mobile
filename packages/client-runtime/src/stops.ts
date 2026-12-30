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

function textOf(turns: readonly Turn[], { thread, id }: StopTarget) {
  const own = turns.filter((turn) => turn.thread === thread).flatMap((turn) => turn.queued);
  return own.find((item) => item.id === id)?.text ?? "";
}

/** Every command that runs in the background of `thread`, also one that Lever gave up on. */
function commandsOf(turns: readonly Turn[], thread: string) {
  const works = turns
    .filter((turn) => turn.thread === thread)
    .flatMap((turn) => turn.rows)
    .flatMap((row) =>
      row.type === "work"
        ? [row.work]
        : row.type === "subagent"
          ? row.items.flatMap((item) => (item.type === "work" ? [item.work] : []))
          : [],
    );
  return works.flatMap(({ background, id }) =>
    background ? [keyOf({ kind: "command", thread, id })] : [],
  );
}

/**
 * Messages being taken back and commands being stopped. The host's `ok` only means that it has
 * asked, so each stays under way until its turn says otherwise, whichever rows are on screen.
 */
export class Stops {
  private entries = new Map<string, Entry>();
  /** The commands that were running when their thread was stopped, by thread. */
  private stopped = new Map<string, readonly string[]>();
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
    const key = keyOf(target);
    if (this.stopped.get(target.thread)?.includes(key)) return UNDER_WAY;
    return this.entries.get(key)?.state;
  }

  /** The host agreed to stop the whole thread, which its commands can outlast for a while. */
  followStop(thread: string) {
    const running = commandsOf(this.machine.getState().snapshot.turns, thread);
    if (!running.length) return;
    this.stopped.set(thread, running);
    this.publish();
  }

  /** Whether commands of a stopped thread have yet to end. */
  stopping(thread: string) {
    return this.stopped.has(thread);
  }

  /** Whether the host still has it, by its own turns. A saved turn can be older. */
  has(target: StopTarget) {
    const { sync, snapshot } = this.machine.getState();
    return sync === "live" && isOpen(snapshot.turns, target);
  }

  /** Messages that had stopped waiting before they could be taken back, and may have gone out. */
  missed(thread: string) {
    return this.missedIn.get(thread);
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
      const text = textOf(snapshot.turns, target);
      const entry: Entry = { target, text, state: UNDER_WAY, step: "asked", failedReads: 0 };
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
    if (!this.entries.size && !this.missedIn.size && !this.stopped.size) return;
    const { sync, transport, snapshot } = this.machine.getState();
    if (transport === "revoked") {
      this.entries.clear();
      this.stopped.clear();
      this.missedIn.clear();
      return this.publish();
    }
    // A saved turn can be older than the stop.
    if (sync !== "live") return;
    let changed = false;
    for (const [thread, running] of this.stopped) {
      const now = commandsOf(snapshot.turns, thread);
      if (running.some((key) => now.includes(key))) continue;
      this.stopped.delete(thread);
      changed = true;
    }
    for (const [key, entry] of this.entries) {
      const { step, target } = entry;
      if (step === "asked" || step === "reading") continue;
      if (!isOpen(snapshot.turns, target)) {
        this.entries.delete(key);
        // A refused message had left before, whatever a read made of it since.
        const left = step === "unsure" || (step === "failed" && entry.refusal !== undefined);
        if (left && target.kind === "message") {
          const { thread } = target;
          this.missedIn.set(thread, [...(this.missedIn.get(thread) ?? []), entry.text]);
          this.surprised({ status: "missed", text: entry.text });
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
