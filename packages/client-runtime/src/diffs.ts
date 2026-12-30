import type { ChangedFile, Reply, Request } from "@crowbar/contracts";
import { RefusedError } from "./errors.ts";

export type DiffTurn = { readonly thread: string; readonly turn: string };

export type FileDiffState<Document> =
  | { readonly status: "waiting" | "failed" }
  | { readonly status: "ready"; readonly diff: LoadedDiff<Document> };

type LoadedDiff<Document> =
  | { readonly type: "text"; readonly document: Document; readonly truncated: boolean }
  | { readonly type: "binary" }
  | { readonly type: "unavailable" };

/** The platform's side: turns a file's whole diff into what it shows, and lets go of it. */
export interface DiffStore<Document> {
  open(path: string, diff: string): { readonly document: Document; readonly bytes: number };
  release(document: Document): void;
}

type Listener = () => void;

type Entry<Document> = {
  readonly turn: DiffTurn;
  files: readonly ChangedFile[];
  states: readonly FileDiffState<Document>[];
  readonly watches: Set<{ readonly listener: Listener }>;
  preferred: readonly number[];
  bytes: number;
  readonly running: Map<number, AbortController>;
};

/** One object each, so a listener can tell that nothing changed. */
const WAITING = { status: "waiting" } as const;
const FAILED = { status: "failed" } as const;
const NONE: readonly never[] = [];
/** What any read file counts for, so that one without text is remembered too, and still within the limit. */
const RECORD_BYTES = 1024;
const encoder = new TextEncoder();
/** In UTF-8, as the host counts. It keeps 64 KB of a file's diff, so this leaves it room to keep more. */
const MAX_BYTES = 256 * 1024;
/** The host fills a page with up to 32 KB, though a very long line can leave the one before it nearly empty. */
const MAX_PAGES = 32;

/**
 * One machine's file diffs, in memory only. Watching a turn reads all of its files, because the host sends no counts
 * without the diffs and keeps at most 256 KB for a turn. A diff never changes once its turn has ended, so one that was
 * read stays right across connections and host restarts.
 */
export class DiffCache<Document> {
  /** The least recently watched turn first. */
  private entries = new Map<string, Entry<Document>>();
  private scheduled = false;
  private live = false;

  constructor(
    private readonly request: (request: Request, signal: AbortSignal) => Promise<Reply>,
    private readonly store: DiffStore<Document>,
    private readonly limits = { bytes: 16 * 1024 * 1024, requests: 2 },
  ) {}

  /** One state for each file, in the order of the list. Empty before the turn is first watched. */
  get(turn: DiffTurn): readonly FileDiffState<Document>[] {
    return this.entries.get(keyOf(turn))?.states ?? NONE;
  }

  watch(turn: DiffTurn, files: readonly ChangedFile[], listener: Listener): () => void {
    const key = keyOf(turn);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        turn,
        files,
        states: files.map(() => WAITING),
        watches: new Set(),
        preferred: [],
        bytes: 0,
        running: new Map(),
      };
    } else if (!sameFiles(entry.files, files)) {
      this.reset(entry);
      entry.files = files;
      entry.states = files.map(() => WAITING);
      entry.preferred = [];
      this.tell(entry);
    }
    const watch = { listener };
    entry.watches.add(watch);
    this.touch(key, entry);
    this.pump();
    return () => {
      if (!entry.watches.delete(watch) || this.entries.get(key) !== entry) return;
      this.touch(key, entry);
      this.pump();
    };
  }

  /** Files on screen, read before the rest. */
  prefer(turn: DiffTurn, files: readonly number[]) {
    const entry = this.entries.get(keyOf(turn));
    if (entry) entry.preferred = files;
  }

  /** Asks again for every file of the turn that could not be read. */
  retry(turn: DiffTurn) {
    const entry = this.entries.get(keyOf(turn));
    if (entry) this.revive([entry]);
  }

  connect() {
    if (this.live) return;
    this.live = true;
    this.revive(Array.from(this.entries.values()));
  }

  /** What was read of a file so far is dropped too, so pages of two connections are never joined. */
  pause() {
    this.live = false;
    for (const entry of this.entries.values()) abandon(entry);
  }

  /** Drops every turn that nobody looks at. */
  trim() {
    this.evict(0);
  }

  clear() {
    const entries = Array.from(this.entries);
    for (const [key, entry] of entries) {
      this.reset(entry);
      if (!entry.watches.size) this.entries.delete(key);
    }
    for (const [, entry] of entries) this.tell(entry);
    this.pump();
  }

  private touch(key: string, entry: Entry<Document>) {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private tell(entry: Entry<Document>) {
    for (const { listener } of Array.from(entry.watches)) listener();
  }

  private revive(entries: readonly Entry<Document>[]) {
    const failed = entries.filter(({ states }) => states.includes(FAILED));
    for (const entry of failed)
      entry.states = entry.states.map((state) => (state.status === "failed" ? WAITING : state));
    for (const entry of failed) this.tell(entry);
    this.pump();
  }

  private reset(entry: Entry<Document>) {
    abandon(entry);
    const { states } = entry;
    entry.states = states.map(() => WAITING);
    entry.bytes = 0;
    for (const state of states) {
      if (state.status === "ready" && state.diff.type === "text")
        this.store.release(state.diff.document);
    }
  }

  /** A pane closes and another opens in one go, so what is still needed is decided after both. */
  private pump() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      for (const entry of this.entries.values()) if (!entry.watches.size) abandon(entry);
      this.evict(this.limits.bytes);
      this.fill();
    });
  }

  private fill() {
    let running = 0;
    for (const entry of this.entries.values()) running += entry.running.size;
    for (; this.live && running < this.limits.requests; running++) {
      const next = this.next();
      if (!next) return;
      void this.load(...next);
    }
  }

  private next(): [entry: Entry<Document>, file: number] | undefined {
    for (const entry of Array.from(this.entries.values()).reverse()) {
      if (!entry.watches.size) continue;
      const open = (file: number) =>
        entry.states[file]?.status === "waiting" && !entry.running.has(file);
      const file = entry.preferred.find(open) ?? entry.states.findIndex((_, index) => open(index));
      if (file >= 0) return [entry, file];
    }
  }

  private async load(entry: Entry<Document>, file: number) {
    const controller = new AbortController();
    const { signal } = controller;
    entry.running.set(file, controller);
    let state: FileDiffState<Document> = FAILED;
    let refused = false;
    try {
      const { path } = entry.files[file];
      const diff = await this.read(entry.turn, file, path, signal);
      if (signal.aborted) return;
      if (diff.type === "text") {
        const { document, bytes } = this.store.open(path, diff.text);
        entry.bytes += bytes + RECORD_BYTES;
        state = {
          status: "ready",
          diff: { type: "text", document, truncated: diff.truncated },
        };
      } else {
        entry.bytes += RECORD_BYTES;
        state = { status: "ready", diff };
      }
    } catch (error) {
      if (signal.aborted) return;
      refused = error instanceof RefusedError;
    }
    entry.running.delete(file);
    // The host refuses a whole turn at once, as when its thread was archived. Asking for each file would not help.
    if (refused) abandon(entry);
    entry.states = entry.states.map((before, index) =>
      index === file || (refused && before.status === "waiting") ? state : before,
    );
    this.pump();
    this.tell(entry);
  }

  private async read(turn: DiffTurn, file: number, path: string, signal: AbortSignal) {
    const { thread, turn: id } = turn;
    let text = "";
    let truncated: boolean | undefined;
    for (let offset = 0, page = 1; ; page++) {
      const reply = await this.request(
        { type: "read_diff", thread, turn: id, file, path, offset },
        signal,
      );
      if (reply.type !== "diff") throw new Error("Unexpected reply.");
      const { diff } = reply;
      if (diff.type !== "text") {
        if (offset > 0) throw new Error("Invalid diff page.");
        return diff;
      }
      // A page that doesn't start where the last one ended would leave a hole that nobody could see.
      const end = offset + encoder.encode(diff.text).length;
      const next = diff.next_offset;
      truncated ??= diff.truncated;
      if (
        end > MAX_BYTES ||
        page > MAX_PAGES ||
        diff.truncated !== truncated ||
        (next !== null && (next !== end || end === offset))
      )
        throw new Error("Invalid diff page.");
      text += diff.text;
      if (next === null) return { ...diff, text };
      if (signal.aborted) throw new Error("No longer needed.");
      offset = next;
    }
  }

  private evict(limit: number) {
    let total = 0;
    for (const { bytes } of this.entries.values()) total += bytes;
    for (const [key, entry] of Array.from(this.entries)) {
      if (entry.watches.size || (entry.bytes && total <= limit)) continue;
      total -= entry.bytes;
      this.reset(entry);
      this.entries.delete(key);
    }
  }
}

function abandon<Document>({ running }: Entry<Document>) {
  const controllers = Array.from(running.values());
  running.clear();
  for (const controller of controllers) controller.abort();
}

function sameFiles(before: readonly ChangedFile[], after: readonly ChangedFile[]) {
  return (
    before === after ||
    (before.length === after.length &&
      before.every(({ path, kind }, i) => path === after[i].path && kind === after[i].kind))
  );
}

function keyOf({ thread, turn }: DiffTurn) {
  return JSON.stringify([thread, turn]);
}
