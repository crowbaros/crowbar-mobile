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
  Feature,
  Request,
  type Snapshot,
} from "@crowbar/contracts";
import delegation from "../../contracts/fixtures/v1/delegation.json" with { type: "json" };
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import projects from "../../contracts/fixtures/v1/projects.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  RefusedError,
  RevokedError,
  backoff,
  readSelection,
  type Registration,
} from "../src/index.ts";
import { follows } from "../src/view.ts";
import { sampleFiles } from "./files.ts";

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate", "lever:secrets"],
  features: [],
};
const thread = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const turn = Turn.parse(lever.events.find((e) => e.type === "turn")!.turn);
const snapshot: Snapshot = {
  projects: [{ id: "p1", name: "Example" }],
  threads: [thread],
  turns: [turn],
};
const allFeatures = [...Feature.options];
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
    forget: async () => {},
    renew: async (item: Registration) => item,
    request: async (_item: Registration, request: Request): Promise<Reply> => {
      requests.push(request);
      if (request.type === "projects") return { type: "projects", cursor: watermark, projects: [] };
      return { type: "ok" };
    },
    socket: async () => {
      const socket = new Socket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  };
  const client = new Client(cache, auth, sampleFiles());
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

test("a view read with other features is replaced whole, and one read with the same resumes", async (t) => {
  const { cache, auth, client, machine, start } = setup(t);
  let agreed: Registration["features"] = [];
  auth.renew = async (item) => ({ ...item, features: agreed });
  const older = { ...turn, turn: "0", state: "done" as const };
  const first = await start();
  first.receive(initial(2, { ...snapshot, turns: [older, turn] }));
  first.receive(initial(3));
  machine.stop();
  assert.equal(machine.getState().snapshot.turns.length, 2);
  assert.deepEqual((await start()).sent, [{ after: cursor(3) }]);
  machine.stop();
  agreed = ["diffs", "commands"];
  const upgraded = await start();
  assert.deepEqual(upgraded.sent, [{}]);
  assert.equal(machine.getState().snapshot.turns.length, 2, "readable until the host answers");
  machine.stop();
  assert.deepEqual((await start()).sent, [{}], "still unread, so still replaced");
  const read = await start();
  read.receive(initial(3));
  assert.equal(machine.getState().sync, "live");
  machine.stop();
  assert.equal(machine.getState().snapshot.turns.length, 1, "nothing without the new fields stays");
  agreed = ["commands", "diffs"];
  assert.deepEqual((await start()).sent, [{ after: cursor(3) }]);
  machine.stop();
  const relaunched = new Client(cache, auth, sampleFiles()).machine(client.list()[0].id);
  assert.deepEqual(relaunched.getState().registration.features, agreed);
  assert.deepEqual(new Set(cache.load(registration.id).features), new Set(agreed));
});

test("a request that needs a feature the host lacks never leaves the phone", async (t) => {
  const { machine, requests, start } = setup(t);
  (await start()).receive(initial());
  const target = { type: "thread" as const, thread: thread.id };
  await machine.request({ type: "send", target, text: "Hi" });
  const sent = requests.length;
  for (const request of [
    { type: "unqueue" as const, thread: thread.id, queued: "q1" },
    { type: "send" as const, target, text: "Hi", uploads: ["u1"] },
  ])
    await assert.rejects(machine.request(request), RefusedError, "so it is certain");
  assert.equal(requests.length, sent);
});

test("waits follow their events and are saved, and events about other lists leave the view alone", async (t) => {
  const { client, cache, machine, start } = setup(t);
  const socket = await start();
  // Lever could not read them.
  socket.receive(initial());
  const [once, jobs] = delegation.replies.find(({ type }) => type === "waits")!.waits!;
  let sequence = 0;
  const publish = (event: object) =>
    socket.receive({ type: "event", cursor: cursor(++sequence), event });
  const waits = () => machine.getState().snapshot.waits;
  assert.equal(waits(), undefined, "not the same as none");
  publish({ type: "waits", waits: [once, jobs], removed: [] });
  publish({ type: "waits", waits: [{ ...jobs, held: "stop" }], removed: [once.id] });
  const left = [{ ...jobs, held: "stop" }];
  assert.deepEqual(waits(), left);
  const { snapshot: before } = machine.getState();
  for (const event of [...delegation.events, ...projects.events])
    if (["task", "notes_changed", "project_run"].includes(event.type)) publish(event);
  assert.equal(machine.getState().snapshot, before);
  assert.equal(machine.getState().sync, "live");
  assert.deepEqual(machine.getState().cursor, cursor(sequence));
  machine.stop();
  assert.deepEqual(cache.load(client.list()[0].id).snapshot.waits, left);
});

test("a cache from before features keeps its machines and drafts", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, origin TEXT NOT NULL, scopes TEXT NOT NULL, view TEXT)",
  );
  const { id, name, origin, scopes } = registration;
  const view = JSON.stringify({ cursor: cursor(4), offline: [], snapshot });
  db.prepare("INSERT INTO machines VALUES(?,?,?,?,?)").run(
    id,
    name,
    origin,
    JSON.stringify(scopes),
    view,
  );
  const sqlite = {
    run: (sql: string, ...args: string[]) => void db.prepare(sql).run(...args),
    all: (sql: string, ...args: string[]) => db.prepare(sql).all(...args),
  };
  for (const cache of [new Cache(sqlite), new Cache(sqlite)]) {
    assert.deepEqual(cache.list(), [registration]);
    assert.deepEqual(cache.load(id).cursor, cursor(4));
    assert.deepEqual(cache.load(id).features, []);
  }
  db.prepare("UPDATE machines SET features=?").run('["diffs","from-a-newer-app"]');
  assert.equal(new Cache(sqlite).list()[0].name, name);
});

test("only the next sequence in this epoch follows, through the full u64 range", () => {
  for (let n = 0n; n < 64n; n++) {
    const value = 2n ** n - 1n;
    for (const difference of [-1n, 0n, 1n, 2n, 5n]) {
      if (value + difference < 0n) continue;
      assert.equal(follows(cursor(value), cursor(value + difference)), difference === 1n);
      assert.equal(follows(cursor(value), cursor(value + difference, "f".repeat(32))), false);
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

test("reconnect skips the backoff wait without a second attempt, socket or orphaned retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets, auth } = setup(t);
  const socket = await start();
  socket.receive(initial());
  machine.reconnect();
  await flush();
  assert.equal(sockets.length, 1);
  assert.equal(machine.getState().sync, "live");

  let attempts = 0;
  const pending: ((error?: Error) => void)[] = [];
  auth.renew = (item) => {
    attempts++;
    return new Promise((resolve, reject) => {
      pending.push((error) => (error ? reject(error) : resolve(item)));
    });
  };
  socket.close();
  assert.equal(machine.getState().transport, "offline");
  machine.reconnect();
  assert.equal(machine.getState().transport, "connecting");
  machine.reconnect();
  t.mock.timers.tick(1000);
  assert.equal(attempts, 1);

  pending[0](new Error("still asleep"));
  await flush();
  assert.equal(machine.getState().transport, "offline");
  machine.reconnect();
  assert.equal(attempts, 2);
  pending[1]();
  await flush();
  sockets.at(-1)!.onopen?.();
  await flush();
  assert.equal(machine.getState().sync, "live");
  t.mock.timers.tick(5000);
  assert.equal(attempts, 2);
  assert.equal(sockets.length, 2);

  auth.renew = async () => {
    attempts++;
    throw new Error("asleep");
  };
  sockets.at(-1)!.close();
  for (let failed = 0; failed < 6; failed++) {
    t.mock.timers.tick(30_000);
    await flush();
  }
  machine.reconnect();
  await flush();
  const before = attempts;
  t.mock.timers.tick(1000);
  assert.equal(attempts, before + 1);
  await flush();
  for (let failed = 0; failed < 6; failed++) {
    t.mock.timers.tick(30_000);
    await flush();
  }
  let fail = () => {};
  auth.renew = () => {
    attempts++;
    return new Promise((_, reject) => (fail = () => reject(new Error("asleep"))));
  };
  t.mock.timers.tick(30_000);
  assert.equal(machine.getState().transport, "connecting");
  const hanging = attempts;
  machine.reconnect();
  assert.equal(attempts, hanging);
  fail();
  await flush();
  t.mock.timers.tick(1000);
  assert.equal(attempts, hanging + 1);
  fail();
  await flush();

  auth.renew = async () => {
    attempts++;
    throw new RevokedError();
  };
  machine.reconnect();
  await flush();
  assert.equal(machine.getState().transport, "revoked");
  const revoked = attempts;
  machine.reconnect();
  machine.stop();
  machine.reconnect();
  assert.equal(attempts, revoked);
});

test("a requested refresh settles when a snapshot arrives, the machine is unreachable or access ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets, auth } = setup(t);
  await machine.refresh();
  const socket = await start();
  socket.receive(initial());
  const { snapshotVersion } = machine.getState();
  let settled = 0;
  const refresh = () => void machine.refresh().then(() => settled++);

  refresh();
  await flush();
  assert.deepEqual(socket.sent, [{}, {}]);
  assert.equal(settled, 0);
  socket.receive(initial(1));
  await flush();
  assert.equal(settled, 1);
  assert.equal(machine.getState().snapshotVersion, snapshotVersion + 1);

  refresh();
  socket.close();
  await flush();
  assert.equal(settled, 2);

  const { renew } = auth;
  auth.renew = async () => {
    throw new Error("Unreachable");
  };
  refresh();
  await flush();
  assert.equal(settled, 3);
  assert.equal(machine.getState().transport, "offline");

  auth.renew = renew;
  refresh();
  await flush();
  sockets.at(-1)!.onopen?.();
  await flush();
  assert.equal(machine.getState().sync, "live");
  assert.equal(settled, 4);

  auth.renew = async () => {
    throw new RevokedError();
  };
  sockets.at(-1)!.close();
  refresh();
  await flush();
  assert.equal(settled, 5);
  refresh();
  await flush();
  assert.equal(settled, 6);
  assert.equal(machine.getState().transport, "revoked");
});

test("returning to the app replaces a socket that never answered a refresh", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets } = setup(t);
  const socket = await start();
  socket.receive(initial());
  const { snapshotVersion } = machine.getState();
  let settled = false;
  void machine.refresh().then(() => (settled = true));
  machine.resume();
  await flush();
  assert.equal(socket.closed, true);
  assert.equal(sockets.length, 2);
  assert.equal(settled, false);
  sockets[1].onopen?.();
  await flush();
  assert.equal(settled, true);
  assert.equal(machine.getState().sync, "live");
  assert.equal(machine.getState().snapshotVersion, snapshotVersion);
});

test("returning to the app also replaces a socket whose refresh joined an unanswered resume", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets } = setup(t);
  const socket = await start();
  socket.receive(initial());
  machine.resume();
  machine.resume();
  await flush();
  assert.equal(sockets.length, 1);
  void machine.refresh();
  assert.deepEqual(socket.sent, [{}, {}]);
  machine.flush();
  machine.resume();
  await flush();
  assert.equal(socket.closed, true);
  assert.equal(sockets.length, 2);
});

test("after connecting anew only what the host has by then makes the machine live", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, start, sockets, watermark } = setup(t);
  const socket = await start();
  socket.receive(initial());
  // Two copies are on their way, both asked for before the host changed anything.
  machine.resume();
  void machine.refresh();
  const late = socket.onmessage!;
  watermark(cursor(1));
  machine.reopen();
  assert.equal(machine.getState().sync, "cached");
  for (let copy = 0; copy < 2; copy++) late({ data: JSON.stringify(initial()) });
  assert.equal(machine.getState().sync, "cached");
  await flush();
  assert.deepEqual([socket.closed, sockets.length], [true, 2]);
  sockets[1].onopen?.();
  await flush();
  assert.equal(machine.getState().sync, "syncing");
  sockets[1].receive(delta(1, " more"));
  assert.equal(machine.getState().sync, "live");
  machine.stop();
  machine.reopen();
  await flush();
  assert.equal(sockets.length, 2);
});

test("a run start comes from this device or the host, and stays the same until that turn ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 5000 });
  const { machine, start } = setup(t);
  const starts = () => Array.from(machine.getState().runStarts);
  const running = (n: number): Turn => ({ ...turn, turn: String(n), state: "running" });
  const event = (sequence: number, row: Turn) => ({
    type: "event",
    cursor: cursor(sequence),
    event: { type: "turn", turn: row },
  });
  const socket = await start();
  const first = Number(turn.turn);
  socket.receive(initial(0, { ...snapshot, turns: [running(first)] }));
  socket.receive(event(1, running(first)));
  assert.deepEqual(starts(), []);

  socket.receive(event(2, { ...turn, state: "done" }));
  t.mock.timers.tick(1000);
  socket.receive(event(3, running(first + 1)));
  const known = [[thread.id, { turn: String(first + 1), at: 6000 }]];
  assert.deepEqual(starts(), known);
  t.mock.timers.tick(1000);
  socket.receive(event(4, { ...running(first + 1), answer: "More" }));
  socket.receive(initial(5, { ...snapshot, turns: [turn, running(first + 1)] }));
  assert.deepEqual(starts(), known);
  socket.receive(event(6, { ...running(first + 1), state: "done" }));
  assert.deepEqual(starts(), []);

  const timed = (n: number, started: number): Turn => ({
    ...running(n),
    details: { started, ended: null, failure: null, retry: null },
  });
  socket.receive(initial(7, { ...snapshot, turns: [timed(first + 2, 4)] }));
  assert.deepEqual(starts(), [[thread.id, { turn: String(first + 2), at: 4000 }]]);
  socket.receive(event(8, { ...timed(first + 2, 4), state: "done" }));
  socket.receive(event(9, timed(first + 3, 2)));
  const seen = [[thread.id, { turn: String(first + 3), at: 7000 }]];
  assert.deepEqual(starts(), seen, "this device's own time wins, so no clock can start behind");
  const map = machine.getState().runStarts;
  socket.receive(initial(10, { ...snapshot, turns: [timed(first + 3, 2)] }));
  assert.equal(machine.getState().runStarts, map);
});

test("failed follows the host's latest turn and never a saved offline one", async (t) => {
  const { cache, auth, machine, start } = setup(t);
  const failed = () => Array.from(machine.getState().failedThreads);
  const row = (n: number, state: Turn["state"]): Turn => ({ ...turn, turn: String(n), state });
  const event = (sequence: number, next: Turn) => ({
    type: "event",
    cursor: cursor(sequence),
    event: { type: "turn", turn: next },
  });
  const socket = await start();
  socket.receive(initial(0, { ...snapshot, turns: [row(9, "failed")] }));
  assert.deepEqual(failed(), [thread.id]);
  socket.receive(event(1, row(10, "done")));
  assert.deepEqual(failed(), []);
  socket.receive(event(2, row(11, "failed")));
  assert.deepEqual(failed(), [thread.id]);
  machine.stop();
  assert.deepEqual(failed(), [thread.id]);

  // Turn 12 succeeds while this client is away, then a restarted host sends no idle turns.
  const again = await start();
  again.receive({
    type: "resync",
    cursor: cursor(0, "c".repeat(32)),
    snapshot: { ...snapshot, turns: [] },
  });
  assert.equal(machine.getState().sync, "live");
  assert.deepEqual(failed(), []);
  machine.stop();
  assert.equal(machine.getState().snapshot.turns.at(-1)?.state, "failed");
  assert.deepEqual(failed(), []);
  const reopened = new Client(cache, auth, sampleFiles()).machine(registration.id).getState();
  assert.equal(reopened.snapshot.turns.at(-1)?.state, "failed");
  assert.equal(reopened.failedThreads.size, 0);

  // A host with `details` says it for idle threads too, and is right where a turn is out of date.
  const last = (state: Turn["state"]): Thread => ({
    ...thread,
    details: {
      finished: false,
      titling: false,
      last_turn: state,
      harness: null,
      mark: null,
      switches: null,
      suggestion: null,
    },
  });
  const third = await start();
  third.receive(initial(0, { ...snapshot, threads: [last("failed")], turns: [] }));
  assert.deepEqual(failed(), [thread.id]);
  third.receive(initial(1, { ...snapshot, threads: [last("done")], turns: [row(11, "failed")] }));
  assert.deepEqual(failed(), []);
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
  const restart = new Client(cache, auth, sampleFiles());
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
  machine.stop();
  machine.start();
  await flush();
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
    socket.receive(Frame.parse({ type: "event", cursor: cursor(++seq), event }));
    assert.deepEqual(machine.getState().cursor, cursor(seq));
    if (event.type === "turn_changes")
      assert.deepEqual(machine.getState().snapshot.turns[0].changes, event.summary);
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

test("an unsolicited snapshot tells an open conversation to reload history, even while live", async (t) => {
  const { machine, start, auth } = setup(t);
  const socket = await start();
  socket.receive(initial());
  let reads = 0;
  auth.request = async (_registration, request) => {
    assert.equal(request.type, "turns");
    reads++;
    return {
      type: "turns",
      cursor: machine.getState().cursor!,
      turns: [turn],
      more: false,
    };
  };
  let { sync, snapshotVersion } = machine.getState();
  await machine.history(thread.id);
  const unsubscribe = machine.subscribe(() => {
    const next = machine.getState();
    if (next.sync === sync && next.snapshotVersion === snapshotVersion) return;
    ({ sync, snapshotVersion } = next);
    if (sync === "live") void machine.history(thread.id);
  });
  socket.receive(delta(1, "more"));
  assert.equal(reads, 1);
  socket.receive({
    type: "resync",
    cursor: cursor(0, "d".repeat(32)),
    snapshot: { ...snapshot, turns: [] },
  });
  await flush();
  unsubscribe();
  assert.equal(reads, 2);
  assert.deepEqual(machine.getState().snapshot.turns, [turn]);
});

test("a same-cursor foreground probe retains paged history across a cold start and honors removals", async (t) => {
  const { machine, auth, cache, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  const older = { ...turn, turn: "1", state: "done" as const };
  auth.request = async () => ({
    type: "turns",
    cursor: cursor(0),
    turns: [older],
    more: false,
  });
  await machine.history(thread.id);
  machine.resume();
  socket.receive(initial());
  const restored = new Client(cache, auth, sampleFiles()).machine(registration.id).getState();
  assert.deepEqual(
    restored.snapshot.turns.map((t) => t.turn),
    ["1", "2"],
  );
  socket.receive(initial(1, { projects: [], threads: [], turns: [] }));
  assert.deepEqual(cache.load(registration.id).snapshot.turns, []);
});

test("a newer change summary overlays a turn still arriving in a history page", async (t) => {
  const { machine, auth, cache, start } = setup(t);
  const socket = await start();
  socket.receive(initial(10));
  let resolve!: (reply: Reply) => void;
  auth.request = () =>
    new Promise((done) => {
      resolve = done;
    });
  const page = machine.history(thread.id);
  const summary = { files: 3, incomplete: false, with_others: 1 };
  socket.receive({
    type: "event",
    cursor: cursor(11),
    event: { type: "turn_changes", thread: thread.id, turn: "1", summary },
  });
  const old = { ...turn, turn: "1", state: "done" as const };
  resolve({
    type: "turns",
    cursor: cursor(10),
    turns: [old, turn],
    more: false,
  });
  assert.equal(await page, undefined);
  assert.deepEqual(cache.load(registration.id).snapshot.turns, [
    { ...old, changes: summary },
    turn,
  ]);
  assert.deepEqual(machine.getState().cursor, cursor(11));
});

test("a slow lookup, image, diff or upload leaves a working stream available for Stop", async (t) => {
  const { machine, auth, start } = setup(t);
  auth.renew = async (item) => ({ ...item, features: allFeatures });
  const socket = await start();
  socket.receive(initial());
  auth.request = async (_, req) => {
    if (req.type !== "stop") throw new AuthError(0);
    return { type: "ok" };
  };
  const slow: Request[] = [
    { type: "choices", project: null, thread: null },
    { type: "read_image", thread: thread.id, image: "i" },
    { type: "read_diff", thread: thread.id, turn: turn.turn, file: 0, path: "a", offset: 0 },
    { type: "commands", thread: thread.id, instance: null },
    { type: "append_upload", upload: "u", offset: 0, data_base64: "" },
    ...[projects, delegation].flatMap(({ requests }) =>
      Request.array()
        .parse(Object.values(requests).flat())
        .filter(({ type }) => type !== "send"),
    ),
  ];
  for (const request of slow) {
    await assert.rejects(machine.request(request));
    assert.equal(machine.getState().sync, "live", request.type);
  }
  assert.deepEqual(await machine.request({ type: "stop", thread: thread.id, turn: turn.turn }), {
    type: "ok",
  });
});

const review = { kind: "slash" as const, name: "review", description: "", hint: null };
const lists = (names: string[], known = true) => ({
  type: "commands" as const,
  cursor: cursor(0),
  commands: names.map((name) => ({ ...review, name })),
  known,
  more: false,
});

test("a harness that never answers is asked for ten seconds, and only while the menu is open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { machine, auth, start } = setup(t);
  auth.renew = async (item) => ({ ...item, features: ["commands"] });
  (await start()).receive(initial());
  let asked = 0;
  let answer = Promise.resolve<Reply>(lists(["compact"], false));
  const { request: other } = auth;
  auth.request = async (item, request) => {
    if (request.type !== "commands") return other(item, request);
    asked++;
    return answer;
  };
  const place = { thread: thread.id, instance: null };
  async function seconds(count: number) {
    for (let i = 0; i < count; i++) {
      await flush();
      t.mock.timers.tick(1000);
    }
    await flush();
  }
  assert.equal(machine.commands.get(place), undefined, "nothing is asked before a menu opens");
  const close = machine.commands.watch(place);
  await seconds(4);
  assert.equal(machine.commands.get(place)?.status, "asking");
  assert.equal(machine.commands.get(place)?.commands.length, 1);
  await seconds(16);
  assert.equal(asked, 11);
  assert.equal(machine.commands.get(place)?.status, "ready");
  close();

  const closeSoon = machine.commands.watch(place);
  await seconds(2);
  closeSoon();
  const before = asked;
  await seconds(5);
  assert.equal(asked, before);

  let slow!: (reply: Reply) => void;
  answer = new Promise((resolve) => (slow = resolve));
  const closeSlow = machine.commands.watch(place);
  await seconds(15);
  slow(lists([], false));
  await seconds(5);
  assert.equal(asked, before + 1, "a slow answer does not buy more time");
  closeSlow();
});

test("an answer for the harness a thread has left, or from before a resync, never fills its menu", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { machine, auth, start } = setup(t);
  auth.renew = async (item) => ({ ...item, features: ["commands"] });
  const socket = await start();
  socket.receive(initial());
  const waiting: ((reply: Reply) => void)[] = [];
  auth.request = () => new Promise((resolve) => waiting.push(resolve));
  const place = { thread: thread.id, instance: null };
  const names = () => machine.commands.get(place)?.commands.map(({ name }) => name);
  const event = (sequence: number, change: object) =>
    socket.receive({ type: "event", cursor: cursor(sequence), event: change });
  async function settle(index: number, ...listed: string[]) {
    waiting[index]!(lists(listed));
    await flush();
  }

  const close = machine.commands.watch(place);
  event(1, { type: "threads", threads: [{ ...thread, instance: "other" }], removed: [] });
  assert.equal(waiting.length, 2);
  await settle(1, "new");
  await settle(0, "old");
  assert.deepEqual(names(), ["new"]);

  event(2, { type: "commands_changed", thread: thread.id });
  assert.deepEqual(names(), ["new"], "an open menu keeps its rows until the next answer");
  socket.receive(initial(3));
  assert.equal(names(), undefined);
  await settle(2, "before");
  assert.equal(names(), undefined);
  await settle(3, "after");
  assert.deepEqual(names(), ["after"]);

  const starting = async (index: number) => {
    waiting[index]!(lists([], false));
    await flush();
    return machine.commands.get(place)?.status;
  };
  t.mock.timers.tick(12_000);
  event(4, { type: "commands_changed", thread: thread.id });
  assert.equal(await starting(4), "ready", "a list that only changed buys no more time");
  event(5, { type: "threads", threads: [{ ...thread, instance: "third" }], removed: [] });
  assert.equal(await starting(5), "asking", "another harness has ten seconds of its own");
  t.mock.timers.tick(1000);
  await settle(6, "third");
  assert.deepEqual(names(), ["third"]);

  event(6, { type: "commands_changed", thread: thread.id });
  waiting[7]!({ type: "ok" });
  await flush();
  const { status, commands, dropped } = machine.commands.get(place)!;
  assert.deepEqual(
    [status, commands],
    ["failed", []],
    "an outdated list never passes for a new one",
  );
  assert.deepEqual(
    dropped?.map(({ name }) => name),
    ["third"],
    "but the menu can tell what went with it",
  );

  close();
  event(7, { type: "commands_changed", thread: thread.id });
  assert.equal(names(), undefined, "a closed menu drops what is out of date");
  assert.equal(waiting.length, 8);
});

test("a menu left open through a lost connection asks again once live, for ten seconds more", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { machine, auth, start, sockets, watermark } = setup(t);
  auth.renew = async (item) => ({ ...item, features: ["commands"] });
  const first = await start();
  first.receive(initial());
  const { request: other } = auth;
  let asked = 0;
  auth.request = async (item, request) => {
    if (request.type !== "commands") return other(item, request);
    asked++;
    return lists([], false);
  };
  const place = { thread: thread.id, instance: null };
  const close = machine.commands.watch(place);
  await flush();
  t.mock.timers.tick(12_000);
  await flush();
  const before = asked;

  first.close();
  watermark(cursor(1));
  t.mock.timers.tick(2000);
  await flush();
  const second = sockets.at(-1)!;
  second.onopen?.();
  await flush();
  assert.deepEqual(second.sent, [{ after: cursor(0) }], "resumes without a new snapshot");
  assert.equal(asked, before, "not live yet");
  second.receive({
    type: "event",
    cursor: cursor(1),
    event: { type: "commands_changed", thread: thread.id },
  });
  await flush();
  assert.equal(machine.getState().sync, "live");
  assert.equal(asked, before + 1);
  assert.equal(machine.commands.get(place)?.status, "asking");
  close();
});

test("a caller giving up is not a lost connection, but revoked access still is", async (t) => {
  const { machine, auth, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  let error = new AuthError(0);
  auth.request = async () => {
    throw error;
  };
  await assert.rejects(machine.request({ type: "projects" }, AbortSignal.abort()));
  assert.equal(machine.getState().sync, "live");
  error = new RevokedError();
  await assert.rejects(machine.request({ type: "projects" }, AbortSignal.abort()));
  assert.equal(machine.getState().transport, "revoked");
});

test("a heartbeat ahead by a frame does not hide a live prompt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { start, machine, watermark } = setup(t);
  const socket = await start();
  socket.receive(initial());
  watermark(cursor(1));
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(machine.getState().sync, "live");
  socket.receive(delta(1, "ok"));
  t.mock.timers.tick(15001);
  assert.equal(socket.closed, false);
});

test("stream bursts share a checkpoint and backgrounding flushes the view and cursor together", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { start, machine, cache } = setup(t);
  const socket = await start();
  socket.receive(initial());
  const save = t.mock.method(cache, "save");
  for (let n = 1; n <= 20; n++) socket.receive(delta(n, "a"));
  assert.equal(save.mock.callCount(), 0);
  t.mock.timers.tick(500);
  assert.equal(save.mock.callCount(), 1);
  socket.receive(delta(21, "b"));
  machine.flush();
  const saved = cache.load(registration.id);
  assert.deepEqual(saved.cursor, cursor(21));
  assert.equal(saved.snapshot.turns[0].answer, "a".repeat(20) + "b");
});

test("streamed text changes only its own turn, so nothing else on screen has to render again", async (t) => {
  const { start, machine } = setup(t);
  const settled: Turn = { ...turn, turn: String(BigInt(turn.turn) - 1n), state: "failed" };
  const other: Turn = { ...turn, thread: "other", state: "failed" };
  const socket = await start();
  socket.receive(initial(0, { ...snapshot, turns: [settled, turn, other] }));
  const before = machine.threadTurns(turn.thread);
  const { failedThreads, snapshot: old } = machine.getState();
  assert.deepEqual(before.ids, [settled.turn, turn.turn]);

  socket.receive(delta(1, "more"));
  machine.flush();
  const after = machine.threadTurns(turn.thread);
  assert.equal(after.byId.get(turn.turn)?.answer, turn.answer + "more");
  assert.equal(after.ids, before.ids);
  assert.equal(after.byId.get(settled.turn), before.byId.get(settled.turn));
  assert.equal(machine.getState().snapshot.threads, old.threads);
  assert.equal(machine.getState().failedThreads, failedThreads);

  socket.receive({
    type: "event",
    cursor: cursor(2),
    event: { type: "turn", turn: { ...turn, turn: String(BigInt(turn.turn) + 1n) } },
  });
  assert.equal(machine.threadTurns(turn.thread).ids.length, 3);
});

test("offline history survives a host epoch but never fills the live view or revives removed threads", async (t) => {
  const { start, machine, cache, auth } = setup(t);
  const socket = await start();
  const idle = { ...turn, state: "done" as const };
  socket.receive(initial(0, { ...snapshot, turns: [idle] }));
  socket.receive({
    type: "resync",
    cursor: cursor(0, "e".repeat(32)),
    snapshot: { ...snapshot, turns: [] },
  });
  assert.deepEqual(machine.getState().snapshot.turns, []);
  assert.deepEqual(
    new Client(cache, auth, sampleFiles()).machine(registration.id).getState().snapshot.turns,
    [idle],
  );
  socket.receive({
    type: "event",
    cursor: cursor(1, "e".repeat(32)),
    event: { type: "threads", threads: [], removed: [thread.id] },
  });
  machine.stop();
  assert.deepEqual(
    new Client(cache, auth, sampleFiles()).machine(registration.id).getState().snapshot.turns,
    [],
  );
});

test("a thread keeps its saved turns through a new snapshot until its newest page connects to them", async (t) => {
  const { start, machine, auth } = setup(t);
  const socket = await start();
  const done = (n: number, answer = "") => ({
    ...turn,
    turn: String(n),
    state: "done" as const,
    answer,
  });
  const shown = () => machine.threadTurns(thread.id).ids.map(Number);
  const page = (turns: Turn[], more: boolean) => {
    auth.request = async () => ({
      type: "turns",
      cursor: machine.getState().cursor!,
      turns,
      more,
    });
    return machine.history(thread.id);
  };
  const restart = (epoch: string, latest: number) =>
    socket.receive({
      type: "resync",
      cursor: cursor(0, epoch.repeat(32)),
      snapshot: { ...snapshot, turns: [done(latest)] },
    });
  socket.receive(initial(0, { ...snapshot, turns: [1, 2, 3, 4, 5].map((n) => done(n)) }));

  restart("c", 6);
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(
    machine.getState().snapshot.turns.map(({ turn }) => turn),
    ["6"],
    "what the host has not confirmed since is only for the transcript",
  );
  assert.equal(machine.threadTurns(thread.id), machine.threadTurns(thread.id));
  auth.request = async () => ({ type: "error", message: "Busy" });
  await assert.rejects(machine.history(thread.id), RefusedError);
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6]);

  const summary = { files: 3, incomplete: false, with_others: 0 };
  socket.receive({
    type: "event",
    cursor: cursor(1, "c".repeat(32)),
    event: { type: "turn_changes", thread: thread.id, turn: "2", summary },
  });
  assert.equal(await page([done(4, "new"), done(5, "new"), done(6)], true), undefined);
  assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6]);
  assert.equal(machine.threadTurns(thread.id).byId.get("4")!.answer, "new");
  assert.deepEqual(machine.threadTurns(thread.id).byId.get("2")!.changes, summary);

  restart("d", 10);
  assert.equal(await page([done(9), done(10)], true), "9");
  assert.deepEqual(shown(), [9, 10]);
  restart("f", 11);
  assert.equal(await page([done(11)], true), "9");

  restart("e", 12);
  assert.deepEqual(shown(), [9, 10, 11, 12], "turns that were dropped do not come back");
  assert.equal(await page([done(12)], false), undefined, "the host has nothing older");
  assert.deepEqual(shown(), [12]);
});

test("what ran or waited in a saved turn is over once a new snapshot lacks it", async (t) => {
  const done = (n: number, change: Partial<Turn> = {}): Turn => ({
    ...turn,
    turn: String(n),
    state: "done",
    rows: [],
    queued: [],
    ...change,
  });
  const work = {
    id: "w",
    title: "Server",
    state: "running",
    preview: "",
    background: true,
  } as const;
  const underWay: Partial<Turn>[] = [
    { queued: [{ id: "q", text: "Next", state: "queued" }] },
    { rows: [{ type: "work", at: 0, work }] },
    {
      rows: [
        {
          type: "subagent",
          at: 0,
          id: "s",
          title: "Checks",
          state: "done",
          items: [{ type: "work", work }],
        },
      ],
    },
  ];
  for (const change of underWay) {
    const { start, machine, auth } = setup(t);
    const socket = await start();
    socket.receive(initial(0, { ...snapshot, turns: [done(1, change), done(2)] }));
    socket.receive(initial(1, { ...snapshot, turns: [done(2)] }));
    auth.request = async () => ({
      type: "turns",
      cursor: cursor(1),
      turns: [done(2)],
      more: true,
    });
    assert.equal(await machine.history(thread.id), "2", "the older turn is read again");
    assert.deepEqual(machine.threadTurns(thread.id).ids, ["2"]);
    assert.deepEqual(machine.getState().snapshot.turns, [done(2)]);
  }
});

test("a page that is still out keeps the changes that came meanwhile, whatever a later read of it does", async (t) => {
  const { start, machine, auth } = setup(t);
  const socket = await start();
  const older: Turn = { ...turn, turn: "1", state: "done", changes: null };
  const newest: Turn = { ...turn, turn: "2" };
  socket.receive(initial(0, { ...snapshot, turns: [newest] }));
  const pages: ((reply: Reply) => void)[] = [];
  auth.request = () => new Promise<Reply>((resolve) => pages.push(resolve));
  const first = machine.history(thread.id, "3");
  const second = machine.history(thread.id, "3", true);
  const summary = { files: 3, incomplete: false, with_others: 1 };
  socket.receive({
    type: "event",
    cursor: cursor(1),
    event: { type: "turn_changes", thread: thread.id, turn: "1", summary },
  });
  pages[1]!({ type: "error", message: "Unavailable" });
  await assert.rejects(second, RefusedError);
  pages[0]!({ type: "turns", cursor: cursor(0), turns: [older, newest], more: false });
  await first;
  assert.deepEqual(machine.getState().snapshot.turns[0]!.changes, summary);
});

test("history returns the page boundary even if an older active turn is already in the snapshot", async (t) => {
  const { start, machine, auth } = setup(t);
  const socket = await start();
  socket.receive(initial());
  auth.request = async () => ({
    type: "turns",
    cursor: cursor(0),
    turns: [
      { ...turn, turn: "137" },
      { ...turn, turn: "138" },
    ],
    more: true,
  });
  assert.equal(await machine.history(thread.id), "137");
});

test("correcting the clock permits a fresh explicit authentication without retrying the mutation", async (t) => {
  const { start, machine, auth, sockets } = setup(t);
  const socket = await start();
  socket.receive(initial());
  let sends = 0;
  auth.request = async (_, request) => {
    if (request.type === "projects") return { type: "projects", projects: [], cursor: cursor(0) };
    sends++;
    throw new RevokedError();
  };
  await assert.rejects(machine.request({ type: "seen", thread: thread.id }));
  assert.equal(machine.getState().transport, "revoked");
  machine.stop();
  machine.retryAuthentication();
  await flush();
  assert.equal(sockets.length, 1);
  machine.start();
  await flush();
  assert.equal(sockets.length, 1);
  machine.retryAuthentication();
  await flush();
  assert.equal(sockets.length, 2);
  sockets.at(-1)!.onopen?.();
  await flush();
  assert.equal(machine.getState().sync, "live");
  assert.equal(sends, 1);
});

test("a command that still runs beside an old turn is there again right after a relaunch", async (t) => {
  const { start, cache, auth } = setup(t);
  const work = {
    id: "w",
    title: "Server",
    state: "running",
    preview: "",
    background: true,
  } as const;
  const turns = Array.from({ length: 22 }, (_, i): Turn => ({
    ...turn,
    turn: String(i + 1),
    state: "done",
    queued: [],
    rows: i === 0 ? [{ type: "work", at: 0, work }] : [],
  }));
  (await start()).receive(initial(1, { ...snapshot, turns }));
  const { snapshot: saved } = new Client(cache, auth, sampleFiles())
    .machine(registration.id)
    .getState();
  assert.deepEqual(
    saved.turns.map((row) => row.turn),
    ["1", ...turns.slice(2).map((row) => row.turn)],
  );
});

test("evicting a refreshed turn never uncovers a stale offline copy", async (t) => {
  const { start, machine, cache, auth } = setup(t);
  const socket = await start();
  const idle = { ...turn, state: "done" as const, answer: "old" };
  socket.receive(initial(0, { ...snapshot, turns: [idle] }));
  socket.receive(initial(1, { ...snapshot, turns: [] }));
  auth.request = async () => ({
    type: "turns",
    cursor: cursor(1),
    turns: Array.from({ length: 21 }, (_, i) => ({
      ...idle,
      turn: String(i + 2),
      answer: "fresh",
    })),
    more: false,
  });
  await machine.history(thread.id);
  const cold = new Client(cache, auth, sampleFiles()).machine(registration.id).getState();
  assert.ok(cold.snapshot.turns.length > 0);
  assert.ok(cold.snapshot.turns.every((row) => row.answer === "fresh"));
});

test("a full SQLite database cannot crash a deferred checkpoint or advance the durable cursor alone", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, cache, db, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  db.exec("PRAGMA max_page_count = 1");
  const text = "x".repeat(16384);
  socket.receive(delta(1, text));
  t.mock.timers.tick(351);
  assert.equal(machine.getState().cacheFailed, true);
  assert.equal(machine.getState().sync, "live");
  assert.deepEqual(cache.load(registration.id).cursor, cursor(0));
  db.exec("PRAGMA max_page_count = 1024");
  machine.flush();
  assert.equal(machine.getState().cacheFailed, false);
  const saved = cache.load(registration.id);
  assert.deepEqual(saved.cursor, cursor(1));
  assert.equal(saved.snapshot.turns[0].answer, text);
});

test("foreground checks keep all live history pages on an unchanged socket and still detect a silent socket", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine, auth, start } = setup(t);
  const socket = await start();
  const idle = { ...snapshot, turns: [] };
  socket.receive(initial(0, idle));
  auth.request = async (_, req) => {
    assert.equal(req.type, "turns");
    const end = Number(req.before ?? "13");
    return {
      type: "turns",
      cursor: cursor(0),
      more: true,
      turns: [end - 2, end - 1].map((n) => ({
        ...turn,
        turn: String(n),
        state: "done" as const,
      })),
    };
  };
  await machine.history(thread.id);
  await machine.history(thread.id, "11");
  await machine.history(thread.id, "9");
  machine.resume();
  machine.resume();
  assert.deepEqual(socket.sent, [{}, {}]);
  socket.receive(initial(0, idle));
  assert.equal(machine.getState().sync, "live");
  assert.deepEqual(
    machine.getState().snapshot.turns.map((t) => t.turn),
    ["7", "8", "9", "10", "11", "12"],
  );
  machine.resume();
  t.mock.timers.tick(15001);
  assert.equal(socket.closed, true);
});

test("a draft stays editable when storage fills and saves its latest value on the next flush", (t) => {
  const { machine, cache, db } = setup(t);
  const key = "thread:example";
  db.exec("PRAGMA max_page_count = 1");
  const text = "x".repeat(16384);
  machine.draft(key, text);
  machine.draft(key, text + "y");
  assert.equal(machine.getState().drafts.get(key), text + "y");
  assert.equal(machine.getState().draftFailed, true);
  assert.equal(cache.drafts(registration.id).size, 0);
  db.exec("PRAGMA max_page_count = 1024");
  machine.flush();
  assert.equal(machine.getState().draftFailed, false);
  assert.equal(cache.drafts(registration.id).get(key), text + "y");
});

for (const timeout of [false, true]) {
  test(
    "a superseded history " + (timeout ? "timeout" : "reply") + " cannot disrupt a healthy stream",
    async (t) => {
      const { machine, start, auth } = setup(t);
      const socket = await start();
      socket.receive(initial());
      let resolve!: (reply: Reply) => void;
      let reject!: (error: Error) => void;
      auth.request = () =>
        new Promise((ok, fail) => {
          resolve = ok;
          reject = fail;
        });
      const first = machine.history(thread.id);
      const fresh = cursor(0, "c".repeat(32));
      if (timeout) machine.resume();
      socket.receive({ ...initial(), cursor: fresh });
      auth.request = async () => ({
        type: "turns",
        cursor: fresh,
        turns: [{ ...turn, turn: "1", state: "done" }],
        more: false,
      });
      await machine.history(thread.id);
      const subscriptions = socket.sent.length;
      if (timeout) reject(new AuthError(0));
      else
        resolve({
          type: "turns",
          cursor: cursor(0),
          turns: [turn],
          more: false,
        });
      await assert.rejects(first);
      assert.equal(machine.getState().sync, "live");
      assert.equal(socket.closed, false);
      assert.equal(socket.sent.length, subscriptions);
      assert.equal(machine.getState().snapshot.turns[0].turn, "1");
    },
  );
}

test("a failed oversized draft does not block an independent smaller edit", (t) => {
  const { machine, cache, db } = setup(t);
  machine.draft("small", "before");
  db.exec("PRAGMA max_page_count = 1");
  machine.draft("big", "d".repeat(16384));
  machine.draft("small", "after");
  assert.equal(cache.drafts(registration.id).get("small"), "after");
  assert.equal(machine.draftUnsaved("small"), false);
  assert.equal(machine.draftUnsaved("big"), true);
  assert.equal(machine.getState().unsavedDrafts.has("small"), false);
  assert.equal(machine.getState().unsavedDrafts.has("big"), true);
  assert.equal(machine.getState().draftFailed, true);
  const realDraft = cache.draft.bind(cache);
  let blockedKeys = new Set(["big", "other"]);
  cache.draft = (id, key, text) => {
    if (blockedKeys.has(key)) throw new Error("full");
    realDraft(id, key, text);
  };
  machine.draft("other", "ok");
  assert.equal(machine.getState().unsavedDrafts.has("other"), true);
  assert.equal(machine.getState().unsavedDrafts.has("big"), true);
  blockedKeys = new Set(["big"]);
  machine.flush();
  assert.equal(machine.getState().draftFailed, true);
  assert.equal(machine.getState().unsavedDrafts.has("other"), false);
  assert.equal(machine.getState().unsavedDrafts.has("big"), true);
  blockedKeys = new Set();
  db.exec("PRAGMA max_page_count = 1024");
  machine.flush();
  assert.equal(cache.drafts(registration.id).get("big")?.length, 16384);
  assert.equal(machine.getState().draftFailed, false);
  assert.equal(machine.getState().unsavedDrafts.has("big"), false);
  db.exec("PRAGMA max_page_count = 1");
  machine.draft("unsaved-before-discard", "d".repeat(16384));
  assert.equal(machine.getState().unsavedDrafts.has("unsaved-before-discard"), true);
  machine.discard();
  assert.equal(machine.getState().unsavedDrafts.size, 0);
});

test("a forgotten machine cannot restore a pending draft during screen cleanup or after re-pairing", async (t) => {
  const { machine, cache, db, client } = setup(t);
  db.exec("PRAGMA max_page_count = 1");
  machine.draft("private", "d".repeat(16384));
  assert.equal(machine.getState().draftFailed, true);
  await client.forget(registration.id);
  db.exec("PRAGMA max_page_count = 1024");
  machine.stop();
  assert.equal(cache.drafts(registration.id).size, 0);
  await client.pair("new");
  machine.stop();
  assert.equal(cache.drafts(registration.id).size, 0);
  assert.equal(client.machine(registration.id).getState().drafts.size, 0);
});

test("a reconnect racing successful removal cannot recreate the registration", async (t) => {
  const { machine, client, auth, sockets } = setup(t);
  let finish!: () => void;
  let renew!: () => void;
  auth.forget = () =>
    new Promise<void>((ok) => {
      finish = ok;
    });
  auth.renew = () =>
    new Promise<Registration>((ok) => {
      renew = () => ok(registration);
    });
  const removal = client.forget(registration.id);
  machine.start();
  finish();
  await removal;
  renew();
  await flush();
  assert.equal(client.list().length, 0);
  assert.equal(sockets.length, 0);
});

const newTarget = {
  type: "new",
  project: "p1",
  instance: "h",
  model: "m",
  effort: "high",
  mode: "plan",
} as const;

test("New thread choices survive a restart per machine and clear only with the message they were sent with", async (t) => {
  const { cache, client, machine, auth, db, sockets } = setup(t);
  const other = { ...registration, id: "c".repeat(32) };
  cache.register(other);
  const chosen = {
    project: "p1",
    harness: "h",
    model: "m",
    effort: "high",
    mode: "plan",
    switches: ["fast"],
  };
  const none = {
    project: null,
    harness: null,
    model: null,
    effort: null,
    mode: null,
    switches: [],
  };
  const saved = (id = registration.id) => readSelection(cache.drafts(id));
  machine.draft("new", "Plan a walk");
  machine.chooseNewThread({ project: "p1", harness: "h", model: "m" });
  machine.chooseNewThread({ effort: "high", mode: "plan", switches: ["fast"] });

  const restart = new Client(cache, auth, sampleFiles());
  const restored = restart.machine(registration.id);
  assert.deepEqual(readSelection(restored.getState().drafts), chosen);
  assert.equal(restored.getState().drafts.get("new"), "Plan a walk");
  assert.deepEqual(readSelection(client.machine(other.id).getState().drafts), none);

  t.after(() => restored.stop());
  restored.start();
  await flush();
  const socket = sockets.at(-1)!;
  socket.onopen?.();
  socket.receive(initial());
  let edit = () => {};
  auth.request = async () => {
    edit();
    return { type: "sent", thread: "t9" };
  };

  edit = () => restored.draft("new", "Plan a longer walk");
  assert.equal(await restored.sendNewThread(newTarget), "t9");
  assert.equal(cache.drafts(registration.id).get("new"), "Plan a longer walk");
  assert.deepEqual(saved(), chosen);

  edit = () => restored.chooseNewThread({ mode: "ask-first" });
  await restored.sendNewThread(newTarget);
  assert.equal(cache.drafts(registration.id).has("new"), false);
  assert.deepEqual(saved(), { ...chosen, mode: "ask-first" });

  edit = () => {};
  restored.draft("new", "Another");
  await restored.sendNewThread(newTarget);
  assert.equal(cache.drafts(registration.id).size, 0);

  for (const damaged of ["{", "null", "[]", '{"project":7,"gone":true}']) {
    db.prepare("INSERT OR REPLACE INTO drafts(machine,key,text) VALUES(?,?,?)").run(
      registration.id,
      "new:choices",
      damaged,
    );
    assert.deepEqual(saved(), none);
  }
  const { switches: _, ...older } = chosen;
  cache.draft(registration.id, "new:choices", JSON.stringify(older));
  assert.deepEqual(saved(), { ...chosen, switches: [] }, "saved by an app before switches");
});

test("a first message in flight cannot be sent twice and a lost confirmation stays visible until a deliberate resend", async (t) => {
  const { client, machine, auth, start } = setup(t);
  const socket = await start();
  socket.receive(initial());
  const sends: { resolve: (reply: Reply) => void; reject: (error: Error) => void }[] = [];
  auth.request = () => new Promise((resolve, reject) => sends.push({ resolve, reject }));
  const reopened = () => client.machine(registration.id);

  machine.draft("new", "Plan a walk");
  const first = machine.sendNewThread(newTarget);
  assert.equal(reopened().getState().newThread, "sending");
  assert.equal(await reopened().sendNewThread(newTarget), null);
  await flush();
  assert.equal(sends.length, 1);

  sends[0]!.reject(new Error("lost"));
  assert.equal(await first, null);
  assert.equal(reopened().getState().newThread, "idle");
  assert.equal(reopened().outbox.unconfirmed("new"), true);
  assert.equal(reopened().getState().drafts.get("new"), "Plan a walk");

  const again = reopened().sendNewThread(newTarget);
  await flush();
  assert.equal(sends.length, 2);
  sends[1]!.resolve({ type: "sent", thread: "t9" });
  assert.equal(await again, "t9");
  assert.equal(reopened().getState().newThread, "idle");
  assert.equal(reopened().getState().drafts.size, 0);
});

test("a confirmed first message clears its saved text and choices together or not at all", async (t) => {
  const { machine, cache, db, auth, start } = setup(t);
  auth.renew = async (item) => ({ ...item, features: ["attachments"] });
  const socket = await start();
  socket.receive(initial());
  auth.request = async () => ({ type: "sent", thread: "t9" });
  const saved = () => [...cache.drafts(registration.id).keys()].sort();

  for (const stuck of ["new", "new:choices", "new:staged", "new:unconfirmed"]) {
    machine.draft("new", "Plan a walk");
    machine.outbox.quote("new", "By the river");
    machine.chooseNewThread({ project: "p1" });
    db.exec(
      `CREATE TRIGGER stuck BEFORE DELETE ON drafts WHEN old.key = '${stuck}' BEGIN SELECT RAISE(ABORT, 'full'); END`,
    );
    await machine.sendNewThread(newTarget);
    assert.equal(machine.getState().drafts.size, 0);
    assert.equal(machine.getState().draftFailed, true);
    assert.deepEqual(saved(), ["new", "new:choices", "new:staged", "new:unconfirmed"]);
    machine.draft("new", "Next");
    machine.draft("thread:other", "Independent");
    machine.flush();
    assert.deepEqual(saved(), [
      "new",
      "new:choices",
      "new:staged",
      "new:unconfirmed",
      "thread:other",
    ]);
    assert.equal(cache.drafts(registration.id).get("new"), "Plan a walk");

    db.exec("DROP TRIGGER stuck");
    machine.flush();
    assert.equal(machine.getState().draftFailed, false);
    assert.deepEqual(saved(), ["new", "thread:other"]);
    assert.equal(cache.drafts(registration.id).get("new"), "Next");
    machine.draft("new", "");
    machine.draft("thread:other", "");
  }
});

test("a saved failed turn outlives a snapshot that lacks it, but its offer to retry doesn't", async (t) => {
  const { start, machine } = setup(t);
  const socket = await start();
  const failed: Turn = {
    ...turn,
    turn: "8",
    state: "failed",
    details: {
      started: 1,
      ended: 2,
      failure: null,
      retry: { warning: null, leaves_out: null, choose_model: true },
    },
  };
  const compacting: Turn = {
    ...turn,
    turn: "9",
    state: "done",
    rows: [{ type: "compaction", at: 0, id: "c", state: "running", started: 1, ended: null }],
  };
  socket.receive(initial(0, { ...snapshot, turns: [failed, compacting] }));
  socket.receive({
    type: "resync",
    cursor: cursor(0, "c".repeat(32)),
    snapshot: { ...snapshot, turns: [] },
  });
  const kept = { ...failed, details: { ...failed.details, retry: null } };
  assert.deepEqual(Array.from(machine.threadTurns(thread.id).byId.values()), [kept]);
  machine.stop();
  assert.deepEqual(machine.getState().snapshot.turns, [kept]);
});

test("found messages go with the access or the machine, and a search waits for the connection", async (t) => {
  const { auth, client, machine, sockets, start } = setup(t);
  auth.renew = async (item) => ({ ...item, features: ["history"] });
  const { request: other } = auth;
  let asked = 0;
  auth.request = async (item, request) => {
    if (request.type !== "search") return other(item, request);
    asked++;
    const part = { type: "message" as const };
    const match = { thread: thread.id, project: null, turn: "1", part, offset: 0, excerpt: "Hi" };
    return { type: "search_results", matches: [match], next: null };
  };
  machine.search.ask("hi", null, true);
  assert.equal(asked, 0);
  (await start()).receive(initial());
  await flush();
  assert.deepEqual([asked, machine.search.getState().pages.length], [1, 1]);
  const { renew } = auth;
  auth.renew = async () => {
    throw new RevokedError();
  };
  machine.reopen();
  await flush();
  assert.equal(machine.getState().transport, "revoked");
  assert.deepEqual(machine.search.getState().pages, []);
  auth.renew = renew;
  machine.retryAuthentication();
  await flush();
  sockets.at(-1)!.onopen?.();
  sockets.at(-1)!.receive(initial());
  await flush();
  assert.deepEqual([asked, machine.search.getState().pages.length], [2, 1]);
  await client.forget(registration.id);
  assert.deepEqual([machine.search.getState().text, machine.search.getState().pages], ["", []]);
});
