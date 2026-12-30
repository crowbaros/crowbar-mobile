import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Reply } from "@crowbar/contracts";
import { AuthError, Deletions, type Deleted } from "../src/index.ts";
import { desk, random } from "./desk.ts";

const SEEDS = 600;
const refused = (message: string): Reply => ({ type: "error", message });

test("a delete goes out once for each time it is confirmed, and only the host's list ends it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const ids = ["a", "b", "c"];
  const host = await desk(t, ids);
  const { machine } = host;
  const said: Deleted[] = [];
  const deletions = new Deletions(machine, (deleted) => said.push(deleted));
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  const left = new Set(ids);
  const seen = new Set<object>();
  /** Deletes that wait for windows, with the connection they were last heard of on. */
  const waits = new Map<string, number>();
  const kept = new Set<string>();
  let confirmed = 0;
  let warnings = 0;

  const remove = (id: string) => {
    left.delete(id);
    waits.delete(id);
    host.remove(id);
  };
  const deletes = () => host.pending().filter(({ request }) => request.type === "delete");
  const next = () => deletes()[pick(deletes().length || 1)];
  const waiting = () => [...waits.keys()][pick(waits.size || 1)];
  const connection = () => {
    const { sync, liveGeneration } = machine.getState();
    return sync === "live" ? liveGeneration : -1;
  };
  const threadOf = (item: ReturnType<typeof next>) =>
    item?.request.type === "delete" ? item.request.thread : "";
  const actions: Record<string, () => unknown> = {
    confirm: () => {
      confirmed++;
      void deletions.ask(ids[pick(ids.length)]!);
    },
    "delete, then answer": () => {
      const item = next();
      if (!item) return;
      remove(threadOf(item));
      const warning = pick(2) ? "The session may remain." : null;
      if (warning) warnings++;
      item.settle({ type: "deleted", thread: threadOf(item), warning });
    },
    "answer, then delete": async () => {
      const item = next();
      item?.settle({ type: "deleted", thread: threadOf(item), warning: null });
      await flush();
      check();
      remove(threadOf(item));
    },
    lose: () => {
      const item = next();
      if (pick(2)) remove(threadOf(item));
      item?.settle(host.lost());
    },
    refuse: () => next()?.settle(refused("Make the attached children independent first.")),
    forbid: async () => {
      const item = next();
      item?.settle(new AuthError(403));
      await flush();
      const state = deletions.all().get(threadOf(item));
      if (state?.status === "failed") assert.doesNotMatch(state.reason, /No answer/, at());
    },
    slow: () => next()?.settle(refused("Lever is still deleting this thread.")),
    "wait for windows": async () => {
      const item = next();
      const id = threadOf(item);
      if (!left.has(id)) return;
      item?.settle(refused("Waiting on desktop"));
      await flush();
      if (deletions.all().get(id)?.status !== "waiting") return;
      kept.delete(id);
      waits.set(id, connection());
    },
    "tell of windows": () => {
      const id = waiting();
      if (id) host.list(id, { closing: true });
    },
    "close windows, then delete": async () => {
      const id = waiting();
      if (!id) return;
      const known = deletions.all().get(id)?.status === "waiting";
      const heard = known && waits.get(id) === connection();
      host.list(id);
      await flush();
      check();
      remove(id);
      if (heard)
        assert.ok(
          said.some(({ title }) => title === id),
          `Said nothing. ${at()}`,
        );
    },
    "delete elsewhere": () => {
      remove(ids[pick(ids.length)]!);
    },
    keep: async () => {
      const id = waiting();
      if (!id) return;
      const asked = deletions.keep(id).catch(() => {});
      const item = host.pending().find(({ request }) => request.type === "archive");
      if (!item) return;
      const first = pick(2);
      if (first) host.list(id);
      item.settle({ type: "ok" });
      await asked;
      if (!first) host.list(id);
      waits.delete(id);
      kept.add(id);
    },
    "send a message": () => {
      const id = waiting();
      if (!id) return;
      waits.delete(id);
      kept.add(id);
      host.list(id, { working: true });
      host.list(id);
    },
    drop: host.drop,
    connect: host.connect,
  };
  const names = [...Object.keys(actions), "confirm", "confirm", "connect"];

  function check() {
    for (const item of host.pending()) seen.add(item);
    assert.ok(seen.size <= confirmed, `Asked for again by itself. ${at()}`);
    const titles = said.filter(({ warning }) => !warning).map(({ title }) => title);
    assert.equal(new Set(titles).size, titles.length, `Said twice. ${at()}`);
    for (const title of titles) assert.ok(!left.has(title), `Said too early. ${at()}`);
    for (const id of machine.getState().sync === "live" ? kept : [])
      assert.notEqual(deletions.all().get(id)?.status, "waiting", `${id} was kept. ${at()}`);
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
  for (const item of host.pending()) item.settle(host.lost());
  await flush();
  await host.connect();
  await flush();
  check();
  assert.ok(said.filter(({ warning }) => warning).length <= warnings, at());
  for (const [id, state] of deletions.all()) {
    assert.ok(left.has(id), `${id} is gone and still followed. ${at()}`);
    if (state.status === "deleting") assert.ok(state.slow, at());
  }
  machine.stop();
}

test("what shows before a late answer still counts: new work and a wait that is over", async (t) => {
  for (const shown of ["working", "closing"]) {
    const host = await desk(t, ["a"]);
    const said: Deleted[] = [];
    const deletions = new Deletions(host.machine, (deleted) => said.push(deleted));
    const asked = deletions.ask("a");
    host.list("a", { [shown]: true });
    host.list("a");
    host.pending()[0]!.settle(refused("Waiting on desktop"));
    await asked;
    assert.equal(deletions.all().get("a"), undefined, shown);
    host.remove("a");
    assert.equal(said.length, shown === "closing" ? 1 : 0, "only new work calls the delete off");
  }
});
