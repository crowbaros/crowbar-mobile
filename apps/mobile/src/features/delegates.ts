import { isActive } from "@crowbar/client-runtime";
import type { Task, Thread } from "@crowbar/contracts";
import { plainLine } from "./plainLine";
import { localTime } from "./localTime";

type Threads = readonly Thread[];

/** The thread that `thread` still belongs to: it stops with that one, and has no row of its own. */
function attachedTo(thread: Thread, byId: ReadonlyMap<string, Thread>) {
  const { delegation, archived } = thread;
  if (!delegation || delegation.independent || archived) return undefined;
  const parent = byId.get(delegation.thread);
  return parent && !parent.archived ? parent : undefined;
}

const indexed = (threads: Threads) => new Map(threads.map((thread) => [thread.id, thread]));

/** The topmost parent, whose row stands for it. A thread that would stand under itself is its own. */
function topOf(thread: Thread, byId: ReadonlyMap<string, Thread>): Thread {
  const passed = new Set<string>();
  let top = thread;
  for (let parent = attachedTo(top, byId); parent; parent = attachedTo(top, byId)) {
    passed.add(top.id);
    if (passed.has(parent.id)) return thread;
    top = parent;
  }
  return top;
}

/** Which row of the list stands for the thread. */
export function rowOf(threads: Threads, id: string): string {
  const byId = indexed(threads);
  const thread = byId.get(id);
  return thread ? topOf(thread, byId).id : id;
}

/** Without the delegates that a parent stands for. A search finds those too. */
export function listedThreads(
  threads: Threads,
  { archived, searching }: { readonly archived: boolean; readonly searching: boolean },
): Threads {
  if (archived || searching || !threads.some(({ delegation }) => delegation)) return threads;
  const byId = indexed(threads);
  return threads.filter((thread) => topOf(thread, byId) === thread);
}

export interface UnderWay {
  readonly needsYou: number;
  readonly onDesktop: number;
  readonly working: number;
}

/** What goes on in the delegates that each listed thread stands for. */
export function delegateActivity(threads: Threads): ReadonlyMap<string, UnderWay> {
  const under = new Map<string, UnderWay>();
  if (!threads.some(({ delegation }) => delegation)) return under;
  const byId = indexed(threads);
  for (const thread of threads) {
    const top = topOf(thread, byId);
    if (top === thread) continue;
    const { needsYou, onDesktop, working } = under.get(top.id) ?? nothing;
    const asks = thread.pending.length > 0;
    const waits = !asks && thread.desktop_waiting.length > 0;
    under.set(top.id, {
      needsYou: needsYou + Number(asks),
      onDesktop: onDesktop + Number(waits),
      working: working + Number(thread.working && !asks && !waits),
    });
  }
  return under;
}
const nothing: UnderWay = { needsYou: 0, onDesktop: 0, working: 0 };

const tasks = (count: number, state: string) =>
  count > 0 && `${count} ${count === 1 ? "task" : "tasks"} ${state}`;

export function underWayLabel(under: UnderWay | undefined) {
  if (!under) return undefined;
  const { needsYou, onDesktop, working } = under;
  return [tasks(needsYou + onDesktop, "waiting"), tasks(working, "working")]
    .filter(Boolean)
    .join(" · ");
}

/** What was given away from `id` and still belongs to it, also by its delegates. */
function attachedBelow(threads: Threads, id: string): Threads {
  const byId = indexed(threads);
  const isUnder = (thread: Thread) => {
    const passed = new Set<string>();
    let at: Thread | undefined = thread;
    while (at && !passed.has(at.id)) {
      passed.add(at.id);
      at = attachedTo(at, byId);
      if (at?.id === id) return true;
    }
    return false;
  };
  return threads.filter((thread) => thread.id !== id && thread.delegation && isUnder(thread));
}

const isWaiting = ({ pending, desktop_waiting }: Thread) =>
  pending.length > 0 || desktop_waiting.length > 0;

/** Whether archiving `id` stops the work of others. */
export const delegatesAtWork = (threads: Threads, id: string) =>
  attachedBelow(threads, id).some((thread) => thread.working || isWaiting(thread));

/** Attached delegates of `id` that wait, also of its delegates. The person's own come first. */
export function waitingDelegates(threads: Threads, id: string): Threads {
  const waiting = attachedBelow(threads, id).filter(isWaiting);
  return [...waiting].sort((a, b) => Number(b.pending.length > 0) - Number(a.pending.length > 0));
}

/** Whom a delegate needs, or one below it. What the person can answer comes first. */
export function waitsFor(
  threads: Threads,
  id: string | undefined,
): "person" | "desktop" | undefined {
  if (id === undefined) return undefined;
  const own = threads.filter((thread) => thread.id === id);
  const waiting = [...own, ...waitingDelegates(threads, id)];
  if (waiting.some(({ pending }) => pending.length > 0)) return "person";
  return waiting.some((thread) => thread.desktop_waiting.length > 0) ? "desktop" : undefined;
}

/** Which lists have the delegates that Lever wants deleted before `id`. */
export function attachedIn(threads: Threads, id: string): string | undefined {
  const attached = threads.filter(
    ({ delegation }) => delegation?.thread === id && !delegation.independent,
  );
  const tabs = [
    ...(attached.some(({ archived }) => !archived) ? ["Current"] : []),
    ...(attached.some(({ archived }) => archived) ? ["Archived"] : []),
  ];
  return tabs.length ? tabs.join(" and ") : undefined;
}

type TaskTone = "muted" | "warn" | "danger" | "agent";

export interface TaskStanding {
  readonly status?: string;
  /** In place of `status`: since when it has been at work, in milliseconds. */
  readonly since?: number;
  readonly tone: TaskTone;
  /** It goes on right now, and this is not an old word. */
  readonly active: boolean;
  readonly line?: string;
  /** What only VoiceOver is told. */
  readonly spoken?: string;
}

export const taskTitle = ({ purpose, position }: Pick<Task, "purpose" | "position">) =>
  purpose?.trim() || `Task ${position + 1}`;

const ended = {
  failed: { status: "Failed", tone: "danger" },
  refused: { status: "Refused", tone: "danger" },
  interrupted: { status: "Interrupted", tone: "warn" },
  stopped: { status: "Stopped", tone: "muted" },
  done: { status: "Done", tone: "muted" },
} as const;

/** The first line that says something. */
const opening = (markdown: string) => markdown.split("\n", 20).map(plainLine).find(Boolean);

const joined = (...parts: readonly (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ") || undefined;

/** By the desktop's own order. What another machine said last is shown as it is. */
export function taskStanding(
  task: Task,
  child: Thread | undefined,
  live: boolean,
  now: number,
  /** What the delegate or one below it waits for. `waiting` is set in either case. */
  needs?: "person" | "desktop",
): TaskStanding {
  const { paired, state } = task;
  const machine = paired && `${paired.state === null ? "From" : "On"} ${paired.machine}`;
  const line = (text?: string | null) => joined(machine, text?.trim());
  const answered = () => line(task.error ?? opening(task.excerpt ?? ""));
  const active = isActive(task);
  const quiet = { tone: "muted", active: false } as const;
  // What an independent delegate goes on to do is its own.
  const own = task.independent ? undefined : child;
  if (active && !live) return { ...quiet, status: "Offline", line: line() };
  if (paired && paired.state !== null) {
    if (active) return { ...quiet, status: paired.state, line: line("Last reported") };
    const { tone } = ended[state as keyof typeof ended];
    return { status: paired.state, tone, active: false, line: answered() };
  }
  if (state === "starting" && task.start_status)
    return { ...quiet, line: line(task.start_status), spoken: "Waiting to start" };
  if (active && task.independent)
    return { ...quiet, status: "Independent", line: line(task.activity) };
  if (own && needs === "desktop")
    return { status: "Waiting on desktop", tone: "warn", active: false, line: line() };
  if ((own && needs === "person") || (active && task.waiting))
    return { status: "Waiting for you", tone: "warn", active: false, line: line(task.activity) };
  if (active) {
    const since = Number(task.started) * 1000;
    const spoken = state === "starting" ? "Starting" : "Working";
    return { since, tone: "agent", active: true, line: line(task.activity), spoken };
  }
  const followedUp =
    own?.history && task.child ? own.history.turns > Number(task.child.turn) : state !== "failed";
  if (own?.working && live)
    return { status: "Working", tone: "agent", active: true, line: line("Follow-up working") };
  if (own?.unread && own.details?.last_turn === "failed" && followedUp)
    return { status: "Follow-up failed", tone: "danger", active: false, line: line() };
  if (state === "done" && !task.child && !paired)
    return { ...quiet, status: "Child unavailable", line: answered() };
  const { status, tone } = ended[state as keyof typeof ended];
  if (state === "done" && task.ended !== null)
    return {
      ...quiet,
      status: localTime(Number(task.ended), now),
      line: answered(),
      spoken: "Done",
    };
  return { status, tone, active: false, line: answered() };
}
