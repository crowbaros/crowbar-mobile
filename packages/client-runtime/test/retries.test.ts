import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import {
  Thread,
  type Event,
  type Reply,
  type Request,
  type Retry,
  type Turn,
} from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  Retries,
  RevokedError,
  type Registration,
} from "../src/index.ts";
import { sampleFiles } from "./files.ts";

const listed = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["history", "details"],
};
const stillChecking = "Lever is still checking which files this turn changed.";
const gone = "The thread's newest message cannot be sent again.";

interface Pending {
  readonly request: Request;
  /** Set once the host has worked on it. Its answer is still on the way then. */
  reply?: Reply;
  readonly resolve: (reply: Reply) => void;
  readonly reject: (error: Error) => void;
}

/** Lever as its contract describes it. It answers and sends events only when the test says so. */
class Host {
  turns: Turn[] = [];
  others = ["x", "y", "z", "u", "v"];
  epoch = 1;
  sequence = 0;
  pending: Pending[] = [];
  /** Lever hasn't compared the files of the newest turn yet, and asks before it repeats that turn. */
  checking = false;
  full = false;
  archived = false;
  /** How often each turn was sent again. */
  repeated = new Map<string, number>();
  /** A host that has restarted knows an idle thread's turns only once they were read. */
  private known = true;
  private log: object[] = [];
  private wire: object[] = [];
  private socket?: {
    onopen?(): void;
    onclose?(): void;
    onmessage?(message: { data: string }): void;
  };

  constructor() {
    this.begin();
    this.fail(null);
  }

  cursor() {
    return { epoch: String(this.epoch).padStart(32, "0"), sequence: String(this.sequence) };
  }

  private publish(event: Event) {
    this.sequence++;
    const frame = structuredClone({ type: "event", cursor: this.cursor(), event });
    this.log.push(frame);
    this.wire.push(frame);
  }

  private show(turn: Turn, change: Partial<Turn>) {
    Object.assign(turn, change);
    this.publish({ type: "turn", turn });
  }

  get newest() {
    return this.turns.at(-1)!;
  }

  offered(turn = this.newest) {
    return turn.details?.retry;
  }

  /** The thread goes on, by a message from anywhere. */
  begin() {
    if (this.turns.length) this.endOffer();
    const turn: Turn = {
      thread: "t",
      turn: String(this.turns.length + 1),
      state: "running",
      message: "Go on",
      answer: "",
      error: null,
      cut: [],
      images: [],
      changes: null,
      queued: [],
      rows: [],
      details: { started: null, ended: null, failure: null, retry: null },
    };
    this.turns.push(turn);
    this.publish({ type: "turn", turn });
  }

  private offer(retry: Retry | null) {
    this.show(this.newest, { details: { ...this.newest.details!, retry } });
  }

  endOffer() {
    this.checking = false;
    if (this.offered()) this.offer(null);
  }

  fail(warning: string | null, checking = false) {
    if (this.newest.state !== "running") return;
    this.checking = checking;
    this.newest.state = "failed";
    this.offer({ warning, leaves_out: null, choose_model: true });
  }

  /** Lever has compared the files, and now knows whether to warn. */
  compared(warning: string | null) {
    if (!this.checking) return;
    this.checking = false;
    this.offer({ ...this.offered()!, warning });
  }

  repeat() {
    const { turn } = this.newest;
    this.repeated.set(turn, (this.repeated.get(turn) ?? 0) + 1);
    this.begin();
  }

  deleteOther() {
    const removed = this.others.splice(0, 1);
    if (removed.length) this.publish({ type: "threads", threads: [], removed });
  }

  private listed(id: string) {
    return { ...listed, id, archived: id === "t" && this.archived };
  }

  archiveOrRestore() {
    this.archived = !this.archived;
    this.publish({ type: "threads", threads: [this.listed("t")], removed: [] });
  }

  restart() {
    this.close();
    this.epoch++;
    this.sequence = 0;
    this.log = [];
    this.known = this.newest.state === "running";
  }

  private snapshot() {
    return {
      projects: [],
      threads: ["t", ...this.others].map((id) => this.listed(id)),
      turns: structuredClone(this.known ? [this.newest] : []),
    };
  }

  private reply(request: Request): Reply {
    if (request.type === "turns") {
      this.known = true;
      const turns = this.turns.slice(-2);
      return { type: "turns", cursor: this.cursor(), turns, more: this.turns.length > 2 };
    }
    if (request.type !== "retry") throw new Error(`Unexpected ${request.type}`);
    const offer = this.offered();
    if (request.turn !== this.newest.turn || !offer) return { type: "error", message: gone };
    if (this.archived) return { type: "error", message: "Restore this thread before sending." };
    if (this.full) return { type: "error", message: "The disk is full." };
    const ask = offer.warning ?? (this.checking ? stillChecking : null);
    if (ask !== null && !request.repeat) return { type: "confirm_retry", ask };
    this.repeat();
    return { type: "sent", thread: "t" };
  }

  request = (request: Request) => {
    if (request.type === "projects")
      return Promise.resolve<Reply>({ type: "projects", cursor: this.cursor(), projects: [] });
    return new Promise<Reply>((resolve, reject) => {
      this.pending.push({ request, resolve, reject });
    });
  };

  process(item: Pending) {
    item.reply ??= structuredClone(this.reply(item.request));
  }

  answer(item: Pending) {
    this.process(item);
    this.settle(item, () => item.resolve(item.reply!));
  }

  lose(item: Pending, error: Error) {
    this.settle(item, () => item.reject(error));
  }

  private settle(item: Pending, act: () => void) {
    this.pending = this.pending.filter((other) => other !== item);
    act();
  }

  connect = async () => {
    this.wire = [];
    const socket: NonNullable<Host["socket"]> & { send(data: string): void; close(): void } = {
      send: (data) => {
        const { after } = JSON.parse(data) as { after?: ReturnType<Host["cursor"]> };
        this.wire =
          after?.epoch === this.cursor().epoch
            ? this.log.slice(Number(after.sequence))
            : [{ type: "resync", cursor: this.cursor(), snapshot: this.snapshot() }];
      },
      close() {},
    };
    this.socket = socket;
    return socket as unknown as WebSocket;
  };

  open() {
    this.socket?.onopen?.();
  }

  deliver() {
    const frame = this.wire.shift();
    if (frame) this.socket?.onmessage?.({ data: JSON.stringify(frame) });
    return frame !== undefined;
  }

  close() {
    this.socket?.onclose?.();
    this.socket = undefined;
    this.wire = [];
  }
}

async function desk(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  cache.register(registration);
  const host = new Host();
  /** Retries that left the client, with whether it was live and showed an offer at that moment. */
  const sent: { turn: string; offered: boolean }[] = [];
  const auth = {
    pair: async () => registration,
    forget: async () => {},
    renew: async (item) => item,
    socket: host.connect,
    request: (_registration, request) => {
      if (request.type === "retry")
        sent.push({ turn: request.turn, offered: Boolean(retries.offer(request)) });
      return host.request(request);
    },
  } satisfies ConstructorParameters<typeof Client>[1];
  const client = new Client(cache, auth, sampleFiles());
  const machine = client.machine(registration.id);
  /** Failures announced while no turn on offer had failed to go out. */
  const unfounded: string[] = [];
  const retries = new Retries(machine, (failure) => {
    const shown = host.turns.filter((turn) => retries.offer(turn)).map((turn) => retries.get(turn));
    if (!shown.some((state) => state?.status === "failed" && state.failure === failure))
      unfounded.push(failure.cause);
  });
  t.after(() => {
    machine.stop();
    db.close();
  });
  async function connect() {
    machine.start();
    machine.reconnect();
    await flush();
    host.open();
    await flush();
  }
  await connect();
  host.deliver();
  assert.equal(machine.getState().sync, "live");
  return { client, machine, host, retries, unfounded, sent, connect };
}

async function answerAll(host: Host) {
  for (const item of [...host.pending]) host.answer(item);
  await flush();
}

const SEEDS = 1500;

/** Mulberry32, so that a seed in a failure message brings the same run back. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) % below;
  };
}

test("whatever order things happen in, a message goes out again at most once, and nothing is left spinning", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const { client, machine, host, retries, unfounded, sent, connect } = await desk(t);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  const one = <Item>(items: readonly Item[]) => items[pick(items.length)];
  const warning = () => one([null, "“Tests” ran in this turn. Retry may run it again."])!;
  let presses = 0;
  /** What the host asked, and the person agreed to. */
  let agreed: string | undefined;

  function press() {
    const turn = host.turns.find((row) => retries.offer(row));
    if (!turn) return;
    // The button spins then, and a second touch must not send anything.
    if (retries.get(turn)?.status !== "underWay") presses++;
    const ask = retries.asked(turn) ?? retries.offer(turn)!.warning;
    if (ask !== null && ask !== agreed) agreed = pick(4) ? ask : undefined;
    if (ask !== null && agreed === undefined) return retries.forget(turn);
    void retries.send({ thread: "t", turn: turn.turn }, ask !== null);
  }

  function lose(item: Pending) {
    if (pick(2)) host.process(item);
    const kind = pick(8);
    host.lose(item, kind === 0 ? new RevokedError() : new AuthError(kind < 4 ? 0 : 502));
  }

  const pair = () => client.pair({ origin: registration.origin, code: "" } as never);
  const actions: Record<string, () => void | Promise<unknown>> = {
    press,
    process: () => {
      const item = one(host.pending);
      if (item) host.process(item);
    },
    answer: () => {
      const item = one(host.pending);
      if (item) host.answer(item);
    },
    lose: () => {
      const item = one(host.pending);
      if (item) lose(item);
    },
    deliver: () => void host.deliver(),
    "the turn fails": () => host.fail(warning(), pick(2) === 0),
    "the files are compared": () => host.compared(warning()),
    "a message goes out": () => host.begin(),
    "another device retries": () => {
      if (host.offered()) host.repeat();
    },
    "the offer ends": () => host.endOffer(),
    "the disk fills up or empties": () => {
      host.full = !host.full;
    },
    "archive or restore": () => host.archiveOrRestore(),
    "delete another thread": () => host.deleteOther(),
    "read the thread": () => void machine.history("t").catch(() => {}),
    disconnect: () => host.close(),
    restart: () => host.restart(),
    connect: async () => {
      if (machine.getState().transport === "revoked") await pair();
      await connect();
    },
    refresh: () => machine.resume(),
  };
  /** What carries a retry on is likelier than what gets in its way. */
  const often = { press: 4, process: 2, answer: 4, deliver: 5, "the turn fails": 3, connect: 3 };
  const names = [
    ...Object.keys(actions),
    ...Object.entries(often).flatMap(([name, times]) => Array<string>(times).fill(name)),
  ];

  function check() {
    assert.ok(sent.length <= presses, `More went out than was asked for. ${at()}`);
    assert.ok(
      sent.every(({ offered }) => offered),
      `A retry went out without an offer. ${at()}`,
    );
    for (const [turn, times] of host.repeated)
      assert.equal(times, 1, `Turn ${turn} was sent ${times} times. ${at()}`);
    assert.deepEqual(unfounded, [], at());
    const { sync, transport, snapshot } = machine.getState();
    const archived = snapshot.threads.some((thread) => thread.id === "t" && thread.archived);
    for (const turn of host.turns) {
      const state = retries.get(turn);
      if (sync === "live" && archived) {
        assert.equal(state, undefined, `Kept for an archived thread. ${at()}`);
        assert.equal(retries.offer(turn), undefined, `Offered while archived. ${at()}`);
      }
      if (transport === "revoked") assert.equal(state, undefined, at());
      if (sync === "live" && !retries.offer(turn))
        assert.ok(!state || state.status === "underWay", `Said without an offer. ${at()}`);
    }
  }

  for (let step = 0; step < 50; step++) {
    const name = one(names)!;
    steps.push(name);
    await actions[name]!();
    await flush();
    check();
  }

  steps.push("quiet");
  for (let round = 0; round < 12; round++) {
    if (machine.getState().transport === "revoked") break;
    if (machine.getState().transport !== "online") await connect();
    await answerAll(host);
    while (host.deliver());
    await flush();
    check();
  }
  for (const turn of host.turns) {
    const state = retries.get(turn);
    assert.notEqual(state?.status, "underWay", at());
    if (state) assert.ok(host.offered(turn), `The offer is gone. ${at()}`);
  }
}

test("a refusal is shown only once a later read still has the offer", async (t) => {
  const { host, retries } = await desk(t);
  const target = { thread: "t", turn: "1" };
  host.full = true;
  const answer = retries.send(target, false);
  await answerAll(host);
  assert.equal(await answer, "failed");
  assert.equal(retries.get(target)?.status, "underWay");
  await answerAll(host);
  const failure = { cause: "refused", reason: "The disk is full." };
  assert.deepEqual(retries.get(target), { status: "failed", failure });
});

test("the host's question outlasts a new copy of its turn, but not a new warning", async (t) => {
  const { machine, host, retries } = await desk(t);
  const target = { thread: "t", turn: "2" };
  host.begin();
  host.fail(null, true);
  while (host.deliver());
  const answer = retries.send(target, false);
  await answerAll(host);
  assert.equal(await answer, "asks");
  void machine.history("t");
  await answerAll(host);
  assert.equal(retries.asked(target), stillChecking);
  host.compared("“Tests” ran in this turn.");
  while (host.deliver());
  assert.equal(retries.asked(target), undefined);
});

test("a new warning that overtakes the host's question still leaves one to ask", async (t) => {
  const { host, retries } = await desk(t);
  const target = { thread: "t", turn: "2" };
  host.begin();
  host.fail(null, true);
  while (host.deliver());
  const seen = new Set<string | undefined>();
  retries.subscribe(() => seen.add(retries.get(target)?.status));
  const answer = retries.send(target, false);
  host.process(host.pending[0]!);
  host.compared("“Tests” ran in this turn.");
  while (host.deliver());
  await answerAll(host);
  assert.equal(await answer, "asks");
  assert.equal(retries.offer(target)?.warning, "“Tests” ran in this turn.");
  assert.deepEqual(seen, new Set(["underWay", undefined]));
});

test("a lost retry stays under way while a restarted host leaves its turn out", async (t) => {
  const { host, retries, connect } = await desk(t);
  const target = { thread: "t", turn: "1" };
  void retries.send(target, false);
  host.full = true;
  host.restart();
  host.lose(host.pending[0]!, new AuthError(0));
  await connect();
  while (host.deliver());
  await flush();
  assert.equal(retries.offer(target), undefined);
  assert.equal(retries.get(target)?.status, "underWay");
  await answerAll(host);
  while (host.deliver());
  await flush();
  assert.deepEqual(retries.get(target), { status: "failed", failure: { cause: "unanswered" } });
});

test("a retry stops asking how things stand once its reads keep failing, though each failure reconnects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, host, retries } = await desk(t);
  const target = { thread: "t", turn: "1" };
  let reads = 0;
  void retries.send(target, false);
  for (let round = 0; round < 6; round++) {
    for (const item of [...host.pending]) {
      if (item.request.type === "turns") reads++;
      host.lose(item, new AuthError(503));
    }
    await flush();
    t.mock.timers.tick(1000);
    await flush();
    host.open();
    await flush();
    assert.equal(machine.getState().sync, "live");
  }
  assert.equal(reads, 3);
  assert.deepEqual(retries.get(target), { status: "failed", failure: { cause: "unconfirmed" } });
});
