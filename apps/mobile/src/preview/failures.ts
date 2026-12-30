import { threadDetails, turnDetails } from "./details";
import { ago, step, thread, turn } from "./fixtures";

/** Lever says this while it still compares the files of a turn that has just failed. */
export const stillChecking =
  "Lever is still checking which files this turn changed. Retry may repeat work it did.";

const hour = 3600;

const limitError = `429 usage_limit_reached
    at request (/home/sample/.harness/client.js:214:11)
    at retry (/home/sample/.harness/client.js:97:5)
    at async runTurn (/home/sample/.harness/session.js:58:18)
{"type":"usage_limit_reached","plan":"sample","resets_in_seconds":7200}`;

/** An old failure, then one with everything a card can hold. */
export function failureThread() {
  return {
    thread: thread("failure", "Add the ferry timetable", {
      updated: ago({ minutes: 3 }),
      details: threadDetails({ last_turn: "failed" }),
    }),
    turns: [
      turn("failure", 1, "Find the ferry timetable.", "", {
        state: "failed",
        details: turnDetails({
          failure: {
            cause: "not_signed_in",
            reason: "Codex needs you to sign in.",
            harness: "Codex",
            resets_at: null,
            sign_in: true,
          },
        }),
      }),
      turn(
        "failure",
        2,
        "I signed in. Try again.",
        "The summer timetable is in `data/ferries.csv`. It lists two lines and 64 crossings a day.",
      ),
      turn(
        "failure",
        3,
        "Add both lines to the route card.",
        "The harbour line is in, with its crossing time next to the platform.",
        {
          state: "failed",
          error: limitError,
          rows: [step("ferry-card", "Edited src/RouteCard.tsx", "+18 -4")],
          queued: [{ id: "ferry-note", text: "Then add a note about bicycles.", state: "queued" }],
          details: turnDetails({
            failure: {
              cause: "usage_limit",
              reason: "Codex has reached a usage limit.",
              harness: "Codex",
              resets_at: Math.floor(Date.now() / 1000) + 2 * hour,
              sign_in: false,
            },
            retry: {
              warning: "“Edited src/RouteCard.tsx” ran in this turn. Retry may run it again.",
              leaves_out: "Retry leaves out what you shared with this message.",
              choose_model: true,
            },
          }),
        },
      ),
    ],
  };
}

/** Its offer has no warning yet, so the question comes only once the host is asked. */
export function interruptedThread() {
  return {
    thread: thread("interrupted", "Check the ferry stops", {
      updated: ago({ minutes: 12 }),
      details: threadDetails({ last_turn: "interrupted" }),
    }),
    turns: [
      turn(
        "interrupted",
        1,
        "Check that every ferry stop has a step-free way to the pier.",
        "Three of the five piers have a ramp. I was about to look at the other two.",
        {
          state: "interrupted",
          details: turnDetails({ retry: { warning: null, leaves_out: null, choose_model: true } }),
        },
      ),
    ],
  };
}
