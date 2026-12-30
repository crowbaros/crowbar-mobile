import type { Event, Reply, Request, Thread, Turn } from "@crowbar/contracts";
import { interleave } from "../features/content";
import { ago, history, sampleOutputs, step, thread, turn } from "./fixtures";

const ok: Reply = { type: "ok" };
const refused = (message: string): Reply => ({ type: "error", message });
/** Long enough to see that something is asked for, and that a title is written. */
const deleteDelay = 600;
const titleDelay = 1200;
const newTitle = "Quiet ways to the station";

type Sample = { thread: Thread; turns: Turn[] };

function actionThread(): Sample {
  const id = "thread-actions";
  return {
    thread: thread(id, "Find a calmer walk to the station", {
      updated: ago({ minutes: 6 }),
    }),
    turns: [
      turn(
        id,
        1,
        "Which walk to the station is the quietest?",
        "The one through **Mill Lane**. It has no buses, and the shops open late.",
      ),
      turn(
        id,
        2,
        "Compare it with the riverside path.",
        "The riverside path is quieter still, but it closes after heavy rain.\n\nMill Lane is open all year, so I would keep it as the first choice.",
        {
          rows: [
            step("quiet-counts", "Read data/footfall.csv", "4 streets"),
            { type: "steer", at: 68, text: "Leave out the stairs by the bridge." },
          ],
        },
      ),
      turn(
        id,
        3,
        sampleOutputs.message!.slice(0, 1200),
        "All 400 names now read well aloud. I spelled out every abbreviation.",
        { cut: [{ type: "message" }] },
      ),
      turn(
        id,
        4,
        "Put the quiet walk first on the card.",
        "It is first now, with its length beside it. The other two follow in the order of their walking time.",
      ),
    ],
  };
}

function forkThread(): Sample {
  const turns = history();
  return {
    thread: thread("fork", "Fork · Next departure on the route card", {
      updated: ago({ minutes: 1 }),
      history: {
        turns: turns.length,
        closing: false,
        fork_of: { thread: "thread", turn: String(turns.length) },
      },
    }),
    turns: turns.map((row) => ({ ...row, thread: "fork" })),
  };
}

function closingThread(): Sample {
  return {
    thread: thread("closing", "Preview the printed guide", {
      project: "notes",
      updated: ago({ minutes: 30 }),
      history: { turns: 1, closing: true, fork_of: null },
    }),
    turns: [
      turn(
        "closing",
        1,
        "Show me the guide as it will be printed.",
        "It is open in a window on your desktop, two pages side by side.",
      ),
    ],
  };
}

export const actionThreads = {
  "thread-actions": actionThread,
  fork: forkThread,
  closing: closingThread,
};

type Desk = {
  readonly data: () => { readonly threads: Thread[]; readonly turns: Turn[] };
  readonly publish: (event: Event) => void;
};
type Action = Extract<Request, { type: "delete" | "finish" | "fork" | "regenerate_title" }>;

/** What the sample desktop does with whole threads. */
export class SampleActions {
  private forks = new Map<string, string>();
  private lostFork = false;

  constructor(private readonly desk: Desk) {}

  /** A thread as the host sends it, which counts its turns. */
  record(item: Thread): Thread {
    const turns = this.desk.data().turns.filter((row) => row.thread === item.id).length;
    return { ...item, history: { closing: false, fork_of: null, ...item.history, turns } };
  }

  /** A message, or taking it out of the archive, ends the wait for its windows and starts it anew. */
  keep(item: Thread) {
    if (item.history) item.history = { ...item.history, closing: false };
    if (item.details) item.details = { ...item.details, finished: false };
  }

  /** A title can be written for longer than its thread lasts. */
  private show(item: Thread, change: Partial<Thread>) {
    if (!this.desk.data().threads.includes(item)) return;
    Object.assign(item, change);
    this.desk.publish({ type: "threads", threads: [item], removed: [] });
  }

  async reply(item: Thread, request: Action): Promise<Reply> {
    switch (request.type) {
      case "delete":
        return this.delete(item);
      case "finish": {
        const { history } = this.record(item);
        if (!item.details || item.working || history?.turns !== request.turns)
          return refused("This thread changed. Check it again in Threads.");
        this.show(item, { details: { ...item.details, finished: request.finished } });
        return ok;
      }
      case "regenerate_title": {
        const titling = (on: boolean) => item.details && { ...item.details, titling: on };
        this.show(item, { details: titling(true) });
        // The sample fork gets the same words again.
        const title = item.id === "fork" ? item.title : newTitle;
        setTimeout(() => this.show(item, { title, details: titling(false) }), titleDelay);
        return ok;
      }
      case "fork":
        return this.fork(item, request);
    }
  }

  private async delete(item: Thread): Promise<Reply> {
    const { threads } = this.desk.data();
    if (item.history?.closing) return refused("Waiting on desktop");
    await new Promise((resolve) => setTimeout(resolve, deleteDelay));
    if (item.id === "fork")
      return refused("Make the attached children independent or delete them first.");
    threads.splice(threads.indexOf(item), 1);
    this.desk.publish({ type: "threads", threads: [], removed: [item.id] });
    return { type: "deleted", thread: item.id, warning: null };
  }

  private fork(source: Thread, request: Extract<Request, { type: "fork" }>): Reply {
    const { threads, turns } = this.desk.data();
    const { key, turn: at, part, before } = request;
    const known = this.forks.get(key);
    if (known) return { type: "forked", thread: known, left_copy: false };
    if (source.archived) return refused("Choose an available, independent thread.");
    if (before && at === "1" && part.type === "message")
      return refused("Choose a saved message after the first turn.");
    const id = `forked-${this.forks.size + 1}`;
    this.forks.set(key, id);
    const own = turns.filter((row) => row.thread === source.id);
    for (const row of own.filter(({ turn: n }) => BigInt(n) <= BigInt(at))) {
      const details = row.details && { ...row.details, retry: null };
      if (row.turn !== at || part.type === "reply") turns.push({ ...row, thread: id, details });
      else if (!before || part.type === "steer") {
        // A follow-up keeps what the Agent had said and done before it.
        const steers = row.rows.filter(({ type }) => type === "steer");
        const steer = part.type === "steer" ? steers[part.index] : undefined;
        const parts = interleave(row);
        const upTo = steer ? parts.slice(0, parts.indexOf(steer)) : [];
        const rows = upTo.filter((each) => typeof each !== "string");
        turns.push({
          ...row,
          ...{ thread: id, state: "done", error: null },
          answer: upTo.filter((each) => typeof each === "string").join(""),
          rows: steer && !before ? [...rows, steer] : rows,
          details: details && { ...details, ended: null, failure: null },
        });
      }
    }
    const { title, project, instance, model, effort, mode } = source;
    const item = thread(id, `Fork · ${title}`, {
      ...{ project, instance, model, effort, mode },
      history: { turns: 0, closing: false, fork_of: { thread: source.id, turn: at } },
    });
    threads.push(item);
    this.desk.publish({ type: "threads", threads: [item], removed: [] });
    if (source.id === "thread-actions" && !this.lostFork) {
      this.lostFork = true;
      throw new Error("This sample loses its first reply.");
    }
    return { type: "forked", thread: id, left_copy: false };
  }
}
