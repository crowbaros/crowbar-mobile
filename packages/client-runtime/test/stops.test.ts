import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Request, Turn, Work } from "@crowbar/contracts";
import { RefusedError, Stops, type MachineClient, type StopTarget } from "../src/index.ts";

const gaveUp = "The harness hasn’t stopped this command. Stop the thread to end all its work.";
const message: StopTarget = { kind: "message", thread: "t", turn: "3", id: "q1" };
const command: StopTarget = { kind: "command", thread: "t", turn: "3", id: "w1" };
const inSubagent: StopTarget = { ...command, id: "w2" };

const background = (id: string): Work => ({
  id,
  title: id,
  state: "running",
  preview: "",
  background: true,
});

function sampleTurn(): Turn {
  return {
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
}

type State = ReturnType<MachineClient["getState"]>;

/** Holds every request and read until the test answers it. */
function machine() {
  const listeners = new Set<() => void>();
  const asked: { request: Request; ok(): void; refuse(reason?: string): void; lose(): void }[] = [];
  const reads: { before?: string; ok(): void; fail(): void }[] = [];
  let state = {
    sync: "live",
    transport: "online",
    snapshotVersion: 1,
    liveGeneration: 1,
    registration: { scopes: ["lever:read", "lever:operate"], features: ["commands"] },
    snapshot: { projects: [], threads: [], turns: [sampleTurn()] },
  } as unknown as State;
  function update(change: Partial<State>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  const setTurn = (change: (turn: Turn) => Turn) =>
    update({ snapshot: { ...state.snapshot, turns: state.snapshot.turns.map(change) } });
  const stops = new Stops({
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    request: (request) =>
      new Promise((resolve, reject) =>
        asked.push({
          request,
          ok: () => resolve({ type: "ok" }),
          refuse: (reason = "Refused") => reject(new RefusedError(reason)),
          lose: () => reject(new Error("Lost")),
        }),
      ),
    history: (_thread, before) =>
      new Promise((resolve, reject) =>
        reads.push({
          before,
          ok: () => resolve(undefined),
          fail: () => reject(new Error("Lost")),
        }),
      ),
  });
  return {
    stops,
    asked,
    reads,
    update,
    state: () => state,
    drop: (id: string) =>
      setTurn((turn) => ({
        ...turn,
        queued: turn.queued.filter((item) => item.id !== id),
        rows: turn.rows.filter((row) => row.type !== "work" || row.work.id !== id),
      })),
    giveUp: () =>
      setTurn((turn) => ({
        ...turn,
        rows: turn.rows.map((row) =>
          row.type === "work" ? { ...row, work: { ...row.work, preview: gaveUp } } : row,
        ),
      })),
  };
}

type Machine = ReturnType<typeof machine>;
type Outcome = "under way" | "gone" | "missed" | { readonly failed: string | undefined };

function outcome({ stops }: Machine, target: StopTarget): Outcome {
  const state = stops.get(target);
  if (state?.status === "underWay") return "under way";
  if (state) return { failed: state.reason };
  return stops.missed(target.thread) ? "missed" : "gone";
}

const waysOut: [name: string, StopTarget, Outcome, (host: Machine) => Promise<void>][] = [
  [
    "ok only means asked",
    command,
    "under way",
    async (host) => {
      host.asked[0]!.ok();
      await flush();
      host.update({});
    },
  ],
  [
    "ok, then the command ends",
    command,
    "gone",
    async (host) => {
      host.asked[0]!.ok();
      await flush();
      host.drop("w1");
    },
  ],
  [
    "ok, then Lever gives up on the command",
    command,
    "gone",
    async (host) => {
      host.asked[0]!.ok();
      await flush();
      host.giveUp();
    },
  ],
  [
    "the event comes before the ok",
    message,
    "gone",
    async (host) => {
      host.drop("q1");
      assert.equal(outcome(host, message), "under way");
      host.asked[0]!.ok();
      await flush();
    },
  ],
  [
    "the message went out before it was refused",
    message,
    "missed",
    async (host) => {
      host.drop("q1");
      host.asked[0]!.refuse();
      await flush();
    },
  ],
  [
    "a refused message turns out to be gone",
    message,
    "missed",
    async (host) => {
      host.asked[0]!.refuse();
      await flush();
      assert.equal(host.reads[0]!.before, "4");
      host.drop("q1");
      host.reads[0]!.ok();
      await flush();
    },
  ],
  [
    "a refused message still waits",
    message,
    { failed: "The disk is full." },
    async (host) => {
      host.asked[0]!.refuse("The disk is full.");
      await flush();
      host.reads[0]!.ok();
      await flush();
    },
  ],
  [
    "another device has already asked the command to stop",
    command,
    "under way",
    async (host) => {
      host.asked[0]!.refuse();
      await flush();
      host.reads[0]!.ok();
      await flush();
    },
  ],
  [
    "the answer is lost, and nothing is known while offline",
    command,
    "under way",
    async (host) => {
      host.update({ sync: "cached", transport: "offline" });
      host.asked[0]!.lose();
      await flush();
      assert.equal(host.reads.length, 0);
    },
  ],
  [
    "the answer is lost and the command still runs",
    command,
    { failed: undefined },
    async (host) => {
      host.update({ sync: "cached" });
      host.asked[0]!.lose();
      await flush();
      host.update({ sync: "live", liveGeneration: 2 });
      host.reads[0]!.ok();
      await flush();
    },
  ],
  [
    "a read that is cut off is made again",
    command,
    "gone",
    async (host) => {
      host.asked[0]!.lose();
      await flush();
      host.update({ sync: "cached" });
      host.reads[0]!.fail();
      await flush();
      assert.equal(host.reads.length, 1);
      host.update({ sync: "live", liveGeneration: 2 });
      assert.equal(host.reads.length, 2);
      host.drop("w1");
      host.reads[1]!.ok();
      await flush();
    },
  ],
  [
    "a read that fails is not repeated without end",
    command,
    { failed: undefined },
    async (host) => {
      host.asked[0]!.lose();
      await flush();
      host.reads[0]!.fail();
      await flush();
      assert.equal(host.reads.length, 1);
    },
  ],
  [
    "access is revoked",
    command,
    "gone",
    async (host) => {
      host.update({ sync: "cached", transport: "revoked" });
      host.asked[0]!.lose();
      await flush();
    },
  ],
];

test("a stop stays under way until its turn settles it, whatever becomes of the answer", async () => {
  for (const [name, target, expected, run] of waysOut) {
    const host = machine();
    void host.stops.ask([target]);
    void host.stops.ask([target]);
    assert.equal(outcome(host, target), "under way", name);
    assert.equal(host.asked.length, 1, name);
    await run(host);
    assert.deepEqual(outcome(host, target), expected, name);
  }
});

test("several commands are asked one at a time, and nothing else is touched", async () => {
  const host = machine();
  void host.stops.ask([command, inSubagent]);
  assert.equal(outcome(host, inSubagent), "under way");
  assert.equal(host.asked.length, 1);
  host.asked[0]!.ok();
  await flush();
  assert.deepEqual(
    host.asked.map(({ request }) => request),
    [
      { type: "stop_command", thread: "t", work: "w1" },
      { type: "stop_command", thread: "t", work: "w2" },
    ],
  );
  host.drop("w1");
  assert.equal(outcome(host, command), "gone");
  assert.equal(outcome(host, inSubagent), "under way");
  assert.equal(host.stops.get(message), undefined);
});

test("nothing is asked for without a live connection, the right to change threads or a host that can", () => {
  const refusals: ((state: State) => Partial<State>)[] = [
    () => ({ sync: "cached" }),
    ({ registration }) => ({ registration: { ...registration, scopes: ["lever:read"] } }),
    ({ registration }) => ({ registration: { ...registration, features: [] } }),
  ];
  for (const change of refusals) {
    const host = machine();
    host.update(change(host.state()));
    void host.stops.ask([message]);
    assert.equal(host.asked.length, 0);
    assert.equal(host.stops.get(message), undefined);
  }
});
