import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as flush } from "node:timers/promises";
import { Thread, type Reply, type Request } from "@crowbar/contracts";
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
  async function connect(threads = [thread]) {
    machine.stop();
    machine.start();
    await flush();
    socket.onopen?.();
    receive({
      type: "resync",
      cursor: { sequence: "0", epoch },
      snapshot: { projects: [], threads, turns: [] },
    });
    assert.equal(machine.getState().sync, "live");
  }
  async function attach(...items: ReturnType<typeof sampleFile>[]) {
    files.batches.set("picked", items);
    await machine.outbox.add(key, "picked");
  }
  return {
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

test("whatever is lost while uploading, the host gets each file whole and one message", async (t) => {
  const { host, machine, outbox, connect, attach, files } = setup(t);
  const steps = 7;
  for (const fault of ["request", "reply", "busy"] as const) {
    for (let at = 0; at < steps; at++) {
      await connect();
      host.requests.length = 0;
      host.messages.length = 0;
      machine.draft(key, "Look at these");
      await attach(large, small);
      let seen = 0;
      host.fault = ({ type }) => (type === "projects" || seen++ !== at ? undefined : fault);
      const isSend = at === steps - 1;
      const first = await outbox.deliver(key, target);
      if (isSend) {
        // Nobody knows whether it arrived, so only the person may send it again.
        assert.equal(first, "unknown");
        assert.equal(host.requests.filter(({ type }) => type === "send").length, 1);
        assert.equal(text(machine), "Look at these");
        assert.equal(outbox.staged(key).length, 2);
        assert.equal(outbox.unconfirmed(key), true);
        await connect();
        host.messages.length = 0;
      }
      const result = typeof first === "object" ? first : await outbox.deliver(key, target);
      assert.deepEqual(result, { thread: thread.id }, `${fault} at ${at}`);
      assert.equal(host.messages.length, 1);
      const [message] = host.messages;
      assert.deepEqual(
        message!.files.map(
          (data) => Buffer.compare(data, small.data) && Buffer.compare(data, large.data),
        ),
        [0, 0],
      );
      assert.equal(message!.files[0]!.length, small.data.length);
      assert.equal(message!.send.text, "Look at these");
      assert.equal(files.kept.size, 0);
      assert.equal(machine.getState().drafts.size, 0);
    }
  }
});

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
    if (type === "append_upload" && ++parts === 4) await connect();
  };
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(outbox.get(key)?.status, "problem");
  intact();
  // The cancelled one began afresh.
  assert.equal(begun(), 3);

  host.during = async () => {};
  host.refuse = ({ type }) => (type === "send" ? refused("Choose access first.") : undefined);
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(begun(), 3);
  intact();

  // The host forgets files after ten minutes.
  host.refuse = () => undefined;
  host.uploads.clear();
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.equal(begun(), 4);
  assert.deepEqual(host.messages[0]!.send.quotes, [{ text: "A passage", comment: "" }]);
  assert.equal(Buffer.compare(host.messages[0]!.files[0]!, large.data), 0);
});

test("a message takes the words typed while its files went up, and leaves those typed after it", async (t) => {
  const { host, machine, outbox, connect, attach } = setup(t);
  await connect();
  machine.draft(key, "First");
  await attach(small);
  host.during = async ({ type }) => {
    if (type === "begin_upload") machine.draft(key, "First, and more");
    if (type !== "send") return;
    machine.draft(key, "First, and more, and later");
    outbox.cancel(key);
    assert.equal(await outbox.deliver(key, target), "kept");
  };
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.deepEqual(
    host.messages.map(({ send }) => send.text),
    ["First, and more"],
  );
  assert.equal(text(machine), "First, and more, and later");
  assert.equal(outbox.staged(key).length, 0);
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

  receive({
    type: "event",
    cursor: { sequence: "1", epoch },
    event: { type: "threads", threads: [], removed: [thread.id] },
  });
  assert.equal(files.kept.size, 0);
  assert.equal(cache.drafts(registration.id).has(key + ":staged"), false);

  await attach(small);
  files.batches.set("late", [large]);
  const late = outbox.add(key, "late");
  await client.forget(registration.id);
  await late;
  assert.equal(files.kept.size, 0);
  assert.equal(machine.getState().drafts.size, 0);
});

test("files of a thread deleted while this device was away go, and those of an archived one stay", async (t) => {
  const { files, outbox, connect, attach } = setup(t);
  await connect();
  await attach(small);
  outbox.quote("new", "For the next thread");
  await connect([{ ...thread, archived: true }]);
  assert.equal(files.kept.size, 1);
  assert.equal(outbox.staged(key).length, 1);
  await connect([]);
  assert.equal(files.kept.size, 0);
  assert.equal(outbox.staged(key).length, 0);
  assert.equal(outbox.staged("new").length, 1);
});

test("files picked for a thread that is deleted meanwhile are not kept", async (t) => {
  const { files, outbox, connect } = setup(t);
  for (const when of ["picker", "copy"] as const) {
    await connect();
    files.choose = async () => {
      files.batches.set("late", [small]);
      if (when === "picker") await connect([]);
      return "late";
    };
    const { take } = files;
    files.take = async (...args) => {
      const taken = await take(...args);
      if (when === "copy") await connect([]);
      return taken;
    };
    await outbox.choose(key, "photos");
    files.take = take;
    assert.deepEqual([files.kept.size, files.batches.size], [0, 0], when);
    assert.equal(outbox.staged(key).length, 0);
  }
});
test("a message that may have arrived is warned about, also after a restart, until one goes out or its draft is empty", async (t) => {
  const { cache, auth, host, machine, outbox, connect, files } = setup(t);
  const restarted = () =>
    new Client(cache, auth, files).machine(registration.id).outbox.unconfirmed(key);
  await connect();
  machine.draft(key, "Pay the bill");
  host.before = async ({ type }) => void (type === "send" && assert.equal(restarted(), true));
  host.fault = ({ type }) => (type === "send" ? "reply" : undefined);
  assert.equal(await outbox.deliver(key, target), "unknown");
  await connect();
  machine.draft(key, "Pay the bill.");
  files.batches.set("picked", [{ kind: "refused", name: "a.mov", why: "too_large" }]);
  await outbox.add(key, "picked");
  assert.equal(outbox.get(key)?.status, "problem");
  assert.deepEqual([outbox.unconfirmed(key), restarted()], [true, true]);
  // Whatever stops the next one, it says nothing about the first.
  host.fault = () => undefined;
  host.refuse = ({ type }) => (type === "send" ? refused("Choose access first.") : undefined);
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.equal(outbox.unconfirmed(key), true);
  machine.draft(key, "");
  assert.deepEqual([outbox.unconfirmed(key), restarted()], [false, false]);

  machine.draft(key, "Never arrived");
  assert.equal(await outbox.deliver(key, target), "kept");
  assert.deepEqual([outbox.unconfirmed(key), restarted()], [false, false]);

  machine.draft(key, "Again");
  host.fault = ({ type }) => (type === "send" ? "request" : undefined);
  assert.equal(await outbox.deliver(key, target), "unknown");
  await connect();
  host.fault = () => undefined;
  host.refuse = () => undefined;
  assert.deepEqual(await outbox.deliver(key, target), { thread: thread.id });
  assert.equal(outbox.unconfirmed(key), false);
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
