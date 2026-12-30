import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import type { Reply, Request, SearchCursor, SearchMatch } from "@crowbar/contracts";
import { MessageSearch, RefusedError } from "../src/index.ts";

type Search = Extract<Request, { type: "search" }>;
type Pending = Search & {
  readonly signal: AbortSignal;
  readonly resolve: (reply: Reply) => void;
  readonly reject: (reason: Error) => void;
};

function setup() {
  const asked: Pending[] = [];
  const host = { up: true };
  const search = new MessageSearch({
    live: () => host.up,
    request(request, signal) {
      assert.ok(request.type === "search");
      return new Promise((resolve, reject) => asked.push({ ...request, signal, resolve, reject }));
    },
  });
  const found = (text: string, project: string | null, turn = "1"): SearchMatch => ({
    thread: "t",
    project,
    turn,
    part: { type: "message" },
    offset: 0,
    excerpt: text,
  });
  return {
    asked,
    search,
    shown: () => search.getState().pages.flat(),
    turns: () => search.getState().pages.map((page) => page.map(({ turn }) => turn)),
    async answer(index: number, turns: string[], next: SearchCursor | null = null) {
      const { text, project, resolve } = asked[index]!;
      const matches = turns.map((turn) => found(text, project, turn));
      resolve({ type: "search_results", matches, next });
      await flush();
    },
    async refuse(index: number, error: Error) {
      asked[index]!.reject(error);
      await flush();
    },
    drop() {
      host.up = false;
      search.disconnected();
    },
    connect() {
      host.up = true;
      search.connected();
    },
  };
}

test("whatever order typing, answers, refusals and lost connections come in, every match belongs to the text and project", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let seed = 46;
  const pick = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
  let answered = 0;
  for (let run = 0; run < 200; run++) {
    const { asked, search, shown, answer, refuse, drop, connect } = setup();
    const settled = new Set<number>();
    for (let step = 0; step < 40; step++) {
      const open = asked.flatMap((_, i) => (settled.has(i) ? [] : [i]));
      // An answer that is out of date arrives as often as the one that counts.
      const index = open[pick(open.length || 1)];
      const act = pick(9);
      if (act < 3) {
        const [asks, within] = [["", "a", "ab", "b"][pick(4)]!, [null, "p"][pick(2)]!];
        search.ask(asks, within, pick(3) === 0);
        if (asks) assert.equal(search.getState().project, within);
      } else if (act === 3) t.mock.timers.tick(1000);
      else if (act === 4) drop();
      else if (act === 5) connect();
      else if (act === 6) search.loadMore();
      else if (index !== undefined) {
        settled.add(index);
        if (act === 7) await answer(index, ["1"], pick(2) ? { record: "5", part: 0 } : null);
        else await refuse(index, pick(2) ? new RefusedError("Busy") : new Error("lost"));
      }
      const { text, project } = search.getState();
      assert.ok(shown().every((match) => match.excerpt === text && match.project === project));
      assert.ok(asked.filter((item, i) => !settled.has(i) && !item.signal.aborted).length <= 1);
      answered += shown().length;
    }
    connect();
    search.ask("last", null, true);
    await answer(asked.length - 1, ["9"]);
    assert.deepEqual([search.getState().status, shown().length], ["ready", 1]);
  }
  assert.ok(answered > 100);
});

test("pages join in order, and one that failed keeps the others and is asked for again", async () => {
  const { asked, search, turns, answer, refuse } = setup();
  const second = { record: "40", part: 1 };
  search.ask(" lift ", null, true);
  await answer(0, ["9", "8"], second);
  search.loadMore();
  search.loadMore();
  assert.deepEqual([asked.length, asked[1]!.text, asked[1]!.cursor], [2, "lift", second]);
  await refuse(1, new Error("timed out"));
  assert.deepEqual([search.getState().status, turns()], ["failed", [["9", "8"]]]);
  search.connected();
  assert.equal(asked.length, 2, "a heartbeat doesn't ask again");
  search.loadMore();
  assert.deepEqual(asked[2]!.cursor, second);
  await answer(2, ["3"]);
  assert.deepEqual([turns(), search.getState().more], [[["9", "8"], ["3"]], false]);
  search.loadMore();
  assert.equal(asked.length, 3);

  search.refresh();
  assert.equal(asked[3]!.cursor, null);
  assert.equal(turns().length, 2, "what was found stays until the new answer");
  await refuse(3, new Error("timed out"));
  search.loadMore();
  assert.equal(asked[4]!.cursor, null);
  await answer(4, ["10"]);
  assert.deepEqual(turns(), [["10"]]);
});

test("a busy host is asked again before its refusal is shown, and a text it can't take never leaves", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { asked, search, refuse } = setup();
  search.ask("lift", null, true);
  for (let i = 0; i < 3; i++) {
    await refuse(i, new RefusedError("Search is busy. Try again."));
    assert.equal(search.getState().status, "searching");
    t.mock.timers.tick(1000);
  }
  await refuse(3, new RefusedError("Search is busy. Try again."));
  assert.deepEqual(search.getState().problem, "Search is busy. Try again.");
  search.ask("é".repeat(256), null, true);
  assert.equal(asked.length, 5);
  search.ask("é".repeat(256) + "a", null, true);
  assert.deepEqual([search.getState().status, asked.length], ["too_long", 5]);
});

test("a search that a lost connection held up is sent once, and a finished one is not", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { asked, search, shown, answer, drop, connect } = setup();
  drop();
  search.ask("lift", null);
  t.mock.timers.tick(5000);
  assert.deepEqual([search.getState().status, asked.length], ["waiting", 0]);
  connect();
  connect();
  assert.equal(asked.length, 1);
  drop();
  assert.ok(asked[0]!.signal.aborted);
  connect();
  await answer(1, ["1"]);
  drop();
  connect();
  assert.deepEqual([asked.length, shown().length], [2, 1]);

  search.drop();
  assert.deepEqual([shown(), search.getState().status], [[], "waiting"]);
  connect();
  await answer(2, ["1"]);
  assert.equal(shown().length, 1, "asked anew once there is access again");
});
