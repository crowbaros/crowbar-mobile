import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import attachments from "../fixtures/v1/attachments.json" with { type: "json" };
import auth from "../fixtures/v1/auth.json" with { type: "json" };
import commands from "../fixtures/v1/commands.json" with { type: "json" };
import delegation from "../fixtures/v1/delegation.json" with { type: "json" };
import details from "../fixtures/v1/details.json" with { type: "json" };
import diffs from "../fixtures/v1/diffs.json" with { type: "json" };
import features from "../fixtures/v1/features.json" with { type: "json" };
import history from "../fixtures/v1/history.json" with { type: "json" };
import lever from "../fixtures/v1/lever.json" with { type: "json" };
import projects from "../fixtures/v1/projects.json" with { type: "json" };
import protocol from "../fixtures/v1/protocol.json" with { type: "json" };
import {
  Capabilities,
  Cursor,
  DeviceList,
  Event,
  ExchangeProofClaims,
  ExchangeRequest,
  Frame,
  MachineId,
  Negotiate,
  PairingGrant,
  ProofClaims,
  ProofHeader,
  Reply,
  Request,
  Resume,
  RevokeRequest,
  Scope,
  Scopes,
  Session,
  SortKey,
  Thread,
  Ticket,
  TurnId,
  V1Scopes,
  compareThreads,
  requiredFeatures,
  requiredScope,
} from "../src/index.ts";

test("every host example round-trips through its v1 schema", () => {
  const authExamples = z.strictObject({
    pairing_grant: PairingGrant,
    exchange_request: ExchangeRequest,
    proof_header: ProofHeader,
    exchange_proof_claims: ExchangeProofClaims,
    proof_claims: ProofClaims,
    upgrade_proof_claims: ProofClaims,
    session: Session,
    ticket: Ticket,
    device_list: DeviceList,
    revoke_request: RevokeRequest,
  });
  const streams = z.strictObject({
    negotiate: Negotiate,
    capabilities: Capabilities,
    unsupported: Capabilities,
    subscribe: Resume,
    resume: Resume,
    event: Frame,
    resync: Frame,
  });
  const operations = z.strictObject({
    requests: z.strictObject({
      "lever:read": z.array(Request).optional(),
      "lever:operate": z.array(Request).optional(),
      "lever:secrets": z.array(Request).optional(),
    }),
    replies: z.array(Reply),
    events: z.array(Event),
  });

  assert.deepEqual(authExamples.parse(auth), auth);
  assert.deepEqual(streams.parse(protocol), protocol);
  assert.deepEqual(
    z.strictObject({ negotiate: Negotiate, capabilities: Capabilities }).parse(features),
    features,
  );
  const groups = {
    v1: lever,
    attachments,
    commands,
    delegation,
    details,
    diffs,
    history,
    projects,
  };
  for (const [feature, examples] of Object.entries(groups)) {
    assert.deepEqual(operations.parse(examples), examples);
    for (const [scope, requests] of Object.entries(examples.requests)) {
      for (const example of requests) {
        const request = Request.parse(example);
        assert.equal(requiredScope(request), scope);
        const plain =
          feature === "v1" ||
          (request.type === "send" &&
            !request.uploads &&
            !("switches" in request.target) &&
            !("place" in request.target));
        assert.deepEqual(requiredFeatures(request), plain ? [] : [feature]);
        assert.equal(Request.safeParse({ ...example, surface: true }).success, false);
      }
    }
  }
});

test("the handshake rejects bearer tokens, private keys and unbound ticket proofs", () => {
  assert.equal(Session.safeParse({ ...auth.session, token_type: "Bearer" }).success, false);
  assert.equal(ProofHeader.safeParse({ ...auth.proof_header, alg: "none" }).success, false);
  const jwk = { ...auth.proof_header.jwk, d: "unexpected" };
  assert.equal(ProofHeader.safeParse({ ...auth.proof_header, jwk }).success, false);
  assert.equal(ProofClaims.safeParse(auth.exchange_proof_claims).success, false);
  assert.equal(ExchangeProofClaims.safeParse(auth.proof_claims).success, false);
  assert.equal(Ticket.safeParse({ ...auth.ticket, cnf: null }).success, false);
  assert.equal(Capabilities.safeParse({ ...protocol.capabilities, version: "v2" }).success, false);
});

test("every set of distinct scopes has one wire order and only active scopes can be issued", () => {
  const names = Scope.options;
  for (let mask = 0; mask < 2 ** names.length; mask++) {
    const scopes = names.filter((_, i) => mask & (1 << i));
    assert.deepEqual(Scopes.parse([...scopes].reverse()), scopes);
    const active = !scopes.includes("os:read") && !scopes.includes("os:operate");
    assert.equal(V1Scopes.safeParse(scopes).success, active);
    assert.equal(Session.safeParse({ ...auth.session, scopes }).success, active);
    assert.equal(Capabilities.safeParse({ ...protocol.capabilities, scopes }).success, active);
    for (const name of scopes) assert.equal(Scopes.safeParse([...scopes, name]).success, false);
  }
  assert.equal(Scopes.safeParse(["lever:admin"]).success, false);
});

test("sequence, turn and ordering keys preserve every bit at signed and unsigned boundaries", () => {
  for (let bit = 0n; bit <= 64n; bit++) {
    for (const offset of [-1n, 0n, 1n]) {
      for (const sign of [-1n, 1n]) {
        const n = sign * ((1n << bit) + offset);
        const sequence = String(n);
        const valid = n >= 0n && n < 2n ** 64n;
        const cursor = Cursor.safeParse({ ...protocol.event.cursor, sequence });
        assert.equal(cursor.success, valid);
        if (cursor.success) assert.equal(BigInt(cursor.data.sequence), n);
        assert.equal(TurnId.safeParse(sequence).success, valid);
        assert.equal(SortKey.safeParse(sequence).success, n >= -(2n ** 63n) && n < 2n ** 63n);
      }
    }
  }
  for (const invalid of [1, "00", "+1", "-0", " 1", "1.0", "1e2"]) {
    assert.equal(TurnId.safeParse(invalid).success, false);
    assert.equal(SortKey.safeParse(invalid).success, false);
  }
});

test("threads are newest first, including large and negative keys with null ordered last", () => {
  const thread = Thread.parse(lever.events.find((event) => event.type === "threads")?.threads?.[0]);
  const orders = [null, "-9223372036854775808", "9007199254740993", "9007199254740992"];
  const ordered = orders.map((order) => ({ ...thread, order }));
  ordered.push({ ...thread, updated: "9223372036854775807", order: null });
  assert.deepEqual(
    ordered.sort(compareThreads).map((row) => row.order),
    [null, "9007199254740993", "9007199254740992", "-9223372036854775808", null],
  );
});

test("machine identity, cursors and snapshots reject malformed or positional records", () => {
  const id = protocol.capabilities.machine.id;
  for (const value of [id.toUpperCase(), id.slice(1), id + "0", id.replace("0", "g")]) {
    assert.equal(MachineId.safeParse(value).success, false);
    assert.equal(Cursor.safeParse({ epoch: value, sequence: "1" }).success, false);
  }
  assert.equal(Frame.safeParse({ ...protocol.event, event: { type: "delete" } }).success, false);
  const snapshot = { ...protocol.resync.snapshot, projects: [["p1", "Demo"]] };
  assert.equal(Frame.safeParse({ ...protocol.resync, snapshot }).success, false);
  assert.equal(Resume.safeParse({ after: [id, "1"] }).success, false);
});

test("only the v1 allowlist can cross the request boundary", () => {
  for (const invalid of [
    { type: "archive_project", project: "p" },
    { type: "prepare_copy", project: "p", key: "k", start: { type: "current" } },
    { type: "answer_root", thread: "t", answer: "yes" },
    { type: "answer_share", thread: "t", request: "r", answer: "once" },
    { type: "send", target: { type: "thread", thread: "t", shares: [] }, text: "Hi" },
    { type: "answer_secret", prompt: "p", thread: "t", answer: { type: "decline", values: {} } },
    {
      type: "read_text",
      thread: "t",
      turn: "1",
      source: { type: "message", path: "x" },
      offset: 0,
    },
    { type: "read_text", thread: "t", turn: "1", source: { type: "answer" }, offset: 2 ** 32 },
    { type: "read_image", thread: "t", image: "i", path: "x" },
  ])
    assert.equal(Request.safeParse(invalid).success, false);
});
