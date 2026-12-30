import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as flush } from "node:timers/promises";
import { Thread, type Instance, type Reply, type Request } from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import { AuthError, Cache, Client, type Registration } from "../src/index.ts";
import { sampleFile, sampleFiles } from "./files.ts";

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["attachments"],
};
const thread = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);
const key = "thread:" + thread.id;
const target = { type: "thread" as const, thread: thread.id };
const epoch = "b".repeat(32);
const refused = (message: string): Reply => ({ type: "error", message });
const mark = (kind: string) => ({ kind, accent: "#123456" });
const instances: Instance[] = ["codex", "claude-code"].map((kind) => ({
  id: `my-${kind}`,
  name: kind,
  models: [],
  modes: [],
  mark: mark(kind),
}));
const unavailable = refused("This attachment is unavailable. Attach it again.");

type Upload = { bytes: number; data: Buffer; claimed: boolean };
type Send = Extract<Request, { type: "send" }>;
/** What becomes of one request: it never arrives, only its answer is lost, or the host is busy. */
type Fault = "request" | "reply" | "busy";

/** Takes uploads the way `uploads.rs` in crowbaros does. */
function sampleHost() {
  const uploads = new Map<string, Upload>();
  const requests: Request[] = [];
  const messages: { send: Send; files: Buffer[] }[] = [];
  let made = 0;
  const host = {
    uploads,
    requests,
    messages,
    fault: (_request: Request): Fault | undefined => undefined,
    refuse: (_request: Request): Reply | undefined => undefined,
    /** Holds a request back on its way to the host. */
    before: (_request: Request): Promise<void> | undefined => undefined,
    during: async (_request: Request) => {},
    answer(request: Request): Reply {
      const refusal = host.refuse(request);
      if (refusal) return refusal;
      switch (request.type) {
        case "begin_upload": {
          const upload = `upload-${++made}`;
          uploads.set(upload, { bytes: request.bytes, data: Buffer.alloc(0), claimed: false });
          return { type: "upload", upload, received: 0 };
        }
        case "append_upload": {
          const held = uploads.get(request.upload);
          if (!held || held.claimed) return unavailable;
          const part = Buffer.from(request.data_base64, "base64");
          if (request.offset === held.data.length && part.length) {
            if (held.data.length + part.length > held.bytes) return refused("Too much.");
            held.data = Buffer.concat([held.data, part]);
          }
          return { type: "upload", upload: request.upload, received: held.data.length };
        }
        case "cancel_upload":
          uploads.delete(request.upload);
          return { type: "ok" };
        case "send": {
          const held = (request.uploads ?? []).map((id) => uploads.get(id));
          const files = held.map((upload) => {
            if (!upload || upload.claimed) return null;
            assert.equal(upload.data.length, upload.bytes);
            return upload.data;
          });
          if (files.includes(null)) return unavailable;
          for (const upload of held) upload!.claimed = true;
          messages.push({ send: request, files: files as Buffer[] });
          return { type: "sent", thread: thread.id };
        }
        case "choices":
          return { type: "choices", cursor: { sequence: "0", epoch }, instances };
        default:
          return { type: "projects", cursor: { sequence: "0", epoch }, projects: [] };
      }
    },
  };
  return host;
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
  const host = sampleHost();
  const files = sampleFiles();
  type Socket = {
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: (message: { data: string }) => void;
    send: () => void;
    close: () => void;
  };
  let socket: Socket;
  const receive = (frame: unknown) => socket.onmessage?.({ data: JSON.stringify(frame) });
  const auth = {
    pair: async () => registration,
    forget: async () => {},
    renew: async (item: Registration) => item,
    async request(_: Registration, request: Request, signal?: AbortSignal) {
      if (signal?.aborted) throw new AuthError(0);
      host.requests.push(request);
      const fault = host.fault(request);
      if (fault === "request") throw new AuthError(0);
      if (fault === "busy") throw new AuthError(503);
      await host.before(request);
      const reply = host.answer(request);
      await host.during(request);
      if (fault === "reply" || signal?.aborted) throw new AuthError(0);
      return reply;
    },
    socket: async () => {
      socket = { send: () => {}, close: () => {} };
      return socket as unknown as WebSocket;
    },
  };
  const client = new Client(cache, auth, files);
  const machine = client.machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });
  async function connect(threads = [thread], run = epoch) {
    machine.stop();
    machine.start();
    await flush();
    socket.onopen?.();
    receive({
      type: "resync",
      cursor: { sequence: "0", epoch: run },
      snapshot: { projects: [], threads, turns: [] },
    });
    assert.equal(machine.getState().sync, "live");
  }
  async function attach(...items: ReturnType<typeof sampleFile>[]) {
    files.batches.set("picked", items);
    await machine.outbox.add(key, "picked");
  }
  return {
    db,
    cache,
    auth,
    host,
    files,
    client,
    machine,
    outbox: machine.outbox,
    connect,
    attach,
    receive,
  };
}

const small = sampleFile("image", "Station.png", 1000);
const large = sampleFile("document", "timetable.pdf", 1100 * 1024);
const text = (machine: ReturnType<typeof setup>["machine"]) => machine.getState().drafts.get(key);

test("a refusal, a cancel or a lost connection keeps the whole draft, and the next tap goes on from there", async (t) => {
  const { host, machine, outbox, connect, attach, files } = setup(t);
  await connect();
  machine.draft(key, "Look at this");
  await attach(large);
  outbox.quote(key, "A passage\n");
  const staged = outbox.staged(key);
  const intact = () => {
    assert.equal(text(machine), "Look at this");
    assert.deepEqual(outbox.staged(key), staged);
    assert.equal(files.kept.size, 1);
    assert.equal(host.messages.length, 0);
  };
  const begun = () => host.requests.filter(({ type }) => type === "begin_upload").length;

  host.refuse = ({ type }) =>
    type === "begin_upload" ? refused("Too many are waiting.") : undefined;
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.deepEqual(outbox.get(key), { status: "problem", message: "Too many are waiting." });
  intact();
  machine.draft(key, "Look at this");
  assert.equal(outbox.get(key), undefined);
  host.refuse = () => undefined;

  let parts = 0;
  host.during = async ({ type }) => {
    if (type === "append_upload" && ++parts === 1) outbox.cancel(key);
  };
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(outbox.get(key), undefined);
  intact();

  host.during = async ({ type }) => {
    if (type === "append_upload" && ++parts === 3) await connect();
  };
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(outbox.get(key)?.status, "problem");
  intact();
  // The cancelled one began afresh.
  assert.equal(begun(), 3);

  // Refused in the middle, what is there already stays of use.
  host.during = async () => {};
  host.refuse = (request) =>
    request.type === "append_upload" && request.offset ? refused("Out of space.") : undefined;
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(begun(), 3);
  intact();

  // Nothing goes up for a message that is too long to follow it.
  host.requests.length = 0;
  machine.draft(key, "a".repeat(1024 * 1024));
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(host.requests.length, 0);
  machine.draft(key, "Look at this");

  host.during = async () => {};
  host.refuse = ({ type }) => (type === "send" ? refused("Choose access first.") : undefined);
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(begun(), 0);
  intact();

  // The host forgets files after ten minutes.
  host.refuse = () => undefined;
  host.uploads.clear();
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.equal(begun(), 1);
  assert.deepEqual(host.messages[0]!.send.quotes, [{ text: "A passage", comment: "" }]);
  assert.equal(Buffer.compare(host.messages[0]!.files[0]!, large.data), 0);
});

test("a command typed while files go up is kept with them, and any other word lets both go", async (t) => {
  const { host, machine, outbox, connect, files } = setup(t);
  await connect();
  const fresh = {
    type: "new" as const,
    project: null,
    instance: "h1",
    model: "quick",
    effort: null,
    mode: "default",
  };
  const ways = [
    [key, () => outbox.deliver(key, target)],
    ["new", () => machine.sendNewThread(fresh)],
  ] as const;
  for (const [draft, send] of ways) {
    host.messages.length = 0;
    files.batches.set("picked", [small]);
    await outbox.add(draft, "picked");
    machine.draft(draft, "Look at this");
    host.during = async ({ type }) => {
      if (type === "append_upload") machine.draft(draft, "/compact ");
    };
    await send();
    const message = "/compact can’t take attachments. Remove them first.";
    assert.deepEqual(outbox.get(draft), { status: "problem", message }, draft);
    assert.equal(outbox.staged(draft).length, 1);
    assert.equal(files.kept.size, 1);
    await send();
    assert.equal(host.requests.filter(({ type }) => type === "send").length, draft === key ? 0 : 1);

    host.during = async () => {};
    machine.draft(draft, "/compact this");
    await send();
    assert.deepEqual(
      host.messages.map(({ send: { text: sent }, files: { length } }) => [sent, length]),
      [["/compact this", 1]],
    );
    assert.equal(files.kept.size, 0);
  }
});

test("without a loaded command list, /plan and /fast with other words keep their files in Codex and take them along elsewhere", async (t) => {
  const { host, machine, outbox, connect, files } = setup(t);
  const details = {
    finished: false,
    titling: false,
    last_turn: null,
    harness: null,
    switches: null,
    suggestion: null,
  };
  const on = (kind: string) => ({ ...thread, details: { ...details, mark: mark(kind) } });
  await connect([on("codex")]);
  await machine.request({ type: "choices", project: null, thread: null });
  const fresh = (kind: string) => ({
    type: "new" as const,
    project: null,
    instance: `my-${kind}`,
    model: "quick",
    effort: null,
    mode: "default",
  });
  const sends = {
    [key]: () => outbox.deliver(key, target),
    new: (kind: string) => machine.sendNewThread(fresh(kind)),
  };
  for (const [draft, send] of Object.entries(sends)) {
    for (const command of ["/plan", "/fast"]) {
      await connect([on("codex")]);
      host.requests.length = 0;
      host.messages.length = 0;
      files.batches.set("picked", [small]);
      await outbox.add(draft, "picked");
      const held = {
        status: "problem",
        message: `${command} can’t take attachments. Remove them first.`,
      };
      machine.draft(draft, `${command} the route card`);
      await send("codex");
      assert.deepEqual(outbox.get(draft), held);
      assert.deepEqual(host.requests, [], "nothing goes up for a message that can't go");

      machine.draft(draft, "Look at this");
      host.during = async ({ type }) => {
        if (type === "append_upload") machine.draft(draft, `${command} the route card`);
      };
      await send("codex");
      host.during = async () => {};
      assert.deepEqual(outbox.get(draft), held);
      assert.equal(files.kept.size, 1);
      assert.equal(host.messages.length, 0);

      await connect([on("claude-code")]);
      await send("claude-code");
      assert.deepEqual(
        host.messages.map(({ send: { text: sent }, files: { length } }) => [sent, length]),
        [[`${command} the route card`, 1]],
      );
      assert.equal(files.kept.size, 0);
    }
  }
});

test("a harness that got another program under its ID goes by the newest choices, in whatever order they come", async (t) => {
  const { host, machine, outbox, connect, attach } = setup(t);
  // The host names a new harness in its choices before it does on a thread.
  const listed = [{ ...thread, instance: "custom" }];
  const existing = { thread: thread.id, instance: null };
  const choices = { type: "choices", project: null, thread: null } as const;
  await connect(listed);
  await attach(small);
  machine.draft(key, "/plan the route card");

  /** Asks twice. The first answer comes last, and was given at `first` of the host's changes. */
  async function read(first: [string, number], second: [string, number]) {
    const waiting = [first, second].map(([kind, sequence]) => {
      let open = () => {};
      const gate = new Promise<void>((resolve) => (open = resolve));
      return { kind, sequence, gate, open: () => open() };
    });
    let asked = 0;
    host.before = async () => {
      const { kind, sequence, gate } = waiting[asked++]!;
      await gate;
      host.refuse = () => ({
        type: "choices",
        cursor: { sequence: String(sequence), epoch },
        instances: [{ id: "custom", name: "Custom", models: [], modes: [], mark: mark(kind) }],
      });
    };
    const replies = [machine.request(choices), machine.request(choices)];
    for (const at of [1, 0]) {
      waiting[at]!.open();
      await replies[at];
    }
    host.before = () => undefined;
    host.refuse = () => undefined;
  }

  for (const [first, second, now] of [
    [["claude-code", 0], ["codex", 0], "codex"],
    [["codex", 1], ["claude-code", 2], "claude-code"],
    [["codex", 4], ["claude-code", 3], "codex"],
  ] as [[string, number], [string, number], string][]) {
    await read(first, second);
    for (const place of [existing, { thread: null, instance: "custom" }])
      assert.equal(machine.programOf(place), now);
    assert.equal(Boolean(outbox.heldBack(key, existing)), now === "codex");
  }
  await connect(listed, "c".repeat(32));
  assert.equal(machine.programOf(existing), undefined, "the host started anew");
});

test("a plain message never needs the attachments feature, and what can't go is never left out of one", async (t) => {
  const { host, auth, machine, outbox, connect, attach } = setup(t);
  await connect();
  await attach(small);
  auth.renew = async (item) => ({ ...item, features: [] });
  await connect();
  machine.draft(key, "Hello");
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(host.messages.length, 0);
  outbox.remove(key, outbox.staged(key)[0]!.id);
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.deepEqual(host.messages[0]!.send, { type: "send", target, text: "Hello" });
});

test("a new thread whose switches or place the host can't take uploads nothing and isn't called uncertain", async (t) => {
  const { host, files, machine, outbox, connect } = setup(t);
  await connect();
  files.batches.set("picked", [small]);
  await outbox.add("new", "picked");
  machine.draft("new", "Hello");
  const start = {
    type: "new" as const,
    project: null,
    instance: "h",
    model: "m",
    effort: null,
    mode: "ask",
  };
  const before = host.requests.length;
  for (const more of [{ switches: { fast: true } }, { place: { type: "folder" as const } }]) {
    assert.equal(await outbox.deliver("new", { ...start, ...more }), "kept");
    assert.equal(host.requests.length, before);
    assert.equal(outbox.get("new")?.status, "problem");
    assert.equal(machine.getState().drafts.has("new:unconfirmed"), false);
  }
});

test("only files that a draft of a known machine names stay on this device", async (t) => {
  const { cache, auth, client, files, machine, outbox, connect, attach, receive } = setup(t);
  await connect();
  await attach(small, large);
  const [kept, gone] = outbox.staged(key);
  files.kept.set("stray", { machine: registration.id, data: small.data });
  files.kept.set("foreign", { machine: "c".repeat(32), data: small.data });
  files.kept.delete(gone!.id);

  const restored = new Client(cache, auth, files).machine(registration.id).outbox;
  assert.deepEqual(Array.from(files.kept.keys()), [kept!.id]);
  assert.deepEqual(restored.staged(key), [kept]);
  assert.equal(restored.get(key)?.status, "problem");

  machine.draft(key, "Hello");
  machine.draft(key + ":unconfirmed", "1");
  machine.draft("new", "Kept");
  receive({
    type: "event",
    cursor: { sequence: "1", epoch },
    event: { type: "threads", threads: [], removed: [thread.id] },
  });
  assert.equal(files.kept.size, 0);
  assert.deepEqual([...cache.drafts(registration.id).keys()], ["new"], "a deleted thread's draft");

  await attach(small);
  files.batches.set("late", [large]);
  const late = outbox.add(key, "late");
  await client.forget(registration.id);
  await late;
  assert.equal(files.kept.size, 0);
  assert.equal(machine.getState().drafts.size, 0);
});

test("a cancelled send leaves nothing on the host, not even a file whose name was still on its way", async (t) => {
  const { host, outbox, connect, attach } = setup(t);
  await connect();
  await attach(small, large);
  for (const type of ["begin_upload", "append_upload"]) {
    for (const at of [1, 2]) {
      let seen = 0;
      host.during = async (request) => {
        if (request.type === type && ++seen === at) outbox.cancel(key);
      };
      assert.equal(await outbox.deliver(key, target), "kept");
      assert.equal(outbox.get(key), undefined);
      await flush();
      assert.equal(host.uploads.size, 0, `${type} ${at}`);
      assert.equal(outbox.staged(key).length, 2);
    }
  }
});

test("cancelling neither waits for the host nor lets what it still has stop the next send", async (t) => {
  const { host, outbox, connect, attach } = setup(t);
  await connect();
  await attach(large);
  let arrive = () => {};
  host.before = ({ type }) =>
    type === "cancel_upload" ? new Promise<void>((resolve) => (arrive = resolve)) : undefined;
  host.refuse = ({ type }) =>
    type === "begin_upload" && host.uploads.size ? refused("Too many are waiting.") : undefined;
  host.during = async ({ type }) => {
    if (type === "append_upload") outbox.cancel(key);
  };
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(host.uploads.size, 1);
  host.during = async () => {};
  const next = outbox.deliver(key, target);
  await flush();
  arrive();
  assert.deepEqual(await next, { thread: thread.id });
});
test("a file that expired while others went up is sent again by itself, and only once", async (t) => {
  const { host, outbox, connect, attach } = setup(t);
  await connect();
  let sends = 0;
  const expire = (times: number) => {
    sends = 0;
    host.before = ({ type }) => {
      if (type === "send" && sends++ < times) host.uploads.delete([...host.uploads.keys()][0]!);
      return undefined;
    };
  };
  expire(1);
  await attach(small, large);
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.equal(host.messages.length, 1);
  assert.deepEqual(
    host.messages[0]!.files.map(({ length }) => length),
    [small.data.length, large.data.length],
  );

  host.uploads.clear();
  expire(Infinity);
  await attach(small, large);
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(sends, 2);
  assert.equal(host.messages.length, 1);

  // Lever's own refusal uses all of them up, so sending them again would only repeat it.
  expire(0);
  host.refuse = ({ type }) => {
    if (type !== "send") return undefined;
    host.uploads.clear();
    return refused("Choose access first.");
  };
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(sends, 1);
  assert.deepEqual(outbox.get(key), { status: "problem", message: "Choose access first." });
});

test("no line of a quote can leave it, whatever the copied text ends its lines with", async (t) => {
  const { host, outbox, connect } = setup(t);
  await connect();
  for (const end of ["\r", "\r\n", "\u2028", "\u2029", "\u0085", "\v", "\f"]) {
    outbox.quote(key, `${end}A passage${end}${end}# Heading${end}`);
    outbox.comment(key, outbox.staged(key)[0]!.id, `One${end}two${end}`);
    assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
    assert.deepEqual(host.messages.pop()!.send.quotes, [
      { text: "A passage\n\n# Heading", comment: "One\ntwo" },
    ]);
  }
});

test("on a full disk the app says so, and still warns for as long as it runs", async (t) => {
  const { db, host, machine, outbox, connect } = setup(t);
  await connect();
  machine.draft(key, "Pay the bill");
  assert.equal(machine.getState().draftFailed, false);
  db.exec("CREATE TRIGGER full BEFORE INSERT ON drafts BEGIN SELECT RAISE(ABORT, 'full'); END");
  host.fault = ({ type }) => (type === "send" ? "reply" : undefined);
  assert.equal(await outbox.deliver(key, target), "unknown");
  assert.equal(machine.getState().draftFailed, true);
  machine.flush();
  await connect();
  machine.draft(key, "Pay the bill now");
  assert.deepEqual([outbox.unconfirmed(key), machine.getState().draftFailed], [true, true]);
});
