import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import type { ChangedFile, FileDiff, Reply, Request } from "@crowbar/contracts";
import { DiffCache, RefusedError } from "../src/index.ts";

type Read = Extract<Request, { type: "read_diff" }>;
type Pending = Read & {
  readonly signal: AbortSignal;
  readonly resolve: (reply: Reply) => void;
  readonly reject: (reason: Error) => void;
};

const cursor = { epoch: "a".repeat(32), sequence: "1" };
const files = (...paths: string[]): ChangedFile[] =>
  paths.map((path) => ({ path, kind: "modified" }));
const text = (page: string, next_offset: number | null = null, truncated = false): FileDiff => ({
  type: "text",
  text: page,
  next_offset,
  truncated,
});

function setup(limits = { bytes: 100, requests: 2 }) {
  const asked: Pending[] = [];
  const held = new Set<string>();
  const cache = new DiffCache<string>(
    (request, signal) => {
      assert.ok(request.type === "read_diff");
      return new Promise((resolve, reject) => asked.push({ ...request, signal, resolve, reject }));
    },
    {
      open: (path, diff) => {
        held.add(diff);
        return { document: diff, bytes: diff.length };
      },
      release: (document) => assert.ok(held.delete(document), "released once"),
    },
    limits,
  );
  return {
    cache,
    asked,
    held,
    paths: () => asked.map(({ path, offset }) => `${path}@${offset}`),
    async answer(index: number, diff: FileDiff) {
      asked[index].resolve({ type: "diff", cursor, diff });
      await flush();
    },
    async fail(index: number, error: Error) {
      asked[index].reject(error);
      await flush();
    },
    statuses: (turn: string) => cache.get({ thread: "t", turn }).map(({ status }) => status),
    async watch(turn: string, list: readonly ChangedFile[], listener = () => {}) {
      const stop = cache.watch({ thread: "t", turn }, list, listener);
      await flush();
      return stop;
    },
  };
}

test("a diff is joined from its pages by the host's offsets, and pages from two connections never are", async () => {
  const { cache, asked, held, paths, answer, statuses, watch } = setup();
  const pages = ["@@ -0,0 +1,2 @@\n+é海🚢\n", "+last\n"];
  const next = Buffer.byteLength(pages[0]);
  await watch("1", files("a"));
  assert.deepEqual(paths(), [], "nothing is asked for before the machine is live");
  cache.connect();
  await flush();
  await answer(0, text(pages[0], next));
  cache.pause();
  await answer(1, text("+from the old connection\n"));
  assert.deepEqual([statuses("1"), asked[1].signal.aborted], [["waiting"], true]);
  cache.connect();
  await flush();
  await answer(2, text(pages[0], next));
  await answer(3, text(pages[1]));
  assert.deepEqual(paths(), ["a@0", `a@${next}`, "a@0", `a@${next}`]);
  assert.deepEqual([...held], [pages.join("")]);
  cache.pause();
  cache.connect();
  await watch("1", files("a"));
  assert.equal(asked.length, 4, "what was read stays right");
});

test("one refusal ends the turn's reads, a lost file fails alone, and both are asked for again", async () => {
  const { cache, asked, paths, fail, answer, statuses, watch } = setup();
  cache.connect();
  await watch("1", files("a", "b", "c", "d"));
  cache.prefer({ thread: "t", turn: "1" }, [3]);
  await fail(0, new Error("lost"));
  assert.deepEqual(paths(), ["a@0", "b@0", "d@0"], "what is on screen comes first");
  await answer(1, { type: "binary" });
  assert.deepEqual(statuses("1"), ["failed", "ready", "waiting", "waiting"]);
  await fail(2, new RefusedError("These changes are unavailable."));
  assert.deepEqual(statuses("1"), ["failed", "ready", "failed", "failed"]);
  assert.deepEqual([asked.length, asked[3].signal.aborted], [4, true]);
  cache.retry({ thread: "t", turn: "1" });
  await flush();
  assert.deepEqual(paths().slice(4), ["d@0", "a@0"]);
  await fail(4, new RefusedError("Waiting on desktop"));
  cache.pause();
  cache.connect();
  assert.deepEqual(statuses("1"), ["waiting", "ready", "waiting", "waiting"]);
});

test("pages that don't add up to one diff fail their file at once and are never shown", async () => {
  const first = text("+海\n", 5);
  const large = "+".repeat(256 * 1024 + 1);
  for (const [name, pages] of Object.entries<FileDiff[]>({
    "an empty page that claims progress": [text("", 1)],
    "no progress": [first, text("+x\n", 5)],
    "a skipped byte": [text("+海\n", 6)],
    "a byte sent twice": [text("+海\n", 4)],
    "too much in the last page": [text(large)],
    "too much in all": [first, text(large.slice(1))],
    "pages without end": Array.from({ length: 33 }, (_, i) => text("+", i + 1)),
    "a cut that only one page knows of": [first, text("+x\n", null, true)],
    "another kind of answer halfway": [first, { type: "binary" }],
  })) {
    const { cache, asked, held, answer, statuses, watch } = setup();
    cache.connect();
    await watch("1", files("a"));
    for (const [index, page] of pages.entries()) await answer(index, page);
    assert.deepEqual([statuses("1"), asked.length, held.size], [["failed"], pages.length, 0], name);
  }
});

test("a closed pane stops its reads, and the oldest turn nobody watches is dropped first", async () => {
  const { cache, asked, held, answer, statuses, watch } = setup({ bytes: 10_000, requests: 2 });
  cache.connect();
  const stops = new Map<string, () => void>();
  for (const [index, turn] of ["1", "2", "3"].entries()) {
    stops.set(turn, await watch(turn, files("a")));
    await answer(index, text(turn.repeat(6000)));
  }
  assert.equal(held.size, 3, "a watched turn is never dropped");
  stops.get("2")!();
  stops.get("1")!();
  await flush();
  assert.deepEqual([...held], ["3".repeat(6000)]);
  assert.deepEqual([statuses("1"), statuses("3")], [[], ["ready"]]);

  const list = files("x", "y");
  const leave = await watch("4", list);
  leave();
  let told = 0;
  const stay = await watch("4", [...list], () => told++);
  assert.equal(asked.length, 5, "moving from one pane to another goes on with the same reads");
  stay();
  await flush();
  assert.ok(asked[3].signal.aborted && asked[4].signal.aborted);
  await answer(3, text("late"));
  assert.deepEqual([[...held], told], [["3".repeat(6000)], 0]);

  await watch("3", files("a", "b"));
  assert.deepEqual([held.size, statuses("3")], [0, ["waiting", "waiting"]], "another list is new");
  await answer(5, text("again"));
  cache.clear();
  assert.deepEqual([held.size, statuses("3")], [0, ["waiting", "waiting"]]);
});

test("a turn whose files have no text is remembered like any other", async () => {
  const { cache, asked, answer, statuses, watch } = setup({ bytes: 4096, requests: 2 });
  cache.connect();
  const list = files("a.png", "b.json", "empty.txt");
  const leave = await watch("1", list);
  await answer(0, { type: "binary" });
  await answer(1, { type: "unavailable" });
  await answer(2, text(""));
  leave();
  await flush();
  await watch("1", list);
  assert.deepEqual([statuses("1"), asked.length], [["ready", "ready", "ready"], 3]);
});
