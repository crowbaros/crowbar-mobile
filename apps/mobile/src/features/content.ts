import {
  compareThreads,
  type Instance,
  type Outcome,
  type Project,
  type SubagentItem,
  type Row,
  type Snapshot,
  type State,
  type TextSource,
  type Thread,
  type Turn,
  type Work,
} from "@crowbar/contracts";
import { canStop } from "@crowbar/client-runtime";
import { listedThreads, type UnderWay } from "./delegates";
import { plainLine } from "./plainLine";
import { turnAfter, type Read } from "./turnGaps";
import { isRefused } from "./stateLabels";

export const NULL_MENU_ID = "none";

export function encodeOptionId(id: string): string {
  return `id:${id}`;
}

export function decodeOptionId(encoded: string): string | null {
  return encoded.startsWith("id:") ? encoded.slice(3) : null;
}

function searchable(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export type ThreadIndex = Pick<Snapshot, "threads" | "projects">;

export type ThreadGroup = {
  readonly key: string;
  readonly title: string;
  /** None for the last group, whose threads belong to no project in the list. */
  readonly project?: Project;
  readonly data: Thread[];
};

/** Pinned ones first. Lever stores no other order than its own. */
export function projectOrder(projects: readonly Project[]) {
  const pinned = (project: Project) => Boolean(project.details?.pinned);
  return [...projects.filter(pinned), ...projects.filter((project) => !pinned(project))];
}

/**
 * The list as it is shown. A project without threads has a group too, where the host tells of
 * projects. `focused` leaves only that one project.
 */
export function grouped(
  { threads, projects }: ThreadIndex,
  archived: boolean,
  query = "",
  focused: string | null = null,
): ThreadGroup[] {
  const words = searchable(query).split(/\s+/).filter(Boolean);
  const matches = (...texts: (string | null)[]) => {
    const text = searchable(texts.join("\n"));
    return words.every((word) => text.includes(word));
  };
  const listed = new Map(projects.map((project) => [project.id, project]));
  const byProject = new Map<string | null, Thread[]>();
  let named = false;
  const titles = new Map(threads.map((thread) => [thread.id, thread.title]));
  const searching = words.length > 0;
  for (const thread of [...listedThreads(threads, { archived, searching })].sort(compareThreads)) {
    const project = thread.project === null ? undefined : listed.get(thread.project);
    // An archived project takes its threads along.
    if ((thread.archived || Boolean(project?.details?.archived)) !== archived) continue;
    const title = project?.name ?? (thread.project === null ? "No project" : "Other threads");
    // A delegate is also remembered by what its parent is called.
    const parent = titles.get(thread.delegation?.thread ?? "") ?? null;
    if (!matches(thread.title, title, thread.model, parent)) continue;
    if (!project && thread.project !== null) named = true;
    const key = project?.id ?? null;
    const group = byProject.get(key);
    if (group) group.push(thread);
    else byProject.set(key, [thread]);
  }
  const order = projectOrder(projects);
  const gone = ({ details }: Project) => Boolean(details?.archived);
  const shown = archived
    ? [...projects.filter(gone), ...order.filter((project) => !gone(project))]
    : order.filter((project) => !gone(project));
  const groups: ThreadGroup[] = shown.flatMap((project) => {
    const data = byProject.get(project.id) ?? [];
    const alone = project.details && project.details.archived === archived && matches(project.name);
    if (!data.length && !alone) return [];
    return [{ key: JSON.stringify(project.id), title: project.name || project.id, project, data }];
  });
  if (focused !== null) return groups.filter(({ project }) => project?.id === focused);
  const rest = byProject.get(null);
  if (rest) groups.push({ key: "null", title: named ? "Other threads" : "No project", data: rest });
  return groups;
}

/** Everything true of a thread, most pressing first. Rows show the first and announce them all. */
export function threadStatuses(thread: Thread, latestFailed: boolean, under?: UnderWay) {
  const working = thread.working || Boolean(under?.working);
  const finished = Boolean(thread.details?.finished) && !working;
  return [
    (thread.pending.length > 0 || Boolean(under?.needsYou)) && ("Needs you" as const),
    (thread.desktop_waiting.length > 0 || Boolean(under?.onDesktop)) &&
      ("Waiting on desktop" as const),
    Boolean(thread.history?.closing) && ("Waiting for windows to close" as const),
    latestFailed && !working && !finished && ("Failed" as const),
    working && ("Working" as const),
    finished && ("Finished" as const),
    thread.unread && ("Unread" as const),
  ].filter((status) => status !== false);
}

/** Kinds of harness that more than one of the machine's harnesses in `threads` is. */
export function sharedHarnessMarks(threads: readonly Thread[]): ReadonlySet<string> {
  const instances = new Map<string, string | null>();
  const shared = new Set<string>();
  for (const { instance, details } of threads) {
    const kind = details?.mark?.kind;
    if (kind === undefined) continue;
    if (!instances.has(kind)) instances.set(kind, instance);
    else if (instances.get(kind) !== instance) shared.add(kind);
  }
  return shared;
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

export function interleave<R extends Row>({
  answer,
  rows,
}: {
  readonly answer: string;
  readonly rows: readonly R[];
}) {
  const parts: (string | R)[] = [];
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

export function seenForOpenThread() {
  let submitted = false;
  return (unread: boolean | undefined, viewingLive: boolean) => {
    if (unread === false) submitted = false;
    if (!unread || submitted || !viewingLive) return false;
    submitted = true;
    return true;
  };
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
  // Reading on past pages like this might never end.
  if (reply.next_offset !== null && !reply.text) throw new Error("Empty output page.");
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

/** Names one text of a turn, whatever order the source's fields came in. */
export function sourceKey(source: TextSource) {
  switch (source.type) {
    case "message":
    case "answer":
      return source.type;
    case "work":
    case "thought":
      return JSON.stringify([source.type, source.id]);
    case "subagent_message":
      return JSON.stringify([source.type, source.subagent, source.index]);
    case "subagent_work":
      return JSON.stringify([source.type, source.subagent, source.id]);
  }
}

export type TurnText = {
  readonly text: string;
  /** Prose has no state of its own. It is running for as long as the Agent can still add to it. */
  readonly state: State | null;
  /** The host sent only the start of this text. The rest has to be read. */
  readonly cut: boolean;
};

/** A text as the turn record carries it. The host sends it whole unless the turn's `cut` names it. */
export function turnText(turn: Turn, source: TextSource): TurnText | undefined {
  const found = findText(turn, source);
  if (!found) return undefined;
  const key = sourceKey(source);
  return { ...found, cut: turn.cut.some((cut) => sourceKey(cut) === key) };
}

function findText(turn: Turn, source: TextSource): Omit<TurnText, "cut"> | undefined {
  const prose = (text: string, growing: boolean) =>
    ({ text, state: growing ? "running" : null }) as const;
  if (source.type === "message") return prose(turn.message, false);
  if (source.type === "answer") return prose(turn.answer, turn.state === "running");
  for (const row of turn.rows) {
    if (source.type === "work" && row.type === "work" && row.work.id === source.id)
      return { text: row.work.preview, state: row.work.state };
    if (source.type === "thought" && row.type === "thought" && row.id === source.id)
      return prose(row.preview, turn.state === "running" && interleave(turn).at(-1) === row);
    if (row.type !== "subagent" || !("subagent" in source) || row.id !== source.subagent) continue;
    for (const { item, index } of subagentItems(row.items)) {
      if (item.type === "message") {
        if (source.type === "subagent_message" && index === source.index)
          return prose(item.text, row.state === "running" && row.items.at(-1) === item);
      } else if (source.type === "subagent_work" && item.work.id === source.id)
        return { text: item.work.preview, state: item.work.state };
    }
  }
  return undefined;
}

/** The images the Agent made or looked at. The others came with a message and show there. */
export function agentImages(turn: Pick<Turn, "images" | "rows" | "queued" | "attachments">) {
  const sent = [
    ...(turn.attachments ?? []),
    ...turn.rows.flatMap((row) => (row.type === "steer" ? (row.attachments ?? []) : [])),
    ...turn.queued.flatMap(({ attachments }) => attachments ?? []),
  ].flatMap((item) => (item.type === "image" ? [item.image] : []));
  return Array.from(new Set(turn.images)).filter((image) => !sent.includes(image));
}

/** As iOS counts them, so it matches what Files and Photos say. */
export function fileSize(bytes: number) {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export type Step = {
  readonly key: string;
  readonly kind: "work" | "thought";
  readonly title: string;
  readonly source: TextSource;
  readonly state: State | null;
  readonly preview: string;
  /** It runs beside the turn and can be stopped by itself. */
  readonly background: boolean;
  /** What became of the permission it asked for. */
  readonly outcome?: Outcome;
};

type SubagentRow = Extract<Row, { type: "subagent" }>;
type CompactionRow = Extract<Row, { type: "compaction" }>;

export type Activity =
  | { readonly type: "steps"; readonly key: string; readonly steps: readonly Step[] }
  | { readonly type: "subagent"; readonly key: string; readonly row: SubagentRow }
  | { readonly type: "compaction"; readonly key: string; readonly row: CompactionRow };

export type ActivityPart = {
  readonly type: "activity";
  readonly key: string;
  readonly items: readonly Activity[];
};

export type TurnPart = string | Extract<Row, { type: "steer" }> | ActivityPart;

function workStep(work: Work, source: TextSource): Step {
  const { title, state, preview, outcome } = work;
  const background = canStop(work);
  const key = sourceKey(source);
  return { key, kind: "work", title, source, state, preview, background, outcome };
}

function rowStep(row: Extract<Row, { type: "work" | "thought" }>): Step {
  if (row.type === "work") return workStep(row.work, { type: "work", id: row.work.id });
  const source = { type: "thought", id: row.id } as const;
  return {
    key: sourceKey(source),
    kind: "thought",
    title: "Reasoning",
    source,
    state: null,
    preview: row.preview,
    background: false,
  };
}

/** The turn in reading order, with everything the Agent did between two passages kept together. */
export function turnParts(turn: Pick<Turn, "answer" | "rows">): TurnPart[] {
  const parts: TurnPart[] = [];
  for (const part of interleave(turn)) {
    if (typeof part === "string" || part.type === "steer") {
      parts.push(part);
      continue;
    }
    const last = parts.at(-1);
    const open = typeof last === "object" && last.type === "activity" ? last : undefined;
    const items = open ? [...open.items] : [];
    if (part.type === "subagent") {
      items.push({ type: "subagent", key: "subagent:" + part.id, row: part });
    } else if (part.type === "compaction") {
      items.push({ type: "compaction", key: "compaction:" + part.id, row: part });
    } else {
      const step = rowStep(part);
      const burst = items.at(-1);
      if (burst?.type === "steps")
        items[items.length - 1] = { ...burst, steps: [...burst.steps, step] };
      else items.push({ type: "steps", key: "steps:" + step.key, steps: [step] });
    }
    const activity = { type: "activity", key: "activity:" + items[0]!.key, items } as const;
    if (open) parts[parts.length - 1] = activity;
    else parts.push(activity);
  }
  return parts;
}

export function partKey(part: TurnPart, position: number) {
  if (typeof part === "string") return "text:" + position;
  return part.type === "steer" ? "steer:" + position : part.key;
}

type SubagentPart =
  | { readonly type: "steps"; readonly key: string; readonly steps: readonly Step[] }
  | {
      readonly type: "message";
      readonly key: string;
      readonly role: string;
      readonly text: string;
      readonly source: TextSource;
    };

export function subagentParts({ id, items }: SubagentRow): SubagentPart[] {
  const parts: SubagentPart[] = [];
  for (const { item, key, index } of subagentItems(items)) {
    if (item.type === "message") {
      const source = { type: "subagent_message", subagent: id, index: index! } as const;
      parts.push({ type: "message", key, role: item.role, text: item.text, source });
      continue;
    }
    const step = workStep(item.work, { type: "subagent_work", subagent: id, id: item.work.id });
    const burst = parts.at(-1);
    if (burst?.type === "steps")
      parts[parts.length - 1] = { ...burst, steps: [...burst.steps, step] };
    else parts.push({ type: "steps", key: "steps:" + step.key, steps: [step] });
  }
  return parts;
}

const CHUNK = 4000;

/** The nearest place at or before `at` that is not inside a surrogate pair. */
function beforePair(text: string, at: number) {
  return (text.codePointAt(at - 1) ?? 0) > 0xffff ? at - 1 : at;
}

/** Where a piece that has no line break to end at ends: after a word if there is one. */
function pieceEnd(text: string, at: number) {
  const space = text.lastIndexOf(" ", at + CHUNK - 1);
  return space > at ? space + 1 : beforePair(text, at + CHUNK);
}

/**
 * The start or end of a text, whole and in pieces that each fit one Text. Pieces break after a
 * line, and earlier pieces stay the same as the text or the limit grows, so they are not laid out
 * again.
 */
export function textWindow(text: string, limit: number, fromEnd: boolean) {
  const hidden = text.length > limit;
  let shown = text;
  if (hidden && fromEnd) {
    const cut = beforePair(text, text.length - limit);
    const line = text.indexOf("\n", cut);
    shown = text.slice(line >= 0 && line < cut + CHUNK ? line + 1 : cut);
  } else if (hidden) shown = text.slice(0, beforePair(text, limit));
  const pieces: string[] = [];
  for (let at = 0; at < shown.length;) {
    const line = shown.lastIndexOf("\n", at + CHUNK);
    const last = shown.length - at <= CHUNK;
    const end = last ? shown.length : line > at ? line : pieceEnd(shown, at);
    pieces.push(shown.slice(at, end));
    at = !last && line > at ? end + 1 : end;
  }
  return { shown, pieces, hidden };
}

/** One line for a closed row. Tools report progress and failures last, and everything else first. */
export function telling(preview: string, fromEnd: boolean): string | undefined {
  const nearby = fromEnd
    ? preview
        .slice(beforePair(preview, Math.max(0, preview.length - 2000)))
        .split("\n")
        .reverse()
    : preview.split("\n", 20);
  const line = nearby.map((text) => text.trim()).find(Boolean);
  return line?.slice(0, beforePair(line, 200));
}

/** What a text is about: its first line that says something. */
export function openingLine(markdown: string): string | undefined {
  for (const text of markdown.split("\n", 20)) {
    const line = plainLine(text.slice(0, beforePair(text, 400)));
    if (line) return line.slice(0, beforePair(line, 200));
  }
  return undefined;
}

/** Enough of a text to tell its controls from those of the texts around it. */
export function openingWords(markdown: string) {
  const line = openingLine(markdown) ?? "";
  if (line.length <= 40) return line;
  return line.slice(0, beforePair(line, 40)).replace(/\s+\S*$/, "") + "…";
}

/** An opened group starts at its newest items, so it never pushes the conversation far away. */
const SHOWN_ON_OPENING = 8;

type Keyed = { readonly key: string };

/** What to remember when a group opens: the first item shown, or `true` when that is all of them. */
export function openedFrom(items: readonly Keyed[]) {
  return items.length > SHOWN_ON_OPENING ? items[items.length - SHOWN_ON_OPENING]!.key : true;
}

export function firstShown(items: readonly Keyed[], opened: boolean | string) {
  if (typeof opened === "boolean") return 0;
  const at = items.findIndex(({ key }) => key === opened);
  return at >= 0 ? at : Math.max(0, items.length - SHOWN_ON_OPENING);
}

/** What the Agent is on now. Work says so itself, a thought only while nothing follows it. */
export function currentStep(steps: readonly Step[], live: boolean) {
  const last = steps.at(-1);
  const thinking = live && last?.kind === "thought" ? last : undefined;
  return lastStep(steps, ({ state }) => state === "running") ?? thinking;
}

export function lastStep(steps: readonly Step[], matches: (step: Step) => boolean) {
  return steps.filter(matches).at(-1);
}

/** What the person said no to did not fail. */
export function countFailures(steps: readonly Pick<Step, "state" | "outcome">[]) {
  return steps.filter(({ state, outcome }) => state === "failed" && !isRefused(outcome)).length;
}

export function subagentItems(items: SubagentItem[]) {
  let message = 0;
  return items.map((item) => {
    const work = item.type === "work";
    const index = work ? undefined : message++;
    return { item, key: work ? "work:" + item.work.id : "message:" + index, index };
  });
}

/** The key of the passage that holds this byte of the answer, unless the host cut it before that. */
export function passageAt(turn: Pick<Turn, "answer" | "rows">, offset: number) {
  let bytes = 0;
  for (const [i, part] of turnParts(turn).entries()) {
    if (typeof part !== "string") continue;
    bytes += new TextEncoder().encode(part).length;
    if (offset < bytes) return partKey(part, i);
  }
  return undefined;
}

export type HistoryPage = {
  status: "ready" | "failed" | "loading";
  /** What was asked for, and once that is here where the next page ends. */
  before?: string;
  /** What has been read since the snapshot was replaced. */
  reads: readonly Read[];
};

export function historyPager(
  read: (before?: string) => Promise<string | undefined>,
  show: (page: HistoryPage) => void,
) {
  let generation = 0;
  let version: number | undefined;
  let newestRead = false;
  let current: HistoryPage | undefined;
  let reads: readonly Read[] = [];
  function publish(page: Omit<HistoryPage, "reads">) {
    current = { ...page, reads };
    show(current);
  }
  return {
    /** After a replaced snapshot everything is read anew, after a mere drop only what it cut off. */
    async resume(snapshotVersion: number, onScreen: readonly string[] = []) {
      if (version !== snapshotVersion) {
        version = snapshotVersion;
        newestRead = false;
        reads = [];
        return this.load(undefined, onScreen);
      }
      if (current?.status === "loading") return this.load(current.before, onScreen);
    },
    /** The newest page drops saved turns it doesn't reach, so the ones `onScreen` come first. */
    async load(before?: string, onScreen: readonly string[] = []): Promise<void> {
      const request = ++generation;
      async function readPage(to?: string) {
        const next = await read(to);
        if (request === generation) reads = [...reads, { from: next ?? "0", to }];
        return next;
      }
      publish({ status: "loading", before });
      try {
        let from: string | undefined;
        for (const turn of before === undefined ? [...onScreen].reverse() : []) {
          if (from !== undefined && BigInt(turn) >= BigInt(from)) continue;
          // Ends with that turn, because the host always sends the last one, however long it is.
          from = (await readPage(turnAfter(turn, 1))) ?? "0";
          if (request !== generation) return;
        }
        const next = await readPage(before);
        if (request !== generation) return;
        // A page from a gap doesn't make up for the newest one, if that failed before.
        if (before !== undefined && !newestRead) return this.load(undefined, onScreen);
        newestRead = true;
        publish({ status: "ready", before: next });
      } catch {
        if (request === generation) publish({ status: "failed", before });
      }
    },
    cancel() {
      generation++;
    },
  };
}
