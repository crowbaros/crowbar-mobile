import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { Thread, type Reply, type Request, type Turn, type Work } from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  Stops,
  type Registration,
  type StopSurprise,
  type StopTarget,
} from "../src/index.ts";

const gaveUp = "The harness hasn’t stopped this command. Stop the thread to end all its work.";
const noLonger = "That message no longer waits.";
const message: StopTarget = { kind: "message", thread: "t", turn: "3", id: "q1" };
const second: StopTarget = { ...message, id: "q2" };
const command: StopTarget = { kind: "command", thread: "t", turn: "3", id: "w1" };
const inSubagent: StopTarget = { ...command, id: "w2" };

const listed = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const background = (id: string): Work => ({
  id,
  title: id,
  state: "running",
  preview: "",
  background: true,
});
const sampleTurn: Turn = {
  thread: "t",
  turn: "3",
  state: "running",
  message: "",
  answer: "",
  error: null,
  cut: [],
  images: [],
  changes: null,
  queued: [
    { id: "q1", text: "First", state: "queued" },
    { id: "q2", text: "Second", state: "queued" },
  ],
  rows: [
    { type: "work", at: 0, work: background("w1") },
    {
      type: "subagent",
      at: 0,
      id: "s",
      title: "Subagent",
      state: "running",
      items: [{ type: "work", work: background("w2") }],
    },
  ],
};
const drop =
  (id: string) =>
  (turn: Turn): Turn => ({
    ...turn,
    queued: turn.queued.filter((item) => item.id !== id),
    rows: turn.rows.filter((row) => row.type !== "work" || row.work.id !== id),
  });
const giveUp = (turn: Turn): Turn => ({
  ...turn,
  rows: turn.rows.map((row) =>
    row.type === "work" ? { ...row, work: { ...row.work, preview: gaveUp } } : row,
  ),
});

interface Asked {
  readonly request: Request;
  ok(): Promise<void>;
  refuse(reason?: string): Promise<void>;
  /** Nobody knows what became of it. Without a status the connection goes too. */
  lose(status?: number): Promise<void>;
}

/** The real client on a host that holds every stop and every read until the test answers it. */
async function desk(t: TestContext, change: Partial<Registration> = {}) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  const registration: Registration = {
    id: "a".repeat(32),
    name: "Desk",
    origin: "https://example.org",
    scopes: ["lever:read", "lever:operate"],
    features: ["commands"],
    ...change,
  };
  cache.register(registration);
  let sequence = 1;
  let turn = sampleTurn;
  let socket: { onopen?(): void; onclose?(): void; onmessage?(message: { data: string }): void };
  const cursor = () => ({ epoch: "b".repeat(32), sequence: String(sequence) });
  const asked: Asked[] = [];
  const reads: { before: string | null; answer(shown?: Turn): Promise<void> }[] = [];
  const machine = new Client(cache, {
    pair: async () => registration,
    forget: async () => {},
    renew: async (item) => item,
    socket: async () => {
      socket = {};
      return Object.assign(socket, { send() {}, close() {} }) as unknown as WebSocket;
    },
    request: (_registration, request) =>
      new Promise<Reply>((resolve, reject) => {
        const settle = (act: () => void) => {
          act();
          return flush();
        };
        if (request.type === "projects")
          return resolve({ type: "projects", cursor: cursor(), projects: [] });
        if (request.type === "turns")
          return reads.push({
            before: request.before,
            answer: (shown = turn) =>
              settle(() =>
                resolve({ type: "turns", cursor: cursor(), turns: [shown], more: false }),
              ),
          });
        asked.push({
          request,
          ok: () => settle(() => resolve({ type: "ok" })),
          refuse: (reason = noLonger) => settle(() => resolve({ type: "error", message: reason })),
          lose: (status = 0) => settle(() => reject(new AuthError(status))),
        });
      }),
  }).machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });
  const receive = (frame: object) => socket.onmessage?.({ data: JSON.stringify(frame) });
  const event = (sent: object) => {
    sequence++;
    receive({ type: "event", cursor: cursor(), event: sent });
  };
  machine.start();
  await flush();
  socket!.onopen?.();
  const threads = ["t", "other"].map((id) => ({ ...listed, id }));
  receive({ type: "resync", cursor: cursor(), snapshot: { projects: [], threads, turns: [turn] } });
  assert.equal(machine.getState().sync, "live");
  const said: StopSurprise[] = [];
  const stops = new Stops(machine, (surprise) => said.push(surprise));
  return {
    stops,
    asked,
    reads,
    said,
    turn: () => turn,
    show(next: (turn: Turn) => Turn) {
      turn = next(turn);
      event({ type: "turn", turn });
    },
    /** The host has moved on, and its event for it is still on the way. */
    quietly(next: (turn: Turn) => Turn) {
      turn = next(turn);
    },
    /** Every history read under way fails then, although the connection stays. */
    deleteOther: () => event({ type: "threads", threads: [], removed: ["other"] }),
    disconnect: () => socket.onclose?.(),
    async reconnect() {
      machine.reconnect();
      await flush();
      socket.onopen?.();
      await flush();
      assert.equal(machine.getState().sync, "live");
    },
    async revoke() {
      machine.pauseForRemoval()(true);
      await flush();
    },
  };
}

type Desk = Awaited<ReturnType<typeof desk>>;
type Outcome = "under way" | "gone" | "missed" | { readonly failed: string | undefined };

function outcome({ stops }: Desk, target: StopTarget): Outcome {
  const state = stops.get(target);
  if (state?.status === "underWay") return "under way";
  if (state) return { failed: state.reason };
  return stops.missed(target.thread) ? "missed" : "gone";
}

const waysOut: [name: string, StopTarget, Outcome, (host: Desk) => Promise<void>][] = [
  [
    "ok only means asked",
    command,
    "under way",
    async (host) => {
      await host.asked[0]!.ok();
      host.show(drop("q1"));
    },
  ],
  [
    "ok, then the command ends",
    command,
    "gone",
    async (host) => {
      await host.asked[0]!.ok();
      host.show(drop("w1"));
    },
  ],
  [
    "ok, then Lever gives up on the command",
    command,
    "gone",
    async (host) => {
      await host.asked[0]!.ok();
      host.show(giveUp);
    },
  ],
  [
    "the event comes before the ok",
    message,
    "gone",
    async (host) => {
      host.show(drop("q1"));
      assert.equal(outcome(host, message), "under way");
      await host.asked[0]!.ok();
    },
  ],
  [
    "the message went out before it was refused",
    message,
    "missed",
    async (host) => {
      host.show(drop("q1"));
      await host.asked[0]!.refuse();
    },
  ],
  [
    "a refused message turns out to be gone",
    message,
    "missed",
    async (host) => {
      host.quietly(drop("q1"));
      await host.asked[0]!.refuse();
      assert.equal(host.reads[0]!.before, "4");
      await host.reads[0]!.answer();
    },
  ],
  [
    "a refused message still waits",
    message,
    { failed: "The disk is full." },
    async (host) => {
      await host.asked[0]!.refuse("The disk is full.");
      await host.reads[0]!.answer();
    },
  ],
  [
    "a refused message that still waited goes out later",
    message,
    "missed",
    async (host) => {
      await host.asked[0]!.refuse("The disk is full.");
      await host.reads[0]!.answer();
      host.show(drop("q1"));
    },
  ],
  [
    "a change to another thread cuts off the read after a refusal",
    message,
    "missed",
    async (host) => {
      host.quietly(drop("q1"));
      await host.asked[0]!.refuse();
      host.deleteOther();
      await host.reads[0]!.answer();
      assert.equal(outcome(host, message), "under way");
      await host.reads[1]!.answer();
    },
  ],
  [
    "no read after a refusal gets through",
    message,
    { failed: noLonger },
    async (host) => {
      await host.asked[0]!.refuse();
      for (const at of [0, 1, 2]) {
        host.deleteOther();
        await host.reads[at]!.answer();
      }
      assert.equal(host.reads.length, 3);
    },
  ],
  [
    "another device has already asked the command to stop",
    command,
    "under way",
    async (host) => {
      await host.asked[0]!.refuse();
      await host.reads[0]!.answer();
    },
  ],
  [
    "the answer is lost with the connection, and nothing is known until it is back",
    command,
    "under way",
    async (host) => {
      await host.asked[0]!.lose();
      assert.equal(host.reads.length, 0);
    },
  ],
  [
    "the answer is lost and the command still runs",
    command,
    { failed: undefined },
    async (host) => {
      await host.asked[0]!.lose();
      await host.reconnect();
      await host.reads[0]!.answer();
    },
  ],
  [
    "the answer is lost and the command has ended",
    command,
    "gone",
    async (host) => {
      host.quietly(drop("w1"));
      await host.asked[0]!.lose(502);
      await host.reads[0]!.answer();
    },
  ],
  [
    "a read that a lost connection cuts off is made again",
    command,
    { failed: undefined },
    async (host) => {
      await host.asked[0]!.lose(502);
      host.disconnect();
      await host.reads[0]!.answer();
      assert.equal(host.reads.length, 1);
      await host.reconnect();
      await host.reads[1]!.answer();
    },
  ],
  [
    "access is revoked",
    command,
    "gone",
    async (host) => {
      await host.revoke();
      await host.asked[0]!.refuse();
    },
  ],
];

test("a stop stays under way until its turn settles it, whatever becomes of the answer", async (t) => {
  for (const [name, target, expected, run] of waysOut) {
    const host = await desk(t);
    void host.stops.ask([target]);
    void host.stops.ask([target]);
    assert.equal(outcome(host, target), "under way", name);
    assert.equal(host.asked.length, 1, name);
    await run(host);
    assert.deepEqual(outcome(host, target), expected, name);
  }
});

test("a refusal is never judged by a read that began before it", async (t) => {
  const host = await desk(t);
  const early = host.turn();
  void host.stops.ask([message]);
  void host.stops.ask([second]);
  await host.asked[0]!.refuse("The disk is full.");
  host.quietly(drop("q2"));
  await host.asked[1]!.refuse();
  await host.reads[0]!.answer(early);
  assert.equal(outcome(host, second), "under way");
  await host.reads[1]!.answer();
  assert.equal(outcome(host, second), "missed");
  assert.deepEqual(host.said, [
    { status: "failed", kind: "message", reason: "The disk is full." },
    { status: "missed", text: "Second" },
  ]);
  assert.deepEqual(host.stops.missed("t"), ["Second"]);
});

test("several commands are asked one at a time, and nothing else is touched", async (t) => {
  const host = await desk(t);
  void host.stops.ask([command, inSubagent]);
  assert.equal(outcome(host, inSubagent), "under way");
  assert.equal(host.asked.length, 1);
  await host.asked[0]!.ok();
  assert.deepEqual(
    host.asked.map(({ request }) => request),
    [
      { type: "stop_command", thread: "t", work: "w1" },
      { type: "stop_command", thread: "t", work: "w2" },
    ],
  );
  host.show(drop("w1"));
  assert.equal(outcome(host, command), "gone");
  assert.equal(outcome(host, inSubagent), "under way");
  assert.equal(host.stops.get(message), undefined);
});

test("stopping the thread lasts until the last command it had has ended, and no longer", async (t) => {
  const host = await desk(t);
  host.stops.followStop("t");
  assert.equal(outcome(host, command), "under way");
  assert.equal(outcome(host, inSubagent), "under way");
  void host.stops.ask([command]);
  assert.equal(host.asked.length, 0);
  host.show(giveUp);
  host.show((turn) => ({ ...turn, rows: turn.rows.slice(0, 1) }));
  assert.equal(host.stops.stopping("t"), true);
  host.show((turn) => ({ ...turn, rows: [{ type: "work", at: 0, work: background("new") }] }));
  assert.equal(host.stops.stopping("t"), false);
});

test("nothing is asked for without a live connection, the right to change threads or a host that can", async (t) => {
  const offline = await desk(t);
  offline.disconnect();
  const hosts = [
    offline,
    await desk(t, { scopes: ["lever:read"] }),
    await desk(t, { features: [] }),
  ];
  for (const host of hosts) {
    void host.stops.ask([message]);
    assert.equal(host.asked.length, 0);
    assert.equal(host.stops.get(message), undefined);
  }
});
