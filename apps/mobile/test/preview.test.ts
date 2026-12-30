import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { AuthError, Cache, Forks, Retries, Stops } from "@crowbar/client-runtime";
import { directions, draft, history } from "../src/preview/fixtures";
import { harnesses, workCodex } from "../src/preview/harnesses";
import { sampleClient } from "../src/preview/host";
import { backgroundCommands } from "../src/features/activity";
import { latestReply } from "../src/features/latestReply";
import { waitingCount } from "../src/features/stateLabels";
import { previewRoutes, previewSpec, scenes, type Scene } from "../src/preview/scenes";

function setup(t: TestContext, scene: Scene, held = false) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  const client = sampleClient(cache, scene, held);
  const [registration] = client.list();
  const machine = registration && client.machine(registration.id);
  t.after(() => {
    machine?.stop();
    db.close();
  });
  return { client, machine, cache };
}

async function tick(t: TestContext, ms = 0) {
  await flush();
  t.mock.timers.tick(ms);
  await flush();
}

test("every sample route opens with only its own data, and only preview links select a scene", async (t) => {
  for (const scene of scenes) {
    const { client, machine } = setup(t, scene);
    for (const appearance of ["Light", "Dark"]) {
      assert.deepEqual(
        previewSpec("crowbar-dev://preview/" + scene + "/" + appearance.toLowerCase()),
        { scene, appearance },
      );
    }
    const routes = previewRoutes(scene);
    if (scene === "catalog") {
      assert.deepEqual(routes, [{ name: "Threads" }]);
      continue;
    }
    if (scene === "pair") {
      assert.deepEqual(client.list(), []);
      assert.deepEqual(routes, [{ name: "Pair" }]);
      await assert.rejects(client.pair("unused", "Sample"), /disabled/);
      continue;
    }
    const { snapshot, registration } = machine.getState();
    for (const { id, instance, model, effort, mode } of snapshot.threads) {
      const offered = [...harnesses, workCodex].find((h) => h.id === instance);
      const efforts = offered?.models.find((m) => m.id === model)?.efforts;
      assert.ok(efforts, id);
      assert.ok(effort === null || efforts.some((e) => e.id === effort), id);
      assert.ok(
        offered?.modes.some((m) => m.id === mode),
        id,
      );
    }
    assert.equal(registration.origin, "https://desktop.example.org");
    assert.equal(snapshot.threads.length === 0, scene === "empty");
    assert.equal(routes[0].name, "Threads");
    for (const route of routes) {
      if (!("params" in route)) continue;
      const id = "id" in route.params ? route.params.id : route.params.thread;
      assert.ok(snapshot.threads.some((row) => row.id === id));
    }
  }
  assert.deepEqual(previewSpec("crowbar-dev://preview/busy/dark/held"), {
    scene: "busy",
    appearance: "Dark",
    held: true,
  });
  for (const link of [
    "crowbar://preview/stream",
    "crowbar-dev://pair?code=example",
    "crowbar-dev://preview/other",
    "crowbar-dev://preview/thread/red",
    "crowbar-dev://preview/thread?host=example.org",
    "crowbar-dev://preview/stream/held",
  ]) {
    assert.equal(previewSpec(link), undefined);
  }
});

test("streaming preserves earlier snapshots and each observed answer is a prefix, including across a reconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { machine } = setup(t, "stream");
  const current = () =>
    machine
      .getState()
      .snapshot.turns.filter((row) => row.thread === "stream")
      .at(-1)!;
  machine.start();
  await tick(t);
  await machine.history("stream");
  const initial = current();
  const start = initial.answer;
  const expected = start + directions;
  let previous = start;
  const check = () => {
    const { answer } = current();
    assert.equal(initial.answer, start);
    assert.ok(answer.startsWith(previous) && expected.startsWith(answer), answer);
    previous = answer;
  };
  await tick(t, 400);
  check();
  assert.ok(previous.length > start.length);
  machine.stop();
  const offline = current().answer;
  await tick(t, 1500);
  assert.equal(current().answer, offline);
  machine.start();
  await tick(t);
  await machine.history("stream");
  for (let i = 0; i < 200 && current().state === "running"; i++) {
    await tick(t, 340);
    check();
  }
  assert.equal(current().answer, expected);
  assert.equal(current().state, "done");
});

test("a held sample says part of its answer once and then stays as it is", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  for (const scene of ["stream", "busy", "markdown-stream"] as const) {
    const thread = scene === "markdown-stream" ? "markdown" : scene;
    const { machine } = setup(t, scene, true);
    const current = () =>
      machine
        .getState()
        .snapshot.turns.filter((row) => row.thread === thread)
        .at(-1)!;
    machine.start();
    await tick(t);
    const before = current().answer;
    await machine.history(thread);
    await tick(t, 400);
    const { answer } = current();
    assert.ok(answer.length > before.length, scene);
    machine.reopen();
    await tick(t);
    await machine.history(thread);
    await tick(t, 60_000);
    assert.equal(current().answer, answer, scene);
    assert.equal(current().state, "running", scene);
  }
  const { machine } = setup(t, "reconnecting", true);
  machine.start();
  await tick(t);
  await tick(t, 10_000);
  assert.equal(machine.getState().transport, "connecting");
});

test("drafts, paging, sends and prompt responses use the real client and reset with the sample", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine } = setup(t, "composer");
  machine.start();
  await tick(t);
  const state = machine.getState;
  assert.equal(state().drafts.get("thread:thread"), draft);
  let before = await machine.history("thread");
  assert.ok(before);
  while (before) before = await machine.history("thread", before);
  const rows = () => state().snapshot.turns.filter((t) => t.thread === "thread");
  assert.deepEqual(
    rows().map((t) => t.message),
    history().map((t) => t.message),
  );
  await machine.request({
    type: "send",
    target: { type: "thread", thread: "thread" },
    text: "A sample reply",
  });
  assert.equal(rows().at(-1)?.message, "A sample reply");
  await machine.request({
    type: "answer",
    thread: "permission",
    prompt: "tests",
    answer: "once",
    responses: {},
  });
  assert.deepEqual(state().snapshot.threads.find((t) => t.id === "permission")?.pending, []);
  const reset = setup(t, "composer").machine.getState();
  assert.equal(reset.snapshot.threads.find((t) => t.id === "permission")?.pending.length, 1);
  assert.ok(!reset.snapshot.turns.some((t) => t.message === "A sample reply"));
});

test("steering preserves the running turn and stopping prevents further deltas", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { machine } = setup(t, "stream");
  const turns = () => machine.getState().snapshot.turns.filter((row) => row.thread === "stream");
  machine.start();
  await tick(t);
  await machine.history("stream");
  await tick(t, 1040);
  const before = turns().at(-1)!;
  const count = turns().length;
  await machine.request({
    type: "send",
    target: { type: "thread", thread: "stream" },
    text: "Include the incline",
  });
  assert.equal(turns().length, count);
  const steered = turns().at(-1)!;
  assert.equal(steered.state, "running");
  assert.deepEqual(steered.rows, [
    {
      type: "steer",
      text: "Include the incline",
      at: Buffer.byteLength(before.answer),
    },
  ]);
  await machine.request({ type: "stop", thread: "stream", turn: before.turn });
  await tick(t, 30000);
  const { details, ...stopped } = turns().at(-1)!;
  const { details: earlier, ...rest } = steered;
  assert.deepEqual(stopped, { ...rest, state: "stopped" });
  assert.equal(details?.started, earlier?.started);
  assert.equal(
    machine.getState().snapshot.threads.find((row) => row.id === "stream")?.working,
    false,
  );
});

test("waiting messages go out one at a time, and what still waits counts during every turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { machine } = setup(t, "busy");
  const seen: string[] = [];
  machine.subscribe(() => {
    const { ids, byId } = machine.threadTurns("busy");
    const last = byId.get(ids.at(-1) ?? "");
    const now = `${last?.message}: ${waitingCount("busy", machine.getState().snapshot.turns)}`;
    if (last?.state === "running" && now !== seen.at(-1)) seen.push(now);
  });
  machine.start();
  await tick(t);
  await machine.history("busy");
  for (let i = 0; i < 60; i++) await tick(t, 2_000);
  assert.deepEqual(seen, [
    "Good. Now write all eight.: 2",
    "Then make a one-page version.: 1",
    "After that, translate both versions into Spanish and keep the station names as they are on the signs.: 0",
  ]);
  assert.equal(machine.getState().snapshot.threads.find(({ id }) => id === "busy")?.working, false);
});

test("taking back one message or stopping one command leaves the rest of the turn as it was", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { machine } = setup(t, "background");
  machine.start();
  await tick(t);
  const stops = new Stops(machine);
  const now = () => {
    const turns = machine.getState().snapshot.turns.filter((row) => row.thread === "background");
    return {
      state: turns.at(-1)!.state,
      waiting: turns.flatMap((row) => row.queued.map(({ id }) => id)),
      background: turns.flatMap(backgroundCommands).map(({ work }) => work.id),
    };
  };
  const before = now();
  const target = { thread: "background", turn: "2" };
  void stops.ask([{ ...target, kind: "message", id: "background-photos" }]);
  void stops.ask([{ ...target, kind: "command", id: "guide-server" }]);
  await tick(t, 600);
  const taken = {
    ...before,
    waiting: before.waiting.filter((id) => id !== "background-photos"),
  };
  assert.deepEqual(now(), taken);
  assert.equal(stops.get({ ...target, kind: "command", id: "guide-server" })?.status, "underWay");
  await tick(t, 1500);
  assert.deepEqual(now(), { ...taken, background: ["links-watch", "lifts-watch"] });
  await machine.request({ type: "stop", thread: "background", turn: "2" });
  assert.deepEqual(now().background, ["links-watch", "lifts-watch"]);
  await tick(t, 1500);
  assert.deepEqual(now().background, []);
});

test("stopping a thread after its turn ends its commands and drops what waits, as the host does", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { machine } = setup(t, "background-held");
  machine.start();
  await tick(t);
  const thread = "background-held";
  const turns = () => machine.getState().snapshot.turns.filter((row) => row.thread === thread);
  assert.equal(waitingCount(thread, turns()), 2);
  await machine.request({ type: "stop", thread, turn: "2" });
  assert.equal(waitingCount(thread, turns()), 0);
  assert.equal(turns().flatMap(backgroundCommands).length, 1);
  await tick(t, 1500);
  assert.equal(turns().flatMap(backgroundCommands).length, 0);
});

test("a new sample conversation can be renamed and archived without altering other samples", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine } = setup(t, "empty");
  machine.start();
  await tick(t);
  const sent = await machine.request({
    type: "send",
    target: {
      type: "new",
      project: null,
      instance: harnesses[0].id,
      model: harnesses[0].models[0].id,
      mode: harnesses[0].modes[0].id,
      effort: null,
    },
    text: "Plan a walk",
  });
  assert.equal(sent.type, "sent");
  const thread = sent.thread;
  await machine.request({ type: "rename", thread, title: "Walking routes" });
  await machine.request({ type: "archive", thread, archived: true });
  const { snapshot } = machine.getState();
  assert.equal(snapshot.threads.length, 1);
  assert.equal(snapshot.threads[0].title, "Walking routes");
  assert.equal(snapshot.threads[0].archived, true);
  assert.equal(snapshot.turns[0].message, "Plan a walk");
  assert.deepEqual(setup(t, "empty").machine.getState().snapshot.threads, []);
});

test("a fork from the list goes through the newest reply, and a lost answer still makes only one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { machine } = setup(t, "thread-actions");
  machine.start();
  await tick(t);
  const point = await latestReply(machine, "thread-actions");
  assert.deepEqual(point, { turn: "4" });
  assert.deepEqual(await latestReply(machine, "failed"), {
    problem: "This thread has no completed reply to fork from.",
  });
  const count = () => machine.getState().snapshot.threads.length;
  const before = count();
  const forks = new Forks(machine, () => "key");
  const part = { type: "message" } as const;
  const fork = await forks.ask(
    { thread: "thread-actions", turn: "4", part, before: true },
    "Put the lift first.",
  );
  await tick(t);
  assert.equal(count(), before + 1);
  assert.equal(machine.getState().drafts.get("thread:" + fork), "Put the lift first.");
});

test("offline, reconnecting, revoked and read-only samples enforce real client restrictions", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const scene of ["offline", "reconnecting", "error", "read-only"] as const) {
    const { machine } = setup(t, scene);
    machine.start();
    await tick(t);
    const state = machine.getState;
    const send = () =>
      machine.request({
        type: "send",
        target: { type: "thread", thread: "thread" },
        text: "Local only",
      });
    if (scene === "read-only") {
      assert.equal(state().sync, "live");
      await assert.rejects(send, AuthError);
    } else {
      assert.equal(
        state().transport,
        { offline: "offline", reconnecting: "connecting", error: "revoked" }[scene],
      );
      await assert.rejects(send, /reconnect/);
      if (scene === "error") machine.retryAuthentication();
      await tick(t, 6000);
      assert.equal(state().sync, scene === "offline" ? "cached" : "live");
      if (scene === "offline") {
        machine.reconnect();
        await tick(t);
        assert.equal(state().transport, "connecting");
        await tick(t, 1500);
        assert.equal(state().sync, "live");
      }
    }
    machine.stop();
  }
});

test("a sample retry asks first, goes out once, and takes the offer with it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  for (const scene of ["failure", "interrupted"] as const) {
    const { machine } = setup(t, scene);
    machine.start();
    await tick(t);
    const turns = () => machine.getState().snapshot.turns.filter(({ thread }) => thread === scene);
    const failed = turns().at(-1)!;
    const retries = new Retries(machine);
    assert.equal(await retries.send(failed, false), "asks", scene);
    assert.ok(retries.asked(failed), scene);
    assert.equal(turns().at(-1)!.turn, failed.turn, scene);
    assert.equal(await retries.send(failed, true), "sent", scene);
    assert.equal(retries.offer(failed), null, scene);
    assert.equal(retries.get(failed), undefined, scene);
    assert.equal(await retries.send(failed, true), "ended", scene);
    assert.equal(turns().at(-1)!.message, failed.message, scene);
    assert.equal(turns().at(-1)!.turn, String(Number(failed.turn) + 1), scene);
  }
});
