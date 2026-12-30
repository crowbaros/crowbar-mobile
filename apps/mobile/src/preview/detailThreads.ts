import type { Outcome, Row, State, Thread, Turn } from "@crowbar/contracts";
import { threadDetails, turnDetails } from "./details";
import { ago, step, thread, turn } from "./fixtures";
import { workCodex } from "./harnesses";

const seconds = (change: Parameters<typeof ago>[0]) => Number(ago(change));

function compaction(id: string, state: State, started: number | null = null): Row {
  return { type: "compaction", at: 0, id, state, started, ended: null };
}

function asked(id: string, title: string, outcome: Outcome, state: State, preview = ""): Row {
  return { type: "work", at: 0, work: { id, title, state, preview, outcome } };
}

/** What a finished turn can hold besides its answer, and the message the harness offers next. */
function timelineThread() {
  const message = "Now add the night buses that stop at Central Station after midnight.";
  return {
    thread: thread("timeline", "Plan the night bus map", {
      updated: ago({ minutes: 12 }),
      details: threadDetails({ suggestion: { turn: "3", text: message } }),
    }),
    turns: [
      turn(
        "timeline",
        1,
        "Which night buses leave from the square?",
        "Lines N1, N4 and N7. All three stop on the north side.",
        {
          rows: [
            compaction("cut-short", "stopped"),
            step("stops", "Read data/night-buses.csv", "214 rows"),
            compaction("done", "done"),
          ],
          details: turnDetails({ started: seconds({ days: 400 }), ended: seconds({ days: 400 }) }),
        },
      ),
      turn(
        "timeline",
        2,
        "Clean up the old bus files and check the map.",
        "The map is right. I left the old file where it is.",
        {
          rows: [
            step("files", "Listed data/", "night-buses.csv\nnight-buses.old.csv"),
            asked("drop", "rm data/night-buses.old.csv", "declined", "failed", "Not allowed"),
            asked("feed", "Fetch the live feed", "withdrawn", "stopped"),
            asked("check", "pnpm map check", "allowed", "done", "12 lines checked"),
            compaction("failed", "failed"),
            asked("publish", "pnpm map publish --draft", "always_allowed", "failed", "No network"),
            asked("push", "git push origin map", "declined", "failed", "Not allowed"),
          ],
          details: turnDetails({ started: seconds({ days: 2 }), ended: seconds({ days: 2 }) }),
        },
      ),
      turn(
        "timeline",
        3,
        "Put the three lines on the map.",
        "N1, N4 and N7 are on the map, each with its own color and its last departure.",
        { rows: [compaction("unknown", "interrupted")] },
      ),
    ],
  };
}

/** It ran long before the app connected, so only the host can say since when. */
function compactingThread() {
  const now = Math.floor(Date.now() / 1000);
  return {
    thread: thread("compacting", "Check a year of departures", {
      updated: ago({ minutes: 1 }),
      working: true,
    }),
    turns: [
      turn(
        "compacting",
        1,
        "Compare every month with the printed timetable.",
        "January to June match. ",
        {
          state: "running",
          rows: [
            step("spring", "Compared January to June", "All departures match"),
            { ...compaction("now", "running", now - 42), at: 23 },
          ],
          details: turnDetails({ started: now - 754 }),
        },
      ),
    ],
  };
}

export const detailThreads = { timeline: timelineThread, compacting: compactingThread };

/** Every way a row can look that the usual list has no thread for. */
export function markThreads(): { threads: Thread[]; turns: Turn[] } {
  const threads = [
    thread("titling", "Group the stops by the tram", {
      working: true,
      details: threadDetails({ titling: true, last_turn: "running" }),
    }),
    thread("finished", "Choose colors for the route map", {
      updated: ago({ minutes: 25 }),
      details: threadDetails({ finished: true }),
    }),
    thread("finished-failed", "Import the ferry times from the harbor’s printed summer brochure", {
      updated: ago({ minutes: 50 }),
      unread: true,
      details: threadDetails({ finished: true, last_turn: "failed" }),
    }),
    thread("second", "Check the platform signs", {
      updated: ago({ hours: 4 }),
      instance: workCodex.id,
      details: threadDetails({ harness: workCodex.name, last_turn: "failed" }),
    }),
  ];
  return {
    threads,
    turns: threads.map(({ id, title, details }) =>
      turn(id, 1, `${title}.`, "", { state: details?.last_turn ?? "done" }),
    ),
  };
}
