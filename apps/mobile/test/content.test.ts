import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { Cache, Client, type MachineClient } from "@crowbar/client-runtime";
import type {
  Reply,
  Request,
  Row,
  State,
  Task,
  TextSource,
  Thread,
  Turn,
  Wait,
} from "@crowbar/contracts";
import {
  agentImages,
  decodeOptionId,
  encodeOptionId,
  NULL_MENU_ID,
  relativeActivity,
  replyControls,
  readOutput,
  grouped,
  historyPager,
  type HistoryPage,
  interleave,
  partKey,
  passageAt,
  subagentItems,
  firstShown,
  openedFrom,
  countFailures,
  currentStep,
  sourceKey,
  telling,
  openingLine,
  textWindow,
  turnParts,
  turnText,
  newThreadMode,
  seenForOpenThread,
  threadStatuses,
} from "../src/features/content";
import {
  attachedIn,
  delegatesAtWork,
  listedThreads,
  rowOf,
  taskStanding,
  waitsFor,
} from "../src/features/delegates";
import {
  groupQuestion,
  groupStop,
  groupStopLabel,
  type GroupStop,
} from "../src/features/groupStop";
import { bubbleStart, fitsBubble } from "../src/components/ui/bubbleStart";
import { LINE_BREAK } from "../src/components/ui/composerForm";
import { knownReply, latestReply } from "../src/features/latestReply";
import { groupMatches } from "../src/features/messageGroups";
import { messageParts, ownWords } from "../src/features/messageParts";
import { transcriptRows, type Read } from "../src/features/turnGaps";
import { offeredSuggestion } from "../src/features/suggestion";
import { composeMessage, sampleFiles } from "../src/preview/attachments";
import { threadDetails, turnDetails } from "../src/preview/details";
import { turn as sampleTurn } from "../src/preview/fixtures";

function thread(id: string, project: string | null, updated: string): Thread {
  return {
    id,
    project,
    updated,
    order: null,
    title: id,
    pending: [],
    desktop_waiting: [],
    unread: false,
    working: false,
    archived: false,
    instance: null,
    model: null,
    mode: null,
    effort: null,
  };
}

test("nullable menu option IDs round-trip without colliding with sentinel values", () => {
  assert.equal(decodeOptionId(NULL_MENU_ID), null);
  for (const raw of ["__none__", "__default__", "none", "id:nested", "app"]) {
    assert.notEqual(encodeOptionId(raw), NULL_MENU_ID);
    assert.equal(decodeOptionId(encodeOptionId(raw)), raw);
  }
});

test("relativeActivity formats Unix seconds/ms concisely and ignores small sort keys", () => {
  const nowMs = 1_800_003_600_000;
  assert.equal(relativeActivity("0", nowMs), "");
  assert.equal(relativeActivity("100", nowMs), "");
  assert.equal(relativeActivity("1800003570", nowMs), "now");
  assert.equal(relativeActivity("1800003300", nowMs), "5m");
  assert.equal(relativeActivity("1800000000", nowMs), "1h");
  assert.equal(relativeActivity("1799744400", nowMs), "3d");
  assert.equal(relativeActivity(String(nowMs - 120_000), nowMs), "2m");
});

test("thread lists partition by archive and project and keep both waiting states distinct", () => {
  const waiting: Thread = {
    ...thread("a", "p", "9223372036854775807"),
    pending: [{ type: "secret", reason: "Private answer", id: "x", fields: [] }],
    unread: true,
    desktop_waiting: ["root_ask", "window_share"],
  };
  const snapshot = {
    projects: [{ id: "p", name: "Library" }],
    turns: [],
    threads: [
      thread("b", "p", "9223372036854775806"),
      waiting,
      thread("c", null, "9"),
      { ...thread("d", "p", "10"), archived: true },
      thread("e", "other", "1000"),
    ],
  };
  const groups = (archived: boolean) =>
    grouped(snapshot, archived).map((group) => [group.title, group.data.map((t) => t.id)]);
  assert.deepEqual(groups(false), [
    ["Library", ["a", "b"]],
    ["Other threads", ["e", "c"]],
  ]);
  assert.deepEqual(groups(true), [["Library", ["d"]]]);
  assert.equal(snapshot.threads[0].id, "b");
});

test("every listed thread appears once, under pinned projects first and then in the host's order", () => {
  let seed = 48;
  const pick = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
  for (let run = 0; run < 300; run++) {
    const projects = Array.from({ length: pick(6) }, (_, i) => ({
      id: `p${i}`,
      name: `Project ${i}`,
      details: { icon: "folder", pinned: pick(3) === 0, archived: pick(4) === 0 },
    }));
    const threads = Array.from({ length: pick(12) }, (_, i) => ({
      ...thread(`t${i}`, [null, "gone", `p${pick(6)}`][pick(3)]!, String(pick(50))),
      archived: pick(3) === 0,
    }));
    const shown = [false, true].map((archived) => grouped({ projects, threads }, archived));
    const ids = shown.flat().flatMap(({ data }) => data.map(({ id }) => id));
    assert.deepEqual(ids.sort(), threads.map(({ id }) => id).sort());
    const current = shown[0]!.flatMap(({ project }) => (project ? [project] : []));
    const open = projects.filter(({ details }) => !details.archived);
    assert.deepEqual(
      current.map(({ id }) => id),
      [true, false].flatMap((pinned) =>
        open.filter(({ details }) => details.pinned === pinned).map(({ id }) => id),
      ),
    );
    for (const { id } of open)
      assert.ok(
        grouped({ projects, threads }, false, "", id).every((group) => group.project?.id === id),
      );
  }
});

test("search matches every word across title, project and model within the chosen archive filter", () => {
  const snapshot = {
    projects: [{ id: "p", name: "Café maps" }],
    turns: [],
    threads: [
      { ...thread("Route card", "p", "4"), model: "GPT-6.3" },
      thread("Route notes", null, "3"),
      { ...thread("Old route", "p", "2"), archived: true },
    ],
  };
  const found = (query: string, archived = false) =>
    grouped(snapshot, archived, query).flatMap((group) => group.data.map((t) => t.id));
  assert.deepEqual(found("  "), ["Route card", "Route notes"]);
  assert.deepEqual(found("ROUTE"), ["Route card", "Route notes"]);
  assert.deepEqual(found("cafe route"), ["Route card"]);
  assert.deepEqual(found("gpt card"), ["Route card"]);
  assert.deepEqual(found("route", true), ["Old route"]);
  assert.deepEqual(found("route missing"), []);
});

test("a thread shows its most pressing status, and a working one is not shown as failed", () => {
  const idle = thread("a", null, "1");
  const everything: Thread = {
    ...idle,
    pending: [{ type: "secret", reason: "Private answer", id: "x", fields: [] }],
    desktop_waiting: ["root_ask"],
    unread: true,
  };
  const order = ["Needs you", "Waiting on desktop", "Failed", "Unread"];
  assert.deepEqual(threadStatuses(everything, true), order);
  assert.deepEqual(threadStatuses({ ...everything, working: true }, true), [
    "Needs you",
    "Waiting on desktop",
    "Working",
    "Unread",
  ]);
  assert.deepEqual(threadStatuses(idle, false), []);
  const finished = { ...idle, unread: true, details: threadDetails({ finished: true }) };
  assert.deepEqual(threadStatuses(finished, true), ["Finished", "Unread"]);
  assert.deepEqual(threadStatuses({ ...finished, working: true }, true), ["Working", "Unread"]);
});

test("a suggestion shows only after the turn it follows, while nothing else could use the composer", () => {
  const offer = {
    thread: {
      ...thread("a", null, "1"),
      details: threadDetails({ suggestion: { turn: "4", text: "Run the tests" } }),
    },
    latest: { turn: "4", state: "done" as State },
    ready: true,
    drafted: false,
  };
  assert.equal(offeredSuggestion(offer), "Run the tests");
  const secret = { type: "secret", reason: "Private answer", id: "x", fields: [] } as const;
  const hidden: Partial<typeof offer>[] = [
    { ready: false },
    { drafted: true },
    { latest: undefined },
    { latest: { turn: "5", state: "done" } },
    { latest: { turn: "4", state: "stopped" } },
    { thread: { ...offer.thread, working: true } },
    { thread: { ...offer.thread, archived: true } },
    { thread: { ...offer.thread, pending: [{ ...secret, fields: [] }] } },
    { thread: { ...offer.thread, desktop_waiting: ["root_ask"] } },
    { thread: { ...offer.thread, details: undefined } as never },
  ];
  for (const change of hidden)
    assert.equal(offeredSuggestion({ ...offer, ...change }), undefined, JSON.stringify(change));
});

test("work whose permission was refused is not counted as failed", () => {
  const failed = { state: "failed" } as const;
  assert.equal(
    countFailures([
      failed,
      { ...failed, outcome: "allowed" },
      { ...failed, outcome: "declined" },
      { ...failed, outcome: "withdrawn" },
    ]),
    2,
  );
});

test("a completed turn offers a reply even while the harness stays open", () => {
  const reply = { field: "Reply", action: "Send", stopTurn: undefined };
  assert.deepEqual(replyControls(), reply);
  const turn = "18446744073709551615";
  for (const state of ["done", "stopped", "failed", "interrupted"] as const) {
    assert.deepEqual(replyControls({ turn, state }), reply);
  }
  assert.deepEqual(replyControls({ turn, state: "running" }), {
    field: "Steer this turn",
    action: "Steer",
    stopTurn: turn,
  });
});

test("fold placement counts UTF-8 bytes and preserves all text and row order at every character boundary", () => {
  const points = [..."café ⚙️ 🐦‍⬛ e\u0301\nFinal"];
  const answer = points.join("");
  for (let i = 0; i <= points.length; i++) {
    for (let j = i; j <= points.length; j++) {
      const rows: Row[] = [i, j].map((end, n) => ({
        type: "steer",
        at: Buffer.byteLength(points.slice(0, end).join("")),
        text: String(n),
      }));
      assert.deepEqual(
        interleave({ answer, rows }),
        [
          points.slice(0, i).join(""),
          rows[0],
          points.slice(i, j).join(""),
          rows[1],
          points.slice(j).join(""),
        ].filter(Boolean),
      );
    }
  }
});

test("an ambiguous Seen result never retries on reconnect, resync or foreground", () => {
  const submit = seenForOpenThread();
  assert.equal(submit(true, false), false);
  assert.equal(submit(true, true), true);
  for (const unread of [true, undefined, true]) {
    assert.equal(submit(unread, false), false);
    assert.equal(submit(unread, true), false);
  }
  const reopened = seenForOpenThread();
  assert.equal(reopened(true, true), true);
  assert.equal(reopened(false, true), false);
  assert.equal(reopened(true, true), true);
});

test("the next output read appends a page or refreshes a completed command from byte zero", async () => {
  const requests: number[] = [];
  const page = async (offset: number) => {
    requests.push(offset);
    return requests.length === 1
      ? { text: "Å", next_offset: 2 }
      : requests.length === 2
        ? { text: "B", next_offset: null }
        : { text: "ÅBC", next_offset: null };
  };
  const first = await readOutput({ text: "", next_offset: 0 }, page);
  const second = await readOutput(first, page);
  assert.equal(second.text, "ÅB");
  assert.equal((await readOutput(second, page)).text, "ÅBC");
  assert.deepEqual(requests, [0, 2, 0]);
  for (const next_offset of [2, 3])
    await assert.rejects(readOutput(first, async () => ({ text: "", next_offset })));
});

const work = (id: string) => ({ id, title: id, preview: "", state: "running" as const });
const running = (id: string, at = 0): Row => ({ type: "work", at, work: work(id) });

test("open rows keep their identity as text and other work arrive around them", () => {
  const thought: Row = { type: "thought", id: "same", preview: "", at: 0 };
  const agent: Row = { ...thought, type: "subagent", title: "Helper", state: "running", items: [] };
  const names = (rows: Row[], answer: string) =>
    turnParts({ answer, rows }).flatMap((part, i) =>
      typeof part === "object" && part.type === "activity"
        ? [
            partKey(part, i),
            ...part.items.flatMap((item) => [
              item.key,
              ...(item.type === "steps" ? item.steps.map((step) => step.key) : []),
            ]),
          ]
        : [partKey(part, i)],
    );
  const early = names([thought, running("same")], "");
  const later = names([thought, running("same"), running("next"), agent, running("last", 1)], "AB");
  assert.deepEqual(
    early.filter((name) => !later.includes(name)),
    [],
  );
  assert.equal(new Set(later).size, later.length);
});

test("consecutive work gathers into one burst that prose, a steer, a subagent or a compaction ends", () => {
  const agent: Row = { type: "subagent", at: 1, id: "s", title: "s", state: "done", items: [] };
  const steer: Row = { type: "steer", at: 1, text: "go" };
  const rest = { type: "compaction", at: 1, state: "done", started: null, ended: null } as const;
  const compaction: Row = { ...rest, id: "z" };
  const before = [running("a"), running("b"), running("c", 1), agent, running("d", 1)];
  const rows = [...before, compaction, running("f", 1), steer];
  const shape = turnParts({ answer: "xy", rows: [...rows, running("e", 1)] }).map((part) =>
    typeof part === "string"
      ? part
      : part.type === "steer"
        ? part.text
        : part.items.map((item) =>
            item.type === "steps" ? item.steps.map((step) => step.title).join("") : item.row.id,
          ),
  );
  assert.deepEqual(shape, [["ab"], "x", ["c", "s", "d", "z", "f"], "go", ["e"], "y"]);
});

test("a turn text is whole unless the host names it as cut, for every kind of source", () => {
  const work = { id: "w", title: "Tests", preview: "part", state: "failed" as const };
  const items = [
    { type: "message" as const, role: "a", text: "first" },
    { type: "work" as const, work: { ...work, preview: "child" } },
    { type: "message" as const, role: "a", text: "second" },
  ];
  const turn = sampleTurn("t", 1, "ask", "reply", {
    rows: [
      { type: "work", at: 0, work },
      { type: "thought", at: 0, id: "w", preview: "why" },
      { type: "subagent", at: 0, id: "s", title: "s", state: "done", items },
    ],
    cut: [
      { type: "subagent_message", subagent: "s", index: 1 },
      { type: "work", id: "w" },
    ],
  });
  const read = (source: TextSource) => {
    const { text, cut } = turnText(turn, source) ?? {};
    return [text, cut];
  };
  assert.deepEqual(read({ type: "message" }), ["ask", false]);
  assert.deepEqual(read({ type: "answer" }), ["reply", false]);
  assert.deepEqual(read({ type: "work", id: "w" }), ["part", true]);
  assert.deepEqual(read({ type: "thought", id: "w" }), ["why", false]);
  assert.deepEqual(read({ type: "subagent_message", subagent: "s", index: 1 }), ["second", true]);
  assert.deepEqual(read({ type: "subagent_work", subagent: "s", id: "w" }), ["child", false]);
  assert.equal(turnText(turn, { type: "work", id: "gone" }), undefined);
});

test("only text the Agent can still add to counts as running, whatever else the turn does", () => {
  const items = ["first", "second"].map((text) => ({ type: "message" as const, role: "a", text }));
  const rows: Row[] = [
    { type: "work", at: 0, work: { id: "w", title: "w", preview: "", state: "done" } },
    { type: "subagent", at: 0, id: "s", title: "s", state: "running", items },
    { type: "thought", at: 0, id: "t", preview: "why" },
  ];
  const states = (answer: string, more: Row[] = [], state: State = "running") => {
    const turn = sampleTurn("t", 1, "ask", answer, { state, rows: [...rows, ...more] });
    const sources: TextSource[] = [
      { type: "message" },
      { type: "answer" },
      { type: "work", id: "w" },
      { type: "thought", id: "t" },
      { type: "subagent_message", subagent: "s", index: 0 },
      { type: "subagent_message", subagent: "s", index: 1 },
    ];
    return sources.map((source) => turnText(turn, source)?.state);
  };
  assert.deepEqual(states(""), [null, "running", "done", "running", null, "running"]);
  const passed = [null, "running", "done", null, null, "running"];
  assert.deepEqual(states("", [running("next")]), passed);
  assert.deepEqual(states("so"), passed);
  assert.deepEqual(states("so", [], "done"), [null, null, "done", null, null, "running"]);
});

test("a burst is on its running step, or on a thought that nothing follows yet", () => {
  const thought: Row = { type: "thought", at: 0, id: "t", preview: "" };
  const failed: Row = { type: "work", at: 0, work: { ...work("f"), state: "failed" } };
  const current = (rows: Row[], live = true) => {
    const [part] = turnParts({ answer: "", rows });
    const item = typeof part === "object" && part.type === "activity" ? part.items[0] : undefined;
    return item?.type === "steps" ? currentStep(item.steps, live)?.key : undefined;
  };
  assert.equal(current([thought, failed]), undefined);
  assert.equal(current([failed, thought]), sourceKey({ type: "thought", id: "t" }));
  assert.equal(current([failed, thought], false), undefined);
  assert.equal(current([running("w"), failed]), sourceKey({ type: "work", id: "w" }));
});

test("a closed row's line never ends or starts inside a character", () => {
  const emoji = "\u{1f600}";
  for (const text of [emoji.repeat(1500), "x" + emoji.repeat(1500)])
    for (const fromEnd of [true, false])
      assert.doesNotMatch(telling(text, fromEnd) ?? "", /\p{Surrogate}/u);
  const cut = openingLine("#" + " ".repeat(300) + "x".repeat(98) + emoji);
  assert.equal(cut, "x".repeat(98));
});

test("a thought is named by its first words as they read, and names in code keep their marks", () => {
  const lines = {
    "**Finding the slow part**\n\nThe importer reads twice.": "Finding the slow part",
    "\n### Splitting the *regions*": "Splitting the regions",
    "- [ ] Read [the notes](https://example.org) and `stop_times.txt`":
      "Read the notes and stop_times.txt",
    "```ts\nconst a = 2 * 3 * 4;\n```": "const a = 2 * 3 * 4;",
    "**Still being writ": "Still being writ",
    "**/*.ts matches all": "**/*.ts matches all",
    "Look at `__init__.py` first": "Look at __init__.py first",
    "Pass `*args, **kwargs` on": "Pass *args, **kwargs on",
    "**Checking `a_b_c` and *this***": "Checking a_b_c and this",
    "2 ** 3 is eight": "2 ** 3 is eight",
    "---\n> 2. _Then_ snake_case_name": "Then snake_case_name",
    'See [the docs](https://example.org "use `alpha`") then run `beta`':
      "See the docs then run beta",
    "[**x** [y]](https://example.org/a_(b)) tail": "x [y] tail",
    "Search src/**/*.ts and 2*3*4": "Search src/**/*.ts and 2*3*4",
    "Keep \\*both\\* stars": "Keep *both* stars",
  };
  for (const [text, line] of Object.entries(lines)) assert.equal(openingLine(text), line);
  for (const text of ["", " \n\n", "***", "```\n"]) assert.equal(openingLine(text), undefined);
});

test("inline output keeps every character, and earlier pieces hold still as more arrives", () => {
  const lines = Array.from({ length: 900 }, (_, i) => `${i} ${"x".repeat(i % 60)}`).join("\n");
  const emoji = "\u{1f600}";
  const long = [
    "y".repeat(9001),
    emoji.repeat(9000),
    "x" + emoji.repeat(9000),
    "word ".repeat(3000),
  ];
  for (const text of ["", "one line", lines, ...long, `${"z".repeat(5000)}\n\nend\n`]) {
    const all = textWindow(text, Infinity, false).pieces;
    assert.equal(all.join("").replaceAll("\n", ""), text.replaceAll("\n", ""));
    const early = textWindow(text, 8000, false);
    assert.equal(early.hidden, text.length > 8000);
    const settled = early.pieces.slice(0, -1);
    assert.deepEqual(all.slice(0, settled.length), settled);
    const { shown: end, pieces } = textWindow(text, 8000, true);
    assert.ok(text.endsWith(end) && end.length <= 8000 + 1);
    for (const piece of [...all, ...early.pieces, ...pieces])
      assert.ok(!/\p{Surrogate}|\bwor?$/u.test(piece));
  }
});

test("an opened group opens at its newest items, then keeps every one it has shown", () => {
  const items = (count: number) => Array.from({ length: count }, (_, i) => ({ key: "k" + i }));
  for (const count of [0, 3, 8, 9, 26]) {
    const opened = openedFrom(items(count));
    const from = Math.max(0, count - 8);
    for (const more of [0, 1, 40]) assert.equal(firstShown(items(count + more), opened), from);
  }
  assert.equal(firstShown(items(20), "gone after a resync"), 12);
});

test("subagent work uses its id while message positions count messages only", () => {
  const message = { type: "message" as const, role: "answer", text: "hi" };
  const work = {
    type: "work" as const,
    work: { id: "a", title: "Tests", preview: "", state: "done" as const },
  };
  const before = subagentItems([message, work, message]);
  const after = subagentItems([
    { ...work, work: { ...work.work, id: "b" } },
    message,
    work,
    message,
  ]);
  assert.deepEqual(after.slice(1), before);
  assert.equal(after[3].index, 1);
  assert.notEqual(after[0].key, after[2].key);
});
test("new threads prefer ask-first and never default to an elevated mode", () => {
  const modes = ["full", "ask", "ask-first"].map((id) => ({ id, label: id }));
  assert.equal(newThreadMode(modes, null), "ask-first");
  for (const { id } of modes) assert.equal(newThreadMode(modes, id), id);
  assert.equal(newThreadMode(modes.slice(0, 2), null), "ask");
  assert.equal(newThreadMode(modes.slice(0, 1), "missing"), undefined);
});

test("retry after a new snapshot starts with the latest turns, while failed older pages keep their own boundary", async () => {
  const requests: (string | undefined)[] = [];
  const pages: HistoryPage[] = [];
  const pager = historyPager(
    async (before) => {
      requests.push(before);
      if (requests.length === 2 || requests.length === 4) throw new Error();
      return before ? "135" : "137";
    },
    (page) => pages.push(page),
  );
  await pager.load();
  assert.equal(pages.at(-1)?.before, "137");
  await pager.load();
  assert.equal(pages.at(-1)?.status, "failed");
  await pager.load(pages.at(-1)?.before);
  await pager.load(pages.at(-1)?.before);
  assert.equal(pages.at(-1)?.status, "failed");
  await pager.load(pages.at(-1)?.before);
  assert.deepEqual(requests, [undefined, undefined, undefined, "137", "137"]);
  assert.equal(pages.at(-1)?.before, "135");
});

test("late history successes and failures cannot replace a newer page or update an unmounted thread", async () => {
  for (const unmount of [false, true]) {
    for (const failed of [false, true]) {
      let finish!: () => void;
      const pending = new Promise<string>((resolve, reject) => {
        finish = () => (failed ? reject(new Error()) : resolve("135"));
      });
      const pages: HistoryPage[] = [];
      const pager = historyPager(
        async (before) => (before ? pending : "137"),
        (page) => pages.push(page),
      );
      const earlier = pager.load("137");
      if (unmount) pager.cancel();
      else await pager.load();
      const shown = [...pages];
      finish();
      await earlier;
      assert.deepEqual(pages, shown);
    }
  }
});

test("a foreground probe preserves the earlier page boundary until the stream is replaced", async () => {
  const requests: (string | undefined)[] = [];
  const pages: HistoryPage[] = [];
  const pager = historyPager(
    async (before) => {
      requests.push(before);
      return before ? "7" : "11";
    },
    (page) => pages.push(page),
  );
  await pager.resume(1);
  await pager.load("11");
  pager.cancel();
  await pager.resume(1);
  assert.equal(pages.at(-1)?.before, "7");
  await pager.resume(2);
  assert.equal(pages.at(-1)?.before, "11");
  assert.deepEqual(requests, [undefined, "11", undefined]);
});

/**
 * A client that has turns 81 to 100 of a thread saved, after a new snapshot from a desktop that is at
 * turn 200. The snapshot has the newest turn of the thread, or none of an idle one.
 */
async function savedTurns(t: TestContext, { idle, atOnce }: { idle: boolean; atOnce: number }) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => void db.prepare(sql).run(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  const registration = {
    id: "a".repeat(32),
    name: "Desk",
    origin: "https://desk.example.org",
    scopes: ["lever:read" as const],
    features: ["history" as const],
  };
  cache.register(registration);
  const at = (epoch: string) => ({ epoch: epoch.repeat(32), sequence: "0" });
  // The desktop itself lacks turn 88.
  const turns = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => sampleTurn("t", from + i, "", "")).filter(
      ({ turn }) => turn !== "88",
    );
  const socket = { send() {}, close() {} } as unknown as WebSocket;
  const asked: (string | null)[] = [];
  const connection = {
    pair: async () => registration,
    forget: async () => {},
    renew: async () => registration,
    socket: async () => socket,
    request: async (_: unknown, request: Request): Promise<Reply> => {
      assert.ok(request.type === "turns");
      asked.push(request.before);
      const end = request.before === null ? 200 : Number(request.before) - 1;
      const from = Math.max(1, end - atOnce + 1);
      return { type: "turns", cursor: at("c"), turns: turns(from, end), more: from > 1 };
    },
  };
  const machine = new Client(cache, connection, sampleFiles()).machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });
  machine.start();
  await flush();
  socket.onopen?.({} as Event);
  for (const [epoch, sent] of [
    ["b", turns(81, 100)],
    ["c", idle ? [] : turns(200, 200)],
  ] as const) {
    const snapshot = { projects: [], threads: [thread("t", null, "1")], turns: sent };
    const data = JSON.stringify({ type: "resync", cursor: at(epoch), snapshot });
    socket.onmessage?.({ data } as MessageEvent);
  }
  return { machine, asked, ids: () => machine.threadTurns("t").ids };
}

test("the turns on screen outlive the newest page, whatever the snapshot has of the thread and however long its turns are", async (t) => {
  for (const idle of [false, true]) {
    for (const atOnce of [64, 5]) {
      const { machine, asked, ids } = await savedTurns(t, { idle, atOnce });
      const pages: HistoryPage[] = [];
      const pager = historyPager(
        (before) => machine.history("t", before),
        (page) => pages.push(page),
      );
      const onScreen = ["85", "89", "90"];
      await pager.resume(machine.getState().snapshotVersion, onScreen);
      for (const turn of onScreen)
        assert.ok(ids().includes(turn), `idle ${idle}, ${atOnce} at once: ${ids().join()}`);
      assert.deepEqual(asked, atOnce === 64 ? ["91", null] : ["91", "86", null]);
      const { gaps } = transcriptRows(ids(), pages.at(-1)!.reads);
      assert.deepEqual([...gaps.keys()], ["gap:90"], "88 is known to be missing on the desktop");
    }
  }
});

test("the newest page waits for the turns on screen, also after a failure or a lost connection", async () => {
  const requests: (string | undefined)[] = [];
  const pages: HistoryPage[] = [];
  let failing = true;
  const pager = historyPager(
    async (before) => {
      requests.push(before);
      if (failing) throw new Error();
      return "90";
    },
    (page) => pages.push(page),
  );
  await pager.resume(1, ["12"]);
  assert.equal(pages.at(-1)!.status, "failed");
  failing = false;
  await pager.load("9", ["12"]);
  assert.deepEqual(requests.splice(1), ["9", "13", undefined], "a gap's page is not the newest");
  const lost = pager.load(undefined, ["12"]);
  pager.cancel();
  await lost;
  await pager.resume(1, ["12"]);
  assert.deepEqual(requests, ["13", "13", "13", undefined]);
  assert.equal(pages.at(-1)!.status, "ready");
});

test("missing turns always show, each is offered until it was asked for, and never after", () => {
  const PAGE = 3;
  let state = 46;
  const pick = (count: number) => (state = (state * 48271) % 2147483647) % count;
  for (let run = 0; run < 300; run++) {
    // The host itself can lack a turn, such as one still being imported.
    const host = Array.from({ length: 24 }, (_, i) => i + 1).filter(() => pick(8) > 0);
    const known = new Set(host.filter(() => pick(4) === 0));
    const reads: Read[] = [];
    for (let step = 0; ; step++) {
      assert.ok(step < 60, "every request brings something");
      const ids = [...known].sort((a, b) => a - b).map(String);
      const { rows, gaps, older } = transcriptRows(ids, reads);
      assert.deepEqual(
        rows.filter((row) => !gaps.has(row)),
        ids,
      );
      for (const [i, id] of ids.entries()) {
        const before = ids[i - 1];
        const lacking = host.some((turn) => before && turn > Number(before) && turn < Number(id));
        if (lacking) assert.ok(gaps.has("gap:" + before), "nothing is joined silently");
      }
      const offers = [...gaps.values()].map(({ upper }) => upper);
      if (older) offers.push(older);
      if (offers.length === 0) {
        if (ids.length)
          assert.deepEqual(ids, host.filter((turn) => turn <= Number(ids.at(-1))).map(String));
        break;
      }
      const before = offers[pick(offers.length)]!;
      const page = host.filter((turn) => turn < Number(before)).slice(-PAGE);
      const more = host.some((turn) => turn < (page[0] ?? 0));
      page.forEach((turn) => known.add(turn));
      reads.push({ from: more ? String(page[0]) : "0", to: before });
    }
  }
});

test("an offset in bytes finds the passage of the answer that holds it", () => {
  const passages = ["Der Lift é", "海の駅 🚢", "e\u0301nd"];
  const answer = passages.join("");
  const size = (text: string) => Buffer.byteLength(text);
  const rows = [
    { type: "steer", at: size(passages[0]!), text: "And the bus?" },
    { type: "thought", at: size(passages[0]! + passages[1]!), id: "a", preview: "" },
  ] as Row[];
  const turn = sampleTurn("t", 1, "", answer, { rows });
  const keys = turnParts(turn).flatMap((part, i) =>
    typeof part === "string" ? [partKey(part, i)] : [],
  );
  let offset = 0;
  for (const [i, passage] of passages.entries()) {
    for (const character of passage) {
      assert.equal(passageAt(turn, offset), keys[i]);
      offset += size(character);
    }
  }
  assert.equal(passageAt(turn, offset), undefined);
});

test("another page of matches never changes the groups above it, and archived or removed threads have none", () => {
  const match = (id: string, turn: string) =>
    ({
      thread: id,
      project: null,
      turn,
      part: { type: "message" },
      offset: 0,
      excerpt: "",
    }) as const;
  const index = {
    projects: [{ id: "app", name: "Wayfinder" }],
    threads: [
      thread("a", "app", "1"),
      thread("b", null, "1"),
      { ...thread("old", "app", "1"), archived: true },
    ],
  };
  const pages = [[match("a", "9"), match("b", "4"), match("a", "8"), match("old", "2")]];
  const first = groupMatches(pages, index);
  assert.deepEqual(
    first.map(({ title, matches }) => [title, matches.map(({ turn }) => turn)]),
    [
      ["a · Wayfinder", ["9", "8"]],
      ["b", ["4"]],
    ],
  );
  assert.deepEqual(
    groupMatches(pages, index, "elsewhere"),
    [],
    "a thread that has left the searched project is not shown in it",
  );
  const more = groupMatches([...pages, [match("gone", "1"), match("a", "1")]], index);
  assert.deepEqual(more.slice(0, 2), first);
  assert.equal(new Set(more.map(({ key }) => key)).size, 3);
});

test("a quoted passage reads back line for line, and a message without one is unchanged", () => {
  const passages = [
    "One line",
    "Two\n\nparagraphs",
    "> A quote\n>\n> of a quote",
    "```ts\n> not a quote\n```\nafter",
    "    indented\n  \ntrailing  spaces  \nend",
  ];
  const own = ["", "Is this right?", "See:\n\n```sh\n> out.txt\n```\n\nand more", "a\n\n\nb"];
  for (const first of passages) {
    for (const second of passages) {
      for (const comment of own) {
        for (const text of own) {
          const quotes = [
            { text: first, comment },
            { text: second, comment: "" },
          ];
          const expected = [
            { quoted: true, text: first },
            ...(comment ? [{ quoted: false, text: comment }] : []),
            { quoted: true, text: second },
            ...(text ? [{ quoted: false, text }] : []),
          ];
          assert.deepEqual(messageParts(composeMessage(quotes, text)), expected);
        }
      }
    }
  }
  // Markdown ends the quote at a lone carriage return, so what follows is the person's own.
  assert.deepEqual(messageParts("> A passage\r\r# Heading"), [
    { quoted: true, text: "A passage" },
    { quoted: false, text: "# Heading" },
  ]);
  for (const text of [...own, "  \n a > b\n>no space\n\n", "~~~\n> inside\n~~~\n"])
    assert.deepEqual(messageParts(text), [{ quoted: false, text }]);
});

test("a message of nothing but short quotes makes few parts and loses no line", () => {
  const lines = "> a\nb\n".repeat(64 * 128).trimEnd();
  const parts = messageParts(lines);
  assert.ok(parts.length <= 50, String(parts.length));
  const [first, second] = parts;
  assert.deepEqual(
    [first, second],
    [
      { quoted: true, text: "a" },
      { quoted: false, text: "b" },
    ],
  );
  const shown = parts.flatMap(({ text }) => text.split("\n")).map((line) => line.replace("> ", ""));
  assert.equal(shown.join(""), "ab".repeat(64 * 128));
});

test("a message is named by the person's words, however many quotes come before them", () => {
  const quotes = Array.from({ length: 200 }, (_, i) => `> quote ${i}`).join("\n\n");
  assert.equal(ownWords(`${quotes}\n\nMy own words`), "My own words");
  // Blank lines between quotes are no parts, so an ordinary number of quotes stays whole.
  const few = messageParts(quotes.split("\n\n").slice(0, 40).join("\n\n"));
  assert.equal(few.filter(({ quoted }) => quoted).length, 40);
  // Nothing but quotes is named by them, without their marks.
  assert.ok(ownWords(quotes).startsWith("quote 0\n\nquote 1"));
});

test("a collapsed bubble mounts all of an ordinary message, and little of one that would stop the app", () => {
  const start = (text: string) => bubbleStart(messageParts(text), 10);
  const log = "2026-12-30 05:12:44 wayfinder import: row checked, 0 errors\n".repeat(1070);
  const ordinary = [log, "> quote\n\nWhy?\n\n".repeat(24), "One line", "word ".repeat(12_000)];
  for (const text of ordinary) {
    assert.deepEqual(start(text), messageParts(text));
    assert.ok(fitsBubble(messageParts(text)), "an ordinary message opens in place");
  }
  // Lines count far below 64 KB, across quotes too.
  for (const mark of ["", "> "]) {
    const lines = (count: number) =>
      messageParts(
        Array(count)
          .fill(mark + "10")
          .join("\n"),
      );
    assert.ok(fitsBubble(lines(2000)));
    assert.ok(!fitsBubble(lines(2001)));
  }

  // Each has 64 KB or more, in short lines, in many parts, or without a place to break.
  const other = "a\u2028b\u2029a\u0085b\f";
  const large = [
    other,
    "a\nb\n",
    "a\rb\r",
    "a\r\nb\r\n",
    "> a\nb\n",
    "> a\n",
    "word ",
    "x",
    "\u{1f63a}",
  ];
  for (const unit of large) {
    const text = unit.repeat(70_000 / unit.length);
    const parts = messageParts(text);
    assert.ok(!fitsBubble(parts), JSON.stringify(unit));
    const mounted = start(text);
    const lines = mounted.flatMap((part) => part.text.split(LINE_BREAK));
    const chars = lines.join("").length;
    assert.ok(lines.length <= 11 && chars <= 2000, JSON.stringify([unit, lines.length, chars]));
    assert.ok(lines.length === 11 || chars >= 1200, JSON.stringify([unit, lines.length, chars]));
    mounted.forEach((part, at) => {
      assert.equal(part.quoted, parts[at]!.quoted);
      assert.ok(parts[at]!.text.split(LINE_BREAK).join("\n").startsWith(part.text));
    });
  }
});

test("a cut never goes through a letter or an emoji", () => {
  for (const letter of [
    "\u{1f1e8}\u{1f1e6}",
    "\u{1f63a}",
    "e\u0301",
    "\u{1f44d}\u{1f3fd}",
    "\u{1f469}\u200d\u{1f680}",
  ]) {
    for (let before = 1990; before <= 2000; before++) {
      const text = "a".repeat(before) + letter.repeat(20_000);
      const [cut] = bubbleStart([{ quoted: false, text }], 10);
      const letters = cut!.text.slice(before);
      assert.equal(letters, letter.repeat(letters.length / letter.length), `${letter} ${before}`);
    }
  }
  for (const first of ["\u200d", "\u0301".repeat(200), "\u{1f3fb}", "\udc00"]) {
    const parts = [
      { quoted: true, text: "a".repeat(1999) },
      { quoted: false, text: first + "c".repeat(70_000) },
    ];
    const mounted = bubbleStart(parts, 10).reduce((sum, { text }) => sum + text.length, 0);
    assert.ok(mounted <= 2000, `little room left before ${JSON.stringify(first)}: ${mounted}`);
  }
});

test("an image that came with a message is not shown again as the Agent's", () => {
  const image = (id: string) =>
    ({ type: "image", image: id, name: null, width: 1, height: 1 }) as const;
  const turn = sampleTurn("t", 1, "", "", {
    images: ["sent", "steered", "queued", "made", "made"],
    rows: [{ type: "steer", at: 0, text: "", attachments: [image("steered")] }],
    queued: [{ id: "q", text: "", state: "queued", attachments: [image("queued")] }],
  });
  assert.deepEqual(agentImages({ ...turn, attachments: [image("sent")] }), ["made"]);
});

test("a fork goes through the newest whole reply, whatever part of the thread is at hand", async () => {
  // The host forks from no reply that a fork took over in part, which has no end of its own.
  const kinds: Partial<Turn>[] = [
    { details: turnDetails({ ended: 42 }) },
    { details: turnDetails({ ended: null }) },
    { state: "failed" },
  ];
  const count = 4;
  for (let mix = 0; mix < kinds.length ** count; mix++) {
    const turns = Array.from({ length: count }, (_, i) =>
      sampleTurn(
        "t",
        i + 1,
        "",
        "Reply",
        kinds[Math.floor(mix / kinds.length ** i) % kinds.length],
      ),
    );
    const newest = turns.filter(({ details }) => details?.ended).at(-1)?.turn;
    for (let held = 0; held < 2 ** count; held++) {
      const known = new Set(turns.filter((_, i) => held & (2 ** i)));
      const machine = {
        getState: () => ({ snapshot: { threads: [{ id: "t", history: { turns: count } }] } }),
        threadTurns: () => ({
          ids: turns.filter((turn) => known.has(turn)).map(({ turn }) => turn),
          byId: new Map(turns.filter((turn) => known.has(turn)).map((turn) => [turn.turn, turn])),
        }),
        async history(_: string, before = String(count + 1)) {
          const end = Number(before) - 1;
          for (const turn of turns.slice(Math.max(0, end - 2), end)) known.add(turn);
          return end > 2 ? String(end - 1) : undefined;
        },
      } as unknown as MachineClient;
      const at = `${turns.map(({ state, details }) => details?.ended ?? state)}, holding ${held}`;
      const shown = knownReply(machine, "t");
      assert.ok(shown === undefined || shown === newest, `${shown} is shown. ${at}`);
      const found = await latestReply(machine, "t");
      assert.equal("turn" in found ? found.turn : undefined, newest, at);
    }
  }
});

test("every current thread is a row or stands under one that is, whatever its parents are", () => {
  let state = 7;
  const pick = (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
  for (let round = 0; round < 500; round++) {
    const threads = Array.from({ length: 1 + pick(7) }, (_, i) => ({
      ...thread(`t${i}`, null, String(i)),
      archived: pick(4) === 0,
      // Also itself, a thread that is gone, and parents in a circle.
      ...(pick(3) > 0 && {
        delegation: {
          thread: `t${pick(8)}`,
          turn: "1",
          task: `d${i}`,
          independent: pick(4) === 0,
        },
      }),
    }));
    const at = () =>
      JSON.stringify(threads.map(({ id, archived, delegation }) => [id, archived, delegation]));
    const rows = listedThreads(threads, { archived: false, searching: false })
      .filter(({ archived }) => !archived)
      .map(({ id }) => id);
    for (const { id, archived, delegation } of threads) {
      if (archived) continue;
      assert.ok(rows.includes(rowOf(threads, id)), `${id} is nowhere. ${at()}`);
      if (!delegation || delegation.independent) assert.ok(rows.includes(id), at());
    }
    const searched = grouped({ threads, projects: [] }, false, "t").flatMap(({ data }) => data);
    assert.equal(searched.length, threads.filter(({ archived }) => !archived).length, at());
  }
});

const givenTask = (change: Partial<Task> = {}): Task => ({
  ...{ id: "d", group: "g", turn: "1", position: 0, purpose: null, state: "working" },
  ...{ start_status: null, instance: "h", model: "m", effort: null, paired: null },
  ...{ child: { thread: "t", turn: "1" }, waiting: true, independent: false, activity: null },
  ...{ excerpt: null, error: null, started: "1800000000", ended: null },
  ...change,
});
const under = (parent: string, independent = false) => ({
  delegation: { thread: parent, turn: "1", task: "d", independent },
});

test("a delegate that only the desktop can help is never said to wait for the person", () => {
  const prompt = { type: "permission", id: "p", title: "", detail: "", answers: [] };
  const asks = { pending: [prompt] } as unknown as Partial<Thread>;
  const parent = thread("parent", null, "3");
  const status = (own: Partial<Thread>, below: Partial<Thread> = {}) => {
    const child = { ...thread("t", null, "2"), ...under("parent"), ...own };
    const threads = [parent, child, { ...thread("u", null, "1"), ...under("t"), ...below }];
    return taskStanding(givenTask(), child, true, 0, waitsFor(threads, "t")).status;
  };
  assert.equal(status({ desktop_waiting: ["root_ask"] }), "Waiting on desktop");
  assert.equal(status({ desktop_waiting: ["window_share"], ...asks }), "Waiting for you");
  assert.equal(status({}, { desktop_waiting: ["root_ask"] }), "Waiting on desktop");
  assert.equal(status({ desktop_waiting: ["root_ask"] }, asks), "Waiting for you");
});

test("a thread's menu knows where its delegates are, and whether archiving stops one", () => {
  const parent = thread("parent", null, "3");
  const child = { ...thread("t", null, "2"), ...under("parent"), archived: false };
  const below = { ...thread("u", null, "1"), ...under("t"), working: true };
  assert.equal(attachedIn([parent, child, below], "parent"), "Current", "not those of its own");
  const both = [parent, child, { ...below, ...under("parent"), archived: true }];
  assert.equal(attachedIn(both, "parent"), "Current and Archived");
  assert.equal(attachedIn([parent, { ...child, ...under("parent", true) }], "parent"), undefined);
  assert.equal(delegatesAtWork([parent, child, below], "parent"), true);
  assert.equal(delegatesAtWork([parent, child, below], "u"), false);
});

test("stopping a group asks first when that ends more than the person was shown", () => {
  const jobs = (id: string, note = "Stop ends all jobs.\nWatch the build"): Wait => ({
    ...{ id: `session-${id}`, thread: id, on: "session", what: "Claude Code jobs", note },
    ...{ repeat: false, held: null, next: null, ends_session_jobs: true },
  });
  const threads = [
    { ...thread("t", null, "3"), ...under("parent") },
    { ...thread("below", null, "2"), ...under("t") },
    { ...thread("free", null, "1"), ...under("t", true) },
    { ...thread("over", null, "1"), ...under("parent") },
    { ...thread("below-over", null, "1"), ...under("over") },
  ];
  const done = givenTask({ id: "done", state: "done", child: { thread: "over", turn: "1" } });
  const own = [givenTask(), done];
  const shown = { tasks: ["d"], jobs: [] };
  const ask = (
    waits: Wait[] | undefined,
    tasks = own,
    agreed: Pick<GroupStop, "tasks" | "jobs"> = shown,
  ) => groupQuestion(groupStop({ threads, waits }, tasks), agreed);
  assert.equal(ask([]), undefined);
  assert.equal(ask([jobs("free"), jobs("elsewhere")]), undefined);
  assert.equal(ask([jobs("over")]), undefined, "a finished task's thread is left alone");
  const below = ask([
    jobs("t", "Stop ends all.\nSure"),
    jobs("below-over", "Stop ends all.\nUnsure"),
  ])!;
  assert.match(
    below,
    /also ends[^]*:\nSure\n\n[^]*may end too:\nUnsure$/,
    "the work below it can go",
  );
  assert.match(ask([jobs("t")])!, /Watch the build/);
  assert.match(ask([jobs("below")])!, /Watch the build/);
  assert.match(ask(undefined)!, /could not read/);
  assert.match(ask([], [...own, givenTask({ id: "new" })])!, /are now 2/);
  const agreed = groupStop({ threads, waits: [jobs("t")] }, own);
  assert.equal(ask([jobs("t")], own, agreed), undefined);
  assert.match(ask([jobs("t", "Stop ends all jobs.\nAnother")], own, agreed)!, /Another/);
  assert.match(ask([jobs("below")], own, agreed)!, /Watch/, "other jobs with the same words");
  assert.equal(ask([], own, agreed), undefined, "the jobs ended by themselves");
  assert.equal(ask(undefined, own, groupStop({ threads, waits: undefined }, own)), undefined);
});

test("the stop of a group names every machine that is only asked, once", () => {
  const paired = (id: string, machine: string, state = "Working") =>
    givenTask({ id, child: null, paired: { machine, state } });
  const both = groupStopLabel([
    paired("a", "Attic"),
    paired("b", "Workshop"),
    paired("c", "Attic"),
  ]);
  assert.match(both, /Attic and Workshop are asked/);
  assert.match(groupStopLabel([paired("a", "Attic"), givenTask()]), /Attic is asked/);
  assert.doesNotMatch(groupStopLabel([{ ...paired("a", "Attic"), state: "done" }]), /Attic/);
});
