import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import {
  Thread,
  type Event,
  type Queued,
  type Reply,
  type Request,
  type Turn,
  type Work,
} from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  RevokedError,
  Stops,
  type Registration,
  type StopSurprise,
  type StopTarget,
} from "../src/index.ts";
import { sampleFiles } from "./files.ts";

const gaveUp = "The harness hasn’t stopped this command. Stop the thread to end all its work.";
const listed = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["commands"],
};
const command = (id: string, turn = "1"): StopTarget => ({
  kind: "command",
  thread: "t",
  turn,
  id,
});
const message = (id: string, turn = "1"): StopTarget => ({
  kind: "message",
  thread: "t",
  turn,
  id,
});

/** What can be stopped or taken back. The oldest turn has little, so that it is over early at times. */
const targets = [
  message("q1"),
  message("q2", "3"),
  message("q3", "3"),
  command("w1"),
  command("w2", "3"),
  command("w3", "3"),
  command("w4", "5"),
];

const isRunning = (work?: Work) => Boolean(work?.background);
const isActive = ({ queued, rows }: Turn) =>
  queued.some(({ state }) => state === "queued") || rows.flatMap(worksIn).some(isRunning);

function worksIn(row: Turn["rows"][number]): Work[] {
  if (row.type === "work") return [row.work];
  if (row.type !== "subagent") return [];
  return row.items.flatMap((item) => (item.type === "work" ? [item.work] : []));
}

const work = (id: string): Work => ({
  id,
  title: id,
  state: "running",
  preview: "",
  background: true,
});

function startingTurns(): Turn[] {
  const waiting = (id: string): Queued => ({ id, text: `Text of ${id}`, state: "queued" });
  const turn = (n: string, change: Partial<Turn>): Turn => ({
    thread: "t",
    turn: n,
    state: "done",
    message: "",
    answer: "",
    error: null,
    cut: [],
    images: [],
    changes: null,
    queued: [],
    rows: [],
    ...change,
  });
  return [
    turn("1", {
      queued: [waiting("q1")],
      rows: [
        {
          type: "subagent",
          at: 0,
          id: "s",
          title: "Subagent",
          state: "done",
          items: [{ type: "work", work: work("w1") }],
        },
      ],
    }),
    turn("2", {}),
    turn("3", {
      queued: [waiting("q2"), waiting("q3")],
      rows: [
        { type: "work", at: 0, work: work("w2") },
        { type: "work", at: 0, work: work("w3") },
      ],
    }),
    turn("4", {}),
  ];
}

interface Pending {
  readonly request: Request;
  /** Set once the host has worked on it. Its answer is still on the way then. */
  reply?: Reply;
  readonly resolve: (reply: Reply) => void;
  readonly reject: (error: Error) => void;
}

/** Lever as its contract describes it. It answers and sends events only when the test says so. */
class Host {
  turns = startingTurns();
  others = ["x", "y", "z", "u", "v"];
  epoch = 1;
  sequence = 0;
  pending: Pending[] = [];
  /** Commands that have been asked to stop. Each ends or is given up on. */
  stopping = new Set<string>();
  /** Of a thread that was stopped. These always end, even if Lever has given up on one before. */
  ending = new Set<string>();
  /** Taken back because this client asked. */
  taken = new Set<string>();
  /** What was open at each point of the stream, which is all that the client may offer. */
  openAt = new Map<string, readonly string[]>();
  private log: object[] = [];
  private wire: object[] = [];
  private socket?: {
    onopen?(): void;
    onclose?(): void;
    onmessage?(message: { data: string }): void;
  };

  constructor() {
    this.note();
  }

  cursor() {
    return { epoch: String(this.epoch).padStart(32, "0"), sequence: String(this.sequence) };
  }

  private note() {
    const open = this.turns.flatMap(({ queued, rows }) => [
      ...queued.filter(({ state }) => state === "queued").map(({ id }) => id),
      ...rows
        .flatMap(worksIn)
        .filter((work) => work.background && work.preview !== gaveUp)
        .map(({ id }) => id),
    ]);
    this.openAt.set(JSON.stringify(this.cursor()), open);
  }

  private publish(event: Event) {
    this.sequence++;
    this.note();
    const frame = { type: "event", cursor: this.cursor(), event };
    this.log.push(frame);
    this.wire.push(frame);
  }

  private change(id: string, edit: (turn: Turn) => void) {
    const turn = this.turns.find(
      ({ queued, rows }) =>
        queued.some((item) => item.id === id) || rows.flatMap(worksIn).some((w) => w.id === id),
    )!;
    edit(turn);
    this.publish({ type: "turn", turn: structuredClone(turn) });
  }

  waits(id: string) {
    return this.turns.some(({ queued }) => queued.some((item) => item.id === id));
  }

  work(id: string) {
    return this.turns
      .flatMap(({ rows }) => rows)
      .flatMap(worksIn)
      .find((work) => work.id === id)!;
  }

  leave(id: string) {
    if (!this.waits(id)) return;
    this.change(id, (turn) => {
      turn.queued = turn.queued.filter((item) => item.id !== id);
    });
  }

  end(id: string) {
    if (!isRunning(this.work(id))) return;
    this.stopping.delete(id);
    this.ending.delete(id);
    this.change(id, () => {
      this.work(id).state = "stopped";
      delete this.work(id).background;
    });
  }

  isStopping(id: string) {
    return this.stopping.has(id) || this.ending.has(id) || this.work(id).preview === gaveUp;
  }

  giveUp(id: string) {
    if (!this.stopping.delete(id)) return;
    this.change(id, () => {
      this.work(id).preview = gaveUp;
    });
  }

  /** Lever goes on with something new, and takes the oldest waiting message for it if it can. */
  begin(takes: boolean) {
    const [next] = this.turns.flatMap(({ queued }) => queued);
    if (takes && next) this.leave(next.id);
    const n = this.turns.length + 1;
    const rows: Turn["rows"] = n === 5 ? [{ type: "work", at: 0, work: work("w4") }] : [];
    const turn: Turn = { ...this.turns.at(-1)!, turn: String(n), queued: [], rows };
    this.turns.push(turn);
    this.publish({ type: "turn", turn: structuredClone(turn) });
  }

  /** The newest turn starts one more command. */
  start(id: string) {
    const turn = this.turns.at(-1)!;
    turn.rows = [...turn.rows, { type: "work", at: 0, work: work(id) }];
    this.publish({ type: "turn", turn: structuredClone(turn) });
  }

  deleteOther() {
    const removed = this.others.splice(0, 1);
    if (removed.length) this.publish({ type: "threads", threads: [], removed });
  }

  /** Turns that are over are only in history then, as with every new snapshot. */
  restart() {
    this.close();
    this.epoch++;
    this.sequence = 0;
    this.log = [];
    this.note();
  }

  private snapshot() {
    const last = this.turns.at(-1);
    return {
      projects: [],
      threads: ["t", ...this.others].map((id) => ({ ...listed, id })),
      turns: structuredClone(this.turns.filter((turn) => isActive(turn) || turn === last)),
    };
  }

  private reply(request: Request): Reply {
    switch (request.type) {
      case "turns": {
        const older = this.turns.filter(
          ({ turn }) => request.before === null || BigInt(turn) < BigInt(request.before),
        );
        return {
          type: "turns",
          cursor: this.cursor(),
          turns: older.slice(-2),
          more: older.length > 2,
        };
      }
      case "unqueue":
        if (!this.waits(request.queued))
          return { type: "error", message: "That message no longer waits." };
        this.taken.add(request.queued);
        this.leave(request.queued);
        return { type: "ok" };
      case "stop_command":
        if (!isRunning(this.work(request.work)) || this.isStopping(request.work))
          return { type: "error", message: "That command has stopped or is already stopping." };
        this.stopping.add(request.work);
        return { type: "ok" };
      case "stop":
        // Once a newer turn has begun, only the named one is asked. The rest goes on, and waits.
        if (request.turn !== this.turns.at(-1)!.turn) {
          for (const { id } of this.turns
            .filter(({ turn }) => turn === request.turn)
            .flatMap(({ rows }) => rows)
            .flatMap(worksIn))
            if (isRunning(this.work(id)) && !this.isStopping(id)) this.stopping.add(id);
          return { type: "ok" };
        }
        for (const { id } of this.turns.flatMap(({ queued }) => queued)) this.leave(id);
        for (const work of this.turns.flatMap(({ rows }) => rows).flatMap(worksIn))
          if (isRunning(work)) this.ending.add(work.id);
        return { type: "ok" };
      default:
        throw new Error(`Unexpected ${request.type}`);
    }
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
        const resumes = after?.epoch === this.cursor().epoch;
        this.wire = resumes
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
  /** Stops that left the client, with what it showed at that moment. */
  const sent: { id: string; live: boolean; open: boolean; connection: number }[] = [];
  const auth = {
    pair: async () => registration,
    forget: async () => {},
    renew: async (item) => item,
    socket: host.connect,
    request: (_registration, request) => {
      if (request.type === "unqueue" || request.type === "stop_command") {
        const id = request.type === "unqueue" ? request.queued : request.work;
        const { sync, liveGeneration } = machine.getState();
        const target = targets.find((item) => item.id === id)!;
        sent.push({
          id,
          live: sync === "live",
          open: stops.has(target),
          connection: liveGeneration,
        });
      }
      return host.request(request);
    },
  } satisfies ConstructorParameters<typeof Client>[1];
  const client = new Client(cache, auth, sampleFiles());
  const machine = client.machine(registration.id);
  const said: StopSurprise[] = [];
  /** Failures announced while nothing on screen had failed. */
  const unfounded: StopSurprise[] = [];
  const stops = new Stops(machine, (surprise) => {
    said.push(surprise);
    if (surprise.status !== "failed") return;
    const { kind, failure } = surprise;
    const shown = targets
      .filter((target) => target.kind === kind)
      .map((target) => stops.get(target));
    if (!shown.some((state) => state?.status === "failed" && state.failure === failure))
      unfounded.push(surprise);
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
  return { client, machine, host, stops, said, unfounded, sent, connect };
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

test("whatever order things happen in, a stop shows only what the host's turns say, and ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const { client, machine, host, stops, said, unfounded, sent, connect } = await desk(t);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  /** Asked for on the wire. Each is shown as such for as long as the host's turn has it. */
  const shown = new Set<string>();
  /** What had been said by the time that access was lost. Nothing may follow. */
  let last: number | undefined;
  machine.subscribe(() => {
    if (machine.getState().transport !== "revoked") last = undefined;
    else last ??= said.length;
  });
  /** The connection that each message or command was last asked for on. */
  const askedOn = new Map<string, number>();
  /** Messages asked for since access was last lost, which have to be accounted for. */
  const owed = new Set<string>();
  let checked = 0;

  const one = <Item>(items: readonly Item[]) => items[pick(items.length)];
  const underWay = (target: StopTarget) => stops.get(target)?.status === "underWay";
  const reported = (id: string) =>
    said.filter((surprise) => surprise.status === "missed" && surprise.text === `Text of ${id}`)
      .length;

  function ask(asked: readonly StopTarget[]) {
    const { liveGeneration } = machine.getState();
    for (const target of asked) {
      if (!stops.has(target) || underWay(target)) continue;
      askedOn.set(target.id, liveGeneration);
      shown.delete(target.id);
      if (target.kind === "message") owed.add(target.id);
    }
    void stops.ask(asked);
  }

  function lose(item: Pending) {
    if (pick(2)) host.process(item);
    const kind = pick(8);
    const error = kind === 0 ? new RevokedError() : new AuthError(kind < 4 ? 0 : 502);
    host.lose(item, error);
  }

  const pair = () => client.pair({ origin: registration.origin, code: "" } as never);
  const actions: Record<string, () => void | Promise<unknown>> = {
    ask: () => ask([one(targets)!]),
    "ask for all commands": () => ask(targets.filter(({ kind }) => kind === "command")),
    "stop the thread": () => {
      if (machine.getState().sync !== "live") return;
      const turn = machine.threadTurns("t").ids.at(-1)!;
      void stops.stopThread("t", turn).catch(() => {});
    },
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
    leave: () => host.leave(one(["q1", "q2", "q3"])!),
    end: () => host.end(one(["w1", "w2", "w3", "w4"])!),
    "give up": () => host.giveUp(one(["w1", "w2", "w3", "w4"])!),
    "a newer turn begins": () => host.begin(pick(2) === 0),
    "delete another thread": () => host.deleteOther(),
    "read newest": () => void machine.history("t").catch(() => {}),
    "read older": () => void machine.history("t", one(["2", "3", "4"])).catch(() => {}),
    "leave while a page is read": () => {
      void machine.history("t", "4").catch(() => {});
      for (const item of host.pending) if (item.request.type === "turns") host.process(item);
      host.leave(one(["q2", "q3"])!);
    },
    disconnect: () => host.close(),
    restart: () => host.restart(),
    connect: async () => {
      if (machine.getState().transport === "revoked") await pair();
      await connect();
    },
    refresh: () => machine.resume(),
    "revoke as an answer arrives": () => {
      const item = one(host.pending);
      if (item) host.answer(item);
      machine.pauseForRemoval()(true);
    },
    pair,
  };
  /** What carries a stop on is likelier than what gets in its way. */
  const often = { ask: 3, process: 2, answer: 4, deliver: 3, lose: 1, connect: 3 };
  const names = [
    ...Object.keys(actions),
    ...Object.entries(often).flatMap(([name, times]) => Array<string>(times).fill(name)),
  ];

  function check() {
    const { sync, transport, cursor } = machine.getState();
    if (transport === "revoked") {
      owed.clear();
      shown.clear();
      assert.equal(targets.some(underWay), false, at());
      assert.equal(said.length, last, `Something was said without access. ${at()}`);
    }
    for (const { id, live, open, connection } of sent.slice(checked)) {
      assert.ok(live && open, `${id} was not open. ${at()}`);
      assert.equal(connection, askedOn.get(id), `${id} was sent later. ${at()}`);
      shown.add(id);
    }
    checked = sent.length;
    assert.deepEqual(unfounded, [], at());
    if (sync !== "live") return;
    const offered = targets.filter((target) => stops.has(target)).map(({ id }) => id);
    const open = host.openAt.get(JSON.stringify(cursor))!;
    assert.deepEqual(offered.sort(), [...open].sort(), at());
    for (const target of targets) {
      const { id, kind } = target;
      const state = stops.get(target);
      if (!stops.has(target)) shown.delete(id);
      else if (shown.has(id))
        assert.ok(state, `${id} is still there, and nothing says so. ${at()}`);
      if (kind === "command") continue;
      assert.ok(reported(id) <= 1, `${id} was reported twice. ${at()}`);
      // The host refuses only what has gone, so a read after the refusal never finds it waiting.
      const refused = state?.status === "failed" && state.failure.cause === "refused";
      assert.ok(!refused, `${id} was judged by an earlier read. ${at()}`);
    }
  }

  if (pick(2)) {
    steps.push("page back to the start");
    const page = async (before?: string) => {
      const read = machine.history("t", before);
      await answerAll(host);
      return read;
    };
    await page(await page());
  }
  for (let step = 0; step < 50; step++) {
    const name = one(names)!;
    steps.push(name);
    await actions[name]!();
    await flush();
    check();
  }

  steps.push("quiet");
  /** Lever does what it agreed to, and everything on its way arrives. */
  const quiet = async () => {
    if (machine.getState().transport === "revoked") return;
    if (machine.getState().transport !== "online") await connect();
    for (const item of [...host.pending]) host.answer(item);
    for (const id of [...host.ending]) host.end(id);
    for (const id of [...host.stopping]) {
      if (pick(2)) host.end(id);
      else host.giveUp(id);
    }
    while (host.deliver());
    await flush();
    check();
  };
  for (let round = 0; round < 12; round++) await quiet();

  const { transport, sync } = machine.getState();
  assert.deepEqual(targets.filter(underWay), [], at());
  if (transport !== "revoked") assert.equal(sync, "live", at());
  for (const id of owed) {
    const gone = !host.waits(id);
    if (!gone) assert.equal(reported(id), 0, `${id} still waits. ${at()}`);
    else if (!host.taken.has(id)) assert.equal(reported(id), 1, `${id} left. ${at()}`);
  }
}

async function answerAll(host: Host) {
  for (const item of [...host.pending]) host.answer(item);
  await flush();
}

test("a refusal shows the host's words only if a later read still has the message", async (t) => {
  const { host, stops, said } = await desk(t);
  void stops.ask([message("q1")]);
  host.pending[0]!.reply = { type: "error", message: "The disk is full." };
  await answerAll(host);
  assert.equal(stops.get(message("q1"))?.status, "underWay");
  await answerAll(host);
  const failure = { cause: "refused", reason: "The disk is full." };
  assert.deepEqual(stops.get(message("q1")), { status: "failed", failure });
  assert.deepEqual(said, [{ status: "failed", kind: "message", failure }]);
});

test("a read that was out before a refusal doesn't judge it", async (t) => {
  const { machine, host, stops, said } = await desk(t);
  void machine.history("t", "2");
  const [early] = host.pending;
  host.process(early!);
  host.leave("q1");
  void stops.ask([message("q1")]);
  host.answer(host.pending[1]!);
  await flush();
  host.answer(early!);
  await flush();
  assert.equal(stops.get(message("q1"))?.status, "underWay");
  host.deliver();
  await answerAll(host);
  assert.deepEqual(said, [{ status: "missed", text: "Text of q1" }]);
});

test("a stop follows only what it can end, whenever a newer turn begins", async (t) => {
  for (const when of ["before the host", "before the answer", "after the answer"]) {
    const { host, stops } = await desk(t);
    const begin = () => {
      host.begin(false);
      while (host.deliver());
    };
    void stops.stopThread("t", "4");
    if (when === "before the host") begin();
    host.process(host.pending[0]!);
    if (when === "before the answer") begin();
    await answerAll(host);
    if (when === "after the answer") {
      assert.equal(stops.ending("t"), 3);
      begin();
    }
    assert.equal(stops.ending("t"), 0, when);
    assert.equal(stops.get(command("w1")), undefined, when);
    assert.equal(stops.get(command("w4", "5")), undefined, when);
  }
});

test("a stop doesn't cover a command that started after it was asked for", async (t) => {
  const { host, stops } = await desk(t);
  void stops.stopThread("t", "4");
  host.process(host.pending[0]!);
  host.start("w4");
  while (host.deliver());
  await answerAll(host);
  assert.equal(stops.get(command("w4", "4")), undefined);
  assert.equal(stops.ending("t"), 3);
});

test("a refused command stops for another device, unless no read can tell", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, stops } = await desk(t);
  host.stopping.add("w1");
  host.stopping.add("w3");
  void stops.ask([command("w1")]);
  await answerAll(host);
  await answerAll(host);
  assert.equal(stops.get(command("w1"))?.status, "underWay");
  void stops.ask([command("w3", "3")]);
  await answerAll(host);
  for (const _ of [1, 2, 3]) {
    host.lose(host.pending[0]!, new AuthError(502));
    await flush();
  }
  assert.equal(host.pending.length, 0);
  assert.deepEqual(stops.get(command("w3")), {
    status: "failed",
    failure: { cause: "unconfirmed" },
  });
});
