import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type Socket } from "node:net";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket as NodeSocket } from "ws";
import { DeviceList, PairingGrant } from "@crowbar/contracts";
import { Auth, Cache, Client } from "../src/index.ts";
import { nodePlatform } from "./auth-node.ts";
import { sampleFile, sampleFiles } from "./files.ts";

const binary = process.argv[2];
assert(binary && existsSync(binary), "Pass the path to a Linux crowbar-remote binary.");
const loopback = "127.0.0.1";
const host = "desktop.example.org:8443";
const dir = mkdtempSync("/tmp/crowbar-mobile-");
const runtime = `/run/user/${process.getuid!()}`;
const controlPath = dir + "/crowbar-remote/control";

async function waitFor(description: string, ready: () => boolean) {
  const end = Date.now() + 10000;
  while (!ready()) {
    if (Date.now() > end) throw new Error("Timed out waiting for " + description);
    await delay(20);
  }
}

function write(socket: Socket, value: object) {
  const data = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  socket.write(Buffer.concat([header, data]));
}

async function* incoming(socket: Socket): AsyncGenerator<Record<string, unknown>> {
  let data = Buffer.alloc(0);
  for await (const bytes of socket) {
    data = Buffer.concat([data, bytes]);
    while (data.length >= 4 && data.length >= 4 + data.readUInt32BE()) {
      const end = 4 + data.readUInt32BE();
      yield JSON.parse(data.subarray(4, end).toString());
      data = data.subarray(end);
    }
  }
}

async function control(command: object) {
  const socket = connect(controlPath);
  socket.setTimeout(5000, () => socket.destroy(new Error("Control timeout")));
  write(socket, { version: 1 });
  for await (const { version, result, ...body } of incoming(socket)) {
    if (version === 1) write(socket, command);
    else if (result === "error") throw new Error("Control failed: " + body.message);
    else return body;
  }
  throw new Error("Control disconnected");
}

let desktop: Socket;
const actions: string[] = [];
let switches: object = {};
const wait = { wait: "w", thread: "t", on: "time", what: "In an hour", set: 1 };
const messages: { text: string; files: Buffer[] }[] = [];
const secret = "integration-only-private-answer";
const person = createServer(async (socket) => {
  write(socket, { version: 1 });
  for await (const { op, version, values, text, documents, ...rest } of incoming(socket)) {
    if (version === 1) continue;
    switch (op) {
      case "projects":
        desktop = socket;
        write(socket, { reply: op, projects: [{ id: "p", name: "Project", primary: "/project" }] });
        break;
      case "list":
        write(socket, {
          reply: op,
          threads: [
            {
              thread: "t",
              project: "p",
              title: "Review",
              cwd: "/project",
              unread: true,
              state: "working",
              working: true,
              waiting: true,
            },
          ],
        });
        break;
      case "remote-status":
        write(socket, {
          reply: op,
          roots: ["t"],
          shares: ["t"],
          prompts: {
            t: [
              {
                request: "private",
                secret: {
                  reason: "Sign in",
                  fields: [{ name: "code", label: "Code" }],
                  ttl_seconds: 300,
                  expires_at: Math.floor(Date.now() / 1000) + 300,
                },
              },
            ],
          },
        });
        break;
      case "waits":
        write(socket, { reply: op, waits: [wait] });
        break;
      case "end-wait":
        assert.equal(rest.wait, "w");
        actions.push(op);
        write(socket, { event: "wait", state: "ended", wait, why: "ended" });
        write(socket, { reply: "ok" });
        break;
      case "commands":
        write(socket, {
          reply: op,
          thread: "t",
          instance: "h",
          commands: [{ name: "review", description: "Review the changes" }],
        });
        break;
      case "unqueue":
        actions.push(op);
        write(socket, { reply: "ok" });
        break;
      case "resume":
        write(socket, {
          reply: "resumed",
          thread: "t",
          working: true,
          turns: [{ turn: 1, state: "working", message: "Inspect", answer: "A", started: 1 }],
          switches,
        });
        break;
      case "search-history": {
        const point = { turn: 1, message: "message" };
        const link = { thread: "t", project: "p", point, position: { offset: 0, text: "Inspect" } };
        const page = { matches: [{ link, excerpt: "Inspect" }], next: null };
        write(socket, { reply: "history-results", request: rest.request, page });
        break;
      }
      case "set-switch":
        actions.push(op);
        switches = { fast: rest.on };
        write(socket, { reply: "switches-set", thread: "t", switches });
        break;
      case "send": {
        const paths = (documents as { path: string }[]).map(({ path }) => path);
        messages.push({
          text: String(text),
          files: paths.map((path) => readFileSync(path.replace(runtime, dir))),
        });
        write(socket, { reply: "sent", thread: "t", turn: 2 });
        break;
      }
      case "seen":
      case "mark-unread":
        actions.push(op);
        write(socket, { event: "thread-updated", thread: "t", unread: op === "mark-unread" });
        write(socket, { reply: "ok" });
        break;
      case "answer-secret":
        assert.deepEqual(values, { code: secret });
        actions.push(op);
        write(socket, { reply: "ok" });
        break;
      default:
        throw new Error("Unexpected Lever operation: " + String(op));
    }
  }
});

async function unusedPort() {
  const probe = createServer().listen(0, loopback);
  await once(probe, "listening");
  const address = probe.address();
  assert(address && typeof address !== "string");
  probe.close();
  await once(probe, "close");
  return address.port;
}

function launch(port: number) {
  const proxy = "http://" + loopback + ":" + port;
  const serve = {
    TCP: { 8443: { HTTPS: true } },
    Web: { [host]: { Handlers: { "/": { Proxy: proxy } } } },
  };
  mkdirSync(dir + "/.config/crowbaros", { recursive: true });
  writeFileSync(
    dir + "/.config/crowbaros/remote.json",
    JSON.stringify({ port, origin: "https://" + host, name: "Desktop" }),
  );
  writeFileSync(
    dir + "/tailscale",
    `#!/usr/bin/sh
case "$*" in
  "status --json --peers=false") echo '{"BackendState":"Running","Self":{"DNSName":"desktop.example.org."},"CertDomains":["desktop.example.org"]}' ;;
  "debug prefs") echo '{"OperatorUser":"tester"}' ;;
  "serve status --json") if [ -f "$HOME/route" ]; then echo '${JSON.stringify(serve)}'; else echo '{}'; fi ;;
  "serve --bg --https=8443 ${proxy}") : > "$HOME/route" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  );
  return spawn(
    "bwrap",
    [
      "--die-with-parent",
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/run",
      "--bind",
      dir,
      runtime,
      "--tmpfs",
      "/usr/bin",
      "--ro-bind",
      "/bin/sh",
      "/usr/bin/sh",
      "--ro-bind",
      dir + "/tailscale",
      "/usr/bin/tailscale",
      "--ro-bind",
      resolve(binary),
      "/run/crowbar-remote",
      "--setenv",
      "HOME",
      runtime,
      "--setenv",
      "XDG_RUNTIME_DIR",
      runtime,
      "--setenv",
      "CROWBAR_LEVER_SOCKET",
      runtime + "/person",
      "--",
      "/run/crowbar-remote",
    ],
    { env: { PATH: "/usr/bin:/bin", USER: "tester", NODE_ENV: "test" }, stdio: "inherit" },
  );
}

function simulatedServe(port: number) {
  const platform = nodePlatform();
  const forwarded = { Host: host, "X-Forwarded-Host": host, "X-Forwarded-Proto": "https" };
  const sockets: NodeSocket[] = [];
  const frames: string[] = [];
  let asleep = false;
  platform.post = async (url, headers, body) => {
    assert.equal(new URL(url).origin, "https://" + host);
    if (asleep) throw new Error("Host asleep");
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: loopback,
          port,
          path: new URL(url).pathname,
          method: "POST",
          headers: { ...headers, ...forwarded, "Content-Length": Buffer.byteLength(body ?? "") },
        },
        (response) => {
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            text += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode!, text }));
          response.on("error", reject);
        },
      );
      req.on("error", reject);
      req.setTimeout(5000, () => req.destroy(new Error("HTTP timeout")));
      req.end(body);
    });
  };
  platform.socket = (url, headers) => {
    assert.equal(url, "wss://" + host + "/ws/v1");
    const socket = new NodeSocket(`ws://${loopback}:${port}/ws/v1`, {
      headers: { ...headers, ...forwarded },
    });
    socket.on("message", (data) => frames.push(JSON.parse(data.toString()).type));
    sockets.push(socket);
    return socket as unknown as WebSocket;
  };
  return {
    platform,
    sockets,
    frames,
    suspend() {
      asleep = true;
      sockets.at(-1)!.terminate();
    },
    wake() {
      asleep = false;
    },
  };
}

async function exercise(port: number, db: DatabaseSync) {
  const serve = simulatedServe(port);
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  const auth = new Auth(serve.platform);
  const files = sampleFiles();
  const client = new Client(cache, auth, files);
  const scopes = ["lever:read", "lever:operate", "lever:secrets"];
  const grant = PairingGrant.parse(await control({ action: "pair", scopes }));
  const registration = await client.pair({ host: grant.origin, code: grant.grant });
  assert.equal(registration.id, grant.machine.id);
  assert.deepEqual(registration.scopes, scopes);
  let machine = client.machine(registration.id);
  const state = () => machine.getState();
  const unread = () => state().snapshot.threads[0]?.unread;
  const answer = () => state().snapshot.turns[0]?.answer;
  try {
    machine.start();
    await waitFor("an authenticated snapshot", () => state().sync === "live");
    assert.equal(answer(), "A");
    assert.equal(unread(), true);
    assert.deepEqual(state().snapshot.threads[0].desktop_waiting, ["root_ask", "window_share"]);
    assert.equal((await machine.request({ type: "projects" })).type, "projects");
    assert.deepEqual(await auth.renew(registration), registration);
    assert.deepEqual(registration.features, [
      "details",
      "commands",
      "history",
      "delegation",
      "diffs",
      "attachments",
      "projects",
    ]);
    assert.deepEqual(state().snapshot.projects, [
      { id: "p", name: "Project", details: { icon: "folder", pinned: false, archived: false } },
    ]);
    assert.deepEqual(
      state().snapshot.waits?.map(({ id, what }) => [id, what]),
      [["w", "In an hour"]],
    );
    assert.equal(state().snapshot.threads[0].details?.last_turn, "running");
    assert.equal(state().snapshot.threads[0].history?.closing, false);
    assert.equal(state().snapshot.turns[0].details?.started, 1);
    assert.deepEqual(
      await machine.request({ type: "search", text: "inspect", project: null, cursor: null }),
      {
        type: "search_results",
        matches: [
          {
            thread: "t",
            project: "p",
            turn: "1",
            part: { type: "message" },
            offset: 0,
            excerpt: "Inspect",
          },
        ],
        next: null,
      },
    );
    await machine.request({ type: "set_switch", thread: "t", switch: "fast", on: true });
    await waitFor(
      "a switch on both sides",
      () => state().snapshot.threads[0].details?.switches?.fast === true,
    );
    const listed = await machine.request({ type: "commands", thread: "t", instance: null });
    assert(listed.type === "commands" && listed.commands.some(({ name }) => name === "review"));
    await machine.request({ type: "unqueue", thread: "t", queued: "q" });
    await machine.request({ type: "end_wait", thread: "t", wait: "w" });
    await waitFor("an ended wait", () => state().snapshot.waits?.length === 0);
    const begun = await machine.request({
      type: "begin_upload",
      kind: "document",
      name: "note.txt",
      bytes: 2,
    });
    assert(begun.type === "upload");
    const { upload } = begun;
    const part = { type: "append_upload" as const, upload, offset: 0, data_base64: "SGk=" };
    const uploaded = { type: "upload", upload, received: 2 };
    assert.deepEqual(await machine.request(part), uploaded);
    assert.deepEqual(await machine.request(part), uploaded);
    await machine.request({ type: "cancel_upload", upload });

    const { outbox } = machine;
    const report = sampleFile("document", "report.txt", 600 * 1024);
    files.batches.set("picked", [sampleFile("image", "Not a PNG.png", 64), report]);
    await outbox.add("thread:t", "picked");
    outbox.quote("thread:t", "One\n\nTwo");
    outbox.comment("thread:t", "quote-1", "Is this right?");
    machine.draft("thread:t", "Look at this");
    const target = { type: "thread", thread: "t" } as const;
    assert.equal(await outbox.deliver("thread:t", target), "kept");
    const problem = outbox.get("thread:t");
    assert(problem?.status === "problem" && problem.message.startsWith("This image is not a PNG."));
    outbox.remove("thread:t", outbox.staged("thread:t").find(({ kind }) => kind === "image")!.id);
    assert.deepEqual(await outbox.deliver("thread:t", target), { thread: "t" });
    assert.equal(messages.length, 1);
    assert.equal(messages[0]!.text, "> One\n>\n> Two\n\nIs this right?\n\nLook at this");
    assert.deepEqual(messages[0]!.files, [Buffer.from(report.data)]);
    assert.equal(files.kept.size, 0);
    assert.equal(serve.sockets.length, 1);
    write(desktop, { event: "text", thread: "t", turn: 1, text: "B" });
    await waitFor("a streamed answer", () => answer() === "AB");

    await machine.request({ type: "seen", thread: "t" });
    await waitFor("Seen on both sides", () => unread() === false);
    await machine.request({ type: "mark_unread", thread: "t" });
    await waitFor("Mark unread on both sides", () => unread() === true);
    write(desktop, { event: "thread-updated", thread: "t", unread: false });
    await waitFor("desktop Seen", () => unread() === false);
    await machine.request({
      type: "answer_secret",
      thread: "t",
      prompt: "private",
      answer: { type: "provide", values: { code: secret } },
    });

    serve.suspend();
    await waitFor("offline browsing", () => state().transport === "offline");
    await assert.rejects(auth.renew(registration), { status: 0 });
    machine.draft("t", "Not yet sent");
    await assert.rejects(machine.request({ type: "seen", thread: "t" }));
    write(desktop, { event: "text", thread: "t", turn: 1, text: "C" });
    machine.stop();
    machine = new Client(cache, auth, files).machine(registration.id);
    const restored = state();
    assert.equal(restored.sync, "cached");
    assert.equal(restored.snapshot.turns[0].answer, "AB");
    assert.equal(restored.drafts.get("t"), "Not yet sent");
    const start = serve.frames.length;
    serve.wake();
    machine.start();
    await waitFor("cursor replay", () => state().sync === "live" && answer() === "ABC");
    assert.equal(serve.frames[start], "event");
    assert.deepEqual(actions, [
      "set-switch",
      "unqueue",
      "end-wait",
      "seen",
      "mark-unread",
      "answer-secret",
    ]);
    machine.resume();
    await waitFor(
      "foreground snapshot",
      () => state().sync === "live" && serve.frames.at(-1) === "resync",
    );
    assert.equal(answer(), "ABC");
    assert(!JSON.stringify(state().snapshot).includes(secret));
    assert(!readFileSync(dir + "/cache.db").includes(secret));
    assert(!readFileSync(dir + "/.local/state/crowbaros/remote/auth.json").includes(secret));

    const { devices } = DeviceList.parse(await control({ action: "devices" }));
    assert.equal(devices.length, 1);
    const active = serve.sockets.at(-1)!;
    assert.equal(active.readyState, NodeSocket.OPEN);
    await control({ action: "revoke", id: devices[0].device_id });
    await waitFor(
      "revocation",
      () => active.readyState === NodeSocket.CLOSED && state().transport === "revoked",
    );
    await assert.rejects(auth.renew(registration), { status: 401 });
    machine.stop();
    const reader = new Client(cache, auth, files);
    const read = PairingGrant.parse(await control({ action: "pair", scopes: ["lever:read"] }));
    const link =
      "crowbar-dev://pair?host=" + encodeURIComponent(read.origin) + "&code=" + read.grant;
    const paired = await reader.pair(link);
    assert.equal(paired.id, registration.id);
    assert.deepEqual(paired.scopes, ["lever:read"]);
    machine = reader.machine(paired.id);
    machine.start();
    await waitFor("read-only reconnection", () => state().sync === "live");
    assert.equal((await machine.request({ type: "projects" })).type, "projects");
    await assert.rejects(machine.request({ type: "seen", thread: "t" }), { status: 403 });
    assert.deepEqual(actions, [
      "set-switch",
      "unqueue",
      "end-wait",
      "seen",
      "mark-unread",
      "answer-secret",
    ]);
  } finally {
    machine.stop();
    for (const socket of serve.sockets) socket.terminate();
  }
}

async function run() {
  const port = await unusedPort();
  person.listen(dir + "/person");
  await once(person, "listening");
  const db = new DatabaseSync(dir + "/cache.db");
  const service = launch(port);
  try {
    await once(service, "spawn");
    await waitFor("isolated control socket", () => existsSync(controlPath));
    await control({ action: "enable" });
    await exercise(port, db);
    console.log(
      "crowbar-remote passed pairing, features, uploads, a message with a file and a quote, streaming, Seen, private answer, offline cache, replay, foreground resync and revocation with simulated Serve and Lever.",
    );
  } finally {
    if (service.pid && service.exitCode === null && !service.signalCode) {
      service.kill();
      await once(service, "exit");
    }
    db.close();
  }
}

try {
  await run();
} finally {
  person.close();
  rmSync(dir, { recursive: true, force: true });
}
