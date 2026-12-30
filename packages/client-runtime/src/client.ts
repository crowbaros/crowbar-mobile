import {
  Frame,
  requiredFeatures,
  requiredScope,
  type Cursor,
  type Changes,
  type Feature,
  type Turn,
  type Reply,
  type Request,
  type Snapshot,
  type Target,
  type Thread,
} from "@crowbar/contracts";
import {
  AuthError,
  patient,
  RevokedError,
  UnsupportedVersion,
  type Auth,
  type Pairing,
  type Registration,
} from "./auth.ts";
import type { Cache } from "./cache.ts";
import { CommandCatalog, type CommandPlace } from "./commands.ts";
import { RefusedError } from "./errors.ts";
import {
  newThreadChoices,
  newThreadText,
  readSelection,
  writeSelection,
  type NewThreadSelection,
} from "./newThread.ts";
import {
  hasContent,
  Outbox,
  stagedKey,
  unconfirmedKey,
  type AttachmentFiles,
  type PlaceWork,
} from "./outbox.ts";
import { newThreadPlace, readPlace, type PlaceChoice } from "./newPlace.ts";
import { ProjectActions } from "./projectActions.ts";
import { ProjectNotes } from "./projectNotes.ts";
import { MessageSearch } from "./search.ts";
import { Tasks } from "./tasks.ts";
import {
  apply,
  compareTurns,
  failedThreads,
  follows,
  isUnderWay,
  mergeTurns,
  ordered,
  reached,
  runningStarts,
  type RunStart,
  turnKey,
  turnsByThread,
  type ThreadTurns,
  withoutOffer,
  type View,
} from "./view.ts";

export { refusalOf, RefusedError } from "./errors.ts";

export interface MachineState extends View {
  snapshotVersion: number;
  liveGeneration: number;
  cacheFailed: boolean;
  draftFailed: boolean;
  registration: Registration;
  transport: "offline" | "connecting" | "online" | "revoked" | "unsupported";
  sync: "cached" | "syncing" | "live";
  drafts: ReadonlyMap<string, string>;
  unsavedDrafts: ReadonlySet<string>;
  newThread: "idle" | "sending";
  /** When each thread's running turn started, by this device's clock if it saw that live. */
  runStarts: ReadonlyMap<string, RunStart>;
  /** From what the host said last. Saved offline turns can predate a later success. */
  failedThreads: ReadonlySet<string>;
}

type Connection = Pick<Auth, "request" | "renew" | "socket">;
type Listener = () => void;
const noTurns: ThreadTurns = { ids: [], byId: new Map() };
type Timer = ReturnType<typeof setTimeout>;

/** Requests whose timeout says nothing about the connection. */
const slow: ReadonlySet<Request["type"]> = new Set([
  ...patient,
  "choices",
  "read_image",
  "read_diff",
  "commands",
  "begin_upload",
  "append_upload",
  "cancel_upload",
  "search",
  "delete",
  "fork",
]);

/** Lever makes the copy's thread in its own time, and the same key makes asking again safe. */
const startsInCopy = (request: Request) =>
  request.type === "send" && request.target.type === "new" && request.target.place?.type === "copy";

export class Client {
  private machines = new Map<string, MachineClient>();

  constructor(
    private readonly cache: Cache,
    private readonly auth: Pick<Auth, "pair" | "forget"> & Connection,
    private readonly files: AttachmentFiles,
  ) {
    this.keepFiles();
  }

  /** Also at start, in case the app ended between forgetting a machine and deleting its files. */
  private keepFiles() {
    this.files.keepMachines(this.list().map(({ id }) => id));
  }

  list() {
    return this.cache.list();
  }

  async forget(id: string) {
    const restore = this.machines.get(id)?.pauseForRemoval();
    let credentialsRemoved = false;
    try {
      await this.auth.forget(id);
      credentialsRemoved = true;
      this.cache.forget(id);
    } catch (error) {
      restore?.(credentialsRemoved);
      throw error;
    }
    this.machines.get(id)?.discard();
    this.machines.delete(id);
    this.keepFiles();
  }

  async pair(input: Pairing, deviceName?: string) {
    const registration = await this.auth.pair(input, deviceName, this.list());
    this.cache.register(registration);
    this.machines.get(registration.id)?.replace(registration);
    return registration;
  }

  machine(id: string) {
    const current = this.machines.get(id);
    if (current) return current;
    const registration = this.list().find((item) => item.id === id);
    if (!registration) throw new Error("Pair this machine first.");
    const machine = new MachineClient(registration, this.cache, this.auth, this.files);
    this.machines.set(id, machine);
    return machine;
  }
}

export function backoff(attempt: number, random = Math.random()) {
  const cap = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
  return Math.floor(cap * (0.5 + random / 2));
}

export class MachineClient {
  readonly commands = new CommandCatalog({
    live: () => this.state.sync === "live" && this.state.registration.features.includes("commands"),
    request: (request) => this.request(request),
  });
  readonly search = new MessageSearch({
    live: () => this.state.sync === "live" && this.state.registration.features.includes("history"),
    request: (request, signal) => this.request(request, signal),
  });
  private readonly projects = {
    live: () => this.state.sync === "live" && this.state.registration.features.includes("projects"),
    cursor: () => this.state.cursor,
    request: (request: Request) => this.request(request),
  };
  /** Projects this app had to do with a copy of since it started, as its draft then tells too. */
  private readonly copied = new Set<string>();
  readonly actions = new ProjectActions({
    ...this.projects,
    mayHaveCopy: (project) => this.copied.has(project),
  });
  readonly notes = new ProjectNotes(this.projects);
  readonly tasks = new Tasks({
    live: () =>
      this.state.sync === "live" && this.state.registration.features.includes("delegation"),
    reached: (cursor) => reached(this.state.cursor, cursor),
    request: (request) => this.request(request),
  });
  private state: MachineState;
  private listeners = new Set<Listener>();
  private active = false;
  private removed = false;
  private offline: Turn[];
  /** The features this view was read with. A resumed stream doesn't fill in what others add. */
  private viewFeatures: readonly Feature[];
  private visible: MachineState;
  private indexed?: {
    readonly turns: readonly Turn[];
    readonly threads: ReadonlyMap<string, ThreadTurns>;
  };
  /** Threads whose newest turns were read since the last snapshot that replaced this view. */
  private caughtUp = new Set<string>();
  private bridged = new Map<string, { own: ThreadTurns; offline: Turn[]; turns: ThreadTurns }>();
  private checkpoint?: Timer;
  private pendingDrafts = new Set<string>();
  private sentDrafts = new Set<string>();
  private generation = 0;
  private attempt?: AbortController;
  private socket?: WebSocket;
  private retry?: Timer;
  private deadline?: Timer;
  private heartbeat?: Timer;
  private attempts = 0;
  private target?: Cursor;
  private awaitingSnapshot = false;
  private foreground = false;
  private refreshing = false;
  private revision = 0;
  private probeId = 0;
  private changed = new Map<string, string>();
  private summaries = new Map<string, { sequence: string; summary: Changes }>();
  /** The newest read of each page, for others to join. */
  private reads = new Map<string, Promise<string | undefined>>();
  /** What each harness runs, from the newest choices of this host's run. */
  private programs = new Map<string, { kind: string | undefined; at: bigint; asked: number }>();
  private asked = 0;
  /** Every read that is out. Each needs the summaries that came since it began. */
  private pages = new Set<Promise<string | undefined>>();
  readonly outbox: Outbox;

  constructor(
    registration: Registration,
    private readonly cache: Cache,
    private readonly auth: Connection,
    files: AttachmentFiles,
  ) {
    const { offline, features, ...view } = cache.load(registration.id);
    const drafts = cache.drafts(registration.id);
    this.offline = offline;
    this.viewFeatures = features;
    this.state = {
      registration,
      transport: "offline",
      sync: "cached",
      snapshotVersion: 0,
      liveGeneration: 0,
      cacheFailed: false,
      draftFailed: false,
      ...view,
      drafts,
      unsavedDrafts: new Set<string>(),
      newThread: "idle",
      runStarts: runningStarts(new Map(), view.snapshot),
      failedThreads: failedThreads(view.snapshot),
    };
    this.visible = this.display();
    this.outbox = new Outbox(this, registration.id, files, (sent, key) => this.settle(sent, key));
    // Before the outbox tidies up what an empty draft left.
    this.rememberCopy();
    this.outbox.adopt();
  }

  private display(): MachineState {
    if (this.state.sync === "live" || this.offline.length === 0) return this.state;
    const { snapshot } = this.state;
    return {
      ...this.state,
      snapshot: mergeTurns({ ...snapshot, turns: this.offline }, snapshot.turns),
    };
  }

  getState = () => this.visible;
  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Lets a transcript row follow its own turn instead of every machine state. A new snapshot holds
   * little more than each thread's latest turn, so the saved ones stay until the thread is read
   * again. Without them the reader would lose their place.
   */
  threadTurns(thread: string): ThreadTurns {
    const { snapshot, sync } = this.visible;
    const { turns } = snapshot;
    if (this.indexed?.turns !== turns)
      this.indexed = { turns, threads: turnsByThread(turns, this.indexed?.threads) };
    const own = this.indexed.threads.get(thread) ?? noTurns;
    if (sync !== "live" || this.caughtUp.has(thread)) return own;
    const { offline } = this;
    const known = this.bridged.get(thread);
    if (known?.own === own && known.offline === offline) return known.turns;
    const saved = offline.filter((turn) => turn.thread === thread);
    const merged = mergeTurns({ ...snapshot, turns: saved }, Array.from(own.byId.values()));
    const previous = known && new Map([[thread, known.turns]]);
    const result = turnsByThread(merged.turns, previous).get(thread) ?? noTurns;
    this.bridged.set(thread, { own, offline, turns: result });
    return result;
  }

  private update(change: Partial<MachineState>) {
    const { snapshot, failedThreads: failed } = this.state;
    this.state = { ...this.state, ...change };
    if (this.state.snapshot !== snapshot && !change.failedThreads) {
      const next = failedThreads(this.state.snapshot);
      const same = next.size === failed.size && Array.from(next).every((id) => failed.has(id));
      this.state.failedThreads = same ? failed : next;
    }
    this.visible = this.display();
    for (const listener of this.listeners) listener();
  }

  draft(key: string, text: string) {
    if (this.removed) return;
    const drafts = new Map(this.state.drafts);
    if (text) drafts.set(key, text);
    else drafts.delete(key);
    this.pendingDrafts.add(key);
    this.saveDrafts(drafts, this.state.newThread);
    if (key === newThreadPlace) this.rememberCopy();
    this.outbox.edited(key);
  }

  private saveDrafts(drafts: ReadonlyMap<string, string>, newThread: MachineState["newThread"]) {
    const saved = this.writeDrafts(drafts);
    this.update({
      drafts,
      draftFailed: !saved,
      unsavedDrafts: new Set(this.pendingDrafts),
      newThread,
    });
  }

  chooseNewThread(change: Partial<NewThreadSelection>) {
    const next = { ...readSelection(this.state.drafts), ...change };
    this.draft(newThreadChoices, writeSelection(next));
    // What was refused was refused with the settings before.
    this.outbox.edited(newThreadText);
  }

  /** Where the next new thread works. It counts for this project only. */
  chooseNewPlace(project: string, choice: PlaceChoice) {
    if (!this.removed && this.state.newThread !== "sending")
      this.outbox.choosePlace(project, choice);
  }

  async sendNewThread(
    target: Extract<Target, { type: "new" }>,
    work?: PlaceWork,
  ): Promise<string | null> {
    const { drafts, newThread } = this.state;
    if (this.removed || newThread === "sending" || !hasContent(drafts, newThreadText)) return null;
    // Such as while files are being added.
    if (!this.outbox.takesMore(newThreadText)) return null;
    this.update({ newThread: "sending" });
    const result = await this.outbox.deliver(newThreadText, target, work);
    if (typeof result === "object") return result.thread;
    if (!this.removed) this.update({ newThread: "idle" });
    return null;
  }

  /** Forgets what went out in one write, but not a text or choices that were changed since. */
  private settle(sent: ReadonlyMap<string, string>, key: string) {
    const drafts = new Map(this.state.drafts);
    const same = (name: string) => drafts.get(name) === sent.get(name);
    const isNew = key === newThreadText;
    const keys = [stagedKey(key)];
    if (same(key)) keys.push(key, ...(isNew ? [newThreadChoices, newThreadPlace] : []));
    // A copy takes one thread, whatever has been typed since.
    else if (isNew && readPlace(sent)?.doubts) keys.push(newThreadPlace);
    // Set since, and answered now.
    const mark = unconfirmedKey(key);
    for (const name of [mark, ...keys]) {
      if (!drafts.has(name) || (name !== mark && !same(name))) continue;
      drafts.delete(name);
      this.pendingDrafts.add(name);
      this.sentDrafts.add(name);
    }
    this.saveDrafts(drafts, isNew ? "idle" : this.state.newThread);
  }

  draftUnsaved(key: string) {
    return this.pendingDrafts.has(key);
  }

  private writeDrafts(drafts: ReadonlyMap<string, string>) {
    if (this.sentDrafts.size) {
      try {
        this.cache.clearDrafts(this.state.registration.id, [...this.sentDrafts]);
        for (const key of this.sentDrafts) if (!drafts.has(key)) this.pendingDrafts.delete(key);
        this.sentDrafts.clear();
      } catch {
        // Retried as one on the next write, before any newer text under the same keys.
      }
    }
    for (const key of this.pendingDrafts) {
      if (this.sentDrafts.has(key)) continue;
      try {
        this.cache.draft(this.state.registration.id, key, drafts.get(key) ?? "");
      } catch {
        continue;
      }
      this.pendingDrafts.delete(key);
    }
    return this.pendingDrafts.size === 0;
  }

  replace(registration: Registration) {
    const restart = this.active;
    this.stop();
    this.update({ registration, transport: "offline" });
    if (restart) this.start();
  }

  private featuresChanged() {
    const { features } = this.state.registration;
    const { viewFeatures } = this;
    return (
      features.length !== viewFeatures.length ||
      features.some((feature) => !viewFeatures.includes(feature))
    );
  }

  private terminal() {
    return this.state.transport === "revoked" || this.state.transport === "unsupported";
  }

  start() {
    if (this.active || this.removed) return;
    this.active = true;
    if (this.terminal()) return;
    this.attempts = 0;
    void this.connect();
  }

  retryAuthentication() {
    if (this.active && this.terminal()) void this.connect();
  }

  reconnect() {
    const { transport } = this.state;
    if (!this.active || (transport !== "offline" && transport !== "connecting")) return;
    // An attempt already under way keeps going, but if it fails the next one follows soon.
    this.attempts = 0;
    if (transport === "offline") void this.connect();
  }

  discard() {
    this.outbox.discard();
    this.removed = true;
    this.stop();
    this.search.ask("", null);
    this.dropProjects();
    this.tasks.clear();
    this.pendingDrafts.clear();
    this.sentDrafts.clear();
    this.update({
      newThread: "idle",
      drafts: new Map(),
      unsavedDrafts: new Set(),
      draftFailed: false,
      cacheFailed: false,
    });
  }

  pauseForRemoval() {
    const restart = this.active;
    this.stop();
    const generation = this.generation;
    return (credentialsRemoved: boolean) => {
      if (generation !== this.generation) return;
      if (credentialsRemoved) {
        this.search.drop();
        this.dropProjects();
        this.tasks.clear();
        this.update({ transport: "revoked", sync: "cached" });
      }
      if (restart) this.start();
    };
  }

  private dropProjects() {
    this.actions.drop();
    this.notes.drop();
  }

  private followProjects() {
    const { projects } = this.state.snapshot;
    const open = new Set(projects.flatMap(({ id, details }) => (details?.archived ? [] : [id])));
    this.actions.projectsChanged(open);
    this.notes.projectsChanged(open);
  }

  private invalidateReads() {
    this.revision++;
    this.reads.clear();
    this.pages.clear();
    this.summaries.clear();
  }

  private disconnect() {
    this.flush();
    this.foreground = false;
    this.generation++;
    this.attempt?.abort();
    this.invalidateReads();
    this.commands.forget();
    this.search.disconnected();
    this.target = undefined;
    clearTimeout(this.retry);
    clearTimeout(this.deadline);
    clearTimeout(this.heartbeat);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }

  stop() {
    this.active = false;
    this.disconnect();
    if (!this.terminal()) this.update({ transport: "offline", sync: "cached" });
  }

  private fail(generation: number, error?: unknown) {
    if (generation !== this.generation || !this.active) return;
    this.disconnect();
    if (error instanceof UnsupportedVersion) {
      this.update({ transport: "unsupported", sync: "cached" });
      return;
    }
    if (error instanceof RevokedError) {
      this.search.drop();
      this.dropProjects();
      this.tasks.clear();
      this.update({ transport: "revoked", sync: "cached" });
      return;
    }
    this.retry = setTimeout(() => void this.connect(), backoff(this.attempts++));
    this.update({ transport: "offline", sync: "cached" });
  }

  private timeout() {
    clearTimeout(this.deadline);
    const generation = this.generation;
    this.deadline = setTimeout(() => this.fail(generation), 15_000);
  }

  private async connect() {
    this.disconnect();
    const generation = this.generation;
    const attempt = new AbortController();
    this.attempt = attempt;
    this.update({ transport: "connecting", sync: "cached" });
    this.timeout();
    try {
      const registration = await this.auth.renew(this.state.registration, attempt.signal);
      if (generation !== this.generation) return;
      this.cache.register(registration);
      this.update({ registration });
      if (this.featuresChanged()) this.update({ cursor: null });
      const socket = await this.auth.socket(registration);
      socket.onerror = socket.onclose = () => this.fail(generation);
      if (generation !== this.generation) {
        socket.close();
        return;
      }
      this.socket = socket;
      socket.onopen = () => {
        if (generation !== this.generation) return;
        this.update({ transport: "online", sync: "syncing" });
        if (!this.state.cursor) return this.resync();
        this.awaitingSnapshot = false;
        try {
          socket.send(JSON.stringify({ after: this.state.cursor }));
          this.probe(generation);
        } catch {
          this.fail(generation);
        }
      };
      socket.onmessage = (message) => {
        if (generation !== this.generation) return;
        try {
          this.receive(Frame.parse(JSON.parse(message.data)));
        } catch {
          this.fail(generation);
        }
      };
    } catch (error) {
      this.fail(generation, error);
    }
  }

  resume() {
    if (!this.active || this.terminal()) return;
    // The socket may have died in the background with this refresh still unanswered.
    if (this.foreground && this.refreshing) return void this.connect();
    if (this.foreground) return;
    if (this.state.transport === "online") this.resync(this.state.sync === "live");
    else void this.connect();
  }

  /**
   * Connects anew at once. From then on nothing the host sent before arrives any more, so once live
   * again, this shows at least everything the host did before this call.
   */
  reopen() {
    if (this.active && !this.terminal()) void this.connect();
  }

  /** Asks the host for a fresh snapshot now. Settles once live again or known to be unreachable. */
  refresh(): Promise<void> {
    if (!this.active || this.terminal()) return Promise.resolve();
    if (this.state.transport === "offline") void this.connect();
    else if (this.state.sync === "live") this.resync(true);
    // Also covers joining a resync that resume() began and the host has not answered.
    if (this.foreground) this.refreshing = true;
    return new Promise((resolve) => {
      const settle = () => {
        const { sync, transport } = this.state;
        if (sync !== "live" && (transport === "connecting" || transport === "online")) return;
        unsubscribe();
        resolve();
      };
      const unsubscribe = this.subscribe(settle);
      settle();
    });
  }

  private resync(foreground = false) {
    this.probeId++;
    this.foreground = foreground;
    this.refreshing = false;
    this.awaitingSnapshot = !foreground;
    this.target = undefined;
    this.invalidateReads();
    clearTimeout(this.heartbeat);
    this.timeout();
    this.update({ sync: "syncing" });
    try {
      this.socket?.send("{}");
    } catch {
      this.fail(this.generation);
    }
  }

  private probe(generation: number) {
    this.timeout();
    const probeId = ++this.probeId;
    void this.auth
      .request(this.state.registration, { type: "projects" })
      .then((reply) => {
        if (generation !== this.generation || probeId !== this.probeId) return;
        if (reply.type !== "projects") return this.fail(generation);
        if (this.state.cursor?.epoch !== reply.cursor.epoch) return this.resync();
        this.target = reply.cursor;
        if (reached(this.state.cursor, reply.cursor)) this.live();
      })
      .catch((error) => {
        if (probeId === this.probeId) this.fail(generation, error);
      });
  }

  /** Also runs on every heartbeat, which changes nothing about what is known. */
  private live(anew = this.state.sync !== "live") {
    this.flush();
    clearTimeout(this.deadline);
    clearTimeout(this.heartbeat);
    this.attempts = 0;
    this.target = undefined;
    const generation = this.generation;
    this.heartbeat = setTimeout(() => this.probe(generation), 30_000);
    this.update({ sync: "live", liveGeneration: generation });
    if (anew) {
      this.commands.startOver();
      this.actions.startOver();
      this.notes.startOver();
      this.tasks.startOver();
    }
    this.search.connected();
  }

  flush() {
    if (this.removed) return;
    if (this.state.draftFailed) {
      const beforePending = this.pendingDrafts.size;
      const allSaved = this.writeDrafts(this.state.drafts);
      if (allSaved || this.pendingDrafts.size !== beforePending) {
        this.update({
          draftFailed: !allSaved,
          unsavedDrafts: new Set(this.pendingDrafts),
        });
      }
    }
    if (this.checkpoint === undefined && !this.state.cacheFailed) return;
    const { cursor, snapshot } = this.state;
    if (cursor) this.save(snapshot, cursor);
  }

  private save(snapshot: Snapshot, cursor: Cursor, snapshotVersion = this.state.snapshotVersion) {
    clearTimeout(this.checkpoint);
    this.checkpoint = undefined;
    let cacheFailed = false;
    try {
      this.cache.save(
        this.state.registration.id,
        cursor,
        snapshot,
        this.offline,
        this.viewFeatures,
      );
    } catch {
      cacheFailed = true;
    }
    this.update({
      snapshot,
      cursor,
      snapshotVersion,
      cacheFailed,
      runStarts: runningStarts(this.state.runStarts, snapshot),
    });
  }

  private withRunStart({ thread, turn, state }: Turn) {
    const { sync, snapshot, runStarts } = this.state;
    if (sync !== "live" || state !== "running") return runStarts;
    const known = snapshot.turns.some(
      (row) => row.thread === thread && BigInt(row.turn) >= BigInt(turn),
    );
    return known ? runStarts : new Map(runStarts).set(thread, { turn, at: Date.now() });
  }

  private receive(frame: Frame) {
    const { cursor } = frame;
    if (frame.type === "resync") {
      if (this.state.cursor?.epoch === cursor.epoch && !reached(cursor, this.state.cursor))
        return this.resync();
      this.invalidateReads();
      if (this.state.cursor?.epoch !== cursor.epoch) this.programs.clear();
      this.probeId++;
      this.changed.clear();
      this.awaitingSnapshot = false;
      let snapshot = ordered(frame.snapshot);
      const ids = new Set(snapshot.threads.map((thread) => thread.id));
      const unchanged =
        this.foreground &&
        this.state.cursor?.epoch === cursor.epoch &&
        this.state.cursor.sequence === cursor.sequence;
      this.foreground = false;
      if (unchanged) {
        const history = this.state.snapshot.turns.filter(
          (turn) => !isUnderWay(turn) && ids.has(turn.thread),
        );
        snapshot = mergeTurns({ ...snapshot, turns: history }, snapshot.turns);
      }
      const current = new Set(snapshot.turns.map(turnKey));
      const previous = this.featuresChanged()
        ? { turns: [] }
        : mergeTurns({ ...snapshot, turns: this.offline }, this.state.snapshot.turns);
      this.viewFeatures = this.state.registration.features;
      this.offline = previous.turns
        .filter((turn) => !isUnderWay(turn) && ids.has(turn.thread) && !current.has(turnKey(turn)))
        .map(withoutOffer);
      if (!unchanged) {
        this.caughtUp.clear();
        this.bridged.clear();
      }
      this.save(snapshot, cursor, this.state.snapshotVersion + (unchanged ? 0 : 1));
      this.followProjects();
      this.live(true);
      this.outbox.followThreads();
      return;
    }
    if (this.awaitingSnapshot) return;
    if (!follows(this.state.cursor, cursor)) return this.resync();
    const { event } = frame;
    const snapshot = apply(this.state.snapshot, event);
    if (!snapshot) return this.resync();
    if (event.type === "turn" || event.type === "answer_delta" || event.type === "turn_changes") {
      const { thread, turn } = event.type === "turn" ? event.turn : event;
      const key = turnKey({ thread, turn });
      if (
        event.type === "turn_changes" &&
        !snapshot.turns.some((row) => row.thread === thread && row.turn === turn)
      ) {
        this.offline = this.offline.map((row) =>
          row.thread === thread && row.turn === turn ? { ...row, changes: event.summary } : row,
        );
        if (this.pages.size)
          this.summaries.set(key, {
            sequence: cursor.sequence,
            summary: event.summary,
          });
      } else {
        this.summaries.delete(key);
        this.changed.set(key, cursor.sequence);
      }
    }
    if (event.type === "threads" && event.removed.length) {
      this.invalidateReads();
      this.offline = this.offline.filter((turn) => !event.removed.includes(turn.thread));
      for (const thread of event.removed) this.bridged.delete(thread);
    }
    const { threads } = this.state.snapshot;
    if (event.type !== "projects" && event.type !== "threads") {
      this.checkpoint ??= setTimeout(() => this.flush(), 350);
      this.update({
        snapshot,
        cursor,
        // More answer text can't make a turn fail, and looking through every turn costs time.
        ...(event.type === "answer_delta" && { failedThreads: this.state.failedThreads }),
        ...(event.type === "turn" && {
          runStarts: runningStarts(this.withRunStart(event.turn), snapshot),
        }),
      });
    } else this.save(snapshot, cursor);
    if (event.type === "threads") this.followCommands(threads, event);
    if (event.type === "threads") this.followCopies(threads, event.threads);
    if (event.type === "projects") this.followProjects();
    if (event.type === "project_run") this.actions.receive(event.run, cursor);
    if (event.type === "notes_changed") this.notes.changed(event.project);
    if (event.type === "commands_changed") this.commands.changed(event.thread);
    if (event.type === "task") this.tasks.changed(event.thread, event.task, cursor.sequence);
    if (event.type === "threads") for (const id of event.removed) this.tasks.forget(id);
    this.tasks.caughtUp();
    if (event.type === "threads") this.outbox.followThreads();
    if (this.target && reached(cursor, this.target)) this.live();
  }

  /** A new thread can have come with a copy, from here or from anywhere else. */
  private followCopies(before: readonly Thread[], threads: readonly Thread[]) {
    const known = new Map(before.map(({ id, project }) => [id, project]));
    for (const { id, project } of threads)
      if (project !== null && known.get(id) !== project) this.actions.copiesChanged(project);
  }

  /** A thread's commands come from its harness and its project's folder. */
  private followCommands(
    before: readonly Thread[],
    event: { threads: Thread[]; removed: string[] },
  ) {
    for (const thread of event.removed) this.commands.forget(thread);
    for (const { id, instance, project } of event.threads) {
      const old = before.find((thread) => thread.id === id);
      if (!old || (old.instance === instance && old.project === project)) continue;
      this.commands.forget(id);
      this.commands.askAgain(id);
    }
  }

  /**
   * Lever can finish a copy after a refusal, a cancel or a lost answer, and lists none that it still
   * makes. So once this app had to do with one, a list without any proves nothing.
   */
  private rememberCopy(project = this.copyInDraft()) {
    if (project === null) return;
    this.copied.add(project);
    this.actions.copyAsked(project);
  }

  private copyInDraft(): string | null {
    const place = readPlace(this.state.drafts);
    if (!place) return null;
    return place.choice.type === "copy" || place.copying || place.doubts ? place.project : null;
  }

  /** The project whose copies this request can change. */
  private copiedBy(request: Request): string | null {
    if (request.type === "prepare_copy" || request.type === "cancel_copy") return request.project;
    if (!startsInCopy(request) || request.type !== "send" || request.target.type !== "new")
      return null;
    return request.target.project;
  }

  async request(request: Request, signal?: AbortSignal): Promise<Reply> {
    const { sync, registration } = this.state;
    if (sync !== "live") throw new Error("Wait for this machine to reconnect.");
    if (!registration.scopes.includes(requiredScope(request))) throw new AuthError(403);
    if (requiredFeatures(request).some((feature) => !registration.features.includes(feature)))
      throw new RefusedError("Update CrowbarOS on this machine to use this.");
    const generation = this.generation;
    const revision = this.revision;
    const staleHistory = () => request.type === "turns" && revision !== this.revision;
    const copied = this.copiedBy(request);
    if (copied !== null) this.rememberCopy(copied);
    const asked = ++this.asked;
    try {
      const reply = await this.auth.request(registration, request, signal);
      if (staleHistory()) throw new Error("History changed. Try again.");
      if (generation !== this.generation)
        throw new Error("The connection changed. Check the thread before trying again.");
      if (reply.type === "error") throw new RefusedError(reply.message);
      if ("cursor" in reply && reply.cursor.epoch !== this.state.cursor?.epoch) {
        this.resync();
        throw new Error("The machine restarted. Try again once connected.");
      }
      if (reply.type === "choices") {
        const at = BigInt(reply.cursor.sequence);
        for (const { id, mark } of reply.instances) {
          // Requests and replies can overtake each other, and an ID can get another program.
          const known = this.programs.get(id);
          if (!known || at > known.at || (at === known.at && asked > known.asked))
            this.programs.set(id, { kind: mark?.kind, at, asked });
        }
      }
      // While it is being made, the next request tells.
      if (copied !== null && reply.type !== "preparing") this.actions.copiesChanged(copied);
      return reply;
    } catch (error) {
      if (copied !== null) this.actions.copiesChanged(copied);
      const harmless =
        signal?.aborted || slow.has(request.type) || startsInCopy(request) || staleHistory();
      if (
        error instanceof AuthError &&
        (error.status === 401 || (!harmless && [0, 503].includes(error.status)))
      )
        this.fail(generation, error);
      throw error;
    }
  }

  /** Such as `codex`. Undefined where the host has not said it, as for a harness that is off. */
  programOf({ thread, instance }: CommandPlace): string | undefined {
    const known = this.state.snapshot.threads.find(({ id }) => id === thread);
    const harness = known ? known.instance : instance;
    // The host can take a second to name the program of a harness that was just added.
    return known?.details?.mark?.kind ?? (harness ? this.programs.get(harness)?.kind : undefined);
  }

  /** Joins a read of the same page that is under way, unless `anew` asks for what is true from now. */
  history(thread: string, before?: string, anew = false): Promise<string | undefined> {
    const key = JSON.stringify([thread, before]);
    const active = this.reads.get(key);
    if (active && !anew) return active;
    const read = this.page(thread, before).finally(() => {
      if (this.reads.get(key) === read) this.reads.delete(key);
      this.pages.delete(read);
      if (!this.pages.size) this.summaries.clear();
    });
    this.reads.set(key, read);
    this.pages.add(read);
    return read;
  }

  private async page(thread: string, before?: string) {
    const revision = this.revision;
    const start = this.state.cursor;
    const reply = await this.request({
      type: "turns",
      thread,
      before: before ?? null,
    });
    if (reply.type !== "turns" || !start || !reached(reply.cursor, start))
      throw new Error("History is out of date.");
    if (!reached(this.state.cursor, reply.cursor) && this.revision === revision) {
      await this.waitFor(reply.cursor, revision);
    }
    const { cursor, snapshot } = this.state;
    if (revision !== this.revision || !cursor || this.state.sync !== "live")
      throw new Error("History changed. Try again.");
    const fresh = reply.turns.filter((turn) => {
      const last = this.changed.get(turnKey(turn));
      return turn.thread === thread && (!last || BigInt(last) <= BigInt(reply.cursor.sequence));
    });
    const merged = fresh.map((turn) => {
      const key = turnKey(turn);
      const update = this.summaries.get(key);
      if (update && BigInt(update.sequence) > BigInt(reply.cursor.sequence)) {
        this.changed.set(key, update.sequence);
        return { ...turn, changes: update.summary };
      }
      this.changed.set(key, reply.cursor.sequence);
      return turn;
    });
    const boundary = reply.turns
      .filter((turn) => turn.thread === thread)
      .sort(compareTurns)[0]?.turn;
    let kept: Turn[] = [];
    if (!before) {
      if (reply.more && boundary) kept = this.savedUpTo(thread, boundary);
      // What does not lead up to this page is gone or cut off, and must not come back later.
      this.offline = this.offline.filter((turn) => turn.thread !== thread);
      this.caughtUp.add(thread);
      this.bridged.delete(thread);
    }
    this.save(mergeTurns({ ...snapshot, turns: [...kept, ...snapshot.turns] }, merged), cursor);
    if (!reply.more) return undefined;
    if (!boundary || (before && BigInt(boundary) >= BigInt(before)))
      throw new Error("Invalid history page.");
    const oldest = kept.at(-1)?.turn ?? boundary;
    return kept.length && oldest === "1" ? undefined : oldest;
  }

  /** The saved turns that lead up to `boundary` without a gap, newest first. */
  private savedUpTo(thread: string, boundary: string) {
    const saved = new Map(
      this.offline.flatMap((turn) => (turn.thread === thread ? [[turn.turn, turn]] : [])),
    );
    const turns: Turn[] = [];
    for (let at = BigInt(boundary) - 1n; ; at--) {
      const turn = saved.get(String(at));
      if (!turn) return turns;
      turns.push(turn);
    }
  }

  private waitFor(cursor: Cursor, revision: number) {
    return new Promise<void>((resolve, reject) => {
      const unsubscribe = this.subscribe(() => {
        if (revision !== this.revision || reached(this.state.cursor, cursor)) {
          clearTimeout(timer);
          unsubscribe();
          resolve();
        }
      });
      const timer = setTimeout(() => {
        unsubscribe();
        if (revision === this.revision) this.resync();
        reject(new Error("History took too long to arrive."));
      }, 15_000);
    });
  }
}
