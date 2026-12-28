import {
  compareThreads,
  type Question,
  type Row,
  type Snapshot,
  type Thread,
  type Turn,
} from "@crowbar/contracts";

export function grouped({ threads, projects }: Snapshot, archived: boolean) {
  const titles = new Map(projects.map((p) => [p.id, p.name]));
  const groups = new Map<string | null, Thread[]>();
  for (const thread of threads
    .filter((t) => t.archived === archived)
    .sort(compareThreads)) {
    const group = groups.get(thread.project) ?? [];
    group.push(thread);
    groups.set(thread.project, group);
  }
  return Array.from(groups, ([project, data]) => ({
    key: JSON.stringify(project),
    title: project === null ? "No project" : (titles.get(project) ?? project),
    data,
  }));
}

export function activity(thread: Thread) {
  return [
    thread.pending.length > 0 && "Needs you",
    thread.desktop_waiting.length > 0 && "Waiting on desktop",
    thread.unread && "Unread",
    thread.working && "Working",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function interleave({ answer, rows }: Pick<Turn, "answer" | "rows">) {
  const parts: (string | Row)[] = [];
  let bytes = 0;
  let at = 0;
  for (const row of rows) {
    const start = at;
    while (at < answer.length && bytes < row.at) {
      const point = answer.codePointAt(at)!;
      bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
      at += point < 65536 ? 1 : 2;
    }
    if (at > start) parts.push(answer.slice(start, at));
    parts.push(row);
  }
  if (at < answer.length) parts.push(answer.slice(at));
  return parts;
}

export function choose(current: string[], option: string, multi: boolean) {
  if (!multi) return [option];
  return current.includes(option)
    ? current.filter((item) => item !== option)
    : [...current, option];
}

export function seenForOpenThread() {
  let submitted = false;
  return (unread: boolean | undefined, viewingLive: boolean) => {
    if (unread === false) submitted = false;
    if (!unread || submitted || !viewingLive) return false;
    submitted = true;
    return true;
  };
}

export function questionResponses(
  questions: Question[],
  selected: Map<string, string[]>,
  custom: Map<string, string>,
) {
  return Object.fromEntries(
    questions.map(({ id }) => [
      id,
      custom.get(id)?.trim() || selected.get(id)?.join(", ") || "",
    ]),
  );
}

type Output = { text: string; next_offset: number | null };
export async function readOutput(
  current: Output,
  read: (offset: number) => Promise<Output>,
): Promise<Output> {
  const start = current.next_offset ?? 0;
  const reply = await read(start);
  if (reply.next_offset !== null && reply.next_offset <= start)
    throw new Error("Invalid output offset.");
  return {
    text: start ? current.text + reply.text : reply.text,
    next_offset: reply.next_offset,
  };
}
