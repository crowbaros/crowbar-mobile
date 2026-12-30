import type { ArchiveScope, Project, Reply, Request } from "@crowbar/contracts";
import type { MachineClient, MachineState } from "./client.ts";
import { refusalOf } from "./errors.ts";

/** Values are absolute, so of two devices the last one wins and both lists agree. */
export type ProjectChange =
  | {
      readonly type: "update";
      readonly name?: string;
      readonly pinned?: boolean;
      readonly icon?: string;
    }
  | { readonly type: "restore" }
  | { readonly type: "remove" };

export type ProjectStanding =
  | { readonly status: "changing" | "reviewing" }
  /** Lever archives it once its windows on the desktop have closed. */
  | { readonly status: "waiting" }
  /** `review`: it was about archiving, so offer to read again what that ends. */
  | { readonly status: "failed"; readonly reason: string; readonly review: boolean };

/** What the person is asked about. The host refuses the revision once the project's work changed. */
export interface ArchiveReview {
  readonly project: string;
  readonly name: string;
  readonly revision: string;
  readonly scope: ArchiveScope;
}

export interface ProjectNews {
  readonly type: "archived" | "restored" | "removed" | "added" | "known";
  readonly project: string;
  readonly name: string;
}

export type AddProject = Extract<Request, { type: "open_project" | "create_project" }>;
export type Adding =
  | { readonly status: "adding" }
  | { readonly status: "failed"; readonly name: string; readonly reason: string };

export interface ProjectsState {
  readonly standings: ReadonlyMap<string, ProjectStanding>;
  readonly adding?: Adding;
  /** The last thing that was done. Said once. */
  readonly news?: ProjectNews;
}

type Machine = Pick<MachineClient, "request" | "refresh" | "getState" | "subscribe">;

/** A new project's folder, and the projects there were before it. */
interface Addition {
  readonly name: string;
  readonly before: ReadonlySet<string>;
}

interface Entry {
  readonly name: string;
  /** Whether the host's list shows what was asked for. */
  readonly wanted: (listed: Project | undefined) => boolean;
  readonly news?: ProjectNews["type"];
  standing: ProjectStanding;
  /** The list has shown something else since, so that it can tell when the change came. */
  open?: boolean;
  /** Nobody knows whether this was done. */
  lost?: boolean;
  /** The connection and the start of Lever that told of a wait. */
  told?: string;
  /** The snapshot this was asked under. */
  snapshot?: number;
}

/** The host's exact words. It never says how the wait ended. */
const WAITING = "Waiting on desktop";
const NOT_CONNECTED = "Not connected. Nothing was changed.";
const NO_ANSWER = "No answer came from your machine. Check the project before you try again.";
const NOT_READ = "No answer came from your machine. Nothing was archived.";
const NOT_ADDED = "No answer came from your machine. If it worked, the project appears in Threads.";
const NEWS = { update: undefined, restore: "restored", remove: "removed" } as const;

function find({ snapshot }: MachineState, id: string) {
  return snapshot.projects.find((project) => project.id === id);
}

function teller({ liveGeneration, cursor }: MachineState) {
  return `${liveGeneration} ${cursor?.epoch}`;
}

function wantedBy(change: ProjectChange): Entry["wanted"] {
  if (change.type === "remove") return (listed) => !listed;
  if (change.type === "restore") return (listed) => listed?.details?.archived === false;
  const { name, pinned, icon } = change;
  return (listed) =>
    listed !== undefined &&
    (name ?? listed.name) === listed.name &&
    (pinned ?? listed.details?.pinned) === listed.details?.pinned &&
    (icon ?? listed.details?.icon) === listed.details?.icon;
}

function requestOf(project: string, change: ProjectChange): Request {
  if (change.type === "remove") return { type: "remove_project", project };
  if (change.type === "restore") return { type: "restore_project", project };
  const { name = null, pinned = null, icon = null } = change;
  return { type: "update_project", project, name, pinned, icon };
}

/** The last part of a folder's path, which Lever names a new project after. */
function folderOf(request: AddProject) {
  if (request.type === "create_project") return request.name;
  return request.path.split("/").at(-1) ?? "";
}

/**
 * What this app asked Lever to do with projects. The host's list is the truth. This holds only what
 * is under way and what went wrong. A request goes out once and never again by itself.
 */
export class ProjectChanges {
  private entries = new Map<string, Entry>();
  private adding?: Adding;
  /** An addition that nobody knows the end of. */
  private unknown?: Addition;
  /**
   * The snapshot the news came with, and whether the list has shown it. The list can trail an answer.
   * With a `guess` only the list told of a new project, and another one of that name can still come.
   */
  private told: { snapshot: number; seen: boolean; guess?: Addition } = {
    snapshot: 0,
    seen: false,
  };
  private listeners = new Set<() => void>();
  private state: ProjectsState = { standings: new Map() };

  constructor(private readonly machine: Machine) {
    machine.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** A new object with every change. */
  get = () => this.state;

  async change(id: string, change: ProjectChange): Promise<void> {
    const project = find(this.machine.getState(), id);
    if (!project) return;
    const entry: Entry = {
      name: project.name,
      wanted: wantedBy(change),
      news: NEWS[change.type],
      standing: { status: "changing" },
    };
    if (!this.begin(id, entry)) return;
    await this.send(id, entry, requestOf(id, change));
  }

  /** Null when it failed, or when the answer no longer matters. */
  async review(id: string): Promise<ArchiveReview | null> {
    const project = find(this.machine.getState(), id);
    if (!project) return null;
    const entry: Entry = {
      name: project.name,
      wanted: (listed) => listed?.details?.archived === true,
      standing: { status: "reviewing" },
    };
    if (!this.begin(id, entry, true)) return null;
    try {
      const reply = await this.machine.request({ type: "preview_project_archive", project: id });
      if (reply.type !== "archive_preview") throw new Error("Unexpected reply.");
      if (this.entries.get(id) !== entry) return null;
      this.end(id);
      return { project: id, name: project.name, revision: reply.revision, scope: reply.scope };
    } catch (error) {
      if (this.entries.get(id) === entry) this.fail(entry, refusalOf(error) ?? NOT_READ, true);
      return null;
    }
  }

  /** The person has confirmed what `review` said, perhaps long after the question came up. */
  async archive({ project: id, revision }: ArchiveReview): Promise<void> {
    const project = find(this.machine.getState(), id);
    if (!project || project.details?.archived) return;
    const entry: Entry = {
      name: project.name,
      wanted: (listed) => listed?.details?.archived === true,
      news: "archived",
      standing: { status: "changing" },
    };
    if (!this.begin(id, entry, true)) return;
    await this.send(id, entry, { type: "archive_project", project: id, revision }, true);
  }

  /** Whether the project is there now. It goes on without whoever asked. */
  async add(request: AddProject): Promise<boolean> {
    if (this.adding?.status === "adding") return false;
    const name = folderOf(request);
    const { sync, snapshot } = this.machine.getState();
    const before = new Set(snapshot.projects.map(({ id }) => id));
    const failed = (reason: string) => {
      this.adding = { status: "failed", name, reason };
      this.publish();
      return false;
    };
    this.unknown = undefined;
    this.state = { ...this.state, news: undefined };
    if (sync !== "live") return failed(NOT_CONNECTED);
    const adding: Adding = { status: "adding" };
    this.adding = adding;
    this.publish();
    let project: string | undefined;
    let guess: Addition | undefined;
    try {
      const reply = await this.machine.request(request);
      if (reply.type !== "project_saved") throw new Error("Unexpected reply.");
      project = reply.project;
    } catch (error) {
      if (this.adding !== adding) return false;
      const refusal = refusalOf(error);
      if (refusal !== undefined) return failed(refusal);
      // Without an answer the list alone can tell.
      await this.machine.refresh();
      guess = { name, before };
      project = this.appeared(guess)?.id;
    }
    if (this.adding !== adding) return false;
    if (!project) {
      this.unknown = { name, before };
      return failed(NOT_ADDED);
    }
    this.adding = undefined;
    const listed = find(this.machine.getState(), project)?.name ?? name;
    this.say({ type: before.has(project) ? "known" : "added", project, name: listed }, guess);
    return true;
  }

  /** Takes a problem or a wait off the screen. What is under way stays. */
  forget(id: string) {
    const status = this.entries.get(id)?.standing.status;
    if (status === "failed" || status === "waiting") this.end(id);
  }

  forgetAdding = () => {
    if (this.adding?.status !== "failed") return;
    this.adding = undefined;
    this.unknown = undefined;
    this.publish();
  };

  forgetNews = () => {
    if (!this.state.news) return;
    this.state = { ...this.state, news: undefined };
    this.publish();
  };

  /** One thing at a time for each project, and nothing without a connection. */
  private begin(id: string, entry: Entry, review = false): boolean {
    const status = this.entries.get(id)?.standing.status;
    if (status !== undefined && status !== "failed") return false;
    const state = this.machine.getState();
    entry.open = !entry.wanted(find(state, id));
    entry.snapshot = state.snapshotVersion;
    this.entries.set(id, entry);
    this.state = { ...this.state, news: undefined };
    if (state.sync !== "live") {
      this.fail(entry, NOT_CONNECTED, review);
      return false;
    }
    this.publish();
    return true;
  }

  private async send(id: string, entry: Entry, request: Request, review = false) {
    let reply: Reply;
    // Lever can start anew while its answer is on the way.
    const asked = teller(this.machine.getState());
    try {
      reply = await this.machine.request(request);
      if (reply.type !== "ok" && reply.type !== "project_saved")
        throw new Error("Unexpected reply.");
    } catch (error) {
      if (this.entries.get(id) !== entry) return;
      const refusal = refusalOf(error);
      if (review && refusal === WAITING) {
        entry.standing = { status: "waiting" };
        entry.told = asked;
        this.publish();
        return this.settle();
      }
      if (refusal !== undefined) {
        // A list that never showed anything else can be an old one.
        if (!entry.open) await this.machine.refresh();
        if (this.entries.get(id) !== entry) return;
        const now = this.machine.getState();
        // Such as by another device, just before. Then nothing is left to do or to say.
        if (now.sync === "live" && entry.wanted(find(now, id))) return this.end(id);
        return this.fail(entry, refusal, review);
      }
      await this.machine.refresh();
      if (this.entries.get(id) !== entry) return;
      // It also returns without a connection, and then the list is an old one.
      const now = this.machine.getState();
      if (now.sync !== "live" || !entry.wanted(find(now, id))) {
        entry.lost = true;
        return this.fail(entry, NO_ANSWER, review);
      }
    }
    if (this.entries.get(id) === entry) this.done(id, entry);
  }

  private done(id: string, { news, name, snapshot }: Entry) {
    this.entries.delete(id);
    // Somebody can have restored it and archived it anew between two snapshots.
    const others = news === "archived" && this.machine.getState().snapshotVersion !== snapshot;
    if (news && !others) this.say({ type: news, project: id, name });
    else this.publish();
  }

  private end(id: string) {
    this.entries.delete(id);
    this.publish();
  }

  private fail(entry: Entry, reason: string, review: boolean) {
    entry.standing = { status: "failed", reason, review };
    this.publish();
  }

  private say(news: ProjectNews, guess?: Addition) {
    this.state = { ...this.state, news };
    this.told = { snapshot: this.machine.getState().snapshotVersion, seen: false, guess };
    this.publish();
  }

  private publish() {
    const standings = new Map(
      Array.from(this.entries, ([id, { standing }]) => [id, standing] as const),
    );
    this.state = { standings, adding: this.adding, news: this.state.news };
    for (const listener of this.listeners) listener();
  }

  /** Lever allows equal names, so of two new ones nobody can tell which was asked for here. */
  private appeared({ name, before }: Addition) {
    const { sync, snapshot } = this.machine.getState();
    const [found, another] = snapshot.projects.filter(
      (project) => project.name === name && !before.has(project.id),
    );
    return sync === "live" && !another ? found : undefined;
  }

  /** Runs for every machine state, so it does nothing while there is nothing to follow. */
  private settle() {
    const { entries, adding, unknown, state } = this;
    if (!entries.size && !adding && !state.news) return;
    const now = this.machine.getState();
    if (now.transport === "revoked") {
      this.adding = undefined;
      this.unknown = undefined;
      entries.clear();
      this.state = { standings: new Map() };
      return this.publish();
    }
    if (unknown && this.appeared(unknown)) this.forgetAdding();
    for (const [id, entry] of entries) this.follow(id, entry, now);
    this.followNews(now);
  }

  /**
   * An archiving that was undone, or done anew by somebody else, is not this app's to undo. A new
   * project that only the list told of stops being this app's once there are two of its name.
   */
  private followNews(now: MachineState) {
    const { news } = this.state;
    const { guess } = this.told;
    if (news?.type === "added" && guess && now.sync === "live") {
      if (this.appeared(guess)?.id !== news.project) this.forgetNews();
      return;
    }
    if (news?.type !== "archived") return;
    const stands = find(now, news.project)?.details?.archived === true;
    const { snapshot, seen } = this.told;
    if (now.snapshotVersion !== snapshot || (seen && !stands)) this.forgetNews();
    else if (stands) this.told.seen = true;
  }

  private follow(id: string, entry: Entry, now: MachineState) {
    const project = find(now, id);
    const wanted = entry.wanted(project);
    const failed = entry.standing.status === "failed";
    const live = now.sync === "live";
    if (!wanted) entry.open = true;
    else if (failed && live && (entry.lost || entry.open)) return this.end(id);
    else if (!failed && entry.open) return this.done(id, entry);
    if (!project) return this.end(id);
    // Neither another connection nor Lever itself after a restart knows of the wait.
    if (live && entry.told !== undefined && entry.told !== teller(now)) this.end(id);
  }
}
