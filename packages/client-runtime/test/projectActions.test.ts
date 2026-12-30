import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { inspect } from "node:util";
import {
  Thread,
  type Cursor,
  type ProjectRun,
  type Reply,
  type Request,
  type RunStatus,
} from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import { AuthError, isAtWork, type ActionRun, type ActionText } from "../src/index.ts";
import { ProjectActions } from "../src/projectActions.ts";
import { random } from "./desk.ts";
import { projectDesk, type Pending } from "./projectDesk.ts";

const SEEDS = 1500;
const ACTIONS = ["test", "build"];
const COPIES = [null, "c1"];
const refused = (message: string): Reply => ({ type: "error", message });
const isOver = ({ status }: ProjectRun) => status !== "starting" && status !== "running";

test("a run goes out once for each time it is asked for, and the host's runs are the ones shown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
  assert.ok(maybes > 100);
});

let maybes = 0;

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  let runs: ProjectRun[] = [];
  let count = 0;
  /** The host keeps an action's ID when it is edited. One without a text is removed. */
  const texts = new Map<string, ActionText | null>(
    ACTIONS.map((id) => [id, { name: id, command: `${id} 1` }]),
  );
  let edits = 1;
  const listed = () => ({
    revision: `r${edits}`,
    actions: ACTIONS.flatMap((id) => {
      const text = texts.get(id);
      return text ? [{ id, ...text, copy_setup: false }] : [];
    }),
    runs: runs.filter((item) => !isOver(item) || texts.get(item.action)),
  });
  /** What is true of each run, whatever the phone has heard. */
  const began = new Map<string, { text: ActionText; epoch: string }>();
  /** The host's answer as of when a read reached it. */
  const reads = new Map<Request, { cursor: Cursor } & ReturnType<typeof listed>>();
  const host = await projectDesk(t, (request) => {
    if (request.type === "project_actions")
      reads.set(request, { cursor: host.cursor(), ...listed() });
  });
  const { machine } = host;
  const { actions } = machine;
  let unwatch = actions.watch("p");
  let watched = true;
  /** What the person asked for and has not been told the end of. */
  const asked = new Map<Request, { readonly run?: string }>();
  const over = new Set<string>();
  /** Runs that an answer named, and only those are this device's. */
  const mine = new Set<string>();
  const named = new Set<string>();
  let calls = 0;
  const generation = () => {
    const { sync, liveGeneration } = machine.getState();
    return sync === "live" ? liveGeneration : -1;
  };
  /** An answer on another connection than its request counts for nothing. */
  const sentOn = new Map<Request, number>();

  function put(next: ProjectRun) {
    const same = (other: ProjectRun) => other.action === next.action && other.copy === next.copy;
    runs = runs.filter(
      (other) => other.id !== next.id && !(isOver(next) && isOver(other) && same(other)),
    );
    runs = [...runs, next];
    host.publish({ type: "project_run", run: next });
  }
  function begin(action: string, copy: string | null): ProjectRun {
    const next: ProjectRun = {
      id: `r${++count}`,
      project: "p",
      action,
      copy,
      status: "running",
      elapsed_ms: 0,
      exit_code: null,
      diagnostic: null,
      stdout: "",
      stderr: "",
      cut: false,
    };
    began.set(next.id, { text: texts.get(action)!, epoch: host.cursor().epoch });
    put(next);
    return next;
  }
  const of = (type: Request["type"]) =>
    host.pending().filter(({ request }) => request.type === type);
  const one = <Item>(items: readonly Item[]) => items[pick(items.length || 1)];
  const shown = () => actions.get("p").runs;
  const askedAt = (action: string, copy: string | null) =>
    actions.get("p").asks.find((item) => item.action === action && item.copy === copy)?.ask.status;
  const isOld = ({ request }: Pending) =>
    request.type === "run_action" &&
    (request.revision !== `r${edits}` || !texts.get(request.action));
  /** The request reaches the host, which starts the run there or not. */
  function arrive(item: Pending, starts = true) {
    const { request } = item;
    if (request.type !== "run_action" || !starts) return undefined;
    const known = asked.get(request);
    if (known?.run) return known.run;
    if (isOld(item)) return undefined;
    const made = begin(request.action, request.copy).id;
    asked.set(request, { run: made });
    return made;
  }
  function answerRead(item: Pending | undefined) {
    if (!item) return;
    if (item.request.type === "project_copies")
      return item.settle({
        type: "project_copies",
        cursor: host.cursor(),
        copies: [],
        before: null,
      });
    const reply = reads.get(item.request);
    if (reply)
      item.settle({
        type: "project_actions",
        ...reply,
      });
  }

  const moves: Record<string, () => unknown> = {
    ask() {
      const before = of("run_action").length;
      const place = { project: "p", action: one(ACTIONS)!, copy: one(COPIES)! };
      const { revision, actions: read } = actions.get("p");
      const as = read?.find(({ id }) => id === place.action);
      if (!as || !revision) return;
      void actions.run({ ...place, revision, as });
      const out = of("run_action");
      calls += out.length - before;
      if (out.length > before) sentOn.set(out.at(-1)!.request, generation());
      const keys = out.flatMap(({ request }) =>
        request.type === "run_action" ? [JSON.stringify([request.action, request.copy])] : [],
      );
      assert.equal(new Set(keys).size, keys.length, `Two out for one place. ${at()}`);
    },
    "start, without an answer yet": () => {
      const item = one(of("run_action"));
      if (item) arrive(item);
    },
    "start and answer": () => {
      const item = one(of("run_action"));
      const made = item && arrive(item);
      if (made) named.add(made);
      if (made) item.settle({ type: "run", run: made });
      if (made && sentOn.get(item.request) === generation()) mine.add(made);
    },
    "refuse the run": () => {
      const item = one(of("run_action"));
      if (item && !asked.get(item.request)) item.settle(refused("This action changed."));
    },
    "lose the answer": async () => {
      const item = one(of("run_action"));
      if (item?.request.type !== "run_action") return;
      const { action, copy } = item.request;
      arrive(item, pick(2) === 0);
      const slow = "This action did not start in time. Try again.";
      item?.settle([new AuthError(0), new AuthError(503), refused(slow)][pick(3)]!);
      await host.settled();
      assert.notEqual(askedAt(action, copy), "refused", at());
    },
    "run elsewhere": () => {
      const action = one(ACTIONS)!;
      if (texts.get(action)) begin(action, one(COPIES)!);
    },
    end() {
      const item = one(runs.filter((item) => !isOver(item)));
      const status = one<RunStatus>(["succeeded", "failed", "stopped", "timed_out"])!;
      if (item) put({ ...item, status, elapsed_ms: 5 });
    },
    stop() {
      const item = one(shown());
      if (item) void actions.stop(item.run.id);
    },
    "answer a stop": () =>
      one(of("stop_action"))?.settle(
        [{ type: "ok" } as const, refused("No such run."), new AuthError(0)][pick(3)]!,
      ),
    deliver: () => host.deliver(1 + pick(3)),
    "answer a read": () => answerRead(one([...of("project_actions"), ...of("project_copies")])),
    "refuse a read": () => one(of("project_actions"))?.settle(refused("Lever is busy.")),
    "lose a read": () => one(of("project_actions"))?.settle(new AuthError(0)),
    wait: () => t.mock.timers.tick(1000),
    "open or close": () => {
      if (watched) unwatch();
      else unwatch = actions.watch("p");
      watched = !watched;
    },
    "pin the project": () => host.list(true),
    "archive the project and restore it": async () => {
      host.list(false);
      host.deliver();
      await flush();
      host.list(true);
      if (pick(2)) host.deliver();
    },
    "edit an action": () => {
      const id = one(ACTIONS)!;
      edits++;
      texts.set(id, { name: id, command: `${id} ${edits}` });
      host.list(true);
    },
    "remove an action": () => {
      edits++;
      texts.set("build", null);
      host.list(true);
    },
    "read how one ended": () => {
      const item = one(shown());
      if (item && !isAtWork(item)) {
        unread.delete(item.run.id);
        read.add(item.run.id);
        if (pick(2)) actions.seeRun("p", item.run.id);
        else actions.putAwayRun("p", item.run.id);
      }
      const ask = one(actions.get("p").asks);
      if (ask && pick(2)) actions.seeAsk("p", ask.id);
      else if (ask) actions.putAwayAsk("p", ask.id);
    },
    drop: host.drop,
    connect: host.connect,
    "start, end and be followed by another, and then answer": () => {
      const item = one(of("run_action"));
      const id = item && arrive(item);
      const made = runs.find((other) => other.id === id);
      if (!item || !made) return;
      if (!isOver(made)) put({ ...made, status: "failed" });
      if (pick(2) && texts.get(made.action))
        put({ ...begin(made.action, made.copy), status: "succeeded" });
      const order = pick(3);
      named.add(made.id);
      if (order === 0) {
        // The list can be ahead of the events, which are still on their way.
        actions.refresh("p");
        item.settle({ type: "run", run: made.id });
      } else if (order === 1) {
        // The events never come, and the answer does so late.
        void machine.refresh().then(() => item.settle({ type: "run", run: made.id }));
        host.deliver();
      } else item.settle({ type: "run", run: made.id });
    },
    "end one and run another before a read is answered": () => {
      const made = one(runs.filter((item) => !isOver(item)));
      const read = of("project_actions").find((item) =>
        reads.get(item.request)?.runs.some(({ id }) => id === made?.id),
      );
      if (!made || !read || !texts.get(made.action)) return;
      put({ ...made, status: "failed" });
      put({ ...begin(made.action, made.copy), status: "succeeded" });
      host.deliver();
      answerRead(read);
    },
    "replace the events with a snapshot": () => {
      void machine.refresh();
      if (pick(2)) host.deliver();
    },
    "lose Lever for a moment": () => {
      runs = [];
      host.renew();
      if (pick(2)) host.deliver();
    },
    "start the host anew": async () => {
      runs = [];
      host.restart();
      await host.connect();
    },
  };
  const names = [...Object.keys(moves), "ask", "start and answer", "deliver", "answer a read"];

  let last: readonly ActionRun[] = [];
  /** Runs of this device that have ended, or whose end nobody knows, and that nobody has read of. */
  const unread = new Set<string>();
  const read = new Set<string>();
  /** Runs that a lost ask points to, which stay as long as it does. */
  const pointed = new Set<string>();
  const check = () => {
    for (const { maybe, as } of actions.get("p").asks) {
      if (maybe === undefined) continue;
      maybes++;
      pointed.add(maybe);
      assert.deepEqual(began.get(maybe)!.text, { name: as.name, command: as.command }, at());
    }
    if (shown() === last) return;
    last = shown();
    assert.equal(new Set(last.map((item) => item.run.id)).size, last.length, at());
    for (const item of last) {
      if (isOver(item.run)) over.add(item.run.id);
      else assert.ok(!over.has(item.run.id), `${item.run.id} runs again. ${at()}`);
      const truth = began.get(item.run.id)!;
      if (item.as) {
        const { name, command } = item.as;
        assert.deepEqual(
          { name, command },
          truth.text,
          `${item.run.id} ran something else. ${at()}`,
        );
      }
      if (item.mine) assert.ok(named.has(item.run.id), `${item.run.id} is no answer. ${at()}`);
      // Hexadecimal, and one higher with each start.
      const { sync, cursor } = machine.getState();
      if (sync === "live" && isAtWork(item) && truth.epoch < cursor!.epoch)
        assert.ok(item.unsure, `${item.run.id} is said to run. ${at()}`);
      if (item.mine && !isAtWork(item) && !item.seen) unread.add(item.run.id);
    }
    // Nothing of a project shows while it is archived.
    if (!machine.getState().snapshot.projects.length) return;
    for (const id of unread)
      assert.ok(
        last.some(({ run, seen }) => run.id === id && !seen),
        `Nobody was told how ${id} ended. ${at()}`,
      );
  };
  /** The client takes an error in here for one of the connection, so it is thrown again outside. */
  let problem: unknown;
  actions.subscribe(() => {
    try {
      check();
    } catch (error) {
      problem ??= error;
    }
  });
  const flush = async () => {
    await host.settled();
    if (problem) throw problem;
  };
  // Nobody can ask for an action before there is a list.
  for (let i = 0; i < 2; i++) {
    for (const item of host.pending()) answerRead(item);
    await flush();
  }
  for (let step = 0; step < 30; step++) {
    const name = one(names)!;
    steps.push(name);
    const sent = calls;
    const before = of("run_action").length;
    await moves[name]!();
    await flush();
    if (calls === sent) assert.ok(of("run_action").length <= before, `Sent by itself. ${at()}`);
  }

  steps.push("quiet");
  // With its pane closed, a run still has to show how it ended.
  if (!watched && pick(2)) {
    actions.watch("p");
    watched = true;
  }
  await host.connect();
  for (const item of of("run_action")) item.settle(new AuthError(0));
  for (const item of of("stop_action")) item.settle(new AuthError(0));
  await flush();
  host.deliver();
  // As the person does after a read that failed.
  if (actions.get("p").status === "failed") actions.refresh("p");
  for (let i = 0; i < 12; i++) {
    for (const item of host.pending()) answerRead(item);
    // An answer from before a new epoch makes the app ask for a snapshot.
    await flush();
    host.deliver();
    // One that was refused waits before it is asked again.
    if (i < 4) t.mock.timers.tick(1000);
    await flush();
  }
  assert.equal(host.pending().length, 0, at());
  assert.equal(machine.getState().sync, "live", at());
  if (watched) assert.equal(actions.get("p").status, "ready", at());
  const order = (list: readonly ProjectRun[]) =>
    list.map(({ id, status }) => `${id} ${status}`).sort();
  const saved = (item: ProjectRun) => !isOver(item) || texts.get(item.action);
  const onHost = (id: string) => runs.some((item) => item.id === id && saved(item));
  // How one of this device ended, or one whose action was removed, can stay longer than on the host.
  const known = shown().filter(
    ({ lost, run: item, mine }) =>
      !lost &&
      (onHost(item.id) ||
        !isOver(item) ||
        (!mine && !pointed.has(item.id) && texts.get(item.action))),
  );
  const stands = order(known.filter((item) => watched || isAtWork(item)).map((item) => item.run));
  if (watched) assert.deepEqual(stands, order(runs.filter(saved)), at());
  else for (const one of stands) assert.ok(order(runs).includes(one), `${one}? ${at()}`);
  for (const { run: item, lost } of shown())
    if (lost) assert.ok(!onHost(item.id), `Still listed. ${at()}`);
  for (const id of mine) {
    const item = shown().find(({ run }) => run.id === id);
    assert.ok(item ? item.mine : read.has(id), `Nobody was told of ${id}. ${at()}`);
  }
  for (const action of ACTIONS)
    for (const copy of COPIES) assert.notEqual(askedAt(action, copy), "asked", at());
  machine.stop();
}

const TEST = { name: "Test", command: "pnpm test" };

/** A project whose pane is closed, with a list that is read, and the moves of its host. */
const RUN: ProjectRun = {
  id: "r1",
  project: "p",
  action: "test",
  copy: null,
  status: "running",
  elapsed_ms: 0,
  exit_code: null,
  diagnostic: null,
  stdout: "",
  stderr: "",
  cut: false,
};

async function garden(t: TestContext, saved?: Readonly<Record<string, string>>) {
  const host = await projectDesk(t, undefined, saved);
  const { actions } = host.machine;
  const find = (type: Request["type"]) =>
    host
      .pending()
      .filter(({ request }) => request.type === type)
      .at(-1);
  const garden = {
    ...host,
    event: host.publish,
    actions,
    state: () => actions.get("p"),
    /** Each run as its ID, how it stands, and what it says of itself. */
    runs: () =>
      actions
        .get("p")
        .runs.map(({ run: { id, status }, lost, as }) =>
          [id, lost ? "lost" : status, as?.name].filter(Boolean).join(" "),
        ),
    asks: () =>
      actions
        .get("p")
        .asks.map(({ action, ask, seen, maybe }) =>
          [action, ask.status, seen ? "seen" : "", maybe].filter(Boolean).join(" "),
        ),
    async answerList(
      text: ActionText | null = TEST,
      runs: Partial<ProjectRun>[] = [],
      cursor = host.cursor(),
    ) {
      const reply = {
        revision: `r ${text?.command}`,
        actions: text ? [{ id: "test", copy_setup: false, ...text }] : [],
        runs: runs.map((change) => ({ ...RUN, ...change })),
      };
      find("project_actions")!.settle({ type: "project_actions", cursor, ...reply });
      await host.settled();
    },
    async copies(answer: Reply | Error | string[] = []) {
      find("project_copies")!.settle(
        Array.isArray(answer)
          ? {
              type: "project_copies",
              cursor: host.cursor(),
              copies: answer.map((id) => ({ id, branch: null, unavailable: null })),
              before: null,
            }
          : answer,
      );
      await host.settled();
    },
    async ask(answer?: Reply | Error, copy: string | null = null, as = TEST) {
      void actions.run({ project: "p", action: "test", copy, revision: "r", as });
      if (answer) find("run_action")!.settle(answer);
      await host.settled();
    },
    publish: (change: Partial<ProjectRun>) =>
      host.publish({ type: "project_run", run: { ...RUN, ...change } }),
    tell(change: Partial<ProjectRun>) {
      garden.publish(change);
      host.deliver();
    },
    answer: (id: string) => find("run_action")!.settle({ type: "run", run: id }),
  };
  const close = actions.watch("p");
  await garden.answerList();
  await garden.copies();
  close();
  return garden;
}

test("no copies counts only as long as it was read since the pane opened, on this connection", async (t) => {
  const { actions, state, answerList, copies, connect, drop, machine, ...host } = await garden(t);
  assert.equal(state().copiesCurrent, true);
  const close = actions.watch("p");
  assert.deepEqual([state().copies, state().copiesCurrent], [[], false], "read anew");
  await answerList();
  assert.equal(state().copiesCurrent, false, "the actions say nothing of copies");
  await copies(new AuthError(503));
  assert.equal(state().copiesCurrent, false, "nobody knows");
  actions.refresh("p");
  await answerList();
  await copies();
  assert.equal(state().copiesCurrent, true);
  host.list(true);
  host.deliver();
  assert.equal(state().copiesCurrent, false, "the project changed");
  await answerList();
  await copies(["c1"]);
  assert.equal(state().copies?.length, 1);
  drop();
  await connect();
  assert.equal(state().copiesCurrent, false, "another connection");
  close();
  machine.stop();
});

async function copyBeside(t: TestContext) {
  const all = await garden(t);
  const { actions, machine, pending, settled, answerList, copies } = all;
  actions.watch("p");
  await answerList();
  await copies();
  const target = { type: "new", project: "p", instance: "h", model: "m", effort: null } as const;
  const choice = { type: "new_copy", start: { type: "current" } } as const;
  machine.draft("new", "Hello");
  let keys = 0;
  const newKey = () => String(++keys).padStart(32, "0");
  const send = async () => {
    void machine.sendNewThread({ ...target, mode: "ask" }, { choice, newKey });
    await settled();
  };
  const settle = async (type: Request["type"], reply: Reply | Error) => {
    pending()
      .filter(({ request }) => request.type === type)
      .at(-1)!
      .settle(reply);
    await settled();
  };
  const reads = () => pending().filter(({ request }) => request.type === "project_actions").length;
  assert.equal(all.state().copiesCurrent, true);
  await send();
  return { ...all, send, settle, reads };
}
const COPY = { id: "c1", branch: null, unavailable: null };

test("a copy that is made beside open actions ends what was known of none", async (t) => {
  const { state, answerList, copies, machine, deliver, event, settle, reads } = await copyBeside(t);
  assert.deepEqual([state().copiesCurrent, reads()], [false, 0], "asked for, and nothing to read");
  await settle("prepare_copy", { type: "copy", copy: COPY });
  await answerList();
  await copies(["c1"]);
  assert.equal(state().copiesCurrent, true);
  const listed = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
  event({ type: "threads", threads: [{ ...listed, id: "t9", project: "p" }], removed: [] });
  deliver();
  assert.equal(state().copiesCurrent, false, "a new thread, perhaps from another device");
  machine.stop();
});

test("once this app had to do with a copy, that none are listed proves nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lost = new Error("No answer.");
  const late = refused("There is no copy to cancel.");
  type Host = Awaited<ReturnType<typeof copyBeside>>;
  const poll = async ({ settle, settled }: Host) => {
    await settle("prepare_copy", { type: "preparing" });
    t.mock.timers.tick(2000);
    await settled();
  };
  const cancel = async (host: Host, answer: Reply | Error) => {
    await host.settle("prepare_copy", { type: "preparing" });
    host.machine.outbox.cancel("new");
    await host.settled();
    await host.settle("cancel_copy", answer);
  };
  const ends: Record<string, (host: Host) => Promise<void>> = {
    refused: ({ settle }) => settle("prepare_copy", refused("This branch has no local commit.")),
    "refused at work": async (host) => {
      await poll(host);
      await host.settle("prepare_copy", refused("Too many copies or actions are at work."));
    },
    lost: ({ settle }) => settle("prepare_copy", lost),
    "cancelled too late": (host) => cancel(host, late),
    "cancel lost": (host) => cancel(host, lost),
    "connection lost": async ({ drop, connect }) => {
      drop();
      await connect();
    },
  };
  for (const [name, end] of Object.entries(ends)) {
    const host = await copyBeside(t);
    const { state, answerList, copies, machine, reads } = host;
    await end(host);
    assert.equal(reads(), 1, `${name}: read once, and not at each poll`);
    await answerList();
    await copies();
    assert.deepEqual([state().status, state().copiesCurrent], ["ready", false], name);
    machine.draft("new", "");
    host.actions.watch("p");
    await answerList();
    await copies();
    assert.equal(state().copiesCurrent, false, `${name}: also without the message`);
    machine.stop();
  }
});

test("a first message into a saved copy ends what was known of none, whatever its answer", async (t) => {
  for (const answer of [{ type: "sent", thread: "t9" } as const, new Error("No answer.")]) {
    const { state, answerList, copies, machine, pending, settled, actions } = await garden(t);
    actions.watch("p");
    await answerList();
    await copies();
    machine.draft("new", "Hello");
    const target = { type: "new", project: "p", instance: "h", model: "m", effort: null } as const;
    const choice = { type: "copy", copy: { id: "c1", branch: null } } as const;
    const newKey = () => "1".repeat(32);
    void machine.sendNewThread({ ...target, mode: "ask" }, { choice, newKey });
    await settled();
    assert.equal(state().copiesCurrent, false, "as it goes out");
    pending()
      .find(({ request }) => request.type === "send")!
      .settle(answer);
    await settled();
    await answerList();
    await copies();
    assert.equal(state().copiesCurrent, false);
    machine.stop();
  }
});

test("a draft that names a copy counts from the start, and also once it is gone", async (t) => {
  const copy = { type: "copy", copy: { id: "c1", branch: null } } as const;
  const none = async ({
    actions,
    answerList,
    copies,
    state,
  }: Awaited<ReturnType<typeof garden>>) => {
    actions.watch("p");
    await answerList();
    await copies();
    return state().copiesCurrent;
  };
  const copying = { key: "1".repeat(32), at: 0 };
  for (const [place, known] of [
    [{ choice: { type: "new_copy", start: { type: "current" } }, copying }, false],
    [{ choice: copy }, false],
    [{ choice: { type: "folder" } }, true],
  ] as const) {
    const host = await garden(t, { "new:place": JSON.stringify({ project: "p", ...place }) });
    host.machine.draft("new:place", "");
    assert.equal(await none(host), known);
    host.machine.stop();
  }
  const host = await garden(t);
  assert.equal(await none(host), true);
  host.machine.chooseNewPlace("p", copy);
  assert.equal(host.state().copiesCurrent, false, "chosen from a newer list than this one");
});

test("what nobody looks at is read one after another, and without its copies", async () => {
  const cursor = { epoch: "b".repeat(32), sequence: "1" };
  const waiting: { readonly request: Request; readonly settle: (reply: Reply) => void }[] = [];
  const actions = new ProjectActions({
    live: () => true,
    cursor: () => cursor,
    mayHaveCopy: () => false,
    request: (request) => new Promise((resolve) => void waiting.push({ request, settle: resolve })),
  });
  const projects = ["a", "b", "c", "d"];
  for (const project of projects)
    actions.receive({ ...RUN, id: `run ${project}`, project }, cursor);
  actions.startOver();
  for (const project of projects) {
    assert.deepEqual(
      waiting.map(({ request }) => request),
      [{ type: "project_actions", project }],
    );
    waiting
      .pop()!
      .settle({ type: "project_actions", cursor, revision: "r", actions: [], runs: [] });
    await flush();
  }
  assert.deepEqual(waiting, []);
});

test("a run says what was read of its action, and nothing once that is in doubt", async (t) => {
  const { actions, runs, ask, tell, answerList, copies, ...host } = await garden(t);
  await ask({ type: "run", run: "own" });
  tell({ id: "own" });
  tell({ id: "other", copy: "c1" });
  const [own, other] = [{ id: "own" }, { id: "other", copy: "c1" }];
  assert.deepEqual(runs(), ["own running Test", "other running Test"]);
  actions.watch("p");
  await answerList({ name: "Publish", command: "pnpm publish" }, [own, other]);
  assert.deepEqual(runs(), ["own running Test", "other running"]);
  await copies();
  // Known by its event alone, while a change is not read yet.
  host.list(true);
  host.deliver();
  tell({ id: "later", copy: "c2" });
  assert.equal(runs().at(-1), "later running");
  await answerList({ name: "Test", command: "make" }, [own, other, { id: "later", copy: "c2" }]);
  assert.equal(runs().at(-1), "later running", "from before or after that change");
});

test("a run after a lost answer may be this device's, and is never taken for it", async (t) => {
  const { actions, state, asks, runs, ask, tell, answerList, connect, restart, ...host } =
    await garden(t);
  await ask(new AuthError(0));
  assert.deepEqual(asks(), ["test unconfirmed"]);
  actions.seeAsk("p", state().asks[0]!.id);
  tell({ id: "r1", copy: "c1" });
  assert.deepEqual(asks(), ["test unconfirmed seen"], "that one is elsewhere");
  tell({ id: "r2" });
  assert.deepEqual(asks(), ["test unconfirmed r2"], "there is something new to say");
  actions.seeAsk("p", state().asks[0]!.id);
  tell({ id: "r2", status: "failed" });
  assert.deepEqual(asks(), ["test unconfirmed r2"], "and again");
  assert.ok(state().runs.every(({ mine }) => !mine));
  actions.putAwayAsk("p", state().asks[0]!.id);
  assert.deepEqual([asks(), runs().length], [[], 2]);

  await ask(new AuthError(0));
  restart();
  await connect();
  tell({ id: "r3" });
  await answerList(TEST, [{ id: "r3" }]);
  assert.deepEqual(asks(), ["test unconfirmed"], "that host never got the request");
  actions.putAwayAsk("p", state().asks[0]!.id);

  tell({ id: "r3", status: "failed" });
  await ask(new AuthError(0));
  host.list(true);
  host.deliver();
  tell({ id: "r4" });
  actions.refresh("p");
  await host.settled();
  for (const item of host.pending().filter(({ request }) => request.type === "project_copies"))
    item.settle(new AuthError(0));
  await host.settled();
  await answerList({ name: "Test", command: "make" }, [{ id: "r4" }]);
  assert.deepEqual(asks(), ["test unconfirmed"], "another command");
});

test("how a run of this device ended stays until it was read, whatever came after it", async (t) => {
  const { actions, state, runs, ask, tell, publish, deliver, answerList, connect, restart } =
    await garden(t);
  await ask({ type: "run", run: "own" });
  tell({ id: "own", status: "failed" });
  tell({ id: "other", status: "succeeded" });
  assert.deepEqual(runs(), ["own failed Test", "other succeeded Test"]);
  const close = actions.watch("p");
  await answerList(TEST, [{ id: "other", status: "succeeded" }]);
  assert.deepEqual(runs(), ["own failed Test", "other succeeded Test"], "the host has only one");
  assert.ok(
    state().runs.every(({ seen }) => !seen),
    "an open pane is not enough",
  );
  actions.seeRun("p", "own");
  assert.equal(runs().length, 2, "not while it is being read");
  close();
  assert.deepEqual(runs(), ["other succeeded Test"]);

  // Its action is removed, and the list without it is ahead of the end.
  await ask({ type: "run", run: "r2" });
  tell({ id: "r2" });
  publish({ id: "r2", status: "failed", stderr: "No space" });
  actions.watch("p")();
  // The read of before is still out, for its copies.
  await answerList(null, []).catch(() => {});
  deliver();
  assert.equal(state().runs.find(({ run }) => run.id === "r2")?.run.stderr, "No space");

  actions.seeRun("p", "r2");
  restart();
  await connect();
  actions.refresh("p");
  await answerList(TEST, []);
  assert.ok(runs().includes("r2 failed Test"), "a host that starts anew has forgotten it");
  actions.putAwayRun("p", "r2");
  assert.ok(!runs().some((item) => item.startsWith("r2")));
});

test("a run is said to go on only once this host has said so", async (t) => {
  const { actions, state, ask, tell, answerList, connect, restart, settled, machine, deliver } =
    await garden(t);
  await ask({ type: "run", run: "own" });
  tell({ id: "own" });
  assert.deepEqual(
    [state().runs[0]!.unsure, state().runs[0]!.startedAt !== undefined],
    [false, true],
  );
  restart();
  await connect();
  assert.ok(state().runs[0]!.unsure);
  tell({ id: "own", elapsed_ms: 9 });
  assert.ok(!state().runs[0]!.unsure);
  // The same host, but a snapshot in place of the events: its end can have been among them.
  void machine.refresh();
  deliver();
  await settled();
  assert.ok(state().runs[0]!.unsure);
  await answerList(TEST, [{ id: "own" }]);
  assert.ok(!state().runs[0]!.unsure);
  restart();
  await connect();
  await answerList(TEST, []);
  assert.deepEqual([state().runs[0]!.lost, state().runs[0]!.unsure], [true, false]);
  actions.watch("p");
  await settled();
});

test("a list that was asked for before a run was known never says that it is gone", async (t) => {
  const { actions, runs, state, ask, tell, answerList, machine, deliver, settled, pending } =
    await garden(t);
  const sent = () => pending().filter(({ request }) => request.type === "run_action");
  await ask();
  // Events went missing since the ask, so only a list can tell of the run.
  void machine.refresh();
  deliver();
  await settled();
  actions.watch("p");
  sent()[0]!.settle({ type: "run", run: "own" });
  await settled();
  await answerList(TEST, []);
  assert.deepEqual(runs(), ["own starting Test"]);
  await ask();
  assert.equal(sent().length, 0, "it is at work, so nobody can start it twice");
  tell({ id: "own" });
  assert.ok(isAtWork(state().runs[0]!));
});

test("a list ahead of the events hides neither how a run ended nor what ended after it", async (t) => {
  const { actions, state, runs, ask, tell, publish, deliver, answerList, copies } = await garden(t);
  await ask({ type: "run", run: "own" });
  tell({ id: "own" });
  publish({ id: "own", status: "failed" });
  publish({ id: "next", status: "succeeded" });
  actions.watch("p");
  await answerList(TEST, [{ id: "next", status: "succeeded" }]);
  assert.deepEqual(runs(), ["own running Test", "next succeeded Test"], "its end is on its way");
  deliver();
  assert.deepEqual(runs(), ["own failed Test", "next succeeded Test"]);
  await copies();
  for (const { run } of state().runs) actions.seeRun("p", run.id);
  actions.refresh("p");
  await answerList(null, []);
  assert.ok(runs().includes("next succeeded"), "the host leaves out the ends of a removed action");
});

test("an answer finds its run, whatever has replaced or removed that by then", async (t) => {
  const { actions, runs, state, ask, tell, publish, deliver, answer, answerList, settled } =
    await garden(t);
  await ask();
  tell({ id: "own" });
  tell({ id: "own", status: "failed" });
  tell({ id: "other", status: "succeeded" });
  assert.deepEqual(runs(), ["other succeeded Test"], "nobody knows yet whose the first one was");
  answer("own");
  await settled();
  assert.deepEqual(runs(), ["own failed Test", "other succeeded Test"]);
  assert.deepEqual(
    state().runs.map(({ mine, seen }) => [mine, seen]),
    [
      [true, false],
      [false, false],
    ],
  );

  // The list without its action is ahead of all its events, and those of its answer.
  await ask();
  publish({ id: "last" });
  publish({ id: "last", status: "failed", stderr: "No space" });
  actions.refresh("p");
  await answerList(null, []);
  deliver();
  assert.ok(!runs().some((item) => item.startsWith("last")));
  answer("last");
  await settled();
  assert.equal(state().runs.find(({ run }) => run.id === "last")?.run.stderr, "No space");
});

test("what was asked of a project still counts when it was archived and restored meanwhile", async (t) => {
  const { runs, asks, ask, answer, settled, ...host } = await garden(t);
  const sent = () => host.pending().filter(({ request }) => request.type === "run_action").length;
  await ask();
  host.list(false);
  host.deliver();
  assert.deepEqual([asks(), runs()], [[], []]);
  await ask();
  assert.equal(sent(), 1);
  host.list(true);
  host.deliver();
  assert.deepEqual(asks(), ["test asked"]);
  await ask();
  assert.equal(sent(), 1, "it is still on its way");
  answer("own");
  await settled();
  assert.deepEqual(runs(), ["own starting Test"]);
  host.list(false);
  host.deliver();
  await ask(undefined, "c1");
  assert.equal(sent(), 0, "an archived project runs nothing");
});

test("a run that was heard of before the first list has no name if something changed since", async (t) => {
  const host = await projectDesk(t);
  const { actions } = host.machine;
  const run = { action: "test", copy: null, status: "running", elapsed_ms: 0, exit_code: null };
  const rest = { diagnostic: null, stdout: "", stderr: "", cut: false } as const;
  host.publish({
    type: "project_run",
    run: { id: "r1", project: "p", ...run, ...rest } as ProjectRun,
  });
  host.list(true);
  host.deliver();
  actions.watch("p");
  host.pending()[0]!.settle({
    type: "project_actions",
    cursor: host.cursor(),
    revision: "r",
    actions: [{ id: "test", copy_setup: false, ...TEST }],
    runs: [{ id: "r1", project: "p", ...run, ...rest } as ProjectRun],
  });
  await host.settled();
  assert.equal(actions.get("p").runs[0]!.as, null);
});

test("an answer that comes after events went missing is looked up, also with the pane closed", async (t) => {
  const { state, ask, answer, answerList, machine, deliver, settled } = await garden(t);
  await ask();
  void machine.refresh();
  deliver();
  await settled();
  answer("own");
  await settled();
  await answerList(TEST, [{ id: "own", status: "failed" }]);
  assert.deepEqual([state().runs[0]!.run.status, state().runs[0]!.seen], ["failed", false]);
});

test("an ask says what it was for, also after the action was changed and asked for again", async (t) => {
  const { actions, state, asks, ask } = await garden(t);
  await ask(new AuthError(0));
  await ask(new AuthError(0));
  assert.equal(asks().length, 1, "the same again");
  await ask(refused("No."), null, { name: "Publish", command: "pnpm publish" });
  assert.deepEqual(
    state().asks.map(({ as, ask: { status } }) => `${as.name} ${status}`),
    ["Test unconfirmed", "Publish refused"],
  );
  actions.putAwayAsk("p", state().asks[0]!.id);
  assert.deepEqual(asks(), ["test refused"]);
});

test("a run that a lost ask points to stays when the pane closes, until the ask is put away", async (t) => {
  const { actions, state, asks, runs, ask, tell, answerList } = await garden(t);
  await ask(new AuthError(0));
  tell({ id: "r1", status: "failed" });
  tell({ id: "r2", status: "succeeded" });
  assert.deepEqual(asks(), ["test unconfirmed r1"]);
  const close = actions.watch("p");
  for (const { run } of state().runs) actions.seeRun("p", run.id);
  close();
  assert.deepEqual(runs(), ["r1 failed Test", "r2 succeeded Test"]);
  actions.putAwayAsk("p", state().asks[0]!.id);
  actions.refresh("p");
  await answerList(TEST, [{ id: "r2", status: "succeeded" }]);
  assert.deepEqual(runs(), ["r2 succeeded Test"]);
});

test("what other runs printed is kept for an ask only while its answer is out", async (t) => {
  for (const answer of [refused("No."), new AuthError(0)]) {
    const { actions, ask, tell, pending, settled } = await garden(t);
    const kept = () =>
      new Set(inspect(actions, { depth: null, maxArrayLength: null }).match(/printed \d+/g)).size;
    const others = (from: number) => {
      for (let i = from; i < from + 120; i++)
        tell({ id: `r${i}`, status: "failed", stdout: `printed ${i}` });
    };
    await ask();
    others(0);
    assert.equal(kept(), 120, "any of them can be the one that the answer names");
    pending()
      .find(({ request }) => request.type === "run_action")!
      .settle(answer);
    await settled();
    others(120);
    assert.ok(kept() <= 2, `${kept()} are kept`);
  }
});

test("a refusal stays until it was read and the pane is closed, or until it is no longer true", async (t) => {
  const { actions, state, asks, ask, tell, answerList, copies } = await garden(t);
  await ask(refused("Too many copies or actions are at work."));
  await answerList();
  const close = actions.watch("p");
  await answerList();
  await copies();
  assert.deepEqual(asks(), ["test refused"], "an open pane is not enough");
  close();
  assert.deepEqual(asks(), ["test refused"]);
  const reopened = actions.watch("p");
  actions.seeAsk("p", state().asks[0]!.id);
  assert.deepEqual(asks(), ["test refused seen"], "while it is being read");
  reopened();
  assert.deepEqual(asks(), []);

  actions.watch("p");
  await ask(refused("This action is already running."));
  actions.seeAsk("p", state().asks[0]!.id);
  tell({ id: "r3" });
  assert.deepEqual(asks(), [], "something else ran there since");
});
