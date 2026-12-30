import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import test from "node:test";
import { ProofHeader, ProofClaims, ExchangeProofClaims, Request } from "@crowbar/contracts";
import delegation from "../../contracts/fixtures/v1/delegation.json" with { type: "json" };
import projects from "../../contracts/fixtures/v1/projects.json" with { type: "json" };
import { Auth, AuthError, parsePairing, postTransport, RevokedError } from "../src/auth.ts";
import { nodePlatform } from "./auth-node.ts";
import { sampleFiles } from "./files.ts";

const origin = "https://desk.example.org:8443";
const machine = { id: "0123456789abcdef0123456789abcdef", name: "Desktop" };
const manual = { host: origin, code: "one_time-code" };
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString());

test("both schemes and the CLI host and code resolve to the same HTTPS origin", () => {
  for (const scheme of ["crowbar", "crowbar-dev"]) {
    const link = scheme + "://pair?host=" + encodeURIComponent(origin) + "&code=" + manual.code;
    assert.deepEqual(parsePairing(link), parsePairing(manual));
    assert.deepEqual(parsePairing(link), { origin, grant: manual.code });
    for (const suffix of [
      "&host=https://other.example.org",
      "&code=second",
      "#fragment",
      "&extra=x",
    ]) {
      assert.throws(() => parsePairing(link + suffix), AuthError);
    }
  }
  assert.equal(
    parsePairing({ host: "Desk.example.org:443", code: manual.code }).origin,
    "https://desk.example.org",
  );
  for (const host of [
    "http://example.org",
    "a@example.org",
    "x/../",
    "x?y",
    "x#z",
    "foo\\bar",
    "x:0",
    "x:65536",
  ]) {
    assert.throws(() => parsePairing({ host, code: manual.code }), AuthError);
  }
  assert.throws(() => parsePairing("crowbar://pair?host=%&code=sample"), AuthError);
});

const FIXED_NOW_SEC = 2_000_000_000;

function server(scopes = ["lever:read", "lever:operate", "lever:secrets"]) {
  const platform = nodePlatform();
  const calls: {
    url: string;
    headers: Record<string, string>;
    body?: string;
  }[] = [];
  const session = {
    token_type: "DPoP",
    access_token: "session-token",
    device_id: "phone-1",
    scopes,
    cnf: { jkt: "" },
    expires_at: FIXED_NOW_SEC + 86400,
  };
  const ticket = {
    ticket: "ticket",
    cnf: session.cnf,
    expires_at: FIXED_NOW_SEC + 30,
  };
  const capabilities = { version: "v1", machine: { ...machine }, scopes };
  platform.post = async (url, headers, body) => {
    calls.push({ url, headers, body });
    const endpoint = new URL(url).pathname;
    if (endpoint === "/api/v1/auth/exchange") {
      const { x, y } = decode(headers.DPoP.split(".")[0]).jwk;
      session.cnf.jkt = hash(JSON.stringify({ crv: "P-256", kty: "EC", x, y }));
    }
    const reply: Record<string, object> = {
      "/api/v1/auth/exchange": session,
      "/api/v1/auth/renew": session,
      "/api/v1/auth/ticket": ticket,
      "/api/v1/auth/negotiate": capabilities,
      "/api/v1/lever/request": { type: "ok" },
    };
    return { status: 200, text: JSON.stringify(reply[endpoint]) };
  };
  platform.socket = (url, headers) => {
    calls.push({ url, headers });
    return { url } as WebSocket;
  };
  return {
    platform,
    auth: new Auth(platform),
    calls,
    session,
    ticket,
    capabilities,
  };
}

test("pair, reopen, renew, request and upgrade sign each target with one key and fresh nonces", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: FIXED_NOW_SEC * 1000 });
  const { platform, auth, calls, session, ticket } = server();
  const registration = await auth.pair(manual);
  assert.deepEqual(registration, {
    ...machine,
    origin,
    scopes: session.scopes,
    features: [],
  });
  const reopened = new Auth(platform);
  assert.deepEqual(await reopened.renew(registration), registration);
  await reopened.request(registration, { type: "seen", thread: "thread-1" });
  const socket = await reopened.socket(registration);
  assert.equal(socket.url, "wss://desk.example.org:8443/ws/v1");
  assert.deepEqual(
    calls.map((c) => new URL(c.url).pathname),
    [
      "/api/v1/auth/exchange",
      "/api/v1/auth/negotiate",
      "/api/v1/auth/renew",
      "/api/v1/auth/negotiate",
      "/api/v1/lever/request",
      "/api/v1/auth/ticket",
      "/ws/v1",
    ],
  );
  assert.deepEqual(JSON.parse(calls[0].body!), {
    grant: manual.code,
    device_name: "Phone",
    scopes: session.scopes,
  });
  const nonces = new Set<string>();
  const firstKey = ProofHeader.parse(decode(calls[0].headers.DPoP.split(".")[0])).jwk;
  const key = createPublicKey({ key: firstKey, format: "jwk" });
  for (const { url, headers } of calls) {
    const [head, payload, signature] = headers.DPoP.split(".");
    assert.deepEqual(ProofHeader.parse(decode(head)).jwk, firstKey);
    assert.ok(
      verify(
        "sha256",
        Buffer.from(head + "." + payload),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    );
    const upgrade = url.startsWith("wss:");
    const claims = decode(payload);
    assert.equal(claims.htm, upgrade ? "GET" : "POST");
    assert.equal(claims.htu, url.replace(/^wss:/, "https:"));
    assert.equal(claims.iat, FIXED_NOW_SEC);
    nonces.add(claims.jti);
    if (url.endsWith("/exchange")) {
      ExchangeProofClaims.parse(claims);
      assert.equal(headers.Authorization, undefined);
    } else {
      const token = upgrade ? ticket.ticket : session.access_token;
      assert.equal(headers.Authorization, "DPoP " + token);
      assert.equal(ProofClaims.parse(claims).ath, hash(token));
    }
  }
  assert.equal(nonces.size, calls.length);
  const saved = await platform.load(machine.id);
  assert.ok(saved && !saved.includes(manual.code) && !saved.includes(ticket.ticket));
  await reopened.forget(machine.id);
  await assert.rejects(reopened.renew(registration), RevokedError);
});

test("read-only pairing and mismatched cache origins fail closed before dispatch", async () => {
  const { auth, calls } = server(["lever:read"]);
  const registration = await auth.pair(manual);
  await assert.rejects(auth.request(registration, { type: "seen", thread: "x" }), { status: 403 });
  await assert.rejects(
    auth.socket({ ...registration, origin: "https://other.example.org" }),
    RevokedError,
  );
  assert.equal(calls.length, 2);
});

test("expired and differently bound tickets never reach the WebSocket", async () => {
  const { auth, calls, ticket } = server();
  const registration = await auth.pair(manual);
  const expiry = ticket.expires_at;
  ticket.expires_at = 0;
  await assert.rejects(auth.socket(registration), AuthError);
  ticket.expires_at = expiry;
  ticket.cnf = { jkt: "different" };
  await assert.rejects(auth.socket(registration), AuthError);
  assert.ok(calls.every((c) => !c.url.startsWith("wss:")));
});

test("a different origin cannot reuse an existing machine ID and renewal cannot switch machines", async () => {
  const { auth, platform } = server();
  const registration = await auth.pair(manual);
  const original = await platform.load(registration.id);
  await assert.rejects(auth.pair({ ...manual, host: "https://another.example.org" }), AuthError);
  assert.equal(await platform.load(registration.id), original);
  const other = server();
  await other.auth.pair(manual);
  other.capabilities.machine.id = "a".repeat(32);
  await assert.rejects(other.auth.renew(registration), RevokedError);
});

test("network errors, redirects and revocation never replay or retain a private answer", async () => {
  const { auth, platform } = server();
  const registration = await auth.pair(manual);
  const answer = "sample-private-answer";
  const request = {
    type: "answer_secret",
    thread: "t",
    prompt: "p",
    answer: { type: "provide", values: { field: answer } },
  } as const;
  let attempts = 0;
  platform.post = async () => {
    attempts++;
    throw new Error(answer);
  };
  await assert.rejects(
    auth.request(registration, request),
    (e: Error) => e instanceof AuthError && !String(e).includes(answer),
  );
  assert.equal(attempts, 1);
  assert.equal((await platform.load(machine.id))!.includes(answer), false);
  platform.post = async () => ({ status: 307, text: answer });
  await assert.rejects(auth.request(registration, request), { status: 307 });
  platform.post = async () => ({
    status: 200,
    text: JSON.stringify({ type: "error", message: answer }),
  });
  await assert.rejects(
    auth.request(registration, request),
    (e: Error) => e instanceof AuthError && !String(e).includes(answer),
  );
  platform.post = async () => ({ status: 401, text: answer });
  await assert.rejects(auth.request(registration, request), RevokedError);
});

test("an empty signed POST refuses redirects and times out even after receiving headers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | undefined;
  const post = postTransport(async (_, init) => {
    signal = init.signal;
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.body, undefined);
    return { status: 200, text: () => new Promise<string>(() => {}) };
  });
  const response = post(origin + "/api/v1/auth/renew", {});
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(15_000);
  await assert.rejects(response, { status: 0 });
  assert.ok(signal?.aborted);

  const caller = new AbortController();
  const abandoned = post(origin + "/api/v1/lever/request", {}, undefined, 60_000, caller.signal);
  caller.abort();
  await assert.rejects(abandoned, { status: 0 });
  assert.ok(signal.aborted, "a caller can give up sooner");
});

test("a request its caller gave up while it was being signed is never sent", async () => {
  const { auth, platform } = server();
  const registration = await auth.pair(manual);
  const caller = new AbortController();
  const { sign } = platform;
  platform.sign = (handle, input) => {
    caller.abort();
    return sign(handle, input);
  };
  let sent = 0;
  platform.post = postTransport(async () => {
    sent++;
    throw new Error("sent");
  });
  const request = { type: "read_image", thread: "t", image: "i" } as const;
  await assert.rejects(auth.request(registration, request, caller.signal), { status: 0 });
  assert.equal(sent, 0);
});

test("a refused reply is dropped with its connection, so its body stops arriving", async () => {
  let signal: AbortSignal | undefined;
  const post = postTransport(async (_, init) => {
    signal = init.signal;
    return { status: 503, text: () => assert.fail("not read") };
  });
  assert.deepEqual(await post(origin + "/api/v1/lever/request", {}), { status: 503, text: "" });
  assert.ok(signal?.aborted);
});

test("features are the ones both ends know, and a host from before them still connects", async () => {
  const { platform, auth, capabilities } = server();
  const { post } = platform;
  const offers: Record<string, unknown>[] = [];
  let status = 200;
  platform.post = async (url, headers, body) => {
    if (url.endsWith("/negotiate")) {
      const offer = JSON.parse(body!);
      offers.push(offer);
      if ("features" in offer && status !== 200) return { status, text: "" };
    }
    return post(url, headers, body);
  };
  Object.assign(capabilities, { features: ["projects", "history", "diffs", "commands"] });
  const registration = await auth.pair(manual);
  assert.deepEqual(registration.features, ["commands", "history", "diffs", "projects"]);
  status = 400;
  Object.assign(capabilities, { features: undefined });
  assert.deepEqual((await auth.renew(registration)).features, []);
  assert.deepEqual(
    offers.map((offer) => "features" in offer),
    [true, true, false],
  );
  status = 503;
  await assert.rejects(auth.renew(registration), { status: 503 });
  assert.equal(offers.length, 4);
  platform.post = async (url, headers, body) => {
    if (!url.endsWith("/negotiate")) return post(url, headers, body);
    offers.push(JSON.parse(body!));
    return { status: 200, text: "<html>" };
  };
  await assert.rejects(auth.renew(registration));
  assert.equal(offers.length, 5, "a damaged answer is no refusal of features");
});

test("an attempt that a newer one replaced never offers less in its place", async () => {
  const { platform, auth } = server();
  const registration = await auth.pair(manual);
  const { post } = platform;
  const attempt = new AbortController();
  let offers = 0;
  platform.post = async (url, headers, body, timeout, signal) => {
    if (signal?.aborted) throw new Error("aborted");
    if (!url.endsWith("/negotiate")) return post(url, headers, body);
    offers++;
    attempt.abort();
    return { status: 400, text: "" };
  };
  await assert.rejects(auth.renew(registration, attempt.signal));
  assert.equal(offers, 1);
});

test("the phone waits longer than the host does, so it hears that a copy is still being prepared", async () => {
  const { platform, auth } = server();
  const registration = await auth.pair(manual);
  const { post } = platform;
  const waited: (number | undefined)[] = [];
  platform.post = async (url, headers, body, timeout) => {
    if (url.endsWith("/lever/request")) waited.push(timeout);
    return post(url, headers, body);
  };
  const requests = [projects, delegation].flatMap((examples) =>
    Request.array().parse(Object.values(examples.requests).flat()),
  );
  for (const request of requests) await auth.request(registration, request);
  assert.equal(waited.length, requests.length);
  assert(waited.every((timeout) => timeout !== undefined && timeout > 20_000));
});

test("a negotiated unsupported version stops retries, including on foreground", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { platform, auth, calls } = server();
  const registration = await auth.pair(manual);
  const { Cache, Client } = await import("../src/index.ts");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  cache.register(registration);
  const request = platform.post;
  let incompatible = 0;
  platform.post = async (url, headers, body) => {
    if (url.endsWith("/negotiate")) {
      incompatible++;
      return { status: 200, text: JSON.stringify({ version: "unsupported" }) };
    }
    return request(url, headers, body);
  };
  const client = new Client(cache, auth, sampleFiles()).machine(registration.id);
  t.after(() => {
    client.stop();
    db.close();
  });
  client.start();
  await new Promise<void>((done) => setImmediate(done));
  client.resume();
  t.mock.timers.tick(30000);
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(incompatible, 1);
  assert.equal(client.getState().transport, "unsupported");
  assert.equal(calls.filter((c) => c.url.endsWith("/renew")).length, 1);
  platform.post = request;
  platform.socket = () => ({ close() {} }) as WebSocket;
  client.retryAuthentication();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(calls.filter((c) => c.url.endsWith("/renew")).length, 2);
  assert.equal(client.getState().transport, "connecting");
});

test("model discovery can take the full host budget", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { auth, platform } = server();
  const registration = await auth.pair(manual);
  const reply = {
    type: "choices",
    cursor: { epoch: "b".repeat(32), sequence: "3" },
    instances: [],
  };
  platform.post = postTransport(
    async () =>
      new Promise((done) =>
        setTimeout(() => done({ status: 200, text: async () => JSON.stringify(reply) }), 17500),
      ),
  );
  const lookup = auth.request(registration, {
    type: "choices",
    thread: null,
    project: null,
  });
  await new Promise<void>((done) => setImmediate(done));
  t.mock.timers.tick(17500);
  assert.deepEqual(await lookup, reply);
});

test("forgetting a machine removes only its local view, keys and drafts and permits a new address", async (t) => {
  const { Cache, Client } = await import("../src/index.ts");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  const { auth, platform, calls } = server();
  const client = new Client(cache, auth, sampleFiles());
  const first = await client.pair(manual, "iPad");
  assert.equal(JSON.parse(calls[0].body!).device_name, "iPad");
  client.machine(first.id).draft("thread", "local");
  cache.register({ ...first, id: "d".repeat(32) });
  const moved = { ...manual, host: "https://desk.example.org:9443" };
  await assert.rejects(client.pair(moved), {
    origin: first.origin,
    id: first.id,
  });
  assert.equal(client.machine(first.id).getState().drafts.get("thread"), "local");
  await client.forget(first.id);
  assert.equal(await platform.load(first.id), null);
  assert.equal(client.list().length, 1);
  assert.throws(() => client.machine(first.id));
  assert.equal((await client.pair(moved)).origin, moved.host);
  assert.equal(client.machine(first.id).getState().drafts.size, 0);
});

for (const failure of ["Keychain", "SQLite", "inactive", "switched"]) {
  test(`failed Forget preserves the registration and its supervision after ${failure}`, async (t) => {
    const { Cache, Client } = await import("../src/index.ts");
    const { DatabaseSync } = await import("node:sqlite");
    const { setImmediate: flush } = await import("node:timers/promises");
    const db = new DatabaseSync(":memory:");
    const cache = new Cache({
      run: (sql, ...args) => {
        db.prepare(sql).run(...args);
      },
      all: (sql, ...args) => db.prepare(sql).all(...args),
    });
    const { auth, platform } = server();
    let connections = 0;
    platform.socket = () => {
      connections++;
      return { close() {} } as WebSocket;
    };
    const client = new Client(cache, auth, sampleFiles());
    const { id } = await client.pair(manual);
    const selected = client.machine(id);
    t.after(() => {
      selected.stop();
      db.close();
    });
    selected.draft("thread", "keep");
    if (failure !== "inactive") selected.start();
    await flush();
    if (failure === "SQLite") {
      db.exec(
        "CREATE TRIGGER refuse BEFORE DELETE ON machines BEGIN SELECT RAISE(ABORT, 'cannot forget'); END",
      );
    } else {
      platform.remove = async () => {
        throw new Error("cannot forget");
      };
    }
    const forgetting = client.forget(id);
    if (failure === "switched") selected.stop();
    await assert.rejects(forgetting, /cannot forget/);
    await flush();
    assert.equal(client.machine(id), selected);
    assert.equal(cache.drafts(id).get("thread"), "keep");
    if (failure === "Keychain") assert.equal(connections, 2);
    if (failure === "SQLite") {
      assert.equal(await platform.load(id), null);
      assert.equal(selected.getState().transport, "revoked");
    }
    selected.resume();
    await flush();
    assert.equal(connections, failure === "inactive" ? 0 : failure === "Keychain" ? 3 : 1);
  });
}
