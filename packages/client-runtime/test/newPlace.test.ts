import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Reply, Request } from "@crowbar/contracts";
import {
  AuthError,
  Cache,
  Client,
  copyRefuses,
  readPlace,
  readSelection,
  sameChoice,
  type PlaceChoice,
  type Registration,
} from "../src/index.ts";
import { random } from "./desk.ts";
import { sampleFile, sampleFiles } from "./files.ts";

const SEEDS = 1500;
const STEPS = 40;
const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["attachments", "projects"],
};
const target = {
  type: "new",
  project: "app",
  instance: "h",
  model: "m",
  effort: null,
  mode: "ask",
} as const;
const choices: PlaceChoice[] = [
  { type: "folder" },
  { type: "new_copy", start: { type: "current" } },
  { type: "new_copy", start: { type: "branch", name: "drawings" } },
  { type: "copy", copy: { id: "saved", branch: "lever/c1" } },
  { type: "new_copy", start: { type: "remote_default" } },
];

type Pending = {
  readonly request: Request;
  readonly answer: (reply: Reply) => void;
  readonly fail: (error: Error) => void;
};

/** An app on a disk that outlives it, and a desktop whose answers come when the test says so. */
function desk(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  const disk = sampleFiles();
  let pending: Pending[] = [];
  let full = false;
  const everything: Request[] = [];
  let sequence = 0;
  const cursor = () => ({ epoch: "b".repeat(32), sequence: String(++sequence) });
  type Socket = { onopen?: () => void; onclose?: () => void; onmessage?: (m: object) => void };

  function launch() {
    const app = { running: true, socket: undefined as Socket | undefined };
    const cache = new Cache({
      run(sql, ...args) {
        if (full) throw new Error("Disk full.");
        if (app.running) db.prepare(sql).run(...args);
      },
      all: (sql, ...args) => (app.running ? db.prepare(sql).all(...args) : []),
    });
    if (!cache.list().length) cache.register(registration);
    const auth = {
      pair: async () => registration,
      forget: async () => {},
      renew: async (item: Registration) => item,
      request(_: Registration, request: Request, signal?: AbortSignal): Promise<Reply> {
        if (request.type === "projects")
          return Promise.resolve({ type: "projects", cursor: cursor(), projects: [] });
        everything.push(request);
        return new Promise((answer, fail) => {
          pending.push({ request, answer, fail });
          signal?.addEventListener("abort", () => fail(new AuthError(0)));
        });
      },
      socket: async () => {
        const socket: Socket & { send: () => void; close: () => void } = {
          send() {
            const snapshot = { projects: [], threads: [], turns: [] };
            const frame = { type: "resync", cursor: cursor(), snapshot };
            socket.onmessage?.({ data: JSON.stringify(frame) });
          },
          close() {},
        };
        app.socket = socket;
        return socket as unknown as WebSocket;
      },
    };
    const machine = new Client(cache, auth, disk).machine(registration.id);
    return Object.assign(app, { machine });
  }
  let app = launch();
  async function connect() {
    app.machine.start();
    app.machine.reconnect();
    await flush();
    app.socket?.onopen?.();
    await flush();
  }
  // Also after a failure, because a machine that goes on connecting keeps the process alive.
  t.after(() => app.machine.stop());
  return {
    disk,
    everything,
    machine: () => app.machine,
    pending: () => pending,
    settle(item: Pending | undefined, reply: Reply | Error) {
      if (!item) return;
      pending = pending.filter((other) => other !== item);
      if (reply instanceof Error) item.fail(reply);
      else item.answer(reply);
    },
    connect,
    drop: () => app.socket?.onclose?.(),
    fill: (now: boolean) => void (full = now),
    isFull: () => full,
    async restart() {
      full = false;
      app.running = false;
      app.machine.stop();
      app = launch();
      await connect();
    },
    close() {
      app.machine.stop();
      db.close();
    },
  };
}

test("whatever is lost, one message starts one thread, and only in a copy that is there", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const clock = {
    now: 0,
    tick(time: number) {
      clock.now += time;
      t.mock.timers.tick(time);
    },
    /** As after a sleep, when the timers have yet to notice. */
    jump(time: number) {
      clock.now += time;
      t.mock.timers.setTime(clock.now);
    },
  };
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed, clock);
});

const goneWords = [
  "This copy was removed. Start a new thread.",
  "The files of this copy are gone. Put them back in ~/c, or use a new key to make another copy.",
  "The folder is missing or was replaced. Check ~/c.",
];

type Clock = { now: number; tick: (time: number) => void; jump: (time: number) => void };

async function run(t: TestContext, seed: number, clock: Clock) {
  const pick = random(seed);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  const host = desk(t);
  /** Lever's own books. */
  const copies = new Map<string, { id: string; request: string }>();
  const started = new Map<string, { thread: string; request: string }>();
  const asked = new Map<string, string>();
  const used = new Set<string>();
  const made = new Set(["saved"]);
  let count = 0;
  let typed = "";
  let choice = choices[1]!;
  /** Threads that the message as it stands has started, unknown to the phone. */
  let unchanged = 0;
  let number = 1_000_000;
  let sending = false;
  /** The copy that the next Send has to go on with. */
  let copying: string | undefined;
  /** Keys of copies that were made for an earlier message, or before the person asked for a new one. */
  const old = new Set<string>();
  const removed = new Set<string>();
  const archived = new Set<string>();
  /** Copies that Lever has called useless, whatever became of them since. */
  const refused = new Set<string>();
  /** Every message that went out, and those from before the person last changed something. */
  const messages: Request[] = [];
  const earlier = new Set<Request>();
  const startedTexts = new Set<string>();
  const born = new Map<string, number>();
  /** The host can stop offering an effort and offer it again. */
  let offered = true;
  let promised = false;
  let warned = false;
  /** The person can pick a model, and the default again by its name. */
  let model: "m" | "n" = "m";
  let remote = "origin/main";
  let shownRemote: string | undefined;
  const remotes = new Map<string, string>();
  let before = "";
  let tapped = 0;
  let firstOut: number | undefined;
  let broken: unknown;

  const error = (message: string): Reply => ({ type: "error", message });
  /** What Lever makes of a request, whether or not anybody hears of it. */
  function handle({ request }: Pending): Reply {
    const starts = () => {
      if (request.type !== "send") return;
      const again = promised && request.text === typed && startedTexts.has(request.text);
      assert.ok(!again, `The person was told that this starts once. ${at()}`);
      const silent = !warned && startedTexts.has(request.text);
      assert.ok(!silent, `Twice, and nobody had said that it may have started. ${at()}`);
      startedTexts.add(request.text);
      if (request.text === typed && !earlier.has(request)) unchanged++;
    };
    if (request.type === "prepare_copy") {
      const content = JSON.stringify(request.start);
      const known = copies.get(request.key);
      if (known) assert.equal(known.request, content, `One key for two copies. ${at()}`);
      if (known && removed.has(known.id)) return error(goneWords[seed % goneWords.length]!);
      const copy = known ?? { id: `copy-${++count}`, request: content };
      copies.set(request.key, copy);
      made.add(copy.id);
      return { type: "copy", copy: { id: copy.id, branch: null, unavailable: null } };
    }
    if (request.type !== "send" || request.target.type !== "new") return { type: "ok" };
    const { place } = request.target;
    if (place?.type !== "copy") {
      const thread = `thread-${++number}`;
      starts();
      return { type: "sent", thread };
    }
    const { model, effort } = request.target;
    const content = JSON.stringify([place.id, request.text, model, effort]);
    if (removed.has(place.id) || used.has(place.id)) refused.add(place.id);
    if (removed.has(place.id)) return error(goneWords[seed % goneWords.length]!);
    const known = started.get(place.key);
    if (known && archived.has(known.thread)) {
      // From here on, sending it again is the person's own wish, but only after a warning.
      unchanged = 0;
      return error("That launch is no longer available here. No new thread was started.");
    }
    if (known) return { type: "sent", thread: known.thread };
    const again = [...started.values()].some(
      (item) => item.request === content && !archived.has(item.thread),
    );
    assert.ok(!again, `The same message by another key, so its thread is not found. ${at()}`);
    if (used.has(place.id))
      return error("Another thread already uses this copy. Return to that thread.");
    const thread = `thread-${++count}`;
    used.add(place.id);
    started.set(place.key, { thread, request: content });
    starts();
    return { type: "sent", thread };
  }
  /** Another text or place is another message, and what is still under way belongs to the last one. */
  function change() {
    unchanged = 0;
    for (const message of messages) earlier.add(message);
  }
  function inDoubt() {
    const { doubts } = readPlace(host.machine().getState().drafts) ?? {};
    return doubts !== undefined && host.machine().outbox.unconfirmed("new");
  }
  function retire() {
    if (copying) old.add(copying);
    copying = undefined;
  }
  const one = () => host.pending()[pick(host.pending().length || 1)];
  const actions: Record<string, () => unknown> = {
    type() {
      if (typed) before = typed;
      typed = `Message ${++count}`;
      change();
      host.machine().draft("new", typed);
    },
    "take the edit back": () => {
      if (!before || !typed || before === typed) return;
      typed = before;
      change();
      host.machine().draft("new", typed);
    },
    "pick a model": () => {
      if (sending) return;
      model = model === "m" ? "n" : "m";
      change();
      host.machine().chooseNewThread({ model });
    },
    "move the default branch": () => {
      if (!sending) remote = remote === "origin/main" ? "origin/next" : "origin/main";
    },
    choose() {
      if (host.machine().getState().newThread === "sending") return;
      const next = choices[pick(choices.length)]!;
      host.machine().chooseNewPlace("app", next);
      const stays = inDoubt();
      if (next === choice && stays) return;
      retire();
      if (next !== choice) change();
      choice = next;
    },
    clear() {
      typed = "";
      before = "";
      change();
      host.machine().draft("new", "");
    },
    async send() {
      const machine = host.machine();
      if (sending || !typed) return;
      if (choice.type === "folder") {
        // Without a key, sending again is the person's own risk.
        if (host.isFull()) return;
        change();
      }
      sending = true;
      const old = clock.now - (born.get(copying ?? "") ?? clock.now) >= 600_000;
      if (old && !inDoubt()) retire();
      tapped = clock.now;
      firstOut = undefined;
      const goal = { ...target, model, effort: offered ? "high" : null };
      promised = machine.outbox.startsOnce(goal, choice);
      warned = machine.outbox.unconfirmed("new");
      const row = readPlace(machine.getState().drafts);
      const keeps = machine.outbox.keepsCopy(goal, "app", remote);
      if (!keeps && !inDoubt()) retire();
      if (keeps && inDoubt()) copying = row?.copying?.key;
      const moving = choice.type === "new_copy" && choice.start.type === "remote_default";
      shownRemote = !moving ? undefined : keeps ? row?.copying?.from : remote;
      const newKey = () => (++count).toString(16).padStart(32, "0");
      const thread = await machine.sendNewThread(goal, { choice, newKey, from: remote });
      if (machine !== host.machine()) return;
      sending = false;
      if (!thread) return;
      // The person has sent something, which ends every earlier doubt.
      startedTexts.clear();
      before = "";
      assert.ok(
        choice.type === "folder" || [...started.values()].some((item) => item.thread === thread),
        at(),
      );
      const { drafts } = machine.getState();
      if (choice.type !== "folder")
        assert.equal(drafts.get("new:place"), undefined, `Its copy is still offered. ${at()}`);
      typed = drafts.get("new") ?? "";
      model = readSelection(drafts).model === "n" ? "n" : "m";
      retire();
      change();
    },
    cancel() {
      if (host.machine().outbox.get("new")?.status === "copying") copying = undefined;
      host.machine().outbox.cancel("new");
    },
    answer() {
      const item = one();
      if (item) host.settle(item, handle(item));
    },
    prepare() {
      const item = one();
      if (!item || item.request.type === "cancel_copy") return;
      if (pick(2)) handle(item);
      host.settle(item, { type: "preparing" });
    },
    lose() {
      const item = one();
      if (!item) return;
      if (pick(2)) handle(item);
      host.settle(item, new AuthError([0, 502, 503][pick(3)]!));
    },
    /** The host refuses some requests by itself, whatever Lever has done for their key. */
    refuse: () => host.settle(one(), error("Too many copies or actions are at work.")),
    /** Lever dies while it starts a thread, which it may have done by then. */
    die() {
      const item = one();
      if (item?.request.type !== "send" || choice.type === "folder") return;
      if (pick(2)) handle(item);
      host.settle(
        item,
        error("Lever stopped before this finished. Check the project, then try again."),
      );
    },
    "remove a copy": () => {
      const [id] = [...made].filter((copy) => copy !== "saved" && !removed.has(copy));
      if (id && !pick(3)) removed.add(id);
    },
    "archive a thread": () => {
      for (const { thread } of started.values()) if (!pick(2)) archived.add(thread);
    },
    "put a copy back": () => removed.clear(),
    "another device": () => {
      const [id] = [...made].filter((copy) => !used.has(copy));
      if (id && !pick(4)) used.add(id);
    },
    /** As far as the message itself, with its answer still to come. */
    async "send as far as Lever"() {
      send();
      for (const _ of Array(2)) {
        await flush();
        const item = host.pending().find(({ request }) => request.type === "prepare_copy");
        if (item) host.settle(item, handle(item));
      }
    },
    "sleep a day": () => clock.jump(86_400_000),
    "sleep a little": () => clock.jump([80_000, 230_000, 590_000][pick(3)]!),
    wait: () => clock.tick(2000),
    "wait long": () => clock.tick(30_000),
    "change what is offered": () => void (offered = !offered),
    "fill or free the disk": () => host.fill(!host.isFull()),
    drop: host.drop,
    connect: host.connect,
    async restart() {
      sending = false;
      await host.restart();
      // What was not saved is gone, and then the person looks at what was there before.
      const { drafts } = host.machine().getState();
      const row = readPlace(drafts);
      const kept = choices.find((item) => row && sameChoice(item, row.choice)) ?? choice;
      if (typed !== (drafts.get("new") ?? "") || kept !== choice) change();
      typed = drafts.get("new") ?? "";
      model = readSelection(drafts).model === "n" ? "n" : "m";
      choice = kept;
      copying = row?.copying?.key;
      if (!copying) return;
      old.delete(copying);
      born.set(copying, row?.copying?.at ?? 0);
    },
  };
  const send = () => void Promise.resolve(actions.send!()).catch((why) => (broken = why));
  const names = Object.keys(actions).concat(
    "send",
    "send as far as Lever",
    "prepare",
    "answer",
    "answer",
    "answer",
    "wait",
  );

  const unsaved = () => {
    const machine = host.machine();
    return ["new:place", "new:unconfirmed"].some((name) => machine.draftUnsaved(name));
  };
  function check() {
    const { drafts } = host.machine().getState();
    const { outbox } = host.machine();
    if (!drafts.get("new") && outbox.takesMore("new")) retire();
    assert.ok(unchanged <= 1, `One message started ${unchanged} threads. ${at()}`);
    if (typed && !sending) assert.equal(drafts.get("new"), typed, `The text is gone. ${at()}`);
    if (broken) throw broken;
    for (const request of host.everything) {
      if (request.type === "prepare_copy") {
        assert.ok(!old.has(request.key), `Work from an earlier message. ${at()}`);
        const { id = "" } = copies.get(copying ?? "") ?? {};
        const gone = removed.has(id) || used.has(id) || refused.has(id);
        if (!gone) assert.equal(copying ?? request.key, request.key, `Unasked copy. ${at()}`);
        copying = request.key;
        if (!remotes.has(copying)) remotes.set(copying, remote);
        if (!born.has(copying)) born.set(copying, clock.now);
        assert.ok(clock.now - tapped < 240_000, `Asked too long after the tap. ${at()}`);
      }
      if (request.type !== "send" || request.target.type !== "new") continue;
      const { place, ...rest } = request.target;
      messages.push(request);
      if (place?.type !== "copy") continue;
      assert.ok(!host.isFull() || !unsaved(), `Went out without its keys on the disk. ${at()}`);
      const [keyOf] = [...copies].find(([, item]) => item.id === place.id) ?? [];
      if (shownRemote)
        assert.equal(remotes.get(keyOf ?? ""), shownRemote, `Not the branch it said. ${at()}`);
      const limit = firstOut === undefined ? tapped + 240_000 : firstOut + 90_000;
      assert.ok(clock.now < limit, `Sent too long after the tap. ${at()}`);
      firstOut ??= clock.now;
      assert.ok(made.has(place.id), `No such copy. ${at()}`);
      const content = JSON.stringify([place.id, rest, request.text]);
      const known = asked.get(place.key) ?? content;
      assert.equal(known, content, `One key for two messages. ${at()}`);
      asked.set(place.key, content);
      assert.ok(!copies.has(place.key), `A copy and a message share a key. ${at()}`);
    }
    host.everything.length = 0;
    if (unchanged && !sending)
      assert.ok(outbox.unconfirmed("new"), `Nobody says that it may have started. ${at()}`);
  }

  await host.connect();
  for (let step = 0; step < STEPS; step++) {
    const name = names[pick(names.length)]!;
    steps.push(name);
    // A send ends only once others have answered it.
    if (name === "send") send();
    else await actions[name]!();
    await flush();
    check();
  }
  steps.push("quiet");
  host.fill(false);
  offered = true;
  async function settle() {
    for (let round = 0; round < 8; round++) {
      await host.connect();
      for (const item of host.pending()) host.settle(item, handle(item));
      await flush();
      clock.tick(2000);
      await flush();
      check();
    }
  }
  await settle();
  removed.clear();
  // Whatever was left behind, sending again gets there, unless the person has to choose first.
  const free = choice.type === "new_copy" && !host.machine().outbox.unconfirmed("new");
  for (const _ of Array(2)) {
    send();
    await settle();
  }
  if (free) assert.equal(typed, "", `The message can't be sent any more. ${at()}`);
  assert.equal(host.machine().getState().newThread, "idle", `Hangs. ${at()}`);
  host.close();
}

test("what a copy can't take is told before anything is asked", async (t) => {
  const host = desk(t);
  await host.connect();
  const machine = host.machine();
  const work = { choice: choices[1]!, newKey: () => "c".repeat(32) };
  const stays = async (what: string) => {
    void machine.sendNewThread(target, work);
    await flush();
    assert.equal(machine.outbox.get("new")?.status, "problem", what);
    assert.deepEqual(host.everything, [], what);
    assert.equal(machine.outbox.unconfirmed("new"), false, what);
    assert.equal(readPlace(machine.getState().drafts), null, what);
  };
  const quote = "q".repeat(16 * 1024 - 10);
  assert.equal(copyRefuses("a".repeat(16 * 1024), [], 0), undefined);
  // "> ", an empty line and the text make exactly as much as Lever takes.
  assert.equal(copyRefuses("a".repeat(6), [{ text: quote, comment: "" }], 0), undefined);
  assert.ok(copyRefuses("a".repeat(7), [{ text: quote, comment: "" }], 0));

  machine.draft("new", "a".repeat(16 * 1024 + 1));
  await stays("too long");
  machine.draft("new", "Walk \u202eback");
  await stays("a direction mark");
  machine.draft("new", "Read this");
  host.disk.batches.set("batch", [sampleFile("document", "map.txt", 4)]);
  await machine.outbox.add("new", "batch");
  await stays("a file");
  host.close();
});

test("a message that may have arrived keeps its key through refusals that say nothing about it", async (t) => {
  const host = desk(t);
  await host.connect();
  const machine = host.machine();
  let keys = 0;
  const work = { choice: choices[1]!, newKey: () => (++keys).toString(16).padStart(32, "0") };
  machine.draft("new", "Hello");
  const answer = async (reply: Reply | Error) => {
    host.settle(host.pending()[0], reply);
    await flush();
  };
  void machine.sendNewThread(target, work);
  await flush();
  await answer({ type: "copy", copy: { id: "c1", branch: null, unavailable: null } });
  const first = host.pending()[0]?.request;
  await answer(new AuthError(503));
  // The host's own words, and what Lever says before it looks for the thread.
  for (const message of ["Too many copies or actions are at work.", "This copy was removed."]) {
    void machine.sendNewThread(target, work);
    await flush();
    await answer({ type: "error", message });
    assert.ok(machine.outbox.unconfirmed("new"), message);
    machine.chooseNewPlace("app", work.choice);
  }
  void machine.sendNewThread(target, work);
  await flush();
  assert.deepEqual(host.pending()[0]?.request, first);
});

/** A message that Lever may have, sent into the copy c1. */
async function inDoubt(t: TestContext, choice: PlaceChoice = choices[1]!) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const host = desk(t);
  await host.connect();
  const machine = host.machine();
  let keys = 0;
  const newKey = () => (++keys).toString(16).padStart(32, "0");
  const send = async (goal: typeof target | object = target, from?: string) => {
    void machine.sendNewThread({ ...target, ...goal }, { choice, newKey, from });
    await flush();
    return host.pending().at(-1)?.request;
  };
  const answer = async (reply: Reply | Error | string) => {
    const error = typeof reply === "string" && ({ type: "error", message: reply } as const);
    host.settle(host.pending().at(-1), error || (reply as Reply | Error));
    await flush();
    return host.pending().at(-1)?.request;
  };
  const copy = { type: "copy", copy: { id: "c1", branch: null, unavailable: null } } as const;
  machine.draft("new", "Hello");
  return { host, machine, send, answer, copy, lost: new AuthError(503) };
}

test("a copy whose key gets old while it is made still belongs to its message", async (t) => {
  const { host, send, answer, copy, lost } = await inDoubt(t);
  await send();
  host.drop();
  await flush();
  t.mock.timers.setTime(590_000);
  await host.connect();
  await send();
  t.mock.timers.setTime(610_000);
  const first = await answer(copy);
  assert.equal(first?.type, "send");
  await answer(lost);
  assert.deepEqual(await send(), first);
});

test("a refusal after Lever was at work on the message ends no doubt", async (t) => {
  const { machine, send, answer, copy } = await inDoubt(t);
  await send();
  await answer(copy);
  await answer({ type: "preparing" });
  t.mock.timers.tick(2000);
  await flush();
  await answer("Too many copies or actions are at work.");
  assert.ok(machine.outbox.unconfirmed("new"));
});

test("a change that is taken back finds the first message, and only that is promised", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send({ effort: "high" });
  const first = await answer(copy);
  await answer(lost);
  const once = (effort: string | null) =>
    machine.outbox.startsOnce({ ...target, effort }, choices[1]!);
  assert.deepEqual([once("high"), once(null)], [true, false]);
  assert.notDeepEqual(await send(), first);
  await answer("Another thread already uses this copy. Return to that thread.");
  machine.chooseNewPlace("app", choices[1]!);
  assert.ok(once("high"));
  assert.deepEqual(await send({ effort: "high" }), first);
});

test("nothing is promised once two messages are in doubt", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send({ effort: "high" });
  await answer(copy);
  await answer(lost);
  await send({ effort: null });
  await answer(lost);
  for (const effort of ["high", null])
    assert.equal(machine.outbox.startsOnce({ ...target, effort }, choices[1]!), false);
});

test("an edited message gets another copy once the first one is gone", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  await answer(copy);
  await answer(lost);
  machine.draft("new", "Hello again");
  await send();
  await answer("This copy was removed.");
  assert.ok(machine.outbox.unconfirmed("new"), "the first one may still have arrived");
  assert.equal(machine.outbox.startsOnce(target, choices[1]!), false);
  assert.equal((await send())?.type, "prepare_copy");
});

test("a copy of the default branch isn't used for another default branch", async (t) => {
  const remote: PlaceChoice = { type: "new_copy", start: { type: "remote_default" } };
  const { send, answer, copy } = await inDoubt(t, remote);
  await send({}, "origin/main");
  await answer(copy);
  await answer("This model is unavailable.");
  assert.equal((await send({}, "origin/main"))?.type, "send");
  await answer("This model is unavailable.");
  assert.equal((await send({}, "origin/stable"))?.type, "prepare_copy");
  await answer(copy);
  await answer("This model is unavailable.");
  assert.equal((await send())?.type, "prepare_copy", "nobody knows the branch now");
  await answer(copy);
  await answer("This model is unavailable.");
  assert.equal((await send({}, "origin/main"))?.type, "prepare_copy", "nor what it was made from");
});

const overWords = "That launch is no longer available here. No new thread was started.";
const usedWords =
  "Another thread already uses this copy. Return to that thread or choose another copy.";

test("a message whose thread is gone gets a new copy, and the warning outlasts a restart", async (t) => {
  const { host, machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  await answer(copy);
  await answer(lost);
  await send();
  await answer(overWords);
  assert.match(JSON.stringify(machine.outbox.get("new")), /may have started.*Send again/);
  assert.equal(machine.outbox.startsOnce(target, choices[1]!), false);
  // The thread keeps its copy, also from the archive.
  assert.equal((await send())?.type, "prepare_copy");
  await host.restart();
  assert.ok(host.machine().outbox.unconfirmed("new"));
});

test("a saved copy whose thread is gone isn't offered for another try", async (t) => {
  const { machine, send, answer, lost } = await inDoubt(t, choices[3]);
  await send();
  await answer(lost);
  await send();
  await answer(overWords);
  assert.match(
    JSON.stringify(machine.outbox.get("new")),
    /Restore that thread to go on there, or choose another place/,
  );
});

test("settings that are changed and changed back find the first message", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  const first = await answer(copy);
  await answer(lost);
  machine.chooseNewThread({ model: "n" });
  await send({ model: "n" });
  await answer(usedWords);
  // Named now, where nothing was chosen before.
  machine.chooseNewThread({ model: "m" });
  assert.ok(machine.outbox.startsOnce(target, choices[1]!));
  assert.deepEqual(await send(), first);
});

test("the first message is found again when its folder comes back", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  const first = await answer(copy);
  await answer(lost);
  machine.draft("new", "Hello again");
  await send();
  await answer("The files of this copy are gone. Put them back in ~/c1.");
  machine.draft("new", "Hello");
  assert.deepEqual(await send(), first);
});

test("the branch that is shown is the one that a taken copy gives way to", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t, choices[4]);
  await send({}, "origin/main");
  await answer(copy);
  await answer(lost);
  const keeps = () => machine.outbox.keepsCopy(target, "app", "origin/next");
  assert.ok(keeps());
  machine.draft("new", "Hello again");
  assert.ok(keeps(), "nobody has said that it is taken");
  await send({}, "origin/next");
  await answer(usedWords);
  assert.equal(keeps(), false);
  assert.equal((await send({}, "origin/next"))?.type, "prepare_copy");
});

test("an edited message gets another copy once Lever says that a thread has the first one", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  const first = await answer(copy);
  await answer(lost);
  machine.draft("new", "Hello again");
  await send();
  await answer(
    "Another thread already uses this copy. Return to that thread or choose another copy.",
  );
  assert.ok(machine.outbox.unconfirmed("new"));
  machine.draft("new", "Hello");
  assert.deepEqual(await send(), first, "the edit was taken back");
  await answer(lost);
  machine.draft("new", "Hello again");
  assert.equal((await send())?.type, "prepare_copy");
});

test("a prepared copy that Lever can't use any more is replaced", async (t) => {
  const { send, answer, copy } = await inDoubt(t);
  for (const refusal of [
    "The files of this copy are gone. Put them back in ~/copies/c1, or use a new key to make another copy.",
    "The folder is missing or was replaced. Check ~/copies/c1.",
  ]) {
    assert.equal((await send())?.type, "prepare_copy", refusal);
    await answer(copy);
    await answer(refusal);
  }
  assert.equal((await send())?.type, "prepare_copy");
});

test("nothing is promised while a message without this copy is in doubt", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  void machine.sendNewThread(target);
  await flush();
  await answer(lost);
  await send();
  await answer(copy);
  await answer(lost);
  assert.equal(machine.outbox.startsOnce(target, choices[1]!), false, "one went out on its own");
});

test("nothing is promised for a copy once another one was given up in doubt", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  await answer(copy);
  await answer(lost);
  assert.ok(machine.outbox.startsOnce(target, choices[1]!));
  machine.chooseNewPlace("app", choices[2]!);
  machine.chooseNewPlace("app", choices[1]!);
  await send();
  await answer(copy);
  await answer(lost);
  assert.equal(machine.outbox.startsOnce(target, choices[1]!), false);
});

test("a copy that the app never heard of is asked for again by its key, until Lever ends that", async (t) => {
  const { host, send, answer } = await inDoubt(t);
  const first = await send();
  host.drop();
  await flush();
  await host.connect();
  assert.deepEqual(await send(), first);
  await answer("This copy was removed. Start a new thread in the project to continue.");
  const next = await send();
  assert.equal(next?.type, "prepare_copy");
  assert.notDeepEqual(next, first);
});

test("a copy is saved under its key before it is asked for", async (t) => {
  const { host, send } = await inDoubt(t);
  const first = await send();
  await host.restart();
  const { copying } = readPlace(host.machine().getState().drafts) ?? {};
  assert.equal(first?.type === "prepare_copy" && first.key, copying?.key);
});

test("what the host stops offering is no edit, so a taken copy stays with its message", async (t) => {
  const { send, answer, copy, lost } = await inDoubt(t);
  await send({ effort: "high" });
  await answer(copy);
  await answer(lost);
  for (const _ of Array(2)) {
    assert.equal((await send({ effort: null }))?.type, "send");
    await answer(usedWords);
  }
});

test("a retry that came by changed settings is still no edit when the host's offers change", async (t) => {
  for (const again of [new AuthError(503), new AuthError(403)]) {
    const { machine, send, answer, copy, lost } = await inDoubt(t);
    await send({ effort: "high" });
    const first = await answer(copy);
    await answer(lost);
    // Chosen by name now, where the default had been.
    machine.chooseNewThread({ effort: "high" });
    assert.deepEqual(await send({ effort: "high" }), first);
    await answer(again);
    for (const _ of Array(2)) {
      assert.equal((await send({ effort: null }))?.type, "send");
      await answer(usedWords);
    }
    assert.deepEqual(await send({ effort: "high" }), first);
    machine.stop();
    t.mock.timers.reset();
  }
});

test("other settings end what was said of the last ones, but not the doubt", async (t) => {
  const { machine, send, answer, copy, lost } = await inDoubt(t);
  await send();
  await answer(copy);
  await answer(lost);
  machine.chooseNewThread({ model: "n" });
  await send({ model: "n" });
  await answer(usedWords);
  assert.equal(machine.outbox.get("new")?.status, "problem");
  machine.chooseNewThread({ model: "m" });
  assert.equal(machine.outbox.get("new"), undefined);
  assert.ok(machine.outbox.unconfirmed("new"));
  assert.ok(machine.outbox.startsOnce(target, choices[1]!));
});
