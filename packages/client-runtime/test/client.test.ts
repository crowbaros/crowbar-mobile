import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as flush } from "node:timers/promises";
import {
  Frame,
  Reply,
  Thread,
  Turn,
  type Cursor,
  type Request,
  type Snapshot,
} from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  RevokedError,
  backoff,
  type Registration,
} from "../src/index.ts";
import { follows } from "../src/view.ts";

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate", "lever:secrets"],
};
const thread = Thread.parse(
  lever.replies.find((r) => r.type === "threads")!.threads![0],
);
const turn = Turn.parse(lever.events.find((e) => e.type === "turn")!.turn);
const snapshot: Snapshot = {
  projects: [{ id: "p1", name: "Example" }],
  threads: [thread],
  turns: [turn],
};
const cursor = (sequence: number | bigint, epoch = "b".repeat(32)) => ({
  sequence: String(sequence),
  epoch,
});
const initial = (sequence = 0, data = snapshot) => ({
  type: "resync",
  cursor: cursor(sequence),
  snapshot: data,
});
const delta = (sequence: number, text: string) => ({
  type: "event",
  cursor: cursor(sequence),
  event: { type: "answer_delta", thread: turn.thread, turn: turn.turn, text },
});

class Socket {
  sent: unknown[] = [];
  closed = false;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (message: { data: string }) => void;
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
}

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  cache.register(registration);
  const sockets: Socket[] = [];
  const requests: Request[] = [];
  let watermark = cursor(0);
  const auth = {
    pair: async () => registration,
    renew: async (item: Registration) => item,
    request: async (_item: Registration, request: Request): Promise<Reply> => {
      requests.push(request);
      if (request.type === "projects")
        return { type: "projects", cursor: watermark, projects: [] };
      return { type: "ok" };
    },
    socket: async () => {
      const socket = new Socket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  };
  const client = new Client(cache, auth);
  const machine = client.machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });
  async function start() {
    machine.start();
    await flush();
    const socket = sockets.at(-1)!;
    socket.onopen?.();
    return socket;
  }
  return {
    db,
    cache,
    auth,
    client,
    machine,
    sockets,
    requests,
    start,
    watermark: (next: Cursor) => {
      watermark = next;
    },
  };
}

test("only the next sequence in this epoch follows, through the full u64 range", () => {
  for (let n = 0n; n < 64n; n++) {
    const value = 2n ** n - 1n;
    for (const difference of [-1n, 0n, 1n, 2n, 5n]) {
      if (value + difference < 0n) continue;
      assert.equal(
        follows(cursor(value), cursor(value + difference)),
        difference === 1n,
      );
      assert.equal(
        follows(cursor(value), cursor(value + difference, "f".repeat(32))),
        false,
      );
    }
  }
  assert.ok(follows(cursor(2n ** 64n - 2n), cursor(2n ** 64n - 1n)));
  assert.equal(follows(cursor(2n ** 64n - 1n), cursor(0)), false);
});

test("one supervisor per ID, distinct socket and sync status, replay when the cache is behind", async (t) => {
  const { client, machine, cache, start, sockets, watermark } = setup(t);
  cache.register({ ...registration, id: "c".repeat(32) });
  assert.equal(client.machine(registration.id), machine);
  assert.notEqual(client.machine("c".repeat(32)), machine);
  machine.start();
  const socket = await start();
  assert.equal(sockets.length, 1);
  assert.deepEqual(socket.sent, [{}]);
  assert.equal(machine.getState().transport, "online");
  assert.equal(machine.getState().sync, "syncing");
  await assert.rejects(machine.request({ type: "seen", thread: "t1" }));
  socket.receive(initial());
  socket.receive(delta(1, "a"));
  socket.close();
  assert.equal(machine.getState().sync, "cached");
  watermark(cursor(3));
  machine.resume();
  const next = await start();
  await flush();
  assert.deepEqual(next.sent, [{ after: cursor(1) }]);
  assert.equal(machine.getState().sync, "syncing");
  socket.receive(delta(2, "late"));
  next.receive(delta(2, "b"));
  next.receive(delta(3, "c"));
  assert.equal(machine.getState().sync, "live");
  assert.equal(machine.getState().snapshot.turns[0].answer, "abc");
  assert.deepEqual(cache.load(registration.id).cursor, cursor(3));
});

test("a gap rejects queued deltas until an authoritative snapshot replaces the whole view", async (t) => {
  const { machine, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  socket.receive(delta(2, "gap"));
  socket.receive(delta(1, "old"));
  assert.deepEqual(socket.sent, [{}, {}]);
  assert.equal(machine.getState().sync, "syncing");
  assert.equal(machine.getState().snapshot.turns[0].answer, "");
  socket.receive({
    type: "resync",
    cursor: cursor(0, "d".repeat(32)),
    snapshot: { projects: [], threads: [], turns: [] },
  });
  assert.deepEqual(machine.getState().snapshot, {
    projects: [],
    threads: [],
    turns: [],
  });
  socket.receive(delta(1, "wrong epoch"));
  assert.equal(machine.getState().sync, "syncing");
  assert.equal(socket.sent.length, 3);
});

test("mid-read events survive stale history and an ahead page waits for unrelated events", async (t) => {
  const { machine, start, auth } = setup(t);
  const socket = await start();
  socket.receive(initial());
  let resolve!: (reply: Reply) => void;
  auth.request = () =>
    new Promise((done) => {
      resolve = done;
    });
  const read = machine.history(thread.id);
  socket.receive(delta(1, "new"));
  resolve({
    type: "turns",
    cursor: cursor(0),
    turns: [turn, { ...turn, turn: "1" }],
    more: false,
  });
  await read;
  assert.deepEqual(
    machine.getState().snapshot.turns.map((row) => row.answer),
    ["", "new"],
  );
  const ahead = machine.history(thread.id);
  resolve({
    type: "turns",
    cursor: cursor(3),
    turns: [{ ...turn, answer: "newer" }],
    more: false,
  });
  await flush();
  assert.deepEqual(machine.getState().cursor, cursor(1));
  socket.receive(delta(2, "er"));
  socket.receive({
    type: "event",
    cursor: cursor(3),
    event: { type: "projects", projects: [] },
  });
  await ahead;
  assert.equal(machine.getState().snapshot.turns.at(-1)?.answer, "newer");
  assert.deepEqual(machine.getState().snapshot.projects, []);
});

test("resume probes a suspended socket, bounds retries and never replays a lost mutation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets, auth, requests } = setup(t);
  const socket = await start();
  socket.receive(initial());
  machine.resume();
  assert.deepEqual(socket.sent, [{}, {}]);
  assert.equal(machine.getState().sync, "syncing");
  t.mock.timers.tick(15001);
  assert.equal(socket.closed, true);
  assert.equal(machine.getState().transport, "offline");
  t.mock.timers.tick(1000);
  await flush();
  const second = sockets.at(-1)!;
  second.onopen?.();
  await flush();
  assert.equal(machine.getState().sync, "live");
  const original = auth.request;
  auth.request = async (reg, req) => {
    const response = await original(reg, req);
    if (req.type === "send") throw new AuthError(0);
    return response;
  };
  await assert.rejects(
    machine.request({
      type: "send",
      target: { type: "thread", thread: thread.id },
      text: "Send once",
    }),
  );
  machine.resume();
  await flush();
  sockets.at(-1)!.onopen?.();
  await flush();
  assert.equal(requests.filter((r) => r.type === "send").length, 1);
  for (let i = 0; i < 100; i++) {
    const max = Math.min(30000, 1000 * 2 ** i);
    assert.equal(backoff(i, 1), max);
    assert.equal(backoff(i, 0), max / 2);
  }
});

test("a cold open uses SQLite immediately, with no credentials or private answers in its rows", async (t) => {
  const { db, cache, machine, start, auth } = setup(t);
  const socket = await start();
  socket.receive(initial());
  machine.draft("t1", "Keep this");
  await machine.request({
    type: "answer_secret",
    thread: thread.id,
    prompt: "a3",
    answer: { type: "provide", values: { code: "private-answer" } },
  });
  machine.stop();
  const other = { ...registration, id: "c".repeat(32) };
  cache.register(other);
  const restart = new Client(cache, auth);
  const state = restart.machine(registration.id).getState();
  assert.equal(state.sync, "cached");
  assert.deepEqual(state.snapshot, snapshot);
  assert.equal(state.drafts.get("t1"), "Keep this");
  assert.equal(restart.machine(other.id).getState().drafts.size, 0);
  machine.draft("t1", "");
  assert.equal(cache.drafts(registration.id).size, 0);
  for (const table of ["machines", "drafts"]) {
    assert.doesNotMatch(
      JSON.stringify(db.prepare("SELECT * FROM " + table).all()),
      /private-answer|access_token|grant|ticket/,
    );
  }
});

test("a revoked session stops reconnecting until an explicit new pairing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets, auth, client } = setup(t);
  const socket = await start();
  socket.receive(initial());
  auth.request = async () => {
    throw new RevokedError();
  };
  await assert.rejects(machine.request({ type: "projects" }));
  assert.equal(socket.closed, true);
  assert.equal(machine.getState().transport, "revoked");
  machine.resume();
  t.mock.timers.tick(60_000);
  assert.equal(sockets.length, 1);
  await client.pair("new");
  await flush();
  assert.equal(sockets.length, 2);
});

test("every host event updates its records and removal drops the thread and all its turns", async (t) => {
  const { start, machine } = setup(t);
  const socket = await start();
  socket.receive(initial());
  let seq = 0;
  for (const event of lever.events) {
    socket.receive(
      Frame.parse({ type: "event", cursor: cursor(++seq), event }),
    );
    assert.deepEqual(machine.getState().cursor, cursor(seq));
    if (event.type === "turn_changes")
      assert.deepEqual(
        machine.getState().snapshot.turns[0].changes,
        event.summary,
      );
  }
  assert.equal(machine.getState().snapshot.threads[0].unread, false);
  assert.equal(machine.getState().snapshot.turns[0].state, "failed");
  socket.receive({
    type: "event",
    cursor: cursor(++seq),
    event: { type: "threads", threads: [], removed: [thread.id] },
  });
  assert.deepEqual(machine.getState().snapshot.turns, []);
  assert.deepEqual(machine.getState().snapshot.threads, []);
});

test("thread removal during a resume does not invalidate the subscription probe", async (t) => {
  const { machine, auth, start, sockets } = setup(t);
  const first = await start();
  first.receive(initial());
  first.close();
  let resolve!: (reply: Reply) => void;
  auth.request = () =>
    new Promise((done) => {
      resolve = done;
    });
  machine.resume();
  await flush();
  const next = sockets.at(-1)!;
  next.onopen?.();
  next.receive({
    type: "event",
    cursor: cursor(1),
    event: { type: "threads", threads: [], removed: [thread.id] },
  });
  resolve({ type: "projects", cursor: cursor(1), projects: [] });
  await flush();
  assert.equal(machine.getState().sync, "live");
  assert.deepEqual(machine.getState().snapshot.threads, []);
});

test("a newer overlapping page wins when an older turn read finishes last", async (t) => {
  const { machine, auth, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  const pages: Array<(reply: Reply) => void> = [];
  auth.request = () =>
    new Promise((done) => {
      pages.push(done);
    });
  const first = machine.history(thread.id);
  const second = machine.history(thread.id, "5");
  socket.receive({
    type: "event",
    cursor: cursor(1),
    event: { type: "projects", projects: [] },
  });
  pages[1]({
    type: "turns",
    cursor: cursor(1),
    turns: [{ ...turn, answer: "new" }],
    more: false,
  });
  await second;
  pages[0]({ type: "turns", cursor: cursor(0), turns: [turn], more: true });
  await first;
  assert.equal(machine.getState().snapshot.turns[0].answer, "new");
});
