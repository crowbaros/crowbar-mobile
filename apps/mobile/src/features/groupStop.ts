import { isActive } from "@crowbar/client-runtime";
import type { Snapshot, Task, Wait } from "@crowbar/contracts";
import { sessionJobs } from "./waitWords";

/** What a stop of a group would end now. */
export interface GroupStop {
  /** Unfinished tasks. Independent ones go on. */
  readonly tasks: readonly string[];
  /** The waits of its threads that stand for their Claude Code jobs. Null when nobody knows. */
  readonly jobs: readonly Wait[] | null;
}

export function groupStop(
  { threads, waits }: Pick<Snapshot, "threads" | "waits">,
  group: readonly Task[],
): GroupStop {
  const attached = group.filter((task) => !task.independent);
  const active = attached.filter(isActive);
  const childrenOf = (tasks: readonly Task[]) =>
    tasks.flatMap(({ child }) => (child ? [child.thread] : []));
  // Lever leaves the thread of a finished task alone, but not what still goes on below it.
  const ends = new Set(childrenOf(active));
  const visited = new Set(childrenOf(attached));
  // A set also visits what is added on the way.
  for (const id of visited)
    for (const { id: below, delegation } of threads)
      if (delegation?.thread === id && !delegation.independent) {
        visited.add(below);
        ends.add(below);
      }
  return {
    tasks: active.map(({ id }) => id),
    jobs: waits?.filter((wait) => wait.ends_session_jobs && ends.has(wait.thread)) ?? null,
  };
}

/** The words can be the same for other jobs, so they are only for reading. */
const sameJobs = (a: Wait, b: Wait) => a.thread === b.thread && a.id === b.id && a.note === b.note;

/** What to ask first, because it is more than the person has seen and agreed to. */
export function groupQuestion(now: GroupStop, agreed: GroupStop): string | undefined {
  const more = now.tasks.some((id) => !agreed.tasks.includes(id));
  const unread = now.jobs === null && agreed.jobs !== null;
  const jobs = now.jobs?.some((job) => !agreed.jobs?.some((known) => sameJobs(job, known)));
  const words = now.jobs?.map((wait) => sessionJobs(wait) || wait.what).join("\n");
  return (
    [
      more && `Its unfinished tasks are now ${now.tasks.length}.`,
      unread &&
        "Lever could not read what its threads wait for, so this can also end Claude Code jobs.",
      jobs && `This also ends the Claude Code jobs of its threads:\n${words}`,
    ]
      .filter(Boolean)
      .join("\n\n") || undefined
  );
}

/** What the menu says of a stop. On another machine Lever can only ask for it. */
export function groupStopLabel(group: readonly Task[]) {
  const elsewhere = new Set(
    group.flatMap((task) =>
      isActive(task) && !task.independent && task.paired && task.paired.state !== null
        ? [task.paired.machine]
        : [],
    ),
  );
  if (!elsewhere.size) return "Unfinished work ends. Independent threads go on.";
  // Hermes has no `Intl.ListFormat`.
  const names = Array.from(elsewhere)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");
  return `Unfinished work ends here. ${names} ${elsewhere.size === 1 ? "is" : "are"} asked to stop.`;
}
