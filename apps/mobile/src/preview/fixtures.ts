import { Snapshot, type Instance, type Thread, type Turn } from "@crowbar/contracts";

export const harness: Instance = {
  id: "codex",
  name: "Codex",
  models: ["GPT-6.3", "GPT-6.3 Mini"].map((name) => ({
    id: name,
    name,
    efforts: [
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
    ],
  })),
  modes: [
    { id: "ask-first", label: "Ask first" },
    { id: "plan", label: "Plan" },
  ],
};

export function thread(id: string, title: string, options: Partial<Thread> = {}): Thread {
  return {
    id,
    title,
    project: "app",
    updated: "0",
    order: null,
    instance: harness.id,
    model: harness.models[0].id,
    effort: "high",
    mode: "ask-first",
    archived: false,
    unread: false,
    working: false,
    pending: [],
    desktop_waiting: [],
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
    ...options,
  };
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
    "The next train leaves **Central Station at 8:16** from track 4. The route now opens with that departure, followed by the map.\n\nI checked the short and long station names at both text sizes.",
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
  last.changes = { files: 2, incomplete: false, with_others: 0 };
  return Snapshot.parse({
    projects: [
      { id: "app", name: "Wayfinder" },
      { id: "notes", name: "Field notes" },
    ],
    threads: [
      thread("thread", "Next departure on the route card", { unread: true }),
      thread("stream", "Compare two walking routes", { working: true }),
      thread("permission", "Check the offline timetable", {
        pending: [
          {
            type: "permission",
            id: "tests",
            title: "Run the timetable tests?",
            detail: "pnpm test timetable",
            answers: [
              { id: "yes", label: "Allow once" },
              { id: "no", label: "Decline" },
            ],
          },
        ],
      }),
      thread("question", "Choose a map style", {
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
        desktop_waiting: ["window_share"],
      }),
      thread("private", "Preview a private request", {
        project: "notes",
        pending: [
          {
            type: "secret",
            id: "demo",
            reason: "Use dummy text only. This sample discards your entry.",
            fields: [{ name: "sample", label: "Sample value", optional: false }],
          },
        ],
      }),
      thread("failed", "Translate the station signs", { project: "notes" }),
      thread("archive", "Sort the spring trip notes", {
        project: "notes",
        archived: true,
      }),
    ].map((item, index) => ({ ...item, updated: String(100 - index) })),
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
        error: "The sample model stopped responding.",
      }),
      turn(
        "archive",
        1,
        "Group the trip notes by city.",
        "I grouped the notes by city and sorted each group by date.",
      ),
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

/** Only the `images` scene adds these, so every other scene keeps its list. */
export function imageThread() {
  return {
    thread: thread("images", "Collect the station screens", { project: "notes", updated: "0" }),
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
      turn(
        "images",
        3,
        "Is anything left in the folder?",
        "Four more. The first is still being copied, and some of the others may be damaged.",
        {
          images: ["slow", "failing", "corrupt", "huge"],
          changes: { files: 2, incomplete: false, with_others: 0 },
        },
      ),
    ],
  };
}
