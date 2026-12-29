import {
  compareThreads,
  type Question,
  type Instance,
  type SubagentItem,
  type Row,
  type Snapshot,
  type Thread,
  type Turn,
} from "@crowbar/contracts";

export const NULL_MENU_ID = "none";

export function encodeOptionId(id: string): string {
  return `id:${id}`;
}

export function decodeOptionId(encoded: string): string | null {
  return encoded.startsWith("id:") ? encoded.slice(3) : null;
}

export function namedOption({ id, name }: { readonly id: string; readonly name: string }) {
  return { id, title: name || id };
}

function searchable(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function grouped({ threads, projects }: Snapshot, archived: boolean, query = "") {
  const titles = new Map(projects.map((p) => [p.id, p.name]));
  const projectTitle = (project: string | null) =>
    project === null ? "No project" : (titles.get(project) ?? project);
  const words = searchable(query).split(/\s+/).filter(Boolean);
  const matches = (thread: Thread) => {
    if (words.length === 0) return true;
    const text = searchable(
      [thread.title, projectTitle(thread.project), thread.model ?? ""].join("\n"),
    );
    return words.every((word) => text.includes(word));
  };
  const groups = new Map<string | null, Thread[]>();
  for (const thread of threads
    .filter((t) => t.archived === archived && matches(t))
    .sort(compareThreads)) {
    const group = groups.get(thread.project) ?? [];
    group.push(thread);
    groups.set(thread.project, group);
  }
  return Array.from(groups, ([project, data]) => ({
    key: JSON.stringify(project),
    title: projectTitle(project),
    data,
  }));
}

/** Threads whose latest cached turn failed. v1 threads carry no failed state of their own. */
export function failedThreads({ turns }: Snapshot): ReadonlySet<string> {
  const latest = new Map<string, Turn>();
  for (const turn of turns) {
    const current = latest.get(turn.thread);
    if (!current || BigInt(turn.turn) > BigInt(current.turn)) latest.set(turn.thread, turn);
  }
  return new Set(
    Array.from(latest.values()).flatMap((turn) => (turn.state === "failed" ? [turn.thread] : [])),
  );
}

/** Everything true of a thread, most pressing first. Rows show the first and announce them all. */
export function threadStatuses(thread: Thread, latestFailed: boolean) {
  return [
    thread.pending.length > 0 && ("Needs you" as const),
    thread.desktop_waiting.length > 0 && ("Waiting on desktop" as const),
    latestFailed && !thread.working && ("Failed" as const),
    thread.working && ("Working" as const),
    thread.unread && ("Unread" as const),
  ].filter((status) => status !== false);
}

export function relativeActivity(updated: string, nowMs: number): string {
  const numeric = Number(updated);
  if (!Number.isFinite(numeric) || numeric < 1_000_000_000) return "";
  const timestampMs = numeric >= 1_000_000_000_000 ? numeric : numeric * 1000;
  const diffSeconds = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSeconds < 60) return "now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d`;
  return `${Math.floor(diffDays / 30)}mo`;
}

export function replyControls(latest?: Pick<Turn, "state" | "turn">) {
  return latest?.state === "running"
    ? { field: "Steer this turn", action: "Steer", stopTurn: latest.turn }
    : { field: "Reply", action: "Send", stopTurn: undefined };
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
    questions.map(({ id }) => [id, custom.get(id)?.trim() || selected.get(id)?.join(", ") || ""]),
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

export function newThreadMode(modes: Instance["modes"], mode: string | null) {
  return (
    modes.find((m) => m.id === mode)?.id ??
    modes.find((m) => m.id === "ask-first")?.id ??
    modes.find((m) => m.id === "ask")?.id
  );
}

export function partKey(part: Row | string, position: number) {
  if (typeof part === "string") return "text:" + position;
  if (part.type === "steer") return "steer:" + position;
  if (part.type === "work") return "work:" + part.work.id;
  return part.type + ":" + part.id;
}

export function subagentItems(items: SubagentItem[]) {
  let message = 0;
  return items.map((item) => {
    if (item.type === "work")
      return {
        type: item.type,
        item,
        key: "work:" + item.work.id,
        index: undefined,
      } as const;
    const index = message++;
    return { type: item.type, item, key: "message:" + index, index } as const;
  });
}

export type HistoryPage = {
  status: "ready" | "failed" | "loading";
  before?: string;
};

export function historyPager(
  read: (before?: string) => Promise<string | undefined>,
  show: (page: HistoryPage) => void,
) {
  let generation = 0;
  let version: number | undefined;
  let current: HistoryPage | undefined;
  function publish(page: HistoryPage) {
    current = page;
    show(page);
  }
  return {
    resume(snapshotVersion: number) {
      if (version !== snapshotVersion) {
        version = snapshotVersion;
        return this.load();
      }
      if (current?.status === "loading") return this.load(current.before);
    },
    async load(before?: string) {
      const request = ++generation;
      publish({ status: "loading", before });
      try {
        const next = await read(before);
        if (request === generation) publish({ status: "ready", before: next });
      } catch {
        if (request === generation) publish({ status: "failed", before });
      }
    },
    cancel() {
      generation++;
    },
  };
}
