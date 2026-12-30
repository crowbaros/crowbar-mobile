import type {
  Cursor,
  ProjectAction,
  ProjectCopy,
  ProjectRun,
  Reply,
  Request,
  RunStatus,
} from "@crowbar/contracts";
import { AuthError } from "./auth.ts";
import { RefusedError, refusalOf } from "./errors.ts";
import { readPatiently } from "./projectReads.ts";
import { reached } from "./view.ts";

/** The ID of a copy, or null for the project's own folder. */
export type RunPlace = string | null;

/** An action as somebody read it. The host keeps its ID when it is edited. */
export type ActionText = Pick<ProjectAction, "name" | "command">;

export interface ActionRun {
  readonly run: ProjectRun;
  /**
   * The action as it was when this began: for a run of this device as the person read it, for any
   * other as listed. Null once that is in doubt, because it was changed or removed since.
   */
  readonly as?: ActionText | null;
  /** By this device's clock, and only when it saw the run start. The host's own time is old news. */
  readonly startedAt?: number;
  /** This device asked for it. */
  readonly mine: boolean;
  /** The words for how it ended were on screen, or put away. */
  readonly seen: boolean;
  /** It was at work when events could go missing, and the host has not named it since. */
  readonly unsure: boolean;
  readonly stopping: boolean;
  readonly stopProblem?: string;
  /** The host no longer knows it, and nobody saw it end. */
  readonly lost: boolean;
}

export type RunAsk =
  | { readonly status: "asked" | "unconfirmed" }
  | { readonly status: "refused"; readonly reason: string };

/** An ask whose run is not known to have started. */
export interface ActionAsk {
  /** New for each ask. */
  readonly id: number;
  readonly action: string;
  readonly copy: RunPlace;
  readonly as: ActionText;
  readonly ask: RunAsk;
  /** The words for what became of it were on screen. */
  readonly seen: boolean;
  /** Of an ask that is not confirmed: a run that it may have started. Another device may have too. */
  readonly maybe?: string;
}

export interface ActionsState {
  readonly status: "idle" | "reading" | "ready" | "failed";
  /** The host's own words for a refusal. */
  readonly problem?: string;
  readonly revision?: string;
  /** Stays while it is read anew. */
  readonly actions?: readonly ProjectAction[];
  /** Stays while it is read anew. */
  readonly copies?: readonly ProjectCopy[];
  /** The copies were read on this connection, since the pane opened and since the last change. */
  readonly copiesCurrent: boolean;
  /** This app had to do with a copy, so that none are listed proves nothing. */
  readonly mayHaveCopy: boolean;
  readonly moreCopies: boolean;
  /** Oldest first. */
  readonly runs: readonly ActionRun[];
  /** One for each place and text of an action, oldest first. */
  readonly asks: readonly ActionAsk[];
}

interface Place {
  readonly project: string;
  readonly action: string;
  readonly copy: RunPlace;
}

interface Ask {
  readonly id: number;
  readonly place: Place;
  readonly as: ActionText;
  readonly epoch: string;
  /** How often events could go missing before it went out. */
  readonly gaps: number;
  /** Every run of the project was known as it went out, so one that is new later is newer. */
  readonly complete: boolean;
  /** Runs that came up in its place since, as last heard of. Only until its answer names one. */
  readonly held: Map<string, { run: ProjectRun; heard: Heard }>;
  /** Those of them that it may have started, while nobody knows which. */
  readonly fresh: Set<string>;
  shown: RunAsk;
  seen: boolean;
  /** Something ran or ended in its place since, so a refusal may no longer be true. */
  outdated: boolean;
  maybe?: string;
}

/** Where a run was last heard of. One that only its own answer named has no sequence yet. */
interface Heard {
  readonly epoch: string;
  readonly sequence?: string;
  readonly gaps: number;
}

interface Entry {
  state: ActionsState;
  /**
   * Every run this project has shown, with how many reads had begun by then. A late answer must not
   * bring one back that is over, and a read that began earlier can't say that one is gone.
   */
  readonly known: Map<string, number>;
  reads: number;
  readonly asks: Map<number, Ask>;
  /** The project is archived or gone. What is known of it still counts if it comes back. */
  closed: boolean;
  readonly heard: Map<string, Heard>;
  /** What was listed for a run's action when the run came up. */
  readonly origins: Map<string, { readonly text?: ActionText; readonly changes: number }>;
  /** How often the host said that a project changed. */
  changes: number;
  /** The list still holds, as far as the host has said. */
  current: boolean;
  /** Runs were listed since events could last go missing. */
  complete: boolean;
  /** How often the events since the last ones here could go missing. */
  gaps: number;
  /** Why Lever did not stop a run, until a read tells whether it had ended. */
  readonly refusedStops: Map<string, string>;
  /** The newest list. Events up to there are part of it. */
  listed?: Cursor;
  /** The read under way. The answers to any other are out of date. */
  read?: { again: boolean; changed: boolean };
}

const IDLE: ActionsState = {
  status: "idle",
  moreCopies: false,
  copiesCurrent: false,
  mayHaveCopy: false,
  runs: [],
  asks: [],
};
const STOP_UNCONFIRMED = "Could not confirm Stop. Try again.";
/** The host's words for a command that it gave to Lever and then heard nothing of. */
const NO_START = "This action did not start in time. Try again.";
const READ_ONLY = "This device can see actions but not run them.";
const ENDED: ReadonlySet<RunStatus> = new Set(["succeeded", "failed", "stopped", "timed_out"]);

/** Whether Lever still works on it, as far as anybody knows. */
export function isAtWork({ run, lost }: Pick<ActionRun, "run" | "lost">) {
  return !lost && !ENDED.has(run.status);
}

const sameText = (a: ActionText, b: ActionText) => a.name === b.name && a.command === b.command;
const samePlace = (a: Omit<Place, "project">, b: Omit<Place, "project">) =>
  a.action === b.action && a.copy === b.copy;

/** Another has ended in its place since. The host keeps only that one. */
const isSuperseded = (runs: readonly ActionRun[], item: ActionRun) =>
  runs
    .slice(runs.indexOf(item) + 1)
    .some((other) => !isAtWork(other) && samePlace(other.run, item.run));

/**
 * In memory only. A run is asked for once, because Lever would start another: the contract has no key
 * for it. How one of this device ended stays until it was read, whatever ran after it.
 */
export class ProjectActions {
  private entries = new Map<string, Entry>();
  private watchers = new Map<string, number>();
  private listeners = new Set<() => void>();
  private asked = 0;
  private rounds = 0;
  /** While several steps make one change. */
  private holding = false;

  constructor(
    private readonly host: {
      live(): boolean;
      cursor(): Cursor | null;
      request(request: Request): Promise<Reply>;
      mayHaveCopy(project: string): boolean;
    },
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The same object until something changes. */
  get(project: string): ActionsState {
    const entry = this.entries.get(project);
    return entry && !entry.closed ? entry.state : IDLE;
  }

  /** While its actions are open. Call the result when they are closed, not when they only move. */
  watch(project: string) {
    this.watchers.set(project, (this.watchers.get(project) ?? 0) + 1);
    this.set(this.entry(project), { copiesCurrent: false });
    this.refresh(project);
    return () => {
      const left = (this.watchers.get(project) ?? 1) - 1;
      if (left) return void this.watchers.set(project, left);
      this.watchers.delete(project);
      const entry = this.entries.get(project);
      if (!entry) return;
      this.dropRefusals(entry, ({ seen }) => seen);
      const { runs } = entry.state;
      const kept = runs.filter(
        (item) => !item.seen || !isSuperseded(runs, item) || this.stays(entry, item),
      );
      if (kept.length < runs.length) this.set(entry, { runs: kept });
    };
  }

  refresh(project: string) {
    const entry = this.entry(project);
    if (!this.host.live() || entry.closed) return;
    if (entry.read) entry.read.again = true;
    else void this.read(project, entry);
  }

  /** From here on nobody can say that there are no copies. */
  copyAsked(project: string) {
    const entry = this.entries.get(project);
    if (entry) this.set(entry, { copiesCurrent: false, mayHaveCopy: true });
  }

  /**
   * One was made, or perhaps. The host says nothing of it to anybody else, and with no copies known an
   * action would run in the project's folder without a question.
   */
  copiesChanged(project: string) {
    const entry = this.entries.get(project);
    if (!entry) return;
    this.set(entry, { copiesCurrent: false });
    if (this.watchers.has(project)) this.refresh(project);
  }

  /** Call it only while the words for how this run ended are on screen. */
  seeRun(project: string, id: string) {
    const entry = this.entries.get(project);
    const item = entry?.state.runs.find(({ run }) => run.id === id);
    if (entry && item && !item.seen && !isAtWork(item)) this.change(entry, id, { seen: true });
  }

  /** The person is done with it. One that the host does not list any more is gone then. */
  putAwayRun(project: string, id: string) {
    const entry = this.entries.get(project);
    const item = entry?.state.runs.find(({ run }) => run.id === id);
    if (!entry || !item || isAtWork(item)) return;
    const { runs } = entry.state;
    const unlisted =
      item.lost ||
      isSuperseded(runs, item) ||
      entry.heard.get(id)?.epoch !== this.host.cursor()?.epoch;
    if (unlisted) this.set(entry, { runs: runs.filter((other) => other !== item) });
    else this.seeRun(project, id);
  }

  /** The same for what became of an ask. */
  seeAsk(project: string, id: number) {
    const entry = this.entries.get(project);
    const ask = entry?.asks.get(id);
    if (!entry || !ask || ask.seen || ask.shown.status === "asked") return;
    ask.seen = true;
    this.showAsks(entry);
  }

  putAwayAsk(project: string, id: number) {
    const entry = this.entries.get(project);
    if (!entry || entry.asks.get(id)?.shown.status === "asked") return;
    entry.asks.delete(id);
    this.showAsks(entry);
  }

  /** `as` is what the person has read of the action, and `revision` the one it was read at. */
  async run({
    revision,
    as,
    ...place
  }: Place & { readonly revision: string; readonly as: ActionText }): Promise<void> {
    const { project, action, copy } = place;
    const entry = this.entries.get(project);
    if (!entry || entry.closed || !this.host.live()) return;
    const before = Array.from(entry.asks.values()).filter((other) => samePlace(other.place, place));
    if (before.some(({ shown }) => shown.status === "asked")) return;
    if (entry.state.runs.some((item) => isAtWork(item) && samePlace(item.run, place))) return;
    const ask: Ask = {
      id: ++this.asked,
      place,
      as: { name: as.name, command: as.command },
      epoch: this.host.cursor()?.epoch ?? "",
      gaps: entry.gaps,
      complete: entry.complete,
      held: new Map(),
      fresh: new Set(),
      shown: { status: "asked" },
      seen: false,
      outdated: false,
    };
    // This one stands for the last ask of the same. One from before a change is told of by itself.
    for (const other of before) if (sameText(other.as, as)) entry.asks.delete(other.id);
    entry.asks.set(ask.id, ask);
    this.showAsks(entry);
    const current = () => entry.asks.get(ask.id) === ask && this.entries.get(project) === entry;
    try {
      const reply = await this.host.request({
        type: "run_action",
        project,
        action,
        revision,
        copy,
      });
      if (reply.type !== "run") throw new Error("Unexpected reply.");
      if (!current()) return;
      this.started(entry, ask, reply.run);
      // What the host has said of it by now may never come.
      if (ask.gaps !== entry.gaps) this.refresh(project);
    } catch (error) {
      if (!current()) return;
      const reason = reasonOf(error);
      ask.shown =
        reason !== undefined && reason !== NO_START
          ? { status: "refused", reason }
          : { status: "unconfirmed" };
      ask.held.clear();
      if (ask.shown.status === "refused") ask.fresh.clear();
      this.findStarts(entry);
      this.showAsks(entry);
      this.refresh(project);
    }
  }

  /** Lever answers that it has asked the command to end. Only the run itself tells that it did. */
  async stop(id: string): Promise<void> {
    const project = this.projectOf(id);
    const entry = project === undefined ? undefined : this.entries.get(project);
    const item = entry?.state.runs.find(({ run }) => run.id === id);
    if (!entry || project === undefined || !item || !isAtWork(item) || item.stopping) return;
    if (!this.host.live()) return;
    this.change(entry, id, { stopping: true, stopProblem: undefined });
    try {
      const reply = await this.host.request({ type: "stop_action", run: id });
      if (reply.type !== "ok") throw new Error("Unexpected reply.");
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === undefined || !this.host.live())
        return this.change(entry, id, { stopping: false, stopProblem: STOP_UNCONFIRMED });
      // Mostly the run had just ended, and then nothing went wrong.
      entry.refusedStops.set(id, reason);
      this.refresh(project);
    }
  }

  /** From the host's events, in their order. */
  receive(run: ProjectRun, cursor: Cursor) {
    const entry = this.entry(run.project);
    this.take(entry, run, cursor);
    this.tell();
  }

  projectsChanged(open: ReadonlySet<string>) {
    let changed = false;
    for (const [project, entry] of this.entries) {
      entry.current = false;
      entry.changes++;
      if (entry.read) entry.read.changed = true;
      const closed = !open.has(project);
      if (closed === entry.closed) continue;
      changed = true;
      entry.state = { ...entry.state, runs: this.doubted(entry) };
      entry.closed = closed;
      if (!closed) this.refresh(project);
    }
    // An action was perhaps edited: Lever says no more than that a project changed.
    for (const project of this.watchers.keys()) if (open.has(project)) this.refresh(project);
    if (changed) this.tell();
  }

  /** For a connection that is live again, or a new snapshot. What happened before it can be missing. */
  startOver() {
    if (!this.host.live()) return this.drop();
    const projects = new Set([...this.entries.keys(), ...this.watchers.keys()]);
    const unwatched: string[] = [];
    for (const project of projects) {
      const entry = this.entry(project);
      entry.read = undefined;
      entry.gaps++;
      entry.current = false;
      entry.complete = false;
      this.set(entry, { status: "idle", copiesCurrent: false, runs: this.doubted(entry) });
      const unsure = Array.from(entry.asks.values()).some(
        ({ shown }) => shown.status === "unconfirmed",
      );
      if (this.watchers.has(project)) this.refresh(project);
      else if (unsure || entry.state.runs.some(isAtWork)) unwatched.push(project);
    }
    void this.readInTurn(unwatched);
  }

  /** The host has four places for all that is asked of projects, and the person needs one. */
  private async readInTurn(projects: readonly string[]) {
    const round = ++this.rounds;
    for (const project of projects) {
      const entry = this.entries.get(project);
      if (round !== this.rounds || !this.host.live()) return;
      if (entry && !entry.read && !entry.complete && !entry.closed) await this.read(project, entry);
    }
  }

  /** A run can have ended unheard while events could go missing, or as the host started anew. */
  private isDoubtful(entry: Entry, { epoch, gaps }: Pick<Heard, "epoch" | "gaps">) {
    return epoch !== this.host.cursor()?.epoch || gaps !== entry.gaps;
  }

  private doubted(entry: Entry) {
    return entry.state.runs.map((item) => {
      const heard = entry.heard.get(item.run.id);
      const doubtful = isAtWork(item) && !item.unsure && heard && this.isDoubtful(entry, heard);
      return doubtful ? { ...item, unsure: true } : item;
    });
  }

  /** Without access, or on a host without actions. */
  drop() {
    if (!this.entries.size) return;
    this.entries.clear();
    this.tell();
  }

  private entry(project: string) {
    let entry = this.entries.get(project);
    if (!entry) {
      entry = {
        state: IDLE,
        known: new Map(),
        reads: 0,
        asks: new Map(),
        closed: false,
        heard: new Map(),
        origins: new Map(),
        changes: 0,
        current: false,
        complete: false,
        gaps: 0,
        refusedStops: new Map(),
      };
      this.entries.set(project, entry);
    }
    return entry;
  }

  private projectOf(id: string) {
    for (const [project, { state }] of this.entries)
      if (state.runs.some(({ run }) => run.id === id)) return project;
    return undefined;
  }

  private started(entry: Entry, ask: Ask, id: string) {
    const { place, gaps, epoch, as } = ask;
    entry.asks.delete(ask.id);
    this.showAsks(entry);
    if (entry.state.runs.some(({ run }) => run.id === id))
      return this.change(entry, id, { mine: true, as });
    const held = ask.held.get(id);
    // Known from before the ask, and over.
    if (!held && entry.known.has(id)) return;
    const { project, action, copy } = place;
    const run: ProjectRun = held?.run ?? {
      id,
      project,
      action,
      copy,
      status: "starting",
      elapsed_ms: 0,
      exit_code: null,
      diagnostic: null,
      stdout: "",
      stderr: "",
      cut: false,
    };
    if (!held) entry.known.set(id, entry.reads);
    entry.heard.set(id, held?.heard ?? { epoch, gaps });
    const unsure = !ENDED.has(run.status) && this.isDoubtful(entry, ask);
    const item = { ...this.item(entry, run), mine: true, as, unsure };
    const { runs } = entry.state;
    // It can have ended by now, and another one after it.
    const after = ENDED.has(run.status)
      ? runs.findIndex((other) => !isAtWork(other) && samePlace(other.run, run))
      : -1;
    this.set(entry, {
      runs:
        after < 0
          ? this.withRun(entry, runs, item)
          : [...runs.slice(0, after), item, ...runs.slice(after)],
    });
  }

  private item(entry: Entry, run: ProjectRun): ActionRun {
    const old = entry.state.runs.find((item) => item.run.id === run.id);
    const ended = ENDED.has(run.status);
    return {
      run,
      as: old ? old.as : this.origin(entry, run),
      startedAt: old?.startedAt,
      mine: old?.mine ?? false,
      // Of a lost run, only that nobody knew how it ended was seen.
      seen: Boolean(old && !old.lost && old.seen),
      unsure: false,
      stopping: !ended && !old?.lost && (old?.stopping ?? false),
      stopProblem: ended ? undefined : old?.stopProblem,
      lost: false,
    };
  }

  /** Only a list that still holds tells what a new run runs. Otherwise the next one is waited for. */
  private origin({ origins, changes, current, state }: Entry, { id, action }: ProjectRun) {
    const listed = state.actions?.find((other) => other.id === action);
    if (!origins.has(id)) origins.set(id, { text: listed, changes });
    return current ? (listed ?? null) : undefined;
  }

  /** What the list says of the action a run began with. */
  private settled(entry: Entry, item: ActionRun, actions: readonly ProjectAction[]): ActionRun {
    if (item.mine || item.as === null) return item;
    const listed = actions.find(({ id }) => id === item.run.action);
    const origin = entry.origins.get(item.run.id);
    const before = item.as ?? origin?.text;
    const holds = before ? listed && sameText(before, listed) : origin?.changes === entry.changes;
    if (!listed || !holds) return { ...item, as: null };
    // A list from before a change says nothing of a run that came up after it.
    if (!entry.current) return item;
    return { ...item, as: { name: listed.name, command: listed.command } };
  }

  /** How a run of this device ended stays until it was seen, and while the pane is open. */
  private stays({ asks }: Entry, { mine, seen, run }: ActionRun) {
    if (mine) return !seen || this.watchers.has(run.project);
    return Array.from(asks.values()).some(({ maybe }) => maybe === run.id);
  }

  /** As on the host, a run that ends takes the place of the last one that ended there. */
  private withRun(entry: Entry, runs: readonly ActionRun[], next: ActionRun) {
    const { run } = next;
    const ended = ENDED.has(run.status);
    const kept = (other: ActionRun) => {
      if (other.run.id === run.id) return false;
      if (!samePlace(other.run, run) || isAtWork(other)) return true;
      return (!ended && !other.lost) || this.stays(entry, other);
    };
    const at = runs.findIndex((other) => other.run.id === run.id);
    if (ended || at < 0) return [...runs.filter(kept), next];
    return runs.flatMap((other, i) => (i === at ? [next] : kept(other) ? [other] : []));
  }

  private take(entry: Entry, run: ProjectRun, cursor: Cursor) {
    const live = this.host.live() && !ENDED.has(run.status);
    const startedAt = live ? Date.now() - run.elapsed_ms : undefined;
    const old = entry.state.runs.find((item) => item.run.id === run.id);
    const heard = { ...cursor, gaps: entry.gaps };
    if (!entry.listed || !reached(entry.listed, cursor)) {
      entry.heard.set(run.id, heard);
      const next = { ...this.item(entry, run), startedAt: old?.startedAt ?? startedAt };
      this.set(entry, { runs: this.withRun(entry, entry.state.runs, next) });
    } else if (old && isLater(entry.heard.get(run.id), cursor)) {
      // The list came first, and has it as it stands.
      if (isAtWork(old) && old.startedAt === undefined) this.change(entry, run.id, { startedAt });
    } else if (old && ENDED.has(run.status)) {
      // The list came first and lacks it: another has ended there since, or its action was removed.
      entry.heard.set(run.id, heard);
      const next = this.item(entry, run);
      const { runs } = entry.state;
      const after = runs.findIndex(
        (other) =>
          other !== old &&
          !isAtWork(other) &&
          samePlace(other.run, run) &&
          isLater(entry.heard.get(other.run.id), cursor),
      );
      if (after < 0) this.set(entry, { runs: this.withRun(entry, runs, next) });
      else {
        const own = this.stays(entry, next) ? [next] : [];
        this.set(entry, {
          runs: [...runs.slice(0, after), ...own, ...runs.slice(after)].filter((x) => x !== old),
        });
      }
    }
    this.meet(entry, run, cursor);
  }

  /** Remembers the runs that an ask may have started, even those that something has replaced. */
  private meet(entry: Entry, run: ProjectRun, cursor: Cursor) {
    const known = entry.known.has(run.id);
    if (!known) entry.known.set(run.id, entry.reads);
    const heard = { ...cursor, gaps: entry.gaps };
    for (const ask of entry.asks.values()) {
      const { status } = ask.shown;
      const held = ask.held.get(run.id);
      if (held && !ENDED.has(held.run.status)) Object.assign(held, { run, heard });
      if (known || !samePlace(ask.place, run)) continue;
      if (status === "asked") ask.held.set(run.id, { run, heard });
      const mayBe = ask.complete && ask.epoch === cursor.epoch;
      if (mayBe && status !== "refused" && ask.maybe === undefined) ask.fresh.add(run.id);
    }
    this.findStarts(entry);
  }

  /** Never as certain: another device can have started the same action there. */
  private findStarts(entry: Entry) {
    let changed = false;
    for (const ask of entry.asks.values()) {
      if (ask.shown.status !== "unconfirmed" || ask.maybe !== undefined) continue;
      for (const id of ask.fresh) {
        const item = entry.state.runs.find(({ run }) => run.id === id);
        // Whose text is not known yet can still turn out to be the one.
        const open = item && !item.mine && item.as !== null;
        if (!open || (item.as && !sameText(item.as, ask.as))) ask.fresh.delete(id);
      }
      const found = entry.state.runs.find(({ run, as }) => as && ask.fresh.has(run.id));
      if (!found) continue;
      ask.fresh.clear();
      ask.maybe = found.run.id;
      ask.seen = false;
      changed = true;
    }
    if (changed) this.showAsks(entry);
  }

  private async read(project: string, entry: Entry) {
    const read = { again: false, changed: false };
    entry.read = read;
    entry.reads++;
    this.set(entry, { status: "reading", problem: undefined, copiesCurrent: false });
    const current = () => entry.read === read && this.entries.get(project) === entry;
    try {
      const request = { type: "project_actions", project } as const;
      const reply = await readPatiently(this.host.request, request, current);
      if (!current()) return;
      this.holding = true;
      this.list(entry, reply, !read.changed);
      if (!read.again) this.settleStops(entry);
      this.holding = false;
      this.tell();
      const copies = this.watchers.has(project) ? await this.copies(project, current) : {};
      if (!current()) return;
      entry.read = undefined;
      const mayHaveCopy = this.host.mayHaveCopy(project);
      const none = "copies" in copies && copies.copies?.length === 0;
      this.set(entry, {
        status: "ready",
        ...copies,
        copiesCurrent: "copies" in copies && !read.again && !(none && mayHaveCopy),
        mayHaveCopy,
      });
    } catch (error) {
      if (!current()) return;
      entry.read = undefined;
      if (!read.again) this.settleStops(entry);
      const problem = error instanceof RefusedError ? error.message : undefined;
      this.set(entry, { status: this.host.live() ? "failed" : "idle", problem });
    }
    if (read.again) this.refresh(project);
  }

  /** The runs of the reply, and over them whatever the host has said since. */
  private list(
    entry: Entry,
    { cursor, revision, actions, runs }: Extract<Reply, { type: "project_actions" }>,
    current: boolean,
  ) {
    const since = ({ id }: ProjectRun) => {
      const heard = entry.heard.get(id);
      return (
        heard?.sequence !== undefined &&
        heard.epoch === cursor.epoch &&
        !reached(cursor, { epoch: heard.epoch, sequence: heard.sequence })
      );
    };
    const listed = new Set(runs.map(({ id }) => id));
    const newer = entry.state.runs.filter(({ run }) => since(run));
    const unlisted = entry.state.runs.flatMap((item): ActionRun[] => {
      if (since(item.run) || listed.has(item.run.id)) return [];
      const heard = entry.heard.get(item.run.id);
      const sameEpoch = heard?.epoch === cursor.epoch;
      const removed = !actions.some(({ id }) => id === item.run.action);
      if (item.lost) return [item];
      if (!isAtWork(item))
        // The host leaves out how a run ended whose action was removed, and forgets all as it starts.
        return removed || this.stays(entry, item) || (item.mine && !sameEpoch) ? [item] : [];
      if ((entry.known.get(item.run.id) ?? 0) >= entry.reads) return [item];
      // It is over, or not yet listed. What tells is still on its way, unless events went missing.
      if (sameEpoch && heard.gaps === entry.gaps) return [item];
      if (sameEpoch && heard.sequence !== undefined && !item.mine && !removed) return [];
      return [{ ...item, lost: true, unsure: false, stopping: false, seen: false }];
    });
    const older = runs.filter((run) => !since(run));
    // Their actions are as this list says, or as the one before it did if that differs.
    entry.current = false;
    const items = [...older.map((run) => this.item(entry, run)), ...newer];
    entry.current = current;
    entry.complete = true;
    entry.listed = cursor;
    for (const { id } of older) entry.heard.set(id, { ...cursor, gaps: entry.gaps });
    const merged = items.reduce<readonly ActionRun[]>(
      (all, item) => this.withRun(entry, all, item),
      unlisted,
    );
    this.set(entry, {
      revision,
      actions,
      runs: merged.map((item) => this.settled(entry, item, actions)),
    });
    for (const run of older) this.meet(entry, run, cursor);
  }

  private settleStops(entry: Entry) {
    for (const item of entry.state.runs) {
      const stopProblem = entry.refusedStops.get(item.run.id);
      if (stopProblem !== undefined && isAtWork(item))
        this.change(entry, item.run.id, { stopping: false, stopProblem });
    }
    entry.refusedStops.clear();
  }

  /** The newest, on one page. Without them the actions still run in the project's folder. */
  private async copies(project: string, current: () => boolean) {
    const request = { type: "project_copies", project, before: null } as const;
    try {
      const { copies, before } = await readPatiently(this.host.request, request, current);
      return { copies, moreCopies: before !== null };
    } catch {
      return {};
    }
  }

  private change(entry: Entry, id: string, change: Partial<ActionRun>) {
    const { runs } = entry.state;
    if (!runs.some(({ run }) => run.id === id)) return;
    this.set(entry, {
      runs: runs.map((item) => (item.run.id === id ? { ...item, ...change } : item)),
    });
  }

  private set(entry: Entry, change: Partial<ActionsState>) {
    const { runs } = entry.state;
    entry.state = { ...entry.state, ...change };
    if (change.runs) {
      this.followPlaces(entry, runs);
      this.findStarts(entry);
    }
    this.tell();
  }

  /** Such as "This action is already running", once that one has ended. */
  private followPlaces(entry: Entry, before: readonly ActionRun[]) {
    const standing = (runs: readonly ActionRun[], place: Place) =>
      runs
        .filter(({ run }) => samePlace(run, place))
        .map(({ run, lost }) => `${run.id} ${run.status} ${lost}`)
        .join();
    const overIn = (runs: readonly ActionRun[], id: string | undefined) =>
      runs.some((item) => item.run.id === id && !isAtWork(item));
    let changed = false;
    for (const ask of entry.asks.values()) {
      ask.outdated ||= standing(before, ask.place) !== standing(entry.state.runs, ask.place);
      // The words change with it.
      if (!overIn(entry.state.runs, ask.maybe) || overIn(before, ask.maybe)) continue;
      ask.seen = false;
      changed = true;
    }
    if (changed) this.showAsks(entry);
    this.dropRefusals(entry, ({ seen, outdated }) => seen && outdated);
  }

  private dropRefusals(entry: Entry, which: (ask: Ask) => boolean) {
    let changed = false;
    for (const [key, ask] of entry.asks)
      if (ask.shown.status === "refused" && which(ask)) changed = entry.asks.delete(key);
    if (changed) this.showAsks(entry);
  }

  private showAsks(entry: Entry) {
    const asks = Array.from(entry.asks.values(), ({ id, place, as, shown, seen, maybe }) => ({
      id,
      action: place.action,
      copy: place.copy,
      as,
      ask: shown,
      seen,
      maybe,
    }));
    this.set(entry, { asks });
  }

  private tell() {
    if (this.holding) return;
    for (const listener of this.listeners) listener();
  }
}

function isLater(heard: Heard | undefined, cursor: Cursor) {
  return (
    heard?.sequence !== undefined &&
    reached({ epoch: heard.epoch, sequence: heard.sequence }, cursor)
  );
}

function reasonOf(error: unknown) {
  return error instanceof AuthError && error.status === 403 ? READ_ONLY : refusalOf(error);
}
