import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { AuthError, Forks, type ForkPoint } from "../src/index.ts";
import { desk, random } from "./desk.ts";

const SEEDS = 600;
const points: ForkPoint[] = [
  { thread: "a", turn: "2", part: { type: "message" }, before: true },
  { thread: "a", turn: "3", part: { type: "reply" }, before: false },
];

test("lost answers never make a second fork, and its text waits for the list and never replaces a draft", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const host = await desk(t, ["a"]);
  const { machine } = host;
  let keys = 0;
  const forks = new Forks(machine, () => `key-${++keys}`);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  /** The host's forks by key, and which of them the list has. */
  const made = new Map<string, { id: string; point: ForkPoint; listed: boolean }>();
  const typed = new Set<string>();
  const deleted = new Set<string>();
  const given = new Set<string>();
  /** Forks that were gone by the time they were given. */
  const opened: string[] = [];
  const seen = new Map<object, string>();
  /** Keys that must not go out again. */
  const spent = new Set<string>();
  let taps = 0;
  let last: ForkPoint | undefined;

  const next = () => host.pending()[0];
  function make(item: ReturnType<typeof next>) {
    if (item?.request.type !== "fork") return undefined;
    const { key, type: _, ...point } = item.request;
    const known = made.get(key);
    if (known) assert.deepEqual(known.point, point, `One key for two forks. ${at()}`);
    const fork = known ?? { id: `fork-${made.size}`, point, listed: false };
    made.set(key, fork);
    return fork;
  }
  function list(fork: { id: string; listed: boolean } | undefined) {
    if (!fork || fork.listed || deleted.has(fork.id)) return;
    fork.listed = true;
    host.list(fork.id);
  }
  function remove(fork: { id: string; listed: boolean } | undefined) {
    if (!fork?.listed || deleted.has(fork.id)) return;
    deleted.add(fork.id);
    host.remove(fork.id);
  }
  const tap = async (asked: Promise<string | null>) => {
    taps++;
    const fork = await asked;
    if (!fork) return;
    given.add(fork);
    if (deleted.has(fork)) opened.push(fork);
  };
  const actions: Record<string, () => unknown> = {
    fork: () => {
      const point = points[pick(points.length)]!;
      const status = forks.get()?.status;
      const known = keys;
      void tap(forks.ask(point, point.before ? "Edited" : ""));
      if (status === "unconfirmed" && point === last)
        assert.equal(keys, known, `Another key for a fork that may be there. ${at()}`);
      if (status !== "asked" && status !== "again") last = point;
    },
    "try again": () => void tap(forks.again()),
    dismiss: () => {
      if (forks.get()?.status === "unconfirmed") spent.add(`key-${keys}`);
      forks.forget();
    },
    answer: () => {
      const item = next();
      const fork = make(item);
      if (!fork) return;
      if (deleted.has(fork.id))
        return item!.settle({ type: "error", message: "The fork is no longer available." });
      if (pick(2)) list(fork);
      if (!pick(3)) remove(fork);
      item!.settle({ type: "forked", thread: fork.id, left_copy: false });
    },
    "delete a fork": () => remove([...made.values()].find(({ listed }) => listed)),
    lose: () => {
      const item = next();
      if (pick(2)) list(make(item));
      item?.settle(host.lost());
    },
    refuse: () => next()?.settle({ type: "error", message: "Choose a saved message." }),
    forbid: () => {
      const item = next();
      if (item?.request.type !== "fork") return;
      spent.add(item.request.key);
      item.settle(new AuthError(403));
    },
    list: () => list([...made.values()].find(({ listed }) => !listed)),
    "change another thread": () => host.list("a"),
    type: () => {
      const fork = [...made.values()].find(({ id, listed }) => listed && !typed.has(id));
      if (!fork || deleted.has(fork.id)) return;
      typed.add(fork.id);
      machine.draft("thread:" + fork.id, "My own words");
    },
    drop: host.drop,
    connect: host.connect,
  };
  const names = [...Object.keys(actions), "fork", "answer", "answer", "connect"];

  function check() {
    for (const item of host.pending()) {
      const key = item.request.type === "fork" ? item.request.key : "";
      seen.set(item, key);
      assert.ok(!spent.has(key), `A key that is spent went out again. ${at()}`);
    }
    assert.ok(seen.size <= 3 * taps, `Sent too often. ${at()}`);
    assert.ok(keys <= taps, `Another key without another tap. ${at()}`);
    assert.deepEqual(opened, [], `Opened what was gone. ${at()}`);
    const { drafts, snapshot } = machine.getState();
    for (const { id, point, listed } of made.values()) {
      if (deleted.has(id)) continue;
      const draft = drafts.get("thread:" + id);
      if (typed.has(id)) assert.equal(draft, "My own words", at());
      else if (draft !== undefined) assert.ok(point.before && listed, at());
      if (given.has(id) && point.before && !typed.has(id))
        assert.equal(
          draft === "Edited",
          snapshot.threads.some((row) => row.id === id),
          at(),
        );
    }
  }
  for (let step = 0; step < 25; step++) {
    const name = names[pick(names.length)]!;
    steps.push(name);
    await actions[name]!();
    await flush();
    check();
  }

  steps.push("quiet");
  await host.connect();
  for (const _ of Array(3)) {
    const item = next();
    const fork = make(item);
    list(fork);
    if (fork && !deleted.has(fork.id))
      item!.settle({ type: "forked", thread: fork.id, left_copy: false });
    else item?.settle({ type: "error", message: "The fork is no longer available." });
    await flush();
    check();
  }
  const status = forks.get()?.status;
  assert.ok(status !== "asked" && status !== "again", at());
  const sends = [...seen.values()].filter((key) => key === `key-${keys}`).length;
  if (status === "unconfirmed") assert.ok(sends >= 3, `Gave up after ${sends}. ${at()}`);
  machine.stop();
}

test("an unconfirmed fork is found again after its notice is hidden, and not once it was dismissed", async (t) => {
  const host = await desk(t, ["a"]);
  let keys = 0;
  const forks = new Forks(host.machine, () => `key-${++keys}`);
  const point = points[0]!;
  const asked = forks.ask(point);
  for (const _ of Array(3)) {
    await flush();
    host.pending()[0]!.settle(host.lost());
  }
  await asked;
  assert.equal(forks.get()?.status, "unconfirmed");
  const sentNow = async () => {
    void forks.ask(point);
    await flush();
    const { request, settle } = host.pending()[0]!;
    settle({ type: "error", message: "Choose a saved message." });
    await flush();
    return request.type === "fork" && request.key;
  };
  forks.hide();
  assert.equal(await sentNow(), "key-1");
  forks.forget();
  assert.equal(await sentNow(), "key-2");
});
