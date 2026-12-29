import { strict as assert } from "node:assert";
import { test } from "node:test";
import { type Row, type Thread, type Turn } from "@crowbar/contracts";
import {
  decodeOptionId,
  encodeOptionId,
  NULL_MENU_ID,
  relativeActivity,
  replyControls,
  readOutput,
  choose,
  failedThreads,
  grouped,
  historyPager,
  type HistoryPage,
  interleave,
  partKey,
  subagentItems,
  newThreadMode,
  questionResponses,
  seenForOpenThread,
  threadStatuses,
} from "../src/features/content";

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
    ["other", ["e"]],
    ["No project", ["c"]],
  ]);
  assert.deepEqual(groups(true), [["Library", ["d"]]]);
  assert.equal(snapshot.threads[0].id, "b");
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

test("a thread shows its most pressing status, and only its latest settled turn can mark it failed", () => {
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

  const row = (turn: string, state: Turn["state"]): Turn => ({
    thread: "a",
    turn,
    state,
    message: "",
    answer: "",
    error: null,
    rows: [],
    queued: [],
    cut: [],
    images: [],
    changes: null,
  });
  const failed = (...turns: Turn[]) =>
    failedThreads({ projects: [], threads: [idle], turns }).has("a");
  assert.equal(failed(row("9", "done"), row("10", "failed")), true);
  assert.equal(failed(row("10", "done"), row("9", "failed")), false);
  assert.equal(failed(row("1", "interrupted")), false);
  assert.equal(failed(), false);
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

test("single-choice replies replace and multi-select replies toggle labels in selection order", () => {
  assert.deepEqual(choose(["A"], "B", false), ["B"]);
  const answers = choose(["B"], "A", true);
  assert.deepEqual(answers, ["B", "A"]);
  assert.deepEqual(choose(answers, "B", true), ["A"]);
  assert.deepEqual(choose(answers, "A", true), ["B"]);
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

test("question replies follow the desktop convention of selected labels or trimmed freeform text keyed by question ID", () => {
  const options = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
  ];
  const questions = [
    { id: "q1", prompt: "Which options?", multi_select: true, options },
    { id: "q2", prompt: "Other?", multi_select: false, options: [] },
  ];
  const selected = new Map([["q1", options.map((o) => o.label)]]);
  const custom = new Map([
    ["q2", "  Another option  "],
    ["removed", "Stale answer"],
  ]);
  assert.deepEqual(questionResponses(questions, selected, custom), {
    q1: "Alpha, Beta",
    q2: "Another option",
  });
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
  await assert.rejects(readOutput(first, async () => ({ text: "", next_offset: 2 })));
});

test("expanded output stays with its own fold as text and other work arrive", () => {
  const work = {
    id: "same",
    title: "Test",
    preview: "",
    state: "running" as const,
  };
  const row: Row = { type: "work", work, at: 1 };
  const thought: Row = { type: "thought", id: work.id, preview: "", at: 0 };
  const agent: Row = {
    type: "subagent",
    id: work.id,
    title: "Helper",
    state: "running",
    items: [],
    at: 0,
  };
  const keys = interleave({ answer: "A", rows: [agent, thought, row] }).map(partKey);
  assert.equal(keys[3], partKey(row, 0));
  assert.equal(new Set(keys).size, 4);
  assert.notEqual(partKey(row, 0), partKey({ ...row, work: { ...work, id: "other" } }, 0));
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
