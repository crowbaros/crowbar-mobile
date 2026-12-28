import {
  Frame,
  requiredScope,
  type Cursor,
  type Reply,
  type Request,
  type Snapshot,
} from "@crowbar/contracts";
import {
  AuthError,
  RevokedError,
  type Auth,
  type Pairing,
  type Registration,
} from "./auth.ts";
import type { Cache } from "./cache.ts";
import {
  apply,
  follows,
  mergeTurns,
  ordered,
  reached,
  type View,
} from "./view.ts";

export interface MachineState extends View {
  registration: Registration;
  transport: "offline" | "connecting" | "online" | "revoked";
  sync: "cached" | "syncing" | "live";
  drafts: ReadonlyMap<string, string>;
}

type Connection = Pick<Auth, "request" | "renew" | "socket">;
type Listener = () => void;
type Timer = ReturnType<typeof setTimeout>;

export class Client {
  private machines = new Map<string, MachineClient>();

  constructor(
    private readonly cache: Cache,
    private readonly auth: Pick<Auth, "pair"> & Connection,
  ) {}

  list() {
    return this.cache.list();
  }

  async pair(input: Pairing) {
    const registration = await this.auth.pair(input);
    this.cache.register(registration);
    this.machines.get(registration.id)?.replace(registration);
    return registration;
  }

  machine(id: string) {
    const current = this.machines.get(id);
    if (current) return current;
    const registration = this.list().find((item) => item.id === id);
    if (!registration) throw new Error("Pair this machine first.");
    const machine = new MachineClient(registration, this.cache, this.auth);
    this.machines.set(id, machine);
    return machine;
  }
}

export function backoff(attempt: number, random = Math.random()) {
  const cap = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
  return Math.floor(cap * (0.5 + random / 2));
}

export class MachineClient {
  private state: MachineState;
  private listeners = new Set<Listener>();
  private active = false;
  private generation = 0;
  private socket?: WebSocket;
  private retry?: Timer;
  private deadline?: Timer;
  private heartbeat?: Timer;
  private attempts = 0;
  private target?: Cursor;
  private awaitingSnapshot = false;
  private revision = 0;
  private probeId = 0;
  private changed = new Map<string, string>();
  private reads = new Map<string, Promise<boolean>>();

  constructor(
    registration: Registration,
    private readonly cache: Cache,
    private readonly auth: Connection,
  ) {
    this.state = {
      registration,
      transport: "offline",
      sync: "cached",
      ...cache.load(registration.id),
      drafts: cache.drafts(registration.id),
    };
  }

  getState = () => this.state;
  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(change: Partial<MachineState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  draft(key: string, text: string) {
    const drafts = new Map(this.state.drafts);
    this.cache.draft(this.state.registration.id, key, text);
    if (text) drafts.set(key, text);
    else drafts.delete(key);
    this.update({ drafts });
  }

  replace(registration: Registration) {
    const restart = this.active;
    this.stop();
    this.update({ registration, transport: "offline" });
    if (restart) this.start();
  }

  start() {
    if (this.active || this.state.transport === "revoked") return;
    this.active = true;
    this.attempts = 0;
    void this.connect();
  }

  private disconnect() {
    this.generation++;
    this.revision++;
    this.reads.clear();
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
    if (this.state.transport !== "revoked")
      this.update({ transport: "offline", sync: "cached" });
  }

  private fail(generation: number, error?: unknown) {
    if (generation !== this.generation || !this.active) return;
    this.disconnect();
    if (error instanceof RevokedError) {
      this.update({ transport: "revoked", sync: "cached" });
      return;
    }
    this.retry = setTimeout(
      () => void this.connect(),
      backoff(this.attempts++),
    );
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
    this.update({ transport: "connecting", sync: "cached" });
    this.timeout();
    try {
      const registration = await this.auth.renew(this.state.registration);
      if (generation !== this.generation) return;
      this.cache.register(registration);
      this.update({ registration });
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
    if (!this.active || this.state.transport === "revoked") return;
    if (this.state.transport === "online") this.resync();
    else void this.connect();
  }

  private resync() {
    this.probeId++;
    this.awaitingSnapshot = true;
    this.target = undefined;
    this.revision++;
    this.reads.clear();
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
        if (this.state.cursor?.epoch !== reply.cursor.epoch)
          return this.resync();
        this.target = reply.cursor;
        if (reached(this.state.cursor, reply.cursor)) this.live();
        else this.update({ sync: "syncing" });
      })
      .catch((error) => {
        if (probeId === this.probeId) this.fail(generation, error);
      });
  }

  private live() {
    clearTimeout(this.deadline);
    clearTimeout(this.heartbeat);
    this.attempts = 0;
    this.target = undefined;
    const generation = this.generation;
    this.heartbeat = setTimeout(() => this.probe(generation), 30_000);
    this.update({ sync: "live" });
  }

  private save(snapshot: Snapshot, cursor: Cursor) {
    this.cache.save(this.state.registration.id, cursor, snapshot);
    this.update({ snapshot, cursor });
  }

  private receive(frame: Frame) {
    const { cursor } = frame;
    if (frame.type === "resync") {
      if (
        this.state.cursor?.epoch === cursor.epoch &&
        !reached(cursor, this.state.cursor)
      )
        return this.resync();
      this.revision++;
      this.probeId++;
      this.changed.clear();
      this.reads.clear();
      this.awaitingSnapshot = false;
      this.save(ordered(frame.snapshot), cursor);
      this.live();
      return;
    }
    if (this.awaitingSnapshot) return;
    if (!follows(this.state.cursor, cursor)) return this.resync();
    const { event } = frame;
    const snapshot = apply(this.state.snapshot, event);
    if (!snapshot) return this.resync();
    if (
      event.type === "turn" ||
      event.type === "answer_delta" ||
      event.type === "turn_changes"
    ) {
      const { thread, turn } = event.type === "turn" ? event.turn : event;
      this.changed.set(JSON.stringify([thread, turn]), cursor.sequence);
    }
    if (event.type === "threads" && event.removed.length) {
      this.revision++;
      this.reads.clear();
    }
    this.save(snapshot, cursor);
    if (this.target && reached(cursor, this.target)) this.live();
  }

  async request(request: Request): Promise<Reply> {
    const { sync, registration } = this.state;
    if (sync !== "live") throw new Error("Wait for this machine to reconnect.");
    if (!registration.scopes.includes(requiredScope(request)))
      throw new AuthError(403);
    const generation = this.generation;
    try {
      const reply = await this.auth.request(registration, request);
      if (generation !== this.generation)
        throw new Error(
          "The connection changed. Check the thread before trying again.",
        );
      if (reply.type === "error") throw new Error(reply.message);
      if (
        "cursor" in reply &&
        reply.cursor.epoch !== this.state.cursor?.epoch
      ) {
        this.resync();
        throw new Error("The machine restarted. Try again once connected.");
      }
      return reply;
    } catch (error) {
      if (error instanceof AuthError && [0, 401, 503].includes(error.status))
        this.fail(generation, error);
      throw error;
    }
  }

  history(thread: string, before?: string): Promise<boolean> {
    const key = JSON.stringify([thread, before]);
    const active = this.reads.get(key);
    if (active) return active;
    const read = this.page(thread, before).finally(() => {
      if (this.reads.get(key) === read) this.reads.delete(key);
    });
    this.reads.set(key, read);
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
    if (
      !reached(this.state.cursor, reply.cursor) &&
      this.revision === revision
    ) {
      await this.waitFor(reply.cursor, revision);
    }
    const { cursor, snapshot } = this.state;
    if (revision !== this.revision || !cursor || this.state.sync !== "live")
      throw new Error("History changed. Try again.");
    const fresh = reply.turns.filter((turn) => {
      const last = this.changed.get(JSON.stringify([thread, turn.turn]));
      return (
        turn.thread === thread &&
        (!last || BigInt(last) <= BigInt(reply.cursor.sequence))
      );
    });
    for (const turn of fresh)
      this.changed.set(
        JSON.stringify([thread, turn.turn]),
        reply.cursor.sequence,
      );
    this.save(mergeTurns(snapshot, fresh), cursor);
    return reply.more;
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
