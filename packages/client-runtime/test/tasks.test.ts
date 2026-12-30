import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Reply, Request, Task, Wait } from "@crowbar/contracts";
import { Endings, isActive, type EndingTarget } from "../src/index.ts";
import { desk, random } from "./desk.ts";

const SEEDS = 800;
const PAGE = 2;

function taskOf(id: string, group: string, turn: number, position: number): Task {
  return {
    ...{ id, group, position, turn: String(turn), purpose: id, state: "starting" },
    ...{ start_status: null, instance: "h1", model: "m1", effort: null, child: null, paired: null },
    ...{ waiting: false, independent: false, excerpt: null, error: null, ended: null },
    ...{ activity: "0", started: String(1_800_000_000 + turn) },
  };
}

function waitOf(id: string): Wait {
  return {
    ...{ id, thread: "a", on: "session", what: "Jobs", note: null, repeat: false },
    ...{ held: null, next: null, ends_session_jobs: true },
  };
}

/** A host that gives work to delegates, and makes its answers at another time than they arrive. */
async function delegating(t: TestContext, pick: (below: number) => number, groups: number) {
  const tasks: Task[] = [];
  const waits: Wait[] = [];
  let made = 0;
  let newest = 1;
  /** Task events only come to a connection that has asked for them, and a replay leaves nothing out. */
  let watched = false;
  const host = await desk(t, ["a"], {
    features: ["commands", "delegation"],
    waits: () => waits,
    replays: true,
  });
  type Pending = ReturnType<typeof host.pending>[number];
  const answers = new Map<Pending, Reply>();

  function tell(task: Task) {
    if (watched) host.emit({ type: "task", thread: "a", task: structuredClone(task) });
  }
  function change(task: Task | undefined, to: Partial<Task>) {
    if (!task) return;
    Object.assign(task, to, { activity: String(Number(task.activity) + 1) });
    tell(task);
  }
  function add() {
    newest += pick(2);
    // Work that goes on beside a newer turn can still give some away.
    const turn = pick(3) ? newest : 1 + pick(newest);
    const group = `g${++made}`;
    const size = 1 + pick(3);
    const members = Array.from({ length: size }, (_, i) => taskOf(`${group}-${i}`, group, turn, i));
    // Lever records all of a group before it tells of the first.
    tasks.push(...members);
    members.forEach(tell);
  }
  function listed(): string[] {
    return Array.from(new Set(tasks.map(({ group }) => group))).reverse();
  }
  function answer(request: Request): Reply {
    const cursor = host.cursor();
    if (request.type === "waits") return { type: "waits", cursor, waits: [...waits] };
    if (request.type !== "tasks") return { type: "ok" };
    watched = true;
    const older = listed().filter(
      (group) => request.before === null || Number(group.slice(1)) < Number(request.before),
    );
    const page = older.slice(0, PAGE);
    return {
      ...{ type: "tasks", cursor, thread: "a" },
      tasks: structuredClone(page.flatMap((id) => tasks.filter(({ group }) => group === id))),
      before: older.length > PAGE ? page.at(-1)!.slice(1) : null,
    };
  }
  for (let i = 0; i < groups; i++) add();
  return {
    ...{ host, tasks, waits, change, add },
    connect() {
      host.drop();
      host.allow();
      host.machine.retryAuthentication();
      return host.connect();
    },
    restart() {
      host.drop();
      host.restartUnseen();
      watched = false;
    },
    /** Works out an answer without sending it. */
    think(item: Pending | undefined) {
      if (item && !answers.has(item)) answers.set(item, answer(item.request));
    },
    arrive(item: Pending | undefined) {
      if (!item) return;
      const reply = answers.get(item) ?? answer(item.request);
      answers.delete(item);
      item.settle(reply);
    },
  };
}

test("whatever comes late, twice or after a restart, a thread's tasks end as the host's and never go back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) {
    const pick = random(seed);
    const desktop = await delegating(t, pick, 1 + pick(6));
    const { host, tasks, change } = desktop;
    const store = host.machine.tasks;
    const steps: string[] = [];
    const at = () => `seed ${seed}: ${steps.join(", ")}`;
    const seen = new Map<string, number>();
    let leave: (() => void) | undefined = store.watch("a");
    const some = <T>(items: readonly T[]) => items[pick(items.length)];
    const actions: Record<string, () => unknown> = {
      think: () => desktop.think(some(host.pending())),
      arrive: () => desktop.arrive(some(host.pending())),
      lose: () => some(host.pending())?.settle(host.lost()),
      "change a task": () => change(some(tasks), {}),
      "end a task": () => change(some(tasks), { state: "done" }),
      "give work": desktop.add,
      "leave or open": () => {
        leave?.();
        leave = leave ? undefined : store.watch("a");
      },
      "read again": () => void store.read("a").catch(() => {}),
      lag: host.lag,
      "catch up": host.catchUp,
      drop: host.drop,
      restart: desktop.restart,
      revoke: host.revoke,
      connect: desktop.connect,
    };
    const names = [
      ...Object.keys(actions),
      ...["arrive", "arrive", "change a task", "change a task", "read again", "lag", "connect"],
    ];
    let problem: string | undefined;
    // At every change, because a later event can hide what an earlier one did.
    store.subscribe(() => {
      for (const { id, activity } of store.all("a") ?? []) {
        if (Number(activity) < (seen.get(id) ?? 0)) problem ??= `${id} went back`;
        seen.set(id, Number(activity));
      }
      for (const { turn } of tasks)
        for (const group of store.ofTurn("a", turn)) {
          if (!store.isWhole("a", group.id)) continue;
          const whole = tasks.filter((task) => task.group === group.id).length;
          if (group.tasks.length < whole)
            problem ??= `${group.id} passes for whole, but lacks a task`;
        }
    });
    const check = () => assert.equal(problem, undefined, at());
    for (let step = 0; step < 50; step++) {
      const name = names[pick(names.length)]!;
      steps.push(name);
      await actions[name]!();
      await flush();
      check();
    }
    steps.push("quiet");
    await desktop.connect();
    leave ??= store.watch("a");
    if (store.status("a") === "failed") void store.read("a");
    for (const _ of Array(40)) {
      desktop.arrive(host.pending()[0]);
      await flush();
      check();
    }
    assert.equal(store.status("a"), "ready", at());
    const known = (own: readonly Task[]) => own.map(({ id, activity }) => [id, activity]);
    for (let turn = 1; turn <= Math.max(...tasks.map((task) => Number(task.turn))); turn++) {
      const shown = store.ofTurn("a", String(turn)).flatMap((group) => group.tasks);
      const own = tasks.filter((task) => task.turn === String(turn));
      assert.deepEqual(known(shown), known(own), `Turn ${turn}. ${at()}`);
      for (const { group } of own)
        assert.ok(store.isWhole("a", group), `${group} has no Stop. ${at()}`);
    }
    host.machine.stop();
  }
});

test("an end is asked for once, fails only if the host still has it, and never waits for another of the same ID", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) {
    const pick = random(seed);
    const desktop = await delegating(t, pick, 2 + pick(4));
    const { host, tasks, waits, change } = desktop;
    const { machine } = host;
    const steps: string[] = [];
    const at = () => `seed ${seed}: ${steps.join(", ")}`;
    const targets: EndingTarget[] = [
      { kind: "wait", thread: "a", id: "jobs" },
      { kind: "group", thread: "a", id: tasks[0]!.group },
      { kind: "task", thread: "a", id: tasks.at(-1)!.id },
    ];
    const stands = ({ kind, id }: EndingTarget) =>
      kind === "wait"
        ? waits.some((wait) => wait.id === id)
        : tasks.some((task) =>
            kind === "group"
              ? task.group === id && isActive(task)
              : task.id === id && isActive(task),
          );
    const endings = new Endings(machine, (target, failure) => {
      if (failure.cause !== "unconfirmed")
        assert.ok(stands(target), `${target.kind} failed, though it is gone. ${at()}`);
    });
    const sent = new Set<object>();
    /** Waits that the host has ended, while its answer is still on its way. */
    const ended = new Set<object>();
    let asks = 0;
    const state = () => targets.map((target) => endings.get(target)?.status);
    let before = state();
    let lost: string | undefined;
    endings.subscribe(() => {
      const now = state();
      const { transport } = machine.getState();
      targets.forEach((target, i) => {
        // A wait can give way to another with its ID.
        if (before[i] && !now[i] && transport !== "revoked" && target.kind !== "wait")
          if (stands(target)) lost ??= `${target.kind} was dropped, though it goes on`;
      });
      before = now;
    });
    let leave: (() => void) | undefined = machine.tasks.watch("a");
    waits.push(waitOf("jobs"));
    host.emit({ type: "waits", waits: [...waits], removed: [] });
    function startJobs() {
      if (waits.length) return;
      waits.push(waitOf("jobs"));
      host.emit({ type: "waits", waits: [...waits], removed: [] });
    }
    function end({ kind, id }: EndingTarget) {
      if (kind === "wait") {
        if (waits.splice(0).length) host.emit({ type: "waits", waits: [], removed: ["jobs"] });
      } else
        for (const task of tasks)
          if ((task.group === id || task.id === id) && isActive(task))
            change(task, { state: "stopped" });
    }
    const requested = ({ request }: ReturnType<typeof host.pending>[number]) =>
      targets.find(
        ({ kind }) =>
          kind ===
          { end_wait: "wait", stop_group: "group", withdraw_task: "task" }[
            request.type as "end_wait"
          ],
      );
    const some = <T>(items: readonly T[]) => items[pick(items.length)];
    const actions: Record<string, () => unknown> = {
      ask: () => {
        const target = some(targets)!;
        const before = endings.get(target)?.status;
        void endings.ask(target);
        if (before !== "underWay" && endings.get(target)?.status === "underWay") asks++;
      },
      arrive: () => {
        const item = some(host.pending());
        const target = item && requested(item);
        // Lever ends a wait before it agrees, and a task may take longer.
        if (target && !ended.has(item) && (target.kind === "wait" || pick(2))) end(target);
        desktop.arrive(item);
      },
      "end a wait and answer later": () => {
        const item = host.pending().find(({ request }) => request.type === "end_wait");
        if (!item || ended.has(item)) return;
        ended.add(item);
        end(targets[0]!);
      },
      "take a new snapshot": () => void machine.refresh(),
      "do it and lose the answer": () => {
        const item = some(host.pending());
        const target = item && requested(item);
        if (target) end(target);
        item?.settle(host.lost());
      },
      lose: () => some(host.pending())?.settle(host.lost()),
      refuse: () => some(host.pending())?.settle({ type: "error", message: "Not now." }),
      "end by itself": () => end(some(targets)!),
      "start jobs": startJobs,
      "leave or open": () => {
        leave?.();
        leave = leave ? undefined : machine.tasks.watch("a");
      },
      lag: host.lag,
      "catch up": host.catchUp,
      drop: host.drop,
      restart: desktop.restart,
      revoke: host.revoke,
      connect: desktop.connect,
    };
    const names = [
      ...Object.keys(actions),
      ...["ask", "ask", "arrive", "arrive", "start jobs", "start jobs", "connect"],
      ...["lag", "lag", "do it and lose the answer", "end a wait and answer later"],
    ];
    function check() {
      for (const item of host.pending()) if (requested(item)) sent.add(item);
      assert.equal(lost, undefined, at());
      assert.ok(sent.size <= asks, `Sent ${sent.size} times for ${asks}. ${at()}`);
    }
    for (let step = 0; step < 50; step++) {
      const name = names[pick(names.length)]!;
      steps.push(name);
      await actions[name]!();
      await flush();
      check();
    }
    steps.push("quiet");
    await desktop.connect();
    if (machine.tasks.status("a") === "failed") void machine.tasks.read("a").catch(() => {});
    for (const _ of Array(30)) {
      const [item] = host.pending();
      const target = item && requested(item);
      if (target && !ended.has(item)) end(target);
      desktop.arrive(item);
      await flush();
      check();
    }
    const [jobs, group] = targets as [EndingTarget, EndingTarget];
    assert.notEqual(endings.get(jobs)?.status, "underWay", at());
    if (!stands(group)) assert.equal(endings.get(group), undefined, at());
    // A new connection is needed to hear that this device was removed.
    startJobs();
    await flush();
    void endings.ask(jobs);
    assert.equal(endings.get(jobs)?.status, "underWay", at());
    await host.revoke();
    assert.equal(machine.getState().transport, "revoked", at());
    for (const target of targets) assert.equal(endings.get(target), undefined, at());
    assert.equal(machine.tasks.all("a"), undefined, at());
  }
});

test("an agreement that comes late says nothing about jobs that began since", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const begunAnew of [true, false]) {
    const waits = [waitOf("jobs")];
    const host = await desk(t, ["a"], { features: ["delegation"], waits: () => waits });
    const failures: unknown[] = [];
    const endings = new Endings(host.machine, (_, failure) => failures.push(failure));
    const jobs = { kind: "wait", thread: "a", id: "jobs" } as const;
    const pending = (type: Request["type"]) =>
      host.pending().filter(({ request }) => request.type === type);
    void endings.ask(jobs);
    const [asked] = pending("end_wait");
    // A new snapshot, from before the end or with new jobs. The event of the end never comes with one.
    await host.connect();
    asked!.settle({ type: "ok" });
    await flush();
    assert.equal(endings.get(jobs)?.status, "underWay");
    pending("waits")[0]!.settle({
      type: "waits",
      cursor: host.cursor(),
      waits: begunAnew ? [...waits] : [],
    });
    await flush();
    assert.equal(endings.get(jobs)?.status, begunAnew ? undefined : "underWay");
    if (!begunAnew) host.emit({ type: "waits", waits: [], removed: ["jobs"] });
    assert.equal(endings.get(jobs), undefined);
    assert.deepEqual(failures, []);
    void endings.ask(jobs);
    assert.equal(pending("end_wait").length, begunAnew ? 1 : 0, "the new jobs can be stopped");
  }
});

test("a group is not stopped while nobody knows what else is in it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, tasks, connect, arrive } = await delegating(t, random(1), 1);
  const { machine } = host;
  const endings = new Endings(machine);
  const group = { kind: "group", thread: "a", id: tasks[0]!.group } as const;
  const stops = () => host.pending().filter(({ request }) => request.type === "stop_group").length;
  machine.tasks.watch("a");
  arrive(host.pending()[0]);
  await flush();
  await connect();
  assert.equal(machine.tasks.status("a"), "reading");
  void endings.ask(group);
  assert.equal(stops(), 0);
  arrive(host.pending()[0]);
  await flush();
  void endings.ask(group);
  assert.equal(stops(), 1);
});

test("a new group has no Stop until a read has given all of its tasks", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, arrive } = await delegating(t, random(1), 1);
  const store = host.machine.tasks;
  store.watch("a");
  arrive(host.pending()[0]);
  await flush();
  assert.equal(store.status("a"), "ready");
  const members = [taskOf("n-0", "new", 9, 0), taskOf("n-1", "new", 9, 1)];
  const endings = new Endings(host.machine);
  const group = { kind: "group", thread: "a", id: "new" } as const;
  // Lever has made both, and has told of one.
  host.emit({ type: "task", thread: "a", task: members[0]! });
  assert.equal(store.ofTurn("a", "9")[0]?.tasks.length, 1);
  void endings.ask(group);
  assert.deepEqual(
    host.pending().map(({ request }) => request.type),
    ["tasks"],
    "read once, and nothing is stopped",
  );
  // Another one comes while that read is out, whose answer is from before it.
  const later = taskOf("m-0", "later", 9, 0);
  const cursor = host.cursor();
  host.emit({ type: "task", thread: "a", task: later });
  assert.equal(host.pending().length, 1);
  const answer = (at: typeof cursor, tasks: Task[]) =>
    host.pending()[0]!.settle({ type: "tasks", cursor: at, thread: "a", tasks, before: null });
  answer(cursor, members);
  await flush();
  assert.deepEqual([store.isWhole("a", "new"), store.isWhole("a", "later")], [true, false]);
  answer(host.cursor(), [later, ...members]);
  await flush();
  assert.equal(store.isWhole("a", "later"), true);
  assert.equal(host.pending().length, 0, "and not again");
  void endings.ask(group);
  assert.equal(host.pending()[0]?.request.type, "stop_group");
});

test("a group has no Stop while its reply is ahead of the events", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, tasks, waits, arrive } = await delegating(t, random(1), 1);
  const { machine } = host;
  const endings = new Endings(machine);
  const { group: id } = tasks[0]!;
  const group = { kind: "group", thread: "a", id } as const;
  machine.tasks.watch("a");
  host.lag();
  waits.push(waitOf("jobs"));
  host.emit({ type: "waits", waits: [...waits], removed: [] });
  arrive(host.pending()[0]);
  await flush();
  // All tasks are here, and the jobs that would end with them are not.
  assert.ok(machine.tasks.all("a")?.length);
  assert.equal(machine.getState().snapshot.waits?.length, 0);
  assert.equal(machine.tasks.isWhole("a", id), false);
  void endings.ask(group);
  assert.equal(host.pending().length, 0);
  let known: number | undefined;
  machine.tasks.subscribe(() => {
    if (machine.tasks.isWhole("a", id)) known ??= machine.getState().snapshot.waits?.length;
  });
  host.catchUp();
  assert.equal(known, 1, "the Stop comes together with what it has to ask about");
  void endings.ask(group);
  assert.equal(host.pending()[0]?.request.type, "stop_group");
});
