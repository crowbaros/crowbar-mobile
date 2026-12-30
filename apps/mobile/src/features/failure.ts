import type { MachineClient, MachineState } from "@crowbar/client-runtime";
import type { Cause, Failure, State, Thread, Turn } from "@crowbar/contracts";
import { localTime } from "./localTime";
import { CHOOSE_ACCESS } from "./modelChoice";

/** Any other interrupted turn only says that it was. */
export function showsFailure({ state, details }: Pick<Turn, "state" | "details">) {
  return (
    state === "failed" || (state === "interrupted" && Boolean(details?.failure ?? details?.retry))
  );
}

const NO_REASON = "The Agent could not complete this turn.";
const MOST_BYTES = 160;

function isTechnical(line: string) {
  return (
    line.length > MOST_BYTES ||
    new TextEncoder().encode(line).length > MOST_BYTES ||
    /\/home\/|\/tmp\/|\\|backtrace|stack trace/i.test(line)
  );
}

/** The error's first line if a person can read it, by the desktop's rule. */
export function failureSummary(error: string | null) {
  const first = error?.split("\n").find((line) => line.trim()) ?? NO_REASON;
  const line = first.trim().replace(/\s+/g, " ");
  if (!isTechnical(line)) return line;
  if (/delegat/i.test(line)) return "The Agent could not start delegated work.";
  if (/timed out|timeout/i.test(line)) return "The turn timed out before it finished.";
  return NO_REASON;
}

function reasonOf({ cause, reason, resets_at: resets }: Failure, now: number) {
  if (!reason || cause !== "usage_limit" || resets === null) return reason;
  const time = localTime(resets, now);
  return `${reason} ${resets * 1000 > now ? "It resets" : "Its reset was due"} at ${time}.`;
}

/** `error` is what the harness wrote, when it says more than the summary. */
export function describeFailure(
  { state, answer, error, details }: Pick<Turn, "state" | "answer" | "error" | "details">,
  now: number,
) {
  const lead = answer.trim() ? "Not finished." : "Not answered.";
  const reason = details?.failure && reasonOf(details.failure, now);
  const failed = state === "failed";
  const summary = reason
    ? `${lead} ${reason}`
    : failed
      ? failureSummary(error)
      : `${lead} It was interrupted.`;
  const raw = error?.trim();
  return {
    tone: failed ? ("error" as const) : ("warn" as const),
    summary,
    error: raw && raw !== summary ? raw : undefined,
  };
}

type Access = Pick<MachineState, "registration" | "transport">;

function mayAct({ registration, transport }: Access, thread: Thread | undefined): thread is Thread {
  return (
    registration.scopes.includes("lever:operate") &&
    transport !== "revoked" &&
    transport !== "unsupported" &&
    thread !== undefined &&
    !thread.archived &&
    !thread.working
  );
}

function mayRetry(access: Access, thread: Thread | undefined): thread is Thread {
  return access.registration.features.includes("history") && mayAct(access, thread);
}

/** Which ways on a failed turn has. A control that is absent can't exist, a disabled one has to wait. */
export function recoveryFor({
  turn,
  thread,
  access,
  newest,
  live,
  busy,
}: {
  readonly turn: Pick<Turn, "details">;
  readonly thread: Thread | undefined;
  readonly access: Access;
  /** No turn has come after this one. */
  readonly newest: boolean;
  readonly live: boolean;
  /** A change or a message is on its way to the thread. */
  readonly busy: boolean;
}) {
  const offer = turn.details?.retry;
  const blocked = thread?.mode === CHOOSE_ACCESS;
  const retry =
    offer && mayRetry(access, thread)
      ? { disabled: !live || busy || blocked || thread.pending.length > 0 }
      : undefined;
  const chooseModel =
    offer?.choose_model && mayAct(access, thread) ? { disabled: !live } : undefined;
  const signIn = turn.details?.failure?.sign_in && (newest || offer);
  const notes = [
    signIn &&
      `On your desktop, open this thread in Lever and choose Sign in.${retry ? " Then retry here." : ""}`,
    retry && offer?.leaves_out,
    retry && blocked && "Choose access before retrying.",
  ].filter((note) => typeof note === "string");
  return { retry, chooseModel, notes };
}

type Machine = Pick<MachineClient, "getState" | "threadTurns">;

/** Whether Retry can be pressed at this moment, whatever was on screen when a touch began. */
export function canRetryNow(machine: Machine, { thread, turn }: Pick<Turn, "thread" | "turn">) {
  const state = machine.getState();
  const found = machine.threadTurns(thread).byId.get(turn);
  if (!found) return false;
  const { retry } = recoveryFor({
    turn: found,
    thread: state.snapshot.threads.find(({ id }) => id === thread),
    access: state,
    newest: false,
    live: state.sync === "live",
    busy: false,
  });
  return retry?.disabled === false;
}

/** After these the next message would fail in the same way, so Lever keeps what waits. */
const holding: ReadonlySet<Cause> = new Set([
  "unreachable",
  "not_signed_in",
  "usage_limit",
  "rate_limited",
  "harness_missing",
]);

/**
 * What the messages that wait in a thread wait for: a person's `retry` or next message (`send`), or
 * nothing, as Lever goes on by itself (`goes`). It is `unsure` where the host doesn't say.
 */
export type QueueHold = "retry" | "send" | "goes" | "unsure";

/**
 * Undefined while a turn runs. Give it one thread's turns, oldest first, and the state Lever goes
 * by, because a harness's report can follow the message that failed.
 */
export function queueHold(
  turns: readonly Turn[],
  canRetry: boolean,
  last?: State | null,
): QueueHold | undefined {
  const turn = turns.find(({ details }) => details?.retry) ?? turns.at(-1);
  if (!turn || turns.some(({ state }) => state === "running")) return undefined;
  const { state, details } = turn;
  const held = details?.retry && canRetry ? "retry" : "send";
  if (state === "interrupted") return held;
  if (state !== "failed") return last === "failed" || last === "interrupted" ? "unsure" : "goes";
  if (!details) return "unsure";
  if (!details.failure || !holding.has(details.failure.cause)) return "goes";
  // Lever can hold them without an offer, as for a message with a private file, and a saved turn has
  // lost its own.
  return details.retry ? held : "unsure";
}

export function threadQueueHold(machine: Machine, thread: string): QueueHold | undefined {
  const state = machine.getState();
  const found = state.snapshot.threads.find(({ id }) => id === thread);
  return queueHold(
    Array.from(machine.threadTurns(thread).byId.values()),
    mayRetry(state, found),
    found?.details?.last_turn,
  );
}
