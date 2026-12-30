import type { ProjectNote, Reply, Request } from "@crowbar/contracts";
import { RefusedError } from "./errors.ts";
import { pause, readPatiently } from "./projectReads.ts";

export interface NotesState {
  readonly status: "idle" | "reading" | "ready" | "failed";
  /** A whole list, or none. It stays while it is read anew. */
  readonly notes?: readonly ProjectNote[];
  /** The host's own words for a refusal. */
  readonly problem?: string;
}

interface Entry {
  state: NotesState;
  watchers: number;
  /** The read under way. The answers to any other are out of date. */
  read?: { changed: boolean };
}

const IDLE: NotesState = { status: "idle" };
const MOST_PAGES = 8;
/** Starts that follow each other at once, and then all of them. */
const QUICK_STARTS = 3;
const MOST_STARTS = 6;
/** The host no longer finds the note that the last page ended with. */
const CHANGED = "These notes changed. Read them again.";

/** Every note of the projects whose notes are open. They are private, so they stay in memory. */
export class ProjectNotes {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly host: { live(): boolean; request(request: Request): Promise<Reply> },
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(project: string): NotesState {
    return this.entries.get(project)?.state ?? IDLE;
  }

  /** Reads now, and again with every change. Call the result when the notes close. */
  watch(project: string) {
    const entry = this.entry(project);
    entry.watchers++;
    this.refresh(project);
    return () => {
      entry.watchers--;
    };
  }

  refresh(project: string) {
    const entry = this.entry(project);
    if (!this.host.live()) return;
    const read = { changed: false };
    entry.read = read;
    this.set(entry, { status: "reading", notes: entry.state.notes });
    void this.pass(project, entry, read);
  }

  changed(project: string) {
    const entry = this.entries.get(project);
    if (!entry) return;
    if (entry.read) entry.read.changed = true;
    else if (entry.watchers) this.refresh(project);
    else this.forget(entry);
  }

  projectsChanged(open: ReadonlySet<string>) {
    for (const [project, entry] of this.entries) if (!open.has(project)) this.forget(entry);
  }

  /** For a connection that is live again, or a new snapshot. Nobody knows what happened before it. */
  startOver() {
    if (!this.host.live()) return this.drop();
    for (const [project, entry] of this.entries) {
      if (entry.watchers) this.refresh(project);
      else this.forget(entry);
    }
  }

  /** Without access, or on a host without notes. */
  drop() {
    for (const entry of this.entries.values()) this.forget(entry);
  }

  /** An open pane keeps its entry, and so hears of the next list. */
  private forget(entry: Entry) {
    entry.read = undefined;
    if (entry.state !== IDLE) this.set(entry, IDLE);
  }

  private entry(project: string) {
    let entry = this.entries.get(project);
    if (!entry) this.entries.set(project, (entry = { state: IDLE, watchers: 0 }));
    return entry;
  }

  private async pass(project: string, entry: Entry, read: { changed: boolean }) {
    const current = () => entry.read === read;
    try {
      for (let start = 1; start <= MOST_STARTS; start++) {
        if (start > QUICK_STARTS) await pause();
        if (!current()) return;
        read.changed = false;
        const { notes, whole } = await this.pages(project, current);
        if (!current()) return;
        // Its pages can be of two states that never were one, although they fit together.
        if (!whole || read.changed) continue;
        entry.read = undefined;
        this.set(entry, { status: "ready", notes });
        return;
      }
      throw new Error("The notes keep changing.");
    } catch (error) {
      if (!current()) return;
      entry.read = undefined;
      const problem = error instanceof RefusedError ? error.message : undefined;
      const { notes } = entry.state;
      this.set(entry, { status: this.host.live() ? "failed" : "idle", notes, problem });
    }
  }

  /** `whole` is false when the pages show that a note came, went or moved between them. */
  private async pages(project: string, current: () => boolean) {
    const notes: ProjectNote[] = [];
    let before: string | null = null;
    let total = 0;
    let pages = 0;
    do {
      pages++;
      try {
        const reply: Extract<Reply, { type: "project_notes" }> = await readPatiently(
          this.host.request,
          { type: "project_notes", project, search: null, before },
          current,
          ({ message }) => message === CHANGED,
        );
        notes.push(...reply.notes);
        ({ before, total } = reply);
      } catch (error) {
        if (error instanceof RefusedError && error.message === CHANGED)
          return { notes, whole: false };
        throw error;
      }
    } while (before !== null && pages < MOST_PAGES && current());
    const whole = before === null && notes.length === total;
    return { notes, whole: whole && new Set(notes.map(({ id }) => id)).size === total };
  }

  private set(entry: Entry, state: NotesState) {
    entry.state = state;
    for (const listener of this.listeners) listener();
  }
}
