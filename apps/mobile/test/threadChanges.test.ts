import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { RefusedError, type MachineState } from "@crowbar/client-runtime";
import type { Instance, Reply, Request, Thread } from "@crowbar/contracts";
import { createChoiceStore } from "../src/features/choiceStore";
import { tapped } from "../src/features/composerAction";
import { createThreadChanges } from "../src/features/threadChanges";
import { choiceOf, threadMenu } from "../src/features/threadMenu";
import { createThreadTasks } from "../src/features/threadTasks";
import { harnesses } from "../src/preview/harnesses";
import { threadDetails } from "../src/preview/details";
import { thread } from "../src/preview/fixtures";

type Machine = Parameters<typeof createThreadChanges>[0];

/** A host whose answers and events come when the test says so. */
function desk(change: Partial<Thread> = {}) {
  const item = thread("t", "Thread", { instance: "codex", mode: "unrestricted", ...change });
  const listeners = new Set<() => void>();
  const asked: {
    request: Request;
    answer: (reply?: Reply) => void;
    refuse: () => void;
    /** Nobody knows whether the host did it. */
    lose: () => void;
  }[] = [];
  const reads: { end: () => void; fail: () => void }[] = [];
  let reopened = 0;
  let running = false;
  let state = {
    sync: "live",
    transport: "online",
    liveGeneration: 1,
    cursor: { epoch: "a", sequence: "1" },
    registration: { scopes: ["lever:read", "lever:operate"] },
    snapshot: { projects: [], threads: [item], turns: [] },
  } as unknown as MachineState;
  const machine: Machine = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    threadTurns: () =>
      running
        ? { ids: ["1"], byId: new Map([["1", { turn: "1", state: "running" } as never]]) }
        : { ids: [], byId: new Map() },
    request: (request) =>
      new Promise((resolve, reject) => {
        asked.push({
          request,
          answer: (reply = { type: "ok" }) => resolve(reply),
          refuse: () => reject(new RefusedError("Refused")),
          lose: () => reject(new Error("The connection changed.")),
        });
      }),
    history: () =>
      new Promise((resolve, reject) => {
        reads.push({ end: () => resolve(undefined), fail: () => reject(new Error("Lost")) });
      }),
    reopen() {
      reopened++;
      update({ sync: "cached", transport: "connecting" });
    },
  };
  function update(next: Partial<MachineState>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }
  function show(next: Partial<Thread>) {
    const threads = state.snapshot.threads.map((t) => ({ ...t, ...next }));
    update({ snapshot: { ...state.snapshot, threads } });
  }
  return {
    machine,
    asked,
    reads,
    update,
    show,
    reopened: () => reopened,
    /** What a new connection brings. */
    fresh(next: Partial<Thread>) {
      show(next);
      update({ sync: "live", transport: "online" });
    },
    run(on: boolean) {
      running = on;
    },
  };
}

const mode = (id: string) => ({ type: "mode", mode: id }) as const;

/** Whether a message would go out now, by the composer's own rule. */
function sends(changes: ReturnType<typeof createThreadChanges>) {
  return tapped("send", "t", changes.moment("t")) === "send";
}

test("no message goes out from a change of access until the thread shows it", async () => {
  const { machine, asked, show } = desk();
  const changes = createThreadChanges(machine);
  assert.equal(sends(changes), true);
  void changes.choose("t", mode("read-only"));
  assert.equal(sends(changes), false);
  let sent = 0;
  await changes.whileSending("t", async () => void sent++);
  asked[0]!.answer();
  await flush();
  assert.equal(sends(changes), false, "the host agreed, but the thread still shows full access");
  void changes.choose("t", mode("workspace-write"));
  assert.deepEqual([asked.length, sent], [1, 0], "one change at a time, and no message under it");
  show({ mode: "read-only" });
  assert.equal(changes.get("t"), undefined);
  assert.equal(sends(changes), true);
  void changes.choose("t", mode("unrestricted"));
  assert.equal(asked.length, 2, "undoing a change is compared with that change");
});

type Desk = ReturnType<typeof desk>;

test("a change ends by an answer, an event or a fresh thread, and says so if it was not made", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const endings: Record<string, [(d: Desk) => void, "done" | "failed" | "changing"]> = {
    "event first": [
      (d) => {
        d.show({ mode: "read-only" });
        d.asked[0]!.answer();
      },
      "done",
    ],
    refused: [(d) => d.asked[0]!.refuse(), "failed"],
    "lost answer to a change that was made": [
      (d) => {
        d.show({ mode: "read-only" });
        d.asked[0]!.lose();
      },
      "done",
    ],
    "no answer that is known": [(d) => d.asked[0]!.lose(), "changing"],
    "no event": [(d) => d.asked[0]!.answer(), "changing"],
    "another device's change": [
      (d) => {
        d.asked[0]!.answer();
        d.show({ mode: "workspace-write" });
      },
      "changing",
    ],
    "dropped socket": [
      (d) => {
        d.update({ sync: "cached", transport: "offline" });
        d.asked[0]!.lose();
      },
      "changing",
    ],
    "revoked access": [(d) => d.update({ sync: "cached", transport: "revoked" }), "done"],
    archived: [(d) => d.show({ archived: true }), "done"],
    "removed thread": [
      (d) => d.update({ snapshot: { projects: [], threads: [], turns: [] } }),
      "done",
    ],
  };
  for (const [name, [end, expected]] of Object.entries(endings)) {
    const host = desk();
    const changes = createThreadChanges(host.machine);
    const status = () => changes.get("t")?.status ?? "done";
    void changes.choose("t", mode("read-only"));
    end(host);
    await flush();
    t.mock.timers.tick(60_000);
    assert.equal(status(), expected, name);
    host.asked[0]!.answer();
    await flush();
    assert.equal(status(), expected, name + ", then a late answer");
    if (expected !== "changing") continue;
    host.fresh({});
    assert.equal(status(), "failed", name + ", then a fresh thread");
    host.show({ mode: "read-only" });
    assert.equal(status(), "done", name + ", and it shows after all");
  }
});

test("behind a stalled socket no message goes out until a fresh thread shows the access", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const strict = "read-only";
  const loose = "unrestricted";
  for (const [before, after] of [
    [strict, loose],
    [loose, strict],
  ] as const) {
    for (const outcome of ["answer", "lose"] as const) {
      for (const made of [true, false]) {
        const host = desk({ mode: before });
        const changes = createThreadChanges(host.machine);
        const name = `${before} to ${after}, ${outcome}, made: ${made}`;
        void changes.choose("t", mode(after));
        host.asked[0]![outcome]();
        await flush();
        t.mock.timers.tick(5000);
        assert.equal(host.reopened(), 1, name);
        assert.equal(sends(changes), false, name);

        host.update({ transport: "offline", sync: "cached" });
        t.mock.timers.tick(60_000);
        assert.equal(changes.moment("t").changing, true, name + ", and it did not connect");
        host.update({ transport: "online", sync: "syncing" });
        assert.equal(changes.moment("t").changing, true, name + ", and not caught up yet");
        host.fresh(made ? { mode: after } : {});
        assert.equal(changes.get("t")?.status, made ? undefined : "failed", name);
        assert.equal(sends(changes), true, name);
      }
    }
  }
});

test("undoing a change that failed is settled by a fresh thread, not by what it showed all along", async () => {
  for (const outcome of ["answer", "refuse", "lose"] as const) {
    const host = desk({ mode: "read-only" });
    const changes = createThreadChanges(host.machine);
    void changes.choose("t", mode("unrestricted"));
    host.asked[0]!.lose();
    await flush();
    host.fresh({});
    void changes.choose("t", mode("read-only"));
    host.asked[1]![outcome]();
    await flush();
    assert.equal(sends(changes), false, outcome);
    host.fresh({ mode: "unrestricted" });
    assert.equal(
      changes.get("t")?.status,
      "failed",
      outcome + ", and full access was on after all",
    );
  }
});

test("a change that failed can be asked for again, undone, or turn out to have worked", async () => {
  for (const next of ["read-only", "unrestricted"]) {
    const { machine, asked, fresh } = desk();
    const changes = createThreadChanges(machine);
    void changes.choose("t", mode("read-only"));
    asked[0]!.lose();
    await flush();
    fresh({});
    assert.equal(changes.get("t")?.status, "failed");
    void changes.choose("t", mode(next));
    assert.deepEqual(asked[1]?.request, { type: "set_mode", thread: "t", mode: next });
  }
  const { machine, asked, show } = desk();
  const changes = createThreadChanges(machine);
  void changes.choose("t", mode("read-only"));
  asked[0]!.refuse();
  await flush();
  show({ mode: "read-only" });
  assert.equal(changes.get("t"), undefined);
});

test("a refusal says nothing about a change before it whose outcome is unknown", async () => {
  const { machine, asked, fresh } = desk();
  const changes = createThreadChanges(machine);
  void changes.choose("t", mode("read-only"));
  asked[0]!.lose();
  await flush();
  fresh({});
  void changes.choose("t", mode("workspace-write"));
  asked[1]!.refuse();
  await flush();
  void changes.choose("t", mode("unrestricted"));
  assert.equal(asked.length, 3);
});

test("a switch that a restarted host has not read is checked by reading the thread, never taken as off", async () => {
  const unread = { details: threadDetails({ switches: null }) };
  const fast = (on: boolean) => ({ details: threadDetails({ switches: { fast: on } }) });
  const turn = (on: boolean) => ({ type: "switch", id: "fast", on }) as const;

  const unsure = desk(unread);
  void createThreadChanges(unsure.machine).choose("t", turn(false));
  assert.equal(unsure.asked.length, 1, "what is not known may still be on");

  type End = (host: ReturnType<typeof desk>) => void;
  const endings: Record<string, [End, string | undefined]> = {
    "it was made": [(host) => (host.show(fast(true)), host.reads[0]!.end()), undefined],
    "it was not made": [(host) => (host.show(fast(false)), host.reads[0]!.end()), "failed"],
    "still not read": [(host) => host.reads[0]!.end(), "failed"],
    "a read that failed": [(host) => host.reads[0]!.fail(), "failed"],
  };
  for (const [name, [end, expected]] of Object.entries(endings)) {
    const host = desk(fast(false));
    const changes = createThreadChanges(host.machine);
    void changes.choose("t", turn(true));
    host.asked[0]!.lose();
    await flush();
    host.fresh(unread);
    host.show({ title: "Renamed" });
    assert.deepEqual([host.reads.length, changes.get("t")?.status], [1, "changing"], name);
    assert.equal(sends(changes), false, name);
    end(host);
    await flush();
    assert.equal(changes.get("t")?.status, expected, name);
    assert.equal(sends(changes), true, name);
  }

  const host = desk(fast(false));
  const changes = createThreadChanges(host.machine);
  void changes.choose("t", turn(true));
  host.asked[0]!.lose();
  await flush();
  host.fresh(unread);
  host.update({ sync: "cached", transport: "offline" });
  host.reads[0]!.fail();
  await flush();
  assert.equal(changes.get("t")?.status, "changing", "a lost connection answers nothing");
  host.update({ liveGeneration: 2 });
  host.fresh({});
  assert.equal(host.reads.length, 2, "the next one asks again");
  host.update({ sync: "cached", transport: "offline" });
  host.update({ liveGeneration: 3 });
  host.fresh({});
  assert.equal(host.reads.length, 3, "also while a read of the last one hangs");
  host.reads[1]!.end();
  await flush();
  assert.equal(changes.get("t")?.status, "changing", "which then answers nothing");
  host.show(fast(true));
  assert.equal(changes.get("t"), undefined);
});

test("after a refusal the choice in use needs no request, and takes the failure away", async () => {
  const { machine, asked, reopened } = desk();
  const changes = createThreadChanges(machine);
  void changes.choose("t", mode("read-only"));
  asked[0]!.refuse();
  await flush();
  void changes.choose("t", mode("unrestricted"));
  assert.deepEqual([asked.length, reopened(), changes.get("t")], [1, 0, undefined]);
});

test("a choice from a menu that stayed open is checked as it arrives", () => {
  const cases: ((d: ReturnType<typeof desk>) => void)[] = [
    (d) => d.update({ sync: "cached" }),
    (d) => d.update({ transport: "offline" }),
    (d) => d.update({ registration: { scopes: ["lever:read"] } as never }),
    (d) => d.run(true),
    (d) => d.show({ working: true }),
    (d) => d.show({ archived: true }),
    (d) => d.show({ mode: "read-only" }),
  ];
  for (const change of cases) {
    const host = desk();
    const changes = createThreadChanges(host.machine);
    change(host);
    void changes.choose("t", mode("read-only"));
    assert.deepEqual(host.asked, [], String(change));
  }
});

test("access does not change under a message that is on its way", async () => {
  const { machine, asked } = desk();
  const changes = createThreadChanges(machine);
  let finish = () => {};
  const sending = changes.whileSending("t", () => new Promise((resolve) => (finish = resolve)));
  void changes.choose("t", mode("read-only"));
  assert.equal(asked.length, 0);
  finish();
  await sending;
  void changes.choose("t", mode("read-only"));
  assert.equal(asked.length, 1);
});

test("only this connection's own answer can be chosen from, and revoking drops every one", async () => {
  const { machine, asked, update } = desk();
  const store = createChoiceStore(machine);
  const reply = (instances: readonly Instance[]) =>
    ({ type: "choices", cursor: { epoch: "a", sequence: "1" }, instances }) as Reply;
  const ready = () => store.ready(null, "t").length;
  store.load(null, "t");
  asked[0]!.answer(reply(harnesses.slice(0, 1)));
  await flush();
  assert.equal(ready(), 1);

  store.load(null, "t");
  assert.equal(asked.length, 1, "known");
  store.load(null, "t", true);
  assert.equal(ready(), 1, "still usable while asked again");
  asked[1]!.answer(reply(harnesses));
  await flush();
  assert.equal(ready(), harnesses.length, "a harness that was slow is there now");
  store.load(null, "t", true);
  asked[2]!.refuse();
  await flush();
  assert.equal(ready(), harnesses.length, "asking again in vain loses nothing");
  store.load(null, "t", true);
  asked[3]!.answer(reply([]));
  await flush();
  assert.equal(ready(), 0, "nothing is offered any more");
  assert.equal(store.get('[null,"t"]')?.status, "failed", "so it can be asked for again");
  assert.equal(store.getNames().length, harnesses.length);

  update({ liveGeneration: 2 });
  assert.equal(ready(), 0);
  assert.equal(store.getNames().length, harnesses.length, "still names what is in use");
  store.load(null, "t");
  update({ transport: "revoked" });
  asked[4]!.answer(reply(harnesses));
  await flush();
  assert.deepEqual([store.getNames(), store.get('[null,"t"]')], [[], undefined]);
  store.load(null, "t", true);
  assert.equal(asked.length, 5);
});

const menuState = {
  operate: true,
  held: false,
  advanced: true,
  queued: false,
  underWay: false,
  forking: false,
  deleting: false,
};

test("a thread is finished only for the turns the person saw, and its record settles a lost answer", async () => {
  const seen = {
    details: threadDetails(),
    history: { turns: 3, closing: false, fork_of: null },
  };
  const { machine, asked, show } = desk(seen);
  const tasks = createThreadTasks(machine);
  /** The menu as it opens. It stays as it is while the thread changes. */
  const chosen = () => {
    const [item] = machine.getState().snapshot.threads;
    const menu = threadMenu(item!, { ...menuState, place: "row" });
    return choiceOf(menu.find(({ title }) => /finished|active/.test(title))!.id);
  };
  const finish = ({ turns, finished } = chosen()) => tasks.finish("t", turns, finished);
  const opened = chosen();
  show({ history: { ...seen.history, turns: 4 }, details: threadDetails({ finished: true }) });
  void finish(opened);
  assert.deepEqual(asked[0]!.request, { type: "finish", thread: "t", turns: 3, finished: true });
  show({ details: threadDetails() });
  asked[0]!.refuse();
  await flush();
  assert.equal(tasks.problems().get("t")?.text, "Refused");

  tasks.say("t", null);
  void finish();
  show({ details: threadDetails({ finished: true }) });
  asked[1]!.lose();
  await flush();
  assert.equal(tasks.problems().size, 0);

  void finish();
  asked.at(-1)!.lose();
  await flush();
  assert.match(tasks.problems().get("t")!.text, /Could not confirm/);
  show({ details: threadDetails() });
  assert.equal(tasks.problems().size, 0, "the record can come after the lost answer");
  show({ details: threadDetails({ finished: true }) });

  const active = finish();
  asked.at(-1)!.answer();
  assert.equal(await active, true, "the answer can come before the record");
});
