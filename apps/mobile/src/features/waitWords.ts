import type { Wait } from "@crowbar/contracts";

const clock = { hour: "numeric", minute: "2-digit" } as const;
const date = { weekday: "short", month: "short", day: "numeric" } as const;

/** `at` is in seconds, `now` in milliseconds. */
function when(at: number, now: number) {
  const then = new Date(at * 1000);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, options).format(then);
  const time = format(clock);
  if (then.toDateString() === new Date(now).toDateString()) return `today at ${time}`;
  if (then.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return `on ${format(date)} at ${time}`;
}

export function waitTitle({ on, repeat, next, what }: Wait, now: number) {
  if (on !== "time" || repeat || next === null) return what;
  const words = when(Number(next), now);
  return words[0]!.toUpperCase() + words.slice(1);
}

function standing({ on, repeat, next, held }: Wait, now: number) {
  if (held === "too-often") return "Held: it came too often. Your next message lifts it.";
  if (held === "passed") return "Passed while it was held. It will not come.";
  // The app has no goals to show.
  if (held === "goal" || held?.startsWith("goal-"))
    return "Held by its goal. Check the goal on your desktop.";
  if (held !== null) return "Held until your next message";
  if (on === "time" && repeat && next !== null) return `Next: ${when(Number(next), now)}`;
  if (on === "session") return next === null ? "Scheduled by Claude Code" : undefined;
  return repeat ? "Each time" : "Once";
}

/** What the desktop puts below a wait's name. */
export const waitLines = (wait: Wait, now: number) =>
  [standing(wait, now), wait.note?.trim()].filter(Boolean).join("\n") || undefined;

/** The first line of the note is the host's own warning, which the question says itself. */
export function sessionJobs({ note }: Wait) {
  return (note ?? "").split("\n").slice(1).join("\n").trim();
}

/** For the capsule, when nothing else goes on in the thread. */
export function waitingLabel(waits: readonly Wait[], now: number) {
  const [first] = waits;
  if (!first) return undefined;
  if (waits.length === 1 && first.held === null) return `Waiting · ${waitTitle(first, now)}`;
  const held = waits.filter((wait) => wait.held !== null).length;
  const count = waits.length === 1 ? "1 wait" : `${waits.length} waits`;
  return `Waiting · ${count}${held ? ` (${held} held)` : ""}`;
}

/** Gives the same list again until one of the thread's waits changes. Undefined when nobody knows. */
export function waitsReader(thread: string) {
  let last: readonly Wait[] = [];
  return (waits: readonly Wait[] | undefined) => {
    if (!waits) return undefined;
    const own = waits.filter((wait) => wait.thread === thread);
    if (own.length !== last.length || own.some((wait, i) => wait !== last[i])) last = own;
    return last;
  };
}
