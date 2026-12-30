import type { Prompt, Thread, Turn, Work } from "@crowbar/contracts";
import { ago, claude, sampleOutputs, step, thread, turn } from "./fixtures";

const checkCommand = `pnpm timetable check \\
  --from data/spring/weekday.csv \\
  --from data/spring/weekend.csv \\
  --from data/spring/holidays.csv \\
  --stations "Central Station,Lake Street,Union Square,Harbour East,Mill Lane" \\
  --compare data/winter/weekday.csv \\
  --report reports/spring-timetable-differences-by-station-and-platform.html
for day in monday tuesday wednesday thursday friday saturday sunday; do
  pnpm timetable replay --day "$day" --speed 60 --out "reports/$day.json"
done
pnpm timetable merge reports/*.json --out reports/week.json
pnpm timetable verify reports/week.json --strict
rm -r reports/monday.json reports/tuesday.json reports/wednesday.json
pnpm test timetable --reporter dot`;

const command: Prompt = {
  type: "permission",
  id: "check-week",
  title: "Check the spring timetable against winter and replay a full week",
  detail: checkCommand,
  answers: [
    { id: "once", label: "Allow once" },
    { id: "always", label: "Always allow" },
    { id: "no", label: "Refuse" },
  ],
};

function options(...labels: string[]) {
  return labels.map((label, i) => ({ id: `option-${i + 1}`, label }));
}

const guide: Prompt = {
  type: "questions",
  id: "guide",
  questions: [
    {
      id: "q-1",
      prompt: "What should the guide show when two trains leave at the same time?",
      multi_select: false,
      options: options(
        "The one with the shorter walk to its platform",
        "Both on one card, with the platform numbers large enough to read from a few steps away",
        "The one that arrives first, even if it means changing trains at Union Square",
      ),
    },
    {
      id: "q-2",
      prompt: "Which details belong on the card?",
      multi_select: true,
      options: options(
        "Platform",
        "Walking time",
        "Step-free route",
        "How full the train usually is at this time of day, when we know it",
        "Next two departures",
      ),
    },
    {
      id: "q-3",
      prompt: "Should the card open by itself near a station?",
      multi_select: false,
      options: options("Yes", "No"),
    },
    {
      id: "q-4",
      prompt: "What should the button at the bottom say?",
      multi_select: false,
      options: [],
    },
  ],
};

const edit: Prompt = {
  type: "permission",
  id: "edit-card",
  title: "src/RouteCard.tsx",
  detail: '-  <Platform size={14} />\n+  <Platform size={20} weight="semibold" />',
  answers: command.answers,
};

function promptsThread() {
  const answer = "The new timetable is ready to check. ";
  return {
    thread: thread("prompts", "Bring in the spring timetable", {
      ...claude,
      updated: ago({ minutes: 6 }),
      working: true,
      pending: [command, guide, edit],
    }),
    turns: [
      turn("prompts", 1, "Which files do we have for spring?", springFiles),
      turn("prompts", 2, "Bring them in and update the station guide to match.", answer, {
        state: "running",
        rows: [
          step("prompts-read", "Read data/spring/weekday.csv", "1,204 rows"),
          step("prompts-card", "Read src/RouteCard.tsx", "export function RouteCard() {}"),
        ],
      }),
    ],
  };
}

const springFiles =
  "Three: `weekday.csv`, `weekend.csv` and `holidays.csv`. Together they list 1,868 trips. The holiday file has no platform numbers yet.";

function questionsThread() {
  return {
    thread: thread("questions", "Plan the station guide", {
      ...claude,
      mode: "plan",
      updated: ago({ minutes: 9 }),
      working: true,
      pending: [guide],
    }),
    turns: [
      turn(
        "questions",
        1,
        "What do riders ask for most?",
        "The platform, by a wide margin. After that they ask how long the walk takes and whether there is a lift.\n\nPeople who travel every day look for changes. Visitors look for the way out.",
      ),
      turn(
        "questions",
        2,
        "Plan a guide for both groups.",
        "Both groups can use the same card if it opens with the platform. A few choices are yours before I write the plan. ",
        { state: "running" },
      ),
    ],
  };
}

function approvalThread() {
  const before = "The offline copy is out of date, so I need to build it again. ";
  return {
    thread: thread("approval", "Refresh the offline timetable", {
      updated: ago({ minutes: 4 }),
      working: true,
      pending: [
        {
          type: "permission",
          id: "build-offline",
          title: "Run this command?",
          detail: `/workspace/wayfinder\n${checkCommand}\nreason: "The check writes its reports outside the folders I can change."`,
          answers: [
            { id: "once", label: "Allow once" },
            { id: "no", label: "Decline" },
            { id: "cancel", label: "Cancel turn" },
          ],
        },
      ],
    }),
    turns: [
      turn("approval", 1, "Refresh the timetable that riders see without a signal.", before, {
        state: "running",
        rows: [
          {
            type: "thought",
            at: 0,
            id: "offline-age",
            preview: "The saved copy is from winter. I should compare both before replacing it.",
          },
          step("approval-read", "Read data/offline.json", '{ "season": "winter" }'),
          { ...step("approval-list", "Listed data/spring", "3 files"), at: before.length },
        ],
      }),
    ],
  };
}

function privateRetryThread() {
  return {
    thread: thread("private-retry", "Connect the sample timetable service", {
      project: "notes",
      updated: ago({ minutes: 12 }),
      working: true,
      pending: [
        {
          type: "secret",
          id: "service",
          reason: "Use dummy text only. The first try fails, and the next one works.",
          fields: [
            { name: "key", label: "Sample key", optional: false },
            { name: "label", label: "Sample label", optional: true },
          ],
        },
      ],
    }),
    turns: [
      turn(
        "private-retry",
        1,
        "Show me what happens when a private answer does not arrive.",
        "I need a sample key first. Only dummy text belongs in this preview.",
        { state: "running" },
      ),
    ],
  };
}

function fullAccessThread() {
  return {
    thread: thread("full-access", "Tidy the timetable scripts", {
      mode: "unrestricted",
      updated: ago({ minutes: 25 }),
    }),
    turns: [
      turn(
        "full-access",
        1,
        "Which scripts are no longer used?",
        "Two of them. `old-import.ts` was replaced by the new importer, and nothing calls `print-stops.ts`.",
      ),
      turn(
        "full-access",
        2,
        "Remove both and check that everything still builds.",
        "Both scripts are gone. The build and all 48 tests pass.",
        {
          rows: [
            step("access-remove", "Removed two scripts", "old-import.ts\nprint-stops.ts"),
            step("access-test", "Ran every test", "48 passed"),
          ],
        },
      ),
    ],
  };
}

function busyThread() {
  const plan = "I’ll walk each route again and write down what a visitor sees.";
  const progress = `${plan}\n\nI have been to every stop, and the guide follows below.\n\n`;
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const afterPlan = bytes(plan);
  const afterProgress = bytes(progress);
  return {
    thread: thread("busy", "Write the walking guide", {
      ...claude,
      updated: ago({ minutes: 3 }),
      working: true,
    }),
    turns: [
      turn(
        "busy",
        1,
        "How many stops should the guide cover?",
        "Eight. That is every stop with more than one way out, and it still fits on two printed pages.",
      ),
      turn(
        "busy",
        2,
        "Write a sample for one stop first.",
        "**Mill Lane**\n\nLeave by the north stairs and turn left at the bakery. The river path starts behind the bus shelter.\n\nThe walk takes nine minutes. There is no lift at this stop.",
      ),
      turn("busy", 3, "Good. Now write all eight.", progress, {
        state: "running",
        rows: [
          { type: "thought", at: 0, id: "guide-plan", preview: sampleOutputs["guide-plan"]! },
          step("guide-stops", "Read data/stops.json", "8 stops"),
          {
            ...step("replay", "Replayed one week of departures", sampleOutputs.replay),
            at: afterPlan,
          },
          { ...step("guide-photos", "Opened the photos", "2 missing", "failed"), at: afterPlan },
          { type: "steer", at: afterPlan, text: "Mention where the lifts are." },
          {
            type: "subagent",
            at: afterProgress,
            id: "guide-lifts",
            title: "Check every lift",
            state: "running",
            items: [
              {
                type: "message",
                role: "prompt",
                text: "Find the lift at each stop, and say which exit it serves.",
              },
              {
                type: "work",
                work: {
                  id: "lifts-read",
                  title: "Read data/lifts.json",
                  state: "done",
                  preview: "6 lifts",
                },
              },
              {
                type: "work",
                work: {
                  id: "lifts-match",
                  title: "Matching lifts to exits",
                  state: "running",
                  preview: "Harbour East: 1 of 2",
                },
              },
            ],
          },
        ],
        queued: [
          { id: "busy-short", text: "Then make a one-page version.", state: "queued" },
          {
            id: "busy-spanish",
            text: "After that, translate both versions into Spanish and keep the station names as they are on the signs.",
            state: "queued",
          },
        ],
      }),
    ],
  };
}

/** Messages that wait and commands that run beside a turn, two of them in a subagent. */
function backgroundThread() {
  const aside = (id: string, title: string, preview: string): Work => ({
    id,
    title,
    state: "running",
    preview,
    background: true,
  });
  return {
    thread: thread("background", "Preview the walking guide", {
      ...claude,
      updated: ago({ minutes: 2 }),
      working: true,
    }),
    turns: [
      turn(
        "background",
        1,
        "Can I look at the guide before it is printed?",
        "Yes. I can serve it from this machine while I work on the printed version.",
      ),
      turn(
        "background",
        2,
        "Do that, and check every link meanwhile.",
        "The guide is up, and I’m building the printed version beside it.",
        {
          state: "running",
          rows: [
            {
              type: "work",
              at: 0,
              work: aside(
                "guide-server",
                "Serving the guide on port 8000",
                "GET /guide 200\nGET /guide/map.svg 200",
              ),
            },
            step("guide-build", "Building the printed version", "Page 3 of 8", "running"),
            {
              type: "subagent",
              at: 0,
              id: "guide-checks",
              title: "Check every link",
              state: "running",
              items: [
                {
                  type: "message",
                  role: "prompt",
                  text: "Follow each link in the guide and watch the lift status while you do.",
                },
                {
                  type: "work",
                  work: aside("links-watch", "Watching for broken links", "41 of 96 checked"),
                },
                {
                  type: "work",
                  work: aside("lifts-watch", "Watching the lift status", "All lifts work"),
                },
              ],
            },
          ],
          queued: [
            {
              id: "background-steer",
              text: "Leave out the ferry stops.",
              state: "steering",
            },
            {
              id: "background-photos",
              text: "> The holiday trips are in.\n\nThen add the new photos.",
              state: "queued",
              attachments: [
                { type: "image", image: "wide", name: "Station.png", width: 1600, height: 900 },
                {
                  type: "document",
                  name: "timetable.pdf",
                  mime_type: "application/pdf",
                  bytes: 184_320,
                },
              ],
            },
            {
              id: "background-spanish",
              text: "After that, translate the guide into Spanish and keep the station names as they are on the signs.",
              state: "queued",
            },
          ],
        },
      ),
    ],
  };
}

/** A turn that failed with a command still running and two messages waiting behind it. */
function backgroundHeldThread() {
  const { thread: item, turns } = backgroundThread();
  const id = "background-held";
  return {
    thread: { ...item, id, title: "Print the walking guide", working: false },
    turns: turns.map((row): Turn => {
      if (row.state !== "running") return { ...row, thread: id };
      return {
        ...row,
        thread: id,
        state: "failed",
        error: "The printer ran out of paper.",
        rows: row.rows.slice(0, 1),
        queued: row.queued.filter(({ state }) => state === "queued"),
      };
    }),
  };
}

/** Threads that are busy, waiting for an answer or set up unusually, each with its own scene. */
export const runThreads = {
  prompts: promptsThread,
  questions: questionsThread,
  approval: approvalThread,
  "private-retry": privateRetryThread,
  "full-access": fullAccessThread,
  busy: busyThread,
  background: backgroundThread,
  "background-held": backgroundHeldThread,
} satisfies Record<string, () => { thread: Thread; turns: Turn[] }>;

const guideStops = [
  ["Central Station", "the east doors", 4, "The lift is opposite the ticket machines."],
  ["Lake Street", "the lower exit", 7, "The lift stops at street level, beside the kiosk."],
  ["Union Square", "the arcade", 5, "Two lifts serve the arcade. The left one is larger."],
  ["Harbour East", "the ferry side", 11, "The lift is at the far end of the platform."],
  ["Mill Lane", "the north stairs", 9, "There is no lift here. Lake Street is the nearest."],
  ["Station Road", "the main doors", 3, "The platform is level with the street."],
  ["Market Street", "the covered hall", 6, "The lift closes with the market at eight."],
  ["Riverside", "the footbridge", 13, "The lift is on the city side of the bridge."],
] as const;

const guideText = guideStops
  .map(
    ([name, exit, minutes, lift], i) =>
      `### ${i + 1}. ${name}\n\nLeave by ${exit} and stop for a moment, because the signs are above you and easy to miss. The walk into town takes about **${minutes} minutes** at an easy pace. Add three more with a heavy bag.\n\n${lift} Staff can help from six in the morning until the last train.\n\n- Look for the blue signs, not the green ones\n- Cross at the lights, where the kerb is lowered\n- The clock tower stays on your ${i % 2 ? "left" : "right"} the whole way\n\nIf it rains, wait under the roof by the exit. The path dries quickly, but the first few steps can be slippery.`,
  )
  .join("\n\n");

/** What a running sample still has to say, by thread. */
export const runAnswers: Record<string, string> = {
  busy: guideText,
  approval:
    "\n\nI compared the two copies trip by trip. Spring has 37 more, all of them at weekends.",
  "private-retry": "\n\nYour second try went through, so I can go on.",
  prompts: "That is all I needed from you. The station guide now opens with the spring timetable.",
  questions:
    "\n\nHere is the plan:\n\n1. Open with the platform\n2. Show the walk and the lift together\n3. Keep changes for regular riders at the top",
};
