import assert from "node:assert/strict";
import test from "node:test";
import {
  Cause,
  type Failure,
  type Feature,
  type Retry,
  type State,
  type Turn,
} from "@crowbar/contracts";
import { describeFailure, failureSummary, queueHold, recoveryFor } from "../src/features/failure";
import { CHOOSE_ACCESS } from "../src/features/modelChoice";
import { thread as sampleThread, turn as sampleTurn } from "../src/preview/fixtures";

const offer: Retry = { warning: null, leaves_out: "Leaves out a window.", choose_model: true };

function failureOf(cause: Cause, change: Partial<Failure> = {}): Failure {
  return { cause, reason: "Why.", harness: "Codex", resets_at: null, sign_in: false, ...change };
}

function ended(
  state: Turn["state"],
  details?: { readonly failure?: Failure; readonly retry?: Retry },
  n = 1,
): Turn {
  return sampleTurn("t", n, "Go on", "", {
    state,
    details: details && { started: null, ended: null, failure: null, retry: null, ...details },
  });
}

test("a way on exists only where the host would take it, and waits only for what passes", () => {
  let ways = 0;
  for (let bits = 0; bits < 1 << 10; bits++) {
    const [offered, history, operate, revoked, archived, working, known, live, busy, blocked] =
      Array.from({ length: 10 }, (_, i) => Boolean(bits & (1 << i)));
    const features: Feature[] = history ? ["history", "details"] : ["details"];
    const failure = failureOf("not_signed_in", { sign_in: true });
    const thread = sampleThread("t", "Signs", {
      archived,
      working,
      ...(blocked && { mode: CHOOSE_ACCESS }),
    });
    const { retry, chooseModel, notes } = recoveryFor({
      turn: ended("failed", { failure, ...(offered && { retry: offer }) }),
      thread: known ? thread : undefined,
      access: {
        transport: revoked ? "revoked" : "online",
        registration: {
          id: "",
          name: "",
          origin: "",
          features,
          scopes: operate ? ["lever:read", "lever:operate"] : ["lever:read"],
        },
      },
      newest: true,
      live: live!,
      busy: busy!,
    });
    const may = Boolean(offered && operate && !revoked && known && !archived && !working);
    assert.equal(retry !== undefined, may && history);
    assert.equal(chooseModel !== undefined, may);
    if (retry) assert.equal(retry.disabled, !live || busy || blocked);
    // The sheet is where access is chosen, so it must not wait for that.
    if (chooseModel) assert.equal(chooseModel.disabled, !live);
    assert.equal(notes.includes(offer.leaves_out!), retry !== undefined);
    assert.match(notes[0]!, retry ? /Then retry here\.$/ : /choose Sign in\.$/);
    ways += Number(may);
  }
  assert.ok(ways > 0);
});

test("a summary never shows a private path, a trace or a wall of text", () => {
  const parts = [
    "",
    " ",
    "\n",
    "\r\n",
    "\t",
    "Error:",
    "/home/sample/app/index.js",
    "/tmp/run-1/log",
    "C:\\Users\\sample",
    "Stack trace",
    "BACKTRACE",
    "timed out",
    "Timeout",
    "delegation",
    "é".repeat(90),
    "x".repeat(200),
    "The Model stopped responding.",
  ];
  for (const a of parts)
    for (const b of parts)
      for (const c of parts) {
        const error = a + b + c;
        const summary = failureSummary(error);
        assert.ok(summary.trim(), JSON.stringify(error));
        assert.ok(Buffer.byteLength(summary) <= 160, JSON.stringify(error));
        assert.doesNotMatch(summary, /\/home\/|\/tmp\/|\\|backtrace|stack trace|\n/i);
        const { error: raw } = describeFailure(
          { state: "failed", answer: "", error, details: undefined },
          0,
        );
        if (summary !== error.trim()) assert.equal(raw, error.trim() || undefined);
      }
});

test("a limit's reset is ahead until it has passed, and only a limit has one", () => {
  const at = 1_800_000_000;
  const said = (cause: Cause, now: number) =>
    describeFailure(ended("failed", { failure: failureOf(cause, { resets_at: at }) }), now).summary;
  assert.match(said("usage_limit", at * 1000 - 1), /^Not answered\. Why\. It resets at /);
  assert.match(said("usage_limit", at * 1000), /Its reset was due at /);
  assert.equal(said("rate_limited", 0), "Not answered. Why.");
});

test("messages that wait are said to wait for the person exactly when Lever holds them", () => {
  const held = new Set<Cause>([
    "unreachable",
    "not_signed_in",
    "usage_limit",
    "rate_limited",
    "harness_missing",
  ]);
  const hold = (turns: readonly Turn[], canRetry = true, last?: State) =>
    queueHold(turns, canRetry, last);
  for (const cause of Cause.options) {
    const failure = failureOf(cause);
    const offered = [ended("failed", { failure, retry: offer })];
    // A report can follow the turn that carries the offer.
    for (const turns of [offered, [...offered, ended("done", {}, 2)]]) {
      assert.equal(hold(turns), held.has(cause) ? "retry" : "goes", cause);
      assert.equal(hold(turns, false), held.has(cause) ? "send" : "goes", cause);
      assert.equal(hold([...turns, ended("running", {}, 3)]), undefined, cause);
    }
    // Lever also holds them for a message it can't offer again, such as one with a private file.
    const without = [ended("failed", { failure })];
    assert.equal(hold(without), held.has(cause) ? "unsure" : "goes", cause);
    // Then the report hides it, and only the thread still says that it failed.
    assert.equal(hold([...without, ended("done", {}, 2)], true, "failed"), "unsure", cause);
  }
  assert.equal(hold([ended("failed")]), "unsure");
  assert.equal(hold([ended("interrupted")]), "send");
  assert.equal(hold([ended("interrupted", { retry: offer })]), "retry");
  assert.equal(hold([ended("done")]), "goes");
});
