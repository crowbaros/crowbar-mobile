import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as flush } from "node:timers/promises";
import { Thread, type Reply, type Request } from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import {
  AuthError,
  Cache,
  Client,
  RevokedError,
  type AttachmentFiles,
  type Registration,
} from "../src/index.ts";
import { sampleFiles } from "./files.ts";

const SEEDS = 1500;
const STEPS = 60;

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["attachments"],
};
const sample = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const threads = ["one", "two"];
const keys = [...threads.map((id) => "thread:" + id), "new"];
const epoch = "b".repeat(32);

/** Mulberry32, so that a seed in a failure message brings the same run back. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) % below;
  };
}

/** What the person has written and attached, as they would remember it. */
type Draft = { text: string; quotes: string[]; files: Buffer[] };
type Tap = {
  readonly key: string;
  /** `over` once the app was closed, so nobody hears how it went. */
  result?: "sent" | "kept" | "unknown" | "over";
  cancelled: boolean;
  /** Set by a refusal, after which the app may send once more by itself. */
  refused: boolean;
  sends: number;
  /** The host has said that it did not take the last one, on the connection that asked. */
  certain: boolean;
  connection?: number;
};
type Pending = {
  readonly request: Request;
  readonly tap?: Tap;
  readonly expected?: Draft;
  readonly answer: (reply: Reply) => void;
  readonly fail: (error: Error) => void;
  /** The host's reply, once it has the request. */
  reply?: Reply;
};

test("whatever order things happen in, no draft is lost and no message goes out twice unasked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const one = <Item>(items: readonly Item[]) => items[pick(items.length)];
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;

  const drafts = new Map<string, Draft>(
    keys.map((key) => [key, { text: "", quotes: [], files: [] }]),
  );
  const isEmpty = ({ text, quotes, files }: Draft) => !text && !quotes.length && !files.length;
  const doubted = new Set<string>();
  const taps = new Map<string, Tap>();
  /** Files being copied, which can take as long as a download. */
  const copying = new Map<string, { finish: () => void; ended: boolean }>();
  const picking = new Set<(batch: string | null) => void>();
  const batches = new Map<string, { readonly key: string; readonly data: Buffer }>();
  let count = 0;

  const exists = (key: string) => key === "new" || listed.has(key.slice(7));
  /** Threads the phone knows to be deleted. */
  const gone = new Set<string>();
  const listed = new Map(threads.map((id) => [id, { ...sample, id, archived: false }]));
  const uploads = new Map<string, { bytes: number; data: Buffer; claimed: boolean }>();
  let pending: Pending[] = [];

  function handle(item: Pending) {
    if (!item.reply) item.reply = reply(item);
    return item.reply;
  }

  function answer(item: Pending) {
    const { tap } = item;
    if (handle(item).type === "error" && tap) {
      const { transport } = app.machine.getState();
      // `MachineClient` trusts no answer that comes after its connection was replaced.
      if (transport === "online" && generation() === tap.connection)
        Object.assign(tap, { refused: true, certain: true, cancelled: archivedFor(tap.key) });
    }
    item.answer(handle(item));
  }

  function reply({ request, tap, expected }: Pending): Reply {
    const unavailable: Reply = { type: "error", message: "Unavailable." };
    switch (request.type) {
      case "begin_upload": {
        const upload = `upload-${++count}`;
        uploads.set(upload, { bytes: request.bytes, data: Buffer.alloc(0), claimed: false });
        return { type: "upload", upload, received: 0 };
      }
      case "append_upload": {
        const held = uploads.get(request.upload);
        if (!held || held.claimed) return unavailable;
        const part = Buffer.from(request.data_base64, "base64");
        if (request.offset === held.data.length) held.data = Buffer.concat([held.data, part]);
        assert.ok(held.data.length <= held.bytes, at());
        return { type: "upload", upload: request.upload, received: held.data.length };
      }
      case "cancel_upload":
        if (!uploads.get(request.upload)?.claimed) uploads.delete(request.upload);
        return { type: "ok" };
      case "send": {
        const { target } = request;
        // Lever's own answer, and like any of those it uses the files up.
        if (target.type === "thread" && listed.get(target.thread)?.archived) {
          for (const upload of request.uploads ?? []) uploads.delete(upload);
          return { type: "error", message: "Restore this thread before sending a message." };
        }
        const held = (request.uploads ?? []).map((id) => uploads.get(id));
        if (held.some((upload) => !upload || upload.claimed)) return unavailable;
        for (const upload of held) upload!.claimed = true;
        assert.notEqual(tap!.result, "kept", `Sent after it was said not to be. ${at()}`);
        assert.deepEqual(
          {
            text: request.text,
            quotes: (request.quotes ?? []).map(({ text }) => text),
            files: held.map((upload) => upload!.data.toString("base64")),
          },
          { ...expected, files: expected!.files.map((data) => data.toString("base64")) },
          at(),
        );
        return { type: "sent", thread: target.type === "thread" ? target.thread : "made" };
      }
      default:
        return { type: "ok" };
    }
  }

  const db = new DatabaseSync(":memory:");
  const disk = sampleFiles();
  let sequence = 0;
  let revoked = false;

  type Socket = Partial<Record<"onopen" | "onclose", () => void>> & {
    onmessage?: (message: { data: string }) => void;
  };

  function launch() {
    const app = { running: true, socket: undefined as Socket | undefined };
    const cache = new Cache({
      run: (sql, ...args) => void (app.running && db.prepare(sql).run(...args)),
      all: (sql, ...args) => (app.running ? db.prepare(sql).all(...args) : []),
    });
    if (!cache.list().length) cache.register(registration);
    const files: AttachmentFiles = {
      ...disk,
      choose: () => new Promise((resolve) => void picking.add(resolve)),
      async take(batch, machine) {
        const { key, data } = batches.get(batch)!;
        await new Promise<void>((resolve) => {
          const copy = {
            ended: gone.has(key),
            finish() {
              if (!copy.ended) drafts.get(key)!.files.push(data);
              copying.delete(key);
              resolve();
            },
          };
          copying.set(key, copy);
        });
        return app.running ? disk.take(batch, machine) : [];
      },
      remove: (machine, ids) => app.running && disk.remove(machine, ids),
    };
    const auth = {
      pair: async () => {
        revoked = false;
        return registration;
      },
      forget: async () => {},
      renew: async (item: Registration) => {
        if (revoked) throw new RevokedError();
        return item;
      },
      request(_: Registration, request: Request, signal?: AbortSignal): Promise<Reply> {
        if (request.type === "projects")
          return Promise.resolve({ type: "projects", cursor: cursor(), projects: [] });
        let tap: Tap | undefined;
        let expected: Draft | undefined;
        if (request.type === "send") {
          const { target } = request;
          const key = target.type === "thread" ? "thread:" + target.thread : "new";
          tap = taps.get(key)!;
          assert.ok(tap && !tap.result && !tap.cancelled, `Nobody asked for this. ${at()}`);
          assert.equal(tap.sends, tap.refused ? 1 : 0, `Sent again unasked. ${at()}`);
          tap.sends++;
          tap.certain = false;
          tap.connection = generation();
          expected = structuredCopy(drafts.get(key)!);
        }
        return new Promise((answer, fail) => {
          pending.push({ request, tap, expected, answer, fail });
          signal?.addEventListener("abort", () => fail(new AuthError(0)));
        });
      },
      socket: async () => {
        app.socket = { send: () => {}, close: () => {} } as Socket;
        return app.socket as unknown as WebSocket;
      },
    };
    const client = new Client(cache, auth, files);
    return Object.assign(app, { client, machine: client.machine(registration.id) });
  }

  const cursor = () => ({ sequence: String(sequence), epoch });
  const structuredCopy = ({ text, quotes, files }: Draft): Draft => ({
    text,
    quotes: [...quotes],
    files: [...files],
  });
  let app = launch();
  const generation = () => app.machine.getState().liveGeneration;

  function receive(frame: object) {
    app.socket?.onmessage?.({ data: JSON.stringify(frame) });
  }
  function snapshot() {
    if (app.machine.getState().transport !== "online") return;
    sequence++;
    receive({
      type: "resync",
      cursor: cursor(),
      snapshot: { projects: [], threads: [...listed.values()], turns: [] },
    });
    noticeDeleted();
    noticeArchived();
  }
  /** As far as the phone knows. */
  function archivedFor(key: string) {
    const { threads: known } = app.machine.getState().snapshot;
    return known.some(({ id, archived }) => archived && "thread:" + id === key);
  }
  /** What has not been asked for yet never will be. */
  function noticeArchived() {
    for (const { id, archived } of listed.values()) {
      const tap = taps.get("thread:" + id);
      if (archived && tap && !tap.result && tap.certain) tap.cancelled = true;
    }
  }
  async function connect() {
    if (app.machine.getState().transport === "revoked") await app.client.pair("");
    app.machine.stop();
    app.machine.start();
    await flush();
    app.socket?.onopen?.();
    snapshot();
  }

  /** What was being copied or sent has nobody left who waits for it. */
  function leave(key: string) {
    const copy = copying.get(key);
    if (copy) copy.ended = true;
  }
  function noticeDeleted() {
    for (const id of threads) {
      if (listed.has(id)) continue;
      const key = "thread:" + id;
      Object.assign(drafts.get(key)!, { text: "", quotes: [], files: [] });
      gone.add(key);
      leave(key);
    }
  }

  async function send(key: string) {
    const { machine } = app;
    const { outbox } = machine;
    if (!exists(key) || !outbox.takesMore(key) || isEmpty(drafts.get(key)!)) return;
    assert.equal(outbox.unconfirmed(key), doubted.has(key), `Asked without a warning. ${at()}`);
    const tap: Tap = { key, cancelled: false, refused: false, sends: 0, certain: true };
    taps.set(key, tap);
    tap.cancelled = archivedFor(key);
    const before = () =>
      pending
        .concat(done)
        .filter((item) => item.tap === tap)
        .at(-1)?.expected;
    let result: Tap["result"];
    if (key === "new") {
      const target = {
        type: "new",
        project: null,
        instance: "h",
        model: "m",
        effort: null,
      } as const;
      const thread = await machine.sendNewThread({ ...target, mode: "ask" });
      result = thread ? "sent" : outbox.unconfirmed(key) ? "unknown" : "kept";
      // An older doubt says nothing about this one, which the host then never had.
      if (doubted.has(key) && result === "unknown" && tap.certain) result = "kept";
    } else {
      const outcome = await outbox.deliver(key, { type: "thread", thread: key.slice(7) });
      result = typeof outcome === "object" ? "sent" : outcome;
    }
    if (tap.result) return;
    tap.result = result;
    const draft = drafts.get(key)!;
    if (result === "unknown") {
      assert.ok(!tap.certain, `It never reached the host. ${at()}`);
      doubted.add(key);
    }
    if (result !== "sent") return;
    doubted.delete(key);
    const sent = before()!;
    Object.assign(draft, { quotes: [], files: [] });
    if (draft.text === sent.text) draft.text = "";
  }
  const done: Pending[] = [];

  function settle(item: Pending | undefined, how: (item: Pending) => void) {
    if (!item) return;
    pending = pending.filter((other) => other !== item);
    done.push(item);
    how(item);
  }

  const pickedFor = new Map<(batch: string | null) => void, string>();
  function batchFor(key: string) {
    const data = Buffer.alloc(pick(6) ? 9 : 520 * 1024, `${++count} `);
    const batch = `batch-${count}`;
    batches.set(batch, { key, data });
    disk.batches.set(batch, [{ kind: "document", name: `${count}.txt`, data }]);
    return batch;
  }
  function openPicker(key: string) {
    if (!exists(key) || !app.machine.outbox.takesMore(key)) return;
    void app.machine.outbox.choose(key, "files");
    pickedFor.set([...picking].at(-1)!, key);
  }
  function add(key: string) {
    const { outbox } = app.machine;
    if (outbox.takesMore(key) && exists(key)) void outbox.add(key, batchFor(key));
  }

  function cancel(key: string) {
    const { outbox } = app.machine;
    const status = outbox.get(key)?.status;
    if (status === "uploading") taps.get(key)!.cancelled = true;
    if (status === "adding") leave(key);
    outbox.cancel(key);
  }

  function end() {
    app.running = false;
    app.machine.stop();
    for (const tap of taps.values()) {
      if (tap.result) continue;
      tap.result = "over";
      // Whatever the host has made of the request, the app has not heard.
      if (!tap.certain) doubted.add(tap.key);
    }
    picking.clear();
    for (const copy of [...copying.values()]) {
      copy.ended = true;
      copy.finish();
    }
  }

  function archive(id: string) {
    const thread = listed.get(id);
    if (!thread) return;
    thread.archived = !thread.archived;
    if (app.machine.getState().sync !== "live") return;
    sequence++;
    receive({
      type: "event",
      cursor: cursor(),
      event: { type: "threads", threads: [{ ...thread }], removed: [] },
    });
    noticeArchived();
  }

  const actions: Record<string, () => void | Promise<unknown>> = {
    write: () => {
      const key = one(keys)!;
      // Its composer has gone with it.
      if (gone.has(key)) return;
      drafts.get(key)!.text += `w${++count} `;
      app.machine.draft(key, drafts.get(key)!.text);
    },
    clear: () => {
      const key = one(keys)!;
      drafts.get(key)!.text = "";
      app.machine.draft(key, "");
    },
    add: () => add(one(keys)!),
    pick: () => void openPicker(one(keys)!),
    "finish a picker": () => {
      const resolve = one([...picking]);
      if (!resolve) return;
      picking.delete(resolve);
      resolve(pick(4) ? batchFor(pickedFor.get(resolve)!) : null);
    },
    "finish a copy": () => one([...copying.values()])?.finish(),
    quote: () => {
      const key = one(keys)!;
      const result = app.machine.outbox.quote(key, `q${++count}`);
      if (gone.has(key)) assert.equal(result, "refused", at());
      if (result === "added") drafts.get(key)!.quotes.push(`q${count}`);
    },
    remove: () => {
      const key = one(keys)!;
      const { outbox } = app.machine;
      const items = outbox.staged(key);
      const index = pick(items.length || 1);
      const item = items[index];
      if (!item || !outbox.takesMore(key)) return;
      outbox.remove(key, item.id);
      const { quotes, files } = drafts.get(key)!;
      if (item.kind === "quote") quotes.splice(index, 1);
      else files.splice(index - quotes.length, 1);
    },
    send: () => void send(one(keys)!),
    cancel: () => cancel(one(keys)!),
    process: () => {
      const item = one(pending);
      if (item) handle(item);
    },
    answer: () => settle(one(pending), answer),
    refuse: () => {
      const item = one(pending.filter(({ reply: known }) => !known));
      if (!item) return;
      item.reply = { type: "error", message: "Refused." };
      // Lever's own refusal uses the files up. The host's leaves them ready.
      if (item.request.type === "send" && pick(2))
        for (const upload of item.request.uploads ?? []) uploads.delete(upload);
      settle(item, answer);
    },
    lose: () =>
      settle(one(pending), (item) => {
        if (pick(2)) handle(item);
        item.fail(new AuthError(one([0, 502, 503])!));
      }),
    "turn away": () => {
      const item = one(pending.filter(({ reply: known }) => !known));
      if (!item) return;
      item.reply = { type: "error", message: "Turned away." };
      if (item.tap) item.tap.certain = true;
      const status = one([400, 401, 403])!;
      revoked ||= status === 401;
      settle(item, ({ fail }) => fail(status === 401 ? new RevokedError() : new AuthError(status)));
    },
    expire: () => void uploads.delete(one([...uploads.keys()]) ?? ""),
    disconnect: () => app.socket?.onclose?.(),
    connect,
    refresh: () => app.machine.resume(),
    "answer a refresh": snapshot,
    /** The last answer comes during a refresh, so the message goes out as that one ends. */
    "cancel as a refresh ends": async () => {
      const key = keys.find((name) => app.machine.outbox.get(name)?.status === "uploading");
      if (!key || app.machine.getState().sync !== "live") return;
      app.machine.resume();
      for (let round = 0; round < 4 && pending.length; round++) {
        for (const item of [...pending]) if (!item.tap) settle(item, answer);
        await flush();
      }
      if (app.machine.outbox.get(key)?.status !== "uploading") return;
      snapshot();
      if (pick(3)) cancel(key);
      else if (pick(2)) app.socket?.onclose?.();
      if (pick(2)) void send(key);
    },
    "refresh as a message goes": () => {
      const { machine } = app;
      const stop = machine.outbox.subscribe(() => {
        if (!keys.some((key) => machine.outbox.get(key)?.status === "sending")) return;
        stop();
        machine.resume();
      });
    },
    "delete a thread": async () => {
      const id = one(threads)!;
      if (pick(4)) return;
      // Its picker can still be open, and finish later.
      if (pick(2)) openPicker("thread:" + id);
      if (!listed.delete(id)) return;
      if (app.machine.getState().sync !== "live") return;
      sequence++;
      receive({
        type: "event",
        cursor: cursor(),
        event: { type: "threads", threads: [], removed: [id] },
      });
      noticeDeleted();
    },
    archive: () => archive(one(threads)!),
    /** Without the archiving, the app would upload the file that expired and send again by itself. */
    "archive as a file turns out to have expired": () => {
      const item = one(
        pending.filter(({ request, reply: known }) => {
          return !known && request.type === "send" && request.target.type === "thread";
        }),
      );
      if (item?.request.type !== "send" || !item.request.uploads?.length) return;
      uploads.delete(one(item.request.uploads)!);
      handle(item);
      archive(item.tap!.key.slice(7));
      settle(item, answer);
    },
    relaunch: async () => {
      if (pick(2)) return;
      end();
      app = launch();
      await connect();
    },
    forget: async () => {
      if (pick(5)) return;
      const { client } = app;
      for (const [key, draft] of drafts) {
        leave(key);
        Object.assign(draft, { text: "", quotes: [], files: [] });
      }
      for (const tap of taps.values()) tap.result ??= "over";
      doubted.clear();
      await client.forget(registration.id);
      await client.pair("");
      app.machine = client.machine(registration.id);
      await connect();
      doubted.clear();
    },
  };
  /** What carries a message on is likelier than what gets in its way. */
  const often = { write: 3, add: 3, "finish a copy": 4, send: 5, answer: 14, connect: 2 };
  const names = [
    ...Object.keys(actions),
    ...Object.entries(often).flatMap(([name, times]) => Array<string>(times).fill(name)),
  ];

  function check() {
    const { machine } = app;
    const { outbox } = machine;
    const held: string[] = [];
    for (const [key, draft] of drafts) {
      if (isEmpty(draft) && outbox.takesMore(key)) doubted.delete(key);
      const staged = outbox.staged(key);
      const files = staged.flatMap((item) => (item.kind === "quote" ? [] : [item.id]));
      held.push(...files);
      assert.equal((machine.getState().drafts.get(key) ?? "").trim(), draft.text.trim(), at());
      assert.deepEqual(
        staged.flatMap((item) => (item.kind === "quote" ? [item.text] : [])),
        draft.quotes,
        at(),
      );
      const same = files.every((id, index) => disk.kept.get(id)?.data === draft.files[index]);
      assert.ok(same && files.length === draft.files.length, `Files of ${key}. ${at()}`);
      const asked = pending.some(({ request, tap }) => request.type === "send" && tap?.key === key);
      if (archivedFor(key) && !asked && outbox.get(key)?.status !== "adding")
        assert.ok(outbox.takesMore(key), `${key} goes on though archived. ${at()}`);
      if (exists(key) && outbox.takesMore(key))
        assert.equal(outbox.unconfirmed(key), doubted.has(key), `${key} is in doubt. ${at()}`);
    }
    assert.deepEqual([...disk.kept.keys()].sort(), held.sort(), `Files without a draft. ${at()}`);
  }
  await connect();
  for (let step = 0; step < STEPS; step++) {
    const name = one(names)!;
    steps.push(name);
    await actions[name]!();
    await flush();
    check();
  }

  steps.push("quiet");
  await connect();
  for (const resolve of picking) resolve(null);
  await flush();
  for (let round = 0; round < 60 && (pending.length || copying.size); round++) {
    for (const copy of [...copying.values()]) copy.finish();
    for (const item of [...pending]) settle(item, answer);
    await flush();
    check();
  }
  for (const key of keys) assert.ok(app.machine.outbox.takesMore(key), `${key} hangs. ${at()}`);
  assert.equal(app.machine.getState().newThread, "idle", at());
  app.machine.stop();
  db.close();
}
