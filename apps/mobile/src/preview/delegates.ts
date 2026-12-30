import type { Event, Reply, Request, Snapshot, Task, Thread, Turn, Wait } from "@crowbar/contracts";
import { isActive } from "@crowbar/client-runtime";
import { threadDetails, turnDetails } from "./details";
import { ago, claude, step, thread, turn } from "./fixtures";
import { harnessDetails } from "./harnesses";

const ok: Reply = { type: "ok" };
const refused = (message: string): Reply => ({ type: "error", message });
/** Long enough to see that a stop was asked for, and that the work ends some time later. */
const askDelay = 600;
const endDelay = 900;
const parent = "delegates";

const given = (turn: string, task: string, independent = false) => ({
  delegation: { thread: parent, turn, task, independent },
});

/** What the delegate that streams has yet to say. */
export const stopsAnswer = [
  "Line 4 has 23 stops. I compared each one with the printed map, going north from the harbor.",
  "Mill Lane moved across the street in spring, so its old place is still in the file. Union Square has two platforms now, and the guide should name both. The other 21 stops are where the map has them.",
  "From the harbor to the library the stops are close together, and a rider who gets off one stop too early walks two minutes at most. North of the library they are further apart, so the guide should say which side of the street each one is on.",
  "Four stops have no bench and no roof. I marked them, because summer riders with children asked for shade last year. Two of them are next to a park with a fountain.",
  "I will write down the two stops that differ, each with its new place and the day it changed, and leave the rest of the file as it is.",
].join("\n\n");

export function delegateThreads(): {
  threads: Thread[];
  turns: Turn[];
  tasks: Task[];
  waits: Wait[];
} {
  const now = Math.floor(Date.now() / 1000);
  const task = (id: string, group: string, position: number, change: Partial<Task>): Task => ({
    ...{ id, group, position, turn: group === "g1" ? "2" : "3", purpose: null, state: "working" },
    ...{ start_status: null, instance: "codex", model: "gpt-6.3", effort: "high", child: null },
    ...{ paired: null, waiting: false, independent: false, activity: null, excerpt: null },
    ...{ error: null, started: String(now - 312), ended: null },
    ...change,
  });
  const child = (id: string) => ({ child: { thread: id, turn: "1" } });
  const tasks = [
    task("t-guide", "g1", 0, {
      ...child("d-guide"),
      ...{ purpose: "Read last year’s guide", state: "done", started: String(now - 5400) },
      excerpt: "It has **12 pages**. The walking times on page 7 are out of date.",
      ended: String(now - 5100),
    }),
    task("t-photos", "g1", 1, {
      ...{ purpose: "Collect the station photos", state: "failed", instance: claude.instance },
      ...{ started: String(now - 5400), ended: String(now - 5300) },
      error: "The harness stopped before it answered.",
    }),
    task("t-stops", "g2", 0, {
      ...child("d-stops"),
      ...{ purpose: "Check the stops on line 4", activity: "Reading data/stops.csv" },
    }),
    task("t-names", "g2", 1, {
      ...child("d-names"),
      ...{ purpose: "Compare the station names", instance: claude.instance, waiting: true },
      activity: "Asks to write data/names.csv",
    }),
    task("t-summary", "g2", 2, {
      ...{ purpose: "Write the summary", state: "starting" },
      start_status: "Waits for “Check the stops on line 4”",
    }),
    task("t-print", "g2", 3, {
      ...{ purpose: "Print a test page", paired: { machine: "Workshop", state: "Working" } },
    }),
    task("t-feed", "g2", 4, {
      ...child("d-feed"),
      ...{ purpose: "Keep the feed up to date", independent: true, activity: "Next check at noon" },
    }),
  ];
  const threads = [
    thread(parent, "Plan the summer timetable guide", { updated: ago({ minutes: 5 }) }),
    thread("d-stops", "Check the stops on line 4", {
      ...{ updated: ago({ minutes: 1 }), working: true },
      ...given("3", "t-stops"),
    }),
    thread("d-names", "Compare the station names", {
      ...{ ...claude, updated: ago({ minutes: 2 }), working: true },
      pending: [
        {
          ...{ type: "permission", id: "write-names", title: "Write data/names.csv" },
          detail: "Harbour East → Harbor East\nUnion Sq. → Union Square",
          answers: [
            { id: "once", label: "Allow once" },
            { id: "no", label: "Refuse" },
          ],
        },
      ],
      ...given("3", "t-names"),
    }),
    thread("d-feed", "Keep the feed up to date", {
      // A delegate can work in another project than its parent.
      project: "notes",
      ...{ updated: ago({ minutes: 4 }), working: true },
      ...given("3", "t-feed", true),
    }),
    thread("d-guide", "Read last year’s guide", {
      updated: ago({ hours: 1 }),
      ...given("2", "t-guide"),
    }),
  ];
  const running = { state: "running", details: turnDetails({ started: now - 312 }) } as const;
  const turns = [
    turn(
      parent,
      1,
      "Which stations belong in the summer guide?",
      "The 23 stops of line 4, and the four stations where people change to the ferry.",
    ),
    turn(
      parent,
      2,
      "See what last year’s guide says, and find photos.",
      "Last year’s guide is a good start. Its walking times have to be measured again.",
    ),
    turn(
      parent,
      3,
      "Then split up the work.",
      "I gave each part to a delegate. The summary follows once the stops are checked.",
    ),
    turn(
      "d-stops",
      1,
      "Check every stop on line 4 against the printed map, and name the ones that differ.",
      "",
      { ...running, rows: [step("stops-file", "Read data/stops.csv", "214 rows")] },
    ),
    turn(
      "d-names",
      1,
      "Compare the station names in the file with the signs.",
      "Two names differ from the signs. I would like to correct them.",
      { ...running, rows: [step("names-file", "Read data/names.csv", "27 rows")] },
    ),
    turn("d-feed", 1, "Check the live feed every hour.", "The feed is up to date.", running),
    turn(
      "d-guide",
      1,
      "Read last year’s guide and say what has to change.",
      "It has **12 pages**. The walking times on page 7 are out of date.",
    ),
  ];
  const jobs = "Stop or restart ends all Claude Code jobs in this thread.\nWatch the sign photos";
  const waits = [{ ...sessionWait("d-names"), note: jobs }];
  return { threads, turns, tasks, waits };
}

const sessionWait = (thread: string): Wait => ({
  ...{ id: `session-${thread}`, thread, on: "session", what: "Claude Code jobs", note: null },
  ...{ repeat: false, held: null, next: null, ends_session_jobs: true },
});

/** An idle thread that three different things will wake up. */
export function waitingThread() {
  const id = "waits";
  const morning = new Date();
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  const wait = (change: Pick<Wait, "id" | "on" | "what"> & Partial<Wait>): Wait => ({
    ...{ thread: id, note: null, repeat: false, held: null, next: null, ends_session_jobs: false },
    ...change,
  });
  const waits = [
    wait({
      ...{ id: "w-report", on: "time", what: "9:00 on weekdays", repeat: true },
      ...{ note: "Read the overnight report", next: String(morning.getTime() / 1000) },
    }),
    wait({ id: "w-preview", on: "window_closed", what: "When Preview closes", held: "stop" }),
    {
      ...sessionWait(id),
      note: "Stop or restart ends all Claude Code jobs in this thread.\nWatch the build\nCheck the feed every hour",
    },
  ];
  return {
    thread: thread(id, "Watch the overnight departures", {
      ...{ ...claude, updated: ago({ minutes: 8 }) },
      details: threadDetails(harnessDetails(claude.instance)),
    }),
    turns: [
      turn(
        id,
        1,
        "Look at the overnight report every morning.",
        "I will read it at 9:00 on weekdays, and check the page again when you close it.",
      ),
    ],
    waits,
  };
}

type Desk = {
  readonly data: () => Snapshot;
  readonly publish: (event: Event) => void;
  /** Stops the running turn of a thread. */
  readonly stop: (thread: Thread) => void;
};
type Asked = Extract<
  Request,
  { type: "waits" | "end_wait" | "tasks" | "withdraw_task" | "stop_group" }
>;

/** What the sample desktop does with delegates and waits. */
export class SampleDelegates {
  private tasks: Task[] = [];

  constructor(private readonly desk: Desk) {}

  add(tasks: readonly Task[]) {
    this.tasks.push(...tasks);
  }

  /** A task goes on for as long as its thread does. */
  follow({ id, working, pending, delegation }: Thread) {
    const task = this.tasks.find((each) => each.id === delegation?.task);
    if (!task || !delegation) return;
    const last = this.desk
      .data()
      .turns.filter((row) => row.thread === id)
      .at(-1);
    if (isActive(task) && !working)
      this.show(delegation.thread, task, {
        ...{ state: last?.state === "stopped" ? "stopped" : "done", waiting: false },
        ...{ excerpt: last?.answer ?? null, activity: null, ended: seconds() },
      });
    else if (task.waiting !== pending.length > 0)
      this.show(delegation.thread, task, { waiting: pending.length > 0, activity: "Goes on" });
  }

  /** The jobs of a thread end with it. */
  private stop(child: Thread) {
    const { waits = [] } = this.desk.data();
    const at = waits.findIndex((wait) => wait.thread === child.id && wait.ends_session_jobs);
    const [ended] = at < 0 ? [] : waits.splice(at, 1);
    if (ended) this.desk.publish({ type: "waits", waits: [], removed: [ended.id] });
    this.desk.stop(child);
  }

  private show(thread: string, task: Task, change: Partial<Task>) {
    Object.assign(task, change);
    this.desk.publish({ type: "task", thread, task });
  }

  /** What it lists, or undefined for a thread that gave nothing away. */
  private of(thread: string) {
    return thread === parent ? this.tasks : [];
  }

  async reply(request: Asked, cursor: Extract<Reply, { type: "tasks" }>["cursor"]): Promise<Reply> {
    const { waits = [] } = this.desk.data();
    if (request.type === "waits") return { type: "waits", cursor, waits };
    const { thread } = request;
    if (request.type === "tasks") {
      const groups = Array.from(new Set(this.of(thread).map(({ group }) => group))).reverse();
      const tasks = groups.flatMap((id) => this.tasks.filter(({ group }) => group === id));
      return { type: "tasks", cursor, thread, tasks, before: null };
    }
    await new Promise((resolve) => setTimeout(resolve, askDelay));
    if (request.type === "end_wait") {
      const at = waits.findIndex(({ id }) => id === request.wait);
      if (at < 0) return refused("This wait has ended.");
      waits.splice(at, 1);
      this.desk.publish({ type: "waits", waits: [], removed: [request.wait] });
      return ok;
    }
    const ending = this.of(thread).filter(
      (task) =>
        isActive(task) &&
        !task.independent &&
        (request.type === "stop_group" ? task.group === request.group : task.id === request.task),
    );
    setTimeout(() => {
      for (const task of ending) {
        const child = this.desk.data().threads.find(({ id }) => id === task.child?.thread);
        if (child) this.stop(child);
        else this.show(thread, task, stoppedTask(task));
      }
    }, endDelay);
    return ok;
  }
}

const seconds = () => String(Math.floor(Date.now() / 1000));
const stoppedTask = ({ paired }: Task): Partial<Task> => ({
  ...{ state: "stopped", start_status: null, activity: null, ended: seconds() },
  paired: paired && { ...paired, state: "Stopped" },
});
