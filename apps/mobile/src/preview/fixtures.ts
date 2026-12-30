import { Snapshot, type Row, type State, type Thread, type Turn } from "@crowbar/contracts";
import { importFiles } from "./diffs";
import { threadDetails, turnDetails } from "./details";
import { harnessDetails, harnesses } from "./harnesses";

const [harness] = harnesses;
export const claude = {
  instance: "claude-code",
  model: "claude-opus-5-5",
  mode: "ask-first",
};

/** The host's `updated`, in seconds. Half a unit is added, so that no age is about to change. */
export function ago({ minutes = 0, hours = 0, days = 0 }) {
  const seconds = ((days * 24 + hours) * 60 + minutes) * 60;
  const extra = days ? 12 * 3600 : hours ? 1800 : 30;
  return String(Math.floor(Date.now() / 1000) - seconds - extra);
}

export function thread(id: string, title: string, options: Partial<Thread> = {}): Thread {
  return {
    id,
    title,
    project: "app",
    updated: ago({}),
    order: null,
    instance: harness.id,
    model: harness.models[0].id,
    effort: "high",
    mode: "workspace-write",
    archived: false,
    unread: false,
    working: false,
    pending: [],
    desktop_waiting: [],
    details: threadDetails({
      ...harnessDetails(options.instance ?? harness.id),
      last_turn: options.working ? "running" : "done",
    }),
    ...options,
  };
}

export function turn(
  id: string,
  n: number,
  message: string,
  answer: string,
  options: Partial<Turn> = {},
): Turn {
  return {
    thread: id,
    turn: String(n),
    message,
    answer,
    state: "done",
    rows: [],
    queued: [],
    cut: [],
    error: null,
    images: [],
    changes: null,
    details: turnDetails(),
    ...options,
  };
}

const RAN_FOR = 95;
const APART = 420;

/** Gives the turns of a thread the times they lack, counted back from when it last changed. */
export function dateTurns({ updated }: Thread, turns: readonly Turn[]) {
  turns.forEach((row, i) => {
    if (!row.details || row.details.started !== null) return;
    const running = row.state === "running";
    const end = running ? Math.floor(Date.now() / 1000) : Number(updated);
    const started = end - RAN_FOR - (turns.length - 1 - i) * APART;
    row.details = { ...row.details, started, ended: running ? null : started + RAN_FOR };
  });
}

export const draft =
  "Keep the station names on one line.\nCan you also try a version with larger departure times?";

const exchanges = [
  [
    "What should riders see first?",
    "The next departure, its platform and how long the walk takes. A rider should be able to read all three at a glance.",
  ],
  [
    "How should we show a missed train?",
    "Move the next train up. Keep a short explanation under it so riders know why the time changed.",
  ],
  [
    "Show me an example for a transfer.",
    "**Central Station → Lake Street**\n\n- Leave at 8:16 from track 4\n- Change at Union Square\n- Arrive at 8:42",
  ],
  [
    "What happens after the last train?",
    "Show the first train tomorrow with the day next to the time. The night bus can stay below as an alternative.",
  ],
  [
    "How do we handle delays?",
    "Keep the scheduled time visible and put the expected departure beside it. Use a text label so the delay is clear in every theme.",
  ],
  [
    "Can we keep this useful offline?",
    "I saved the last timetable with its update time. A saved trip opens even without a signal. Live departures resume when the phone reconnects.",
  ],
  [
    "Check the route card at larger text sizes.",
    "The platform now moves below the time if the two no longer fit. The destination can wrap onto a second line.",
  ],
  [
    "Put the next departure above the route map.",
    "The next train leaves **Central Station at 8:16** from track 4. The route now opens with that departure, followed by the map.\n\nI checked the short and long station names at both text sizes. Nothing overlaps or gets cut off, in Light or in Dark.",
  ],
];

export function history() {
  return exchanges.map(([message, answer], i) => turn("thread", i + 1, message, answer));
}

const walks = [
  [
    "Which streets around the station have step-free pavements?",
    "**Market Street** and **Station Road** are step-free the whole way. Mill Lane has raised kerbs at two crossings, so I left it out of the shorter route.\n\nThe square has a flat path along its north side.",
  ],
  [
    "How long is each walk?",
    "- Market Street: 14 minutes\n- Riverside path: 11 minutes\n- Station Road: 17 minutes\n\nThese times assume an easy pace. Add three or four minutes with a heavy bag.",
  ],
  [
    "Is there somewhere to rest on the way?",
    "There are benches outside the library and another pair by the fountain. Both are on the Market Street side of the square.\n\nThe riverside path has one bench, about halfway along.",
  ],
  [
    "What happens to the riverside path when it rains?",
    "The gravel near the footbridge holds water and gets soft. The stairs have a handrail on one side only.\n\nAfter heavy rain the lower path can close, and the signs send you back up to the bridge.",
  ],
  [
    "Which entrance has the lift?",
    "The east entrance. The main entrance faces the river and only has stairs and an escalator.",
  ],
  [
    "Add the walking time to the route card.",
    "The card now shows the walk beside the platform. It uses the slower time when a trip has luggage.\n\nI checked it with a short walk, a long walk and a station without any walking data.",
  ],
];

const stations = ["Central Station", "Lake Street", "Union Square", "Harbour East", "Mill Lane"];

function departures(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const minute = 300 + i * 2;
    const time = `${Math.floor(minute / 60) % 24}:${String(minute % 60).padStart(2, "0")}`;
    return `${String(i + 1).padStart(4, "0")}  ${time.padStart(5)}  track ${(i % 9) + 1}  ${stations[i % stations.length]}`;
  }).join("\n");
}

function stopNames(count: number) {
  return Array.from(
    { length: count },
    (_, i) => `- ${stations[i % stations.length]}, platform ${(i % 12) + 1}`,
  ).join("\n");
}

/** Whole texts by the ID that names them. The turn records below carry only the start of these. */
export const sampleOutputs: Record<string, string> = {
  card: "6 checks passed\nShort and long names fit at both sizes.\nNo overlap at the platform label.",
  replay: `Replaying one week of departures\n${departures(1800)}\n1800 departures replayed`,
  export: `Exporting platforms\n${departures(700)}\nExport finished`,
  message: `Rewrite these stop names so that riders can read them aloud.\n\n${stopNames(400)}`,
  "guide-plan": `**Planning the guide**\n\nEach stop needs its exits, the walk and the lift. I should check them against the photos too.\n\n${stopNames(120)}`,
  answer: `Here is the whole list, **one stop on each line**.\n\n${stopNames(900)}`,
};

const start = (id: string) => sampleOutputs[id]!.slice(0, 1200);

export function step(id: string, title: string, preview = "", state: State = "done"): Row {
  return { type: "work", at: 0, work: { id, title, state, preview } };
}

function workTurns() {
  const suite = importFiles.map((name) => `ok   ${name}.test.ts`).join("\n");
  const burst: Row[] = [
    {
      type: "thought",
      at: 0,
      id: "plan",
      preview:
        "**Finding the slow part**\n\nThe importer reads each file twice. I should measure one full run first, then look at how trips are grouped.",
    },
    ...importFiles.flatMap((name, i) => [
      step(`read-${i}`, `Read src/import/${name}.ts`, `export function import_${name}() {}`),
      step(`search-${i}`, `Searched for ${name} rows`, `src/import/${name}.ts:${i * 7 + 3}`),
    ]),
    step(
      "suite-1",
      "Ran the importer tests",
      `${suite}\nFAIL holidays.test.ts\n1 failed`,
      "failed",
    ),
    ...importFiles.map((name, i) =>
      step(`edit-${i}`, `Edited src/import/${name}.ts`, `+${i + 2} -${i}`),
    ),
    step("replay", "Replayed one week of departures", start("replay")),
    step("export", "Exported the platform list", start("export")),
    step("suite-2", "Ran the importer tests", `${suite}\n7 passed`),
  ];
  const summary =
    "The importer now reads each timetable file once. A full week loads in 1.8 seconds, down from 6.4.";
  return [
    turn("work", 1, "Find out why the timetable import is slow and fix it.", summary, {
      rows: burst,
      cut: ["replay", "export"].map((id) => ({ type: "work", id })),
      changes: { files: 7, incomplete: true, with_others: 2 },
    }),
    turn(
      "work",
      2,
      "Now check the holiday timetables: May Day, Midsummer, Christmas Eve and New Year’s Eve. Have someone review the change at the same time.",
      "I’ll replay the holidays and ask for a review at the same time.",
      {
        state: "running",
        rows: [
          {
            type: "subagent",
            at: 0,
            id: "review",
            title: "Review the importer change",
            state: "done",
            items: [
              { type: "message", role: "prompt", text: "Review the importer for missed trips." },
              ...importFiles.slice(0, 4).map((name, i) => ({
                type: "work" as const,
                work: {
                  id: `review-${i}`,
                  title: `Read src/import/${name}.ts`,
                  state: i === 2 ? ("failed" as const) : ("done" as const),
                  preview: i === 2 ? "No such file" : `export function import_${name}() {}`,
                },
              })),
              {
                type: "message",
                role: "answer",
                text: "The grouping is right. **Trips after midnight** still belong to the day before, so keep that test.",
              },
            ],
          },
          {
            type: "thought",
            at: 66,
            id: "holidays",
            preview: "The holiday calendar overrides the weekday one, so I need both loaded.",
          },
          ...["May Day", "Midsummer", "Christmas Eve"].map((day, i) => ({
            ...step(`day-${i}`, `Replayed ${day}`, "All departures match"),
            at: 66,
          })),
          {
            ...step(
              "live",
              "Replaying New Year’s Eve",
              `Replaying New Year’s Eve\n${departures(60)}`,
              "running",
            ),
            at: 66,
          },
        ],
      },
    ),
  ];
}

export function samples() {
  const turns = history();
  const last = turns.at(-1)!;
  last.rows = [
    {
      type: "work",
      at: 0,
      work: {
        id: "card",
        title: "Checked the route card",
        state: "done",
        preview: "6 checks passed",
      },
    },
  ];
  last.cut = [{ type: "work", id: "card" }];
  last.changes = { files: 2, incomplete: false, with_others: 0 };
  return Snapshot.parse({
    projects: [
      {
        id: "app",
        name: "Wayfinder",
        details: { icon: "pencil", pinned: true, archived: false },
      },
      {
        id: "notes",
        name: "Field notes",
        details: { icon: "image", pinned: false, archived: false },
      },
    ],
    threads: [
      thread("thread", "Next departure on the route card", {
        updated: ago({ minutes: 2 }),
        unread: true,
      }),
      thread("stream", "Compare two walking routes", {
        updated: ago({ hours: 1 }),
        working: true,
      }),
      thread("permission", "Check the offline timetable", {
        updated: ago({ hours: 3 }),
        pending: [
          {
            type: "permission",
            id: "tests",
            title: "Run the timetable tests?",
            detail: "pnpm test timetable",
            answers: [
              { id: "once", label: "Allow once" },
              { id: "no", label: "Decline" },
            ],
          },
        ],
      }),
      thread("question", "Choose a map style", {
        updated: ago({ hours: 5 }),
        ...claude,
        pending: [
          {
            type: "questions",
            id: "style",
            questions: [
              {
                id: "map",
                prompt: "Which map should open first?",
                multi_select: false,
                options: [
                  { id: "street", label: "Street map" },
                  { id: "transit", label: "Transit lines" },
                ],
              },
            ],
          },
        ],
      }),
      thread("desktop", "Review the station photos", {
        project: "notes",
        updated: ago({ days: 1 }),
        ...claude,
        mode: "accept-edits",
        desktop_waiting: ["window_share"],
      }),
      thread("private", "Preview a private request", {
        project: "notes",
        updated: ago({ days: 2 }),
        pending: [
          {
            type: "secret",
            id: "demo",
            reason: "Use dummy text only. This sample discards your entry.",
            fields: [{ name: "sample", label: "Sample value", optional: false }],
          },
        ],
      }),
      thread("failed", "Translate the station signs", {
        project: "notes",
        updated: ago({ days: 4 }),
        instance: "local",
        mode: "ask-first",
        model: "local/coder-14b",
        effort: null,
        details: threadDetails({ ...harnessDetails("local"), last_turn: "failed" }),
      }),
      thread("archive", "Sort the spring trip notes", {
        project: "notes",
        updated: ago({ days: 45 }),
        instance: "opencode",
        mode: "ask-first",
        model: "sample/orchard-3",
        archived: true,
      }),
      thread("work", "Rebuild the timetable importer", {
        updated: ago({ hours: 2 }),
        working: true,
      }),
    ],
    turns: [
      ...turns,
      ...walks.map(([message, answer], i) => turn("stream", i + 1, message, answer)),
      turn(
        "stream",
        walks.length + 1,
        "Which walk to the station is easier with a suitcase?",
        "I compared the riverside path with Market Street. ",
        { state: "running" },
      ),
      turn(
        "permission",
        1,
        "Check that the saved timetable works in airplane mode.",
        "I found six offline cases. I can run them together.",
      ),
      turn(
        "question",
        1,
        "Make the first view more useful for regular riders.",
        "I can keep the previous zoom level with either layout.",
      ),
      turn(
        "desktop",
        1,
        "Help me choose a photo for the station guide.",
        "Share the photo window on your desktop when you’re ready.",
      ),
      turn(
        "private",
        1,
        "Show me how a masked field works.",
        "Only sample text belongs in this preview.",
      ),
      turn("failed", 1, "Translate the platform signs into Spanish.", "", {
        state: "failed",
        error: "401 Unauthorized",
        details: turnDetails({
          failure: {
            cause: "not_signed_in",
            reason: "Local agent needs you to sign in.",
            harness: "Local agent",
            resets_at: null,
            sign_in: true,
          },
          retry: { warning: null, leaves_out: null, choose_model: true },
        }),
      }),
      turn(
        "archive",
        1,
        "Group the trip notes by city.",
        "I grouped the notes by city and sorted each group by date.",
      ),
      ...workTurns(),
    ],
  });
}

export const directions = [
  "Take **Market Street**. It adds about three minutes, but the pavement is smooth and the station entrance has a ramp.",
  "The riverside path is shorter. The last block includes two flights of stairs and a stretch of loose gravel near the footbridge.",
  "From the square, follow the blue signs to the east entrance. The lift is just inside, opposite the ticket machines.",
  "If you have a few minutes, stop at the fountain. The benches there are level with the pavement, and you can see the station clock from both of them.",
  "Allow **17 minutes** with a suitcase. That leaves time for the crossing by the library, which can take a full minute to change.",
].join("\n\n");

/** Turns that did not finish, with every state a step, subagent or left-over message can have. */
function outcomeThread() {
  const subagent = (id: string, title: string, state: State): Row => ({
    type: "subagent",
    at: 0,
    id,
    title,
    state,
    items: [{ type: "message", role: "prompt", text: title }],
  });
  return {
    thread: thread("outcomes", "Load the spring timetable", {
      project: "notes",
      updated: ago({ days: 3 }),
      details: threadDetails({ last_turn: "stopped" }),
    }),
    // As from a host without `details`.
    turns: [
      turn(
        "outcomes",
        1,
        "Load the spring timetable.",
        "I found the file and started with the weekday trips.",
        {
          details: undefined,
          state: "interrupted",
          rows: [
            step("spring-1", "Read spring.csv", "1,204 rows"),
            step("spring-2", "Imported the weekday trips", "", "interrupted"),
          ],
        },
      ),
      turn("outcomes", 2, "Try it again, with someone on each region.", "", {
        details: undefined,
        state: "failed",
        rows: [
          {
            type: "thought",
            at: 0,
            id: "regions",
            preview:
              "### Splitting the *regions* in `__init__.py`\n\nNorth and south share `stops.csv`.",
          },
          { type: "thought", at: 0, id: "silent", preview: "" },
          subagent("north", "Import the northern region", "failed"),
          subagent("south", "Import the southern region", "stopped"),
          subagent("coast", "Import the coast", "interrupted"),
        ],
      }),
      turn(
        "outcomes",
        3,
        "Leave the regions. Just load the weekday trips.",
        "The weekday trips are in:\n\n- Blue line, 412 trips\n- Red line, 388 trips\n- Green line, 97 trips\n- Airport line, 64 trips\n\nHolidays are next.",
        {
          details: undefined,
          state: "stopped",
          rows: [step("weekdays", "Checked the holiday trips", "", "stopped")],
          queued: [
            { id: "u", text: "Skip the night buses.", state: "uncertain" },
            { id: "d", text: "Then sort them by platform.", state: "dropped" },
            { id: "s", text: "This went on as its own turn.", state: "sent" },
            { id: "r", text: "This was taken back.", state: "removed" },
          ],
        },
      ),
    ],
  };
}

/** Texts the host cut, then a running turn with messages on their way to it. */
function queuedThread() {
  return {
    thread: thread("queued", "Make the stop names readable", {
      project: "notes",
      updated: ago({ minutes: 8 }),
      working: true,
    }),
    turns: [
      turn("queued", 1, start("message"), start("answer"), {
        cut: [{ type: "message" }, { type: "answer" }],
      }),
      turn("queued", 2, "Now do the same for the buses.", "I’ll start with the city lines.", {
        state: "running",
        rows: [{ type: "steer", at: 0, text: "Leave out the ferry stops." }],
        queued: [
          { id: "g", text: "Use the short names.", state: "steering" },
          { id: "c", text: "Keep the platform numbers.", state: "confirming" },
          { id: "n", text: "When you’re done, print the list.", state: "going" },
          { id: "q", text: "Then check the spelling of every name.", state: "queued" },
        ],
      }),
    ],
  };
}

/** One file for every way a diff can turn out. The last one fails to load at first. */
function changesThread() {
  return {
    thread: thread("changes", "Rebuild the departures board", { updated: ago({ hours: 7 }) }),
    turns: [
      turn(
        "changes",
        1,
        "Let the board follow the live feed.",
        "The board now listens to the feed instead of asking every half minute. The old clock helper is gone.",
        { changes: { files: 8, incomplete: true, with_others: 1 } },
      ),
    ],
  };
}

/** About as much as the host keeps for one turn. */
function longChangesThread() {
  return {
    thread: thread("changes-long", "Move the timetable to minutes", {
      updated: ago({ hours: 9 }),
    }),
    turns: [
      turn(
        "changes-long",
        1,
        "Shift every region by seven minutes.",
        "All four regions are shifted. The zones stay as they were.",
        { changes: { files: 4, incomplete: false, with_others: 0 } },
      ),
    ],
  };
}

/** Threads that only their own scene adds, so every other scene keeps its list. */
export const sceneThreads = {
  images: imageThread,
  outcomes: outcomeThread,
  queued: queuedThread,
  commands: commandThread,
  changes: changesThread,
  "changes-long": longChangesThread,
};

function commandThread() {
  return {
    thread: thread("commands", "Prepare the spring release", {
      updated: ago({ minutes: 20 }),
    }),
    turns: [
      turn(
        "commands",
        1,
        "What is left before the spring release?",
        "The holiday trips are in and the signs are checked. The notes for riders are still missing.",
      ),
      turn(
        "commands",
        2,
        "Are the walking times final?",
        "Yes. Every walk was measured twice, once with a suitcase.",
      ),
    ],
  };
}

function imageThread() {
  return {
    thread: thread("images", "Collect the station screens", {
      project: "notes",
      updated: ago({ days: 6 }),
    }),
    turns: [
      turn(
        "images",
        1,
        "How does the departures board look now?",
        "The next train sits at the top, with its platform on the right.",
        { images: ["wide"] },
      ),
      turn(
        "images",
        2,
        "Show me the other screens too.",
        "Here are the phone screen, the map, the station mark, the full timetable and the loading animation.",
        { images: ["tall", "map", "transparent", "long", "moving"] },
      ),
      turn("images", 3, "Is anything left in the folder?", "Four more, but some may be damaged.", {
        images: ["slow", "failing", "corrupt", "huge"],
        changes: { files: 2, incomplete: false, with_others: 0 },
      }),
    ],
  };
}
