import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { ActionRun, MachineClient } from "@crowbar/client-runtime";
import type { ChangedFile, Reply, Request, Snapshot, Thread } from "@crowbar/contracts";
import { createClipboard } from "../src/components/ui/clipboard.ts";
import { menuRoom } from "../src/components/ui/dockArrangement.ts";
import { createExpansion } from "../src/features/expansion.ts";
import {
  createOutputStore,
  isCurrent,
  outputKey,
  standsFor,
  textRevision,
  type OutputItem,
} from "../src/features/outputStore.ts";
import { copyNames } from "../src/features/copyNames.ts";
import {
  asksInRow,
  chosenPlace,
  headline,
  needsReview,
  paneAfter,
  removedRuns,
  runsInRow,
  strayAsks,
} from "../src/features/paneRules.ts";
import { followGone, unlessGone } from "../src/features/threadGone.ts";
import { rootSelection, threadExit } from "../src/features/threadOrder.ts";
import { createColumnChange } from "../src/layout/columnChange.ts";
import { connectionCopy, SettledConnection } from "../src/layout/connection.ts";
import type { ImageState } from "@crowbar/client-runtime";
import { createImageViewer } from "../src/layout/imageViewer.ts";
import { leaveBeside } from "../src/layout/besideThread";
import { createInspectorStore } from "../src/layout/inspectorStore.ts";
import {
  classifyWidth,
  deriveWorkspaceMetrics,
  EXPANDED_MIN_WIDTH,
  MEDIUM_MIN_WIDTH,
  MIN_DETAIL_WIDTH,
} from "../src/layout/widthClass.ts";
import { matchTarget } from "../src/router/match.ts";
import {
  activeThreadFromState,
  hasModalRoute,
  isAboveThread,
  resetAfterThread,
  resetToSelected,
  resetWithDelegate,
  resetNewToThread,
  resetToThreadRoutes,
  resetWithoutAuto,
  threadRouteKey,
} from "../src/router/state.ts";
import { thread } from "../src/preview/fixtures.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function connection(scopes = ["lever:read", "lever:operate"]) {
  const listeners = new Set<() => void>();
  let state = { transport: "offline", sync: "cached", registration: { name: "Desk", scopes } };
  const calls: string[] = [];
  const spoken: string[] = [];
  const set = (transport: string, sync = "cached") => {
    state = { ...state, transport, sync };
    for (const listener of listeners) listener();
  };
  const source = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reconnect: () => {
      calls.push("reconnect");
      // The real client saves drafts first, which reports the old state once more.
      set(state.transport);
      set("connecting");
    },
    retryAuthentication: () => {
      calls.push("retry");
      set("connecting");
    },
  } as unknown as ConstructorParameters<typeof SettledConnection>[0];
  const settled = new SettledConnection(source, (message) => spoken.push(message));
  return { settled, set, calls, spoken, listeners };
}

test("connection blips stay hidden for 800 ms while problems show at once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set, spoken, listeners } = connection();
  const release = settled.subscribe(() => {});
  const shown = settled.getState;
  assert.equal(shown(), null);
  set("connecting");
  t.mock.timers.tick(400);
  set("online", "syncing");
  t.mock.timers.tick(399);
  assert.equal(shown(), null);
  set("online", "live");
  t.mock.timers.tick(5000);
  assert.equal(shown(), "live");
  assert.deepEqual(spoken, []);

  set("online", "syncing");
  t.mock.timers.tick(799);
  assert.equal(shown(), "live");
  t.mock.timers.tick(1);
  assert.equal(shown(), "syncing");
  set("connecting");
  assert.equal(shown(), "connecting");

  for (const problem of ["offline", "revoked", "unsupported"] as const) {
    set(problem);
    assert.equal(shown(), problem);
  }
  set("online", "live");
  assert.deepEqual(spoken, [
    "Desk, Offline",
    "Desk, Not authenticated",
    "Desk, Update needed",
    "Desk, Live",
  ]);
  release();
  assert.equal(listeners.size, 0);
});

test("a dropped socket that recovers on its first retry is neither shown nor spoken", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set, spoken } = connection();
  const seen: unknown[] = [];
  settled.subscribe(() => seen.push(settled.getState()));
  set("online", "live");
  set("offline");
  t.mock.timers.tick(1000);
  set("connecting");
  t.mock.timers.tick(100);
  set("online", "syncing");
  set("online", "live");
  t.mock.timers.tick(5000);
  assert.deepEqual(seen, ["live"]);

  set("online", "syncing");
  t.mock.timers.tick(710);
  set("offline");
  t.mock.timers.tick(500);
  set("connecting");
  t.mock.timers.tick(40);
  set("online", "live");
  t.mock.timers.tick(5000);
  assert.deepEqual(seen, ["live"]);

  set("offline");
  t.mock.timers.tick(700);
  set("connecting");
  t.mock.timers.tick(300);
  set("online", "syncing");
  set("online", "live");
  assert.deepEqual(seen, ["live"]);

  set("offline");
  t.mock.timers.tick(1000);
  set("connecting");
  t.mock.timers.tick(300);
  assert.equal(settled.getState(), "connecting");
  set("offline");
  assert.equal(settled.getState(), "offline");
  assert.deepEqual(spoken, ["Desk, Offline"]);
});

test("a title that moves between bars keeps its status, and one that goes away falls silent", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set, spoken, listeners } = connection();
  let release = settled.subscribe(() => {});
  t.mock.timers.tick(800);
  assert.equal(settled.getState(), "offline");
  release();
  release = settled.subscribe(() => {});
  assert.equal(settled.getState(), "offline");
  t.mock.timers.tick(5000);
  assert.deepEqual(spoken, ["Desk, Offline"]);

  set("online", "live");
  set("offline");
  release();
  assert.equal(listeners.size, 0);
  t.mock.timers.tick(5000);
  assert.equal(settled.getState(), null);
  assert.deepEqual(spoken, ["Desk, Offline", "Desk, Live"]);
});

test("offline and its Reconnect outlast automatic retries that hang until the machine answers", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set, calls, spoken } = connection();
  settled.subscribe(() => {});
  t.mock.timers.tick(800);
  for (let retry = 0; retry < 3; retry++) {
    set("connecting");
    t.mock.timers.tick(15_000);
    assert.equal(settled.getState(), "offline");
    set("offline");
  }
  assert.deepEqual(spoken, ["Desk, Offline"]);

  set("connecting");
  settled.recover();
  assert.equal(settled.getState(), "connecting");
  assert.deepEqual(calls, ["reconnect"]);
  set("offline");
  assert.equal(settled.getState(), "offline");
  set("connecting");
  assert.equal(settled.getState(), "offline");
  set("online", "live");
  assert.equal(settled.getState(), "live");
  assert.deepEqual(spoken, ["Desk, Offline", "Desk, Offline", "Desk, Live"]);
});

test("a machine offline from the start appears after the blip, and read-only stays named", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set } = connection(["lever:read"]);
  settled.subscribe(() => {});
  t.mock.timers.tick(799);
  assert.equal(settled.getState(), null);
  t.mock.timers.tick(1);
  assert.equal(settled.getState(), "offline");
  set("online", "live");
  assert.equal(settled.getState(), "read-only");
  assert.equal(connectionCopy("read-only").status, "Read only");
});

test("recovering picks the action for the problem, shows progress at once and speaks the outcome", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { settled, set, calls, spoken } = connection();
  settled.subscribe(() => {});
  for (const [problem, call] of [
    ["offline", "reconnect"],
    ["revoked", "retry"],
    ["unsupported", "retry"],
  ] as const) {
    set(problem);
    t.mock.timers.tick(1300);
    spoken.length = 0;
    settled.recover();
    assert.equal(calls.at(-1), call);
    assert.equal(settled.getState(), "connecting");
    set(problem);
    assert.equal(spoken.length, 1);
  }
});

test("width classes partition Compact, Medium, and Expanded at exact fractional boundaries", () => {
  assert.equal(classifyWidth(0), "compact");
  assert.equal(classifyWidth(390), "compact");
  assert.equal(classifyWidth(MEDIUM_MIN_WIDTH - 0.5), "compact");
  assert.equal(classifyWidth(MEDIUM_MIN_WIDTH), "medium");
  assert.equal(classifyWidth(740), "medium");
  assert.equal(classifyWidth(EXPANDED_MIN_WIDTH - 0.5), "medium");
  assert.equal(classifyWidth(EXPANDED_MIN_WIDTH), "expanded");
  assert.equal(classifyWidth(1194), "expanded");

  assert.equal(deriveWorkspaceMetrics(599.5, 844).widthClass, "compact");
  assert.equal(deriveWorkspaceMetrics(839.5, 844).widthClass, "medium");
});

test("workspace metrics respect safe-area insets and keep detail column readable", () => {
  const compact = deriveWorkspaceMetrics(390, 844);
  assert.equal(compact.widthClass, "compact");
  assert.equal(compact.showSidebar, false);
  assert.equal(compact.inspectorMode, "sheet");

  const medium = deriveWorkspaceMetrics(700, 820);
  assert.equal(medium.widthClass, "medium");
  assert.equal(medium.showSidebar, true);
  assert.equal(medium.persistentSidebar, false);
  assert.equal(medium.canToggleSidebar, true);
  assert.equal(medium.inspectorMode, "sheet");

  const landscapeIphone = deriveWorkspaceMetrics(956, 440, 124);
  assert.equal(landscapeIphone.widthClass, "expanded");
  assert.equal(landscapeIphone.persistentSidebar, true);
  assert.equal(landscapeIphone.inspectorMode, "sheet");
  assert.ok(956 - 124 - landscapeIphone.sidebarWidth >= 360);

  const wideExpanded = deriveWorkspaceMetrics(1194, 834);
  assert.equal(wideExpanded.widthClass, "expanded");
  assert.equal(wideExpanded.inspectorMode, "column");
  assert.ok(wideExpanded.inspectorWidth >= 260 && wideExpanded.inspectorWidth <= 320);
  assert.ok(1194 - wideExpanded.sidebarWidth - wideExpanded.inspectorWidth >= 360);

  for (let width = 960; width <= 1000; width += 0.5) {
    const { inspectorMode, sidebarWidth, inspectorWidth } = deriveWorkspaceMetrics(width, 800);
    assert.equal(inspectorMode, "column");
    assert.ok(width - sidebarWidth - inspectorWidth >= MIN_DETAIL_WIDTH, `columns fit ${width}pt`);
  }

  const fractionalBoundary = deriveWorkspaceMetrics(885.5, 800);
  assert.equal(fractionalBoundary.inspectorMode, "sheet");
  assert.ok(885.5 - fractionalBoundary.sidebarWidth >= 360);
});

test("router state helpers detect active thread, modal presence, and normalize thread resets", () => {
  assert.equal(activeThreadFromState(undefined), null);
  assert.equal(hasModalRoute(undefined), false);

  const threadWithSettings = {
    routes: [
      { key: "threads-root", name: "Threads" },
      { key: "thread-a", name: "Thread", params: { id: "t-1" } },
      { key: "settings-a", name: "Settings" },
    ],
  };
  assert.equal(activeThreadFromState(threadWithSettings), "t-1");
  assert.equal(hasModalRoute(threadWithSettings), true);

  const normalized = resetToThreadRoutes(threadWithSettings.routes, "t-2");
  assert.deepEqual(normalized, {
    index: 1,
    routes: [
      { key: "threads-root", name: "Threads" },
      { name: "Thread", params: { id: "t-2" } },
    ],
  });
  const match = matchTarget("4");
  assert.deepEqual(
    resetToThreadRoutes(threadWithSettings.routes, "t-1", false, undefined, match).routes,
    [
      { key: "threads-root", name: "Threads" },
      { name: "Thread", params: { id: "t-1", match } },
    ],
    "a match replaces the thread it is in instead of adding a second one",
  );

  const root = { key: "threads-root", name: "Threads" };
  const threadA = { key: "thread-a", name: "Thread", params: { id: "t-1" } };
  const draft = { key: "new-a", name: "New" };
  assert.equal(activeThreadFromState({ routes: [root, threadA, draft] }), null);
  assert.equal(hasModalRoute({ routes: [root, threadA, draft] }), false);

  assert.deepEqual(
    resetAfterThread([root, threadA], "t-1", { next: ["t-2"] }, "thread-a")?.routes,
    [root, { name: "Thread", params: { id: "t-2", auto: true } }],
  );
  assert.deepEqual(
    resetAfterThread([root, threadA], "t-1", { next: [], archiving: "t-1" }, "thread-a")?.routes,
    [{ ...root, params: { archiving: ["t-1"] } }],
  );
  const advanced = resetAfterThread(
    [root, threadA],
    "t-1",
    { next: ["t-2"], archiving: "t-1" },
    "thread-a",
  )!;
  assert.deepEqual(advanced.routes[0], { ...root, params: { archiving: ["t-1"] } });
  const narrowed = resetWithoutAuto(advanced.routes)!;
  assert.deepEqual(resetToThreadRoutes(narrowed.routes, "t-2", true).routes, advanced.routes);
  assert.deepEqual(
    resetAfterThread([root, threadA, draft], "t-1", { next: ["t-2"] }, "thread-a")?.routes,
    [root, draft],
    "leaving a thread under an open draft keeps the draft",
  );
  assert.equal(resetAfterThread([root, threadA], "t-2", { next: ["t-3"] }, "thread-a"), null);
  assert.equal(
    resetAfterThread([root, threadA], "t-1", { next: ["t-2"] }, "older-visit"),
    null,
    "a late reply never moves a reopened thread",
  );

  assert.equal(threadRouteKey([root, threadA, draft], "t-1"), "thread-a");
  assert.equal(threadRouteKey([root, threadA], "t-2"), undefined);

  const auto = { key: "auto-a", name: "Thread", params: { id: "t-1", auto: true } };
  assert.deepEqual(resetWithoutAuto([root, auto]), { index: 0, routes: [root] });
  assert.deepEqual(resetWithoutAuto([root, auto, draft])?.routes, [root, draft]);
  assert.equal(resetWithoutAuto([root, threadA]), null, "a thread the user touched stays open");

  const sent = { name: "Thread", params: { id: "t-9" } };
  const pair = { key: "pair-a", name: "Pair" };
  assert.deepEqual(resetNewToThread([root, threadA, draft], "t-9")?.routes, [root, sent]);
  assert.deepEqual(resetNewToThread([root, draft, pair], "t-9")?.routes, [root, sent, pair]);
  assert.equal(resetNewToThread([root, threadA], "t-9"), null);
});

test("the command menu fits between the composer and the bar, or stays away", () => {
  for (const fontScale of [0.8, 1, 1.4, 3.1]) {
    for (let room = 40; room <= 900; room += 5) {
      for (const composer of [52, 104, 180]) {
        const place = menuRoom({ room, composer, fontScale });
        if (!place) continue;
        const { height, gap, tight } = place;
        assert.ok(gap > 0 && height + gap + composer <= room);
        assert.ok(height >= 44 && height >= (tight ? 22 : 40) * fontScale, "a whole row");
      }
    }
  }
});

test("wide layouts fill the detail pane in the order the list shows", () => {
  const row = (id: string, project: string | null, updated: number, archived = false) =>
    thread(id, id, { project, updated: String(updated), archived });
  const projects = ["a", "b"].map((id) => ({ id, name: id }));
  const snapshot = (...threads: Thread[]): Snapshot => ({ projects, threads, turns: [] });
  const list = [row("a1", "a", 9), row("b1", "b", 8), row("a2", "a", 7), row("old", "a", 10, true)];

  assert.equal(rootSelection(snapshot(...list), undefined).open, "a1");
  assert.equal(threadExit(snapshot(...list), "a1", "archive", true)?.next[0], "a2");
  assert.equal(threadExit(snapshot(...list), "a2", "unread", true)?.next[0], "b1");
  assert.equal(threadExit(snapshot(...list), "b1", "archive", true)?.next[0], "a2");
  assert.equal(threadExit(snapshot(...list), "a1", "archive", false)?.next[0], undefined);

  assert.equal(rootSelection(snapshot(...list), undefined, "b").open, "b1");
  assert.equal(threadExit(snapshot(...list), "b1", "archive", true, "b")?.next[0], "a1");
  assert.equal(
    rootSelection(snapshot(row("a1", "a", 9)), undefined, "b").open,
    "a1",
    "a focus on a project without threads never closes the open one",
  );

  const confirmed = list.map((t) => (t.id === "a1" ? { ...t, archived: true } : t));
  assert.equal(
    threadExit(snapshot(...confirmed), "a1", "archive", true)?.next[0],
    "a2",
    "the archive event may arrive before the reply",
  );

  assert.equal(threadExit(snapshot(...list), "old", "restore", true), null);
  assert.deepEqual(threadExit(snapshot(...list), "old", "restore", false), {
    next: [],
    archiving: undefined,
  });

  const only = snapshot(row("a1", "a", 9));
  assert.equal(threadExit(only, "a1", "unread", true)?.next[0], "a1");
  assert.equal(threadExit(only, "a1", "archive", true)?.next[0], undefined);
  assert.deepEqual(rootSelection(only, ["a1"]), { open: null, pending: ["a1"], settled: false });
  assert.deepEqual(rootSelection(snapshot(row("a1", "a", 9, true)), ["a1"]), {
    open: null,
    pending: [],
    settled: true,
  });

  const two = snapshot(row("a1", "a", 9), row("a2", "a", 7));
  const root = { key: "threads-root", name: "Threads", params: { archiving: ["a1"] } };
  const open = { key: "thread-a2", name: "Thread", params: { id: "a2", auto: true } };
  const leave = (reason: "archive" | "unread") =>
    resetAfterThread([root, open], "a2", threadExit(two, "a2", reason, true)!, "thread-a2")?.routes;
  assert.deepEqual(leave("archive"), [{ ...root, params: { archiving: ["a1", "a2"] } }]);
  assert.deepEqual(leave("unread")?.at(-1), { name: "Thread", params: { id: "a2", auto: true } });

  const exit = threadExit(two, "a2", "delete", true)!;
  assert.deepEqual(exit.next, ["a1"], "never back to what is gone");
  const about = { key: "m", name: "Model", params: { thread: "a2" } };
  const settings = { key: "s", name: "Settings" };
  const bare = { key: "threads-root", name: "Threads" };
  const gone = (...above: object[]) =>
    resetAfterThread([bare, open, ...above], "a2", exit, "thread-a2")?.routes;
  const neighbor = { name: "Thread", params: { id: "a1", auto: true } };
  assert.deepEqual(gone(about), [bare, neighbor], "a sheet about the thread goes with it");
  assert.deepEqual(gone(about, settings), [bare, settings]);
});

test("a delegate leads back to its parent, and to no other thread once something else is opened", () => {
  const root = { key: "root", name: "Threads" };
  const parent = { key: "p", name: "Thread", params: { id: "parent", auto: true as const } };
  const child = { key: "c", name: "Thread", params: { id: "child", from: "parent" } };
  const about = { key: "m", name: "Model", params: { thread: "child" } };
  const settings = { key: "s", name: "Settings" };
  const stack = [root, parent, child];
  const exit = { next: ["other"] };

  assert.deepEqual(resetAfterThread(stack, "child", exit, "c")?.routes, [root, parent]);
  assert.deepEqual(
    resetAfterThread([...stack, about, settings], "child", exit, "c")?.routes,
    [root, parent, settings],
    "a sheet about it goes with it",
  );
  assert.deepEqual(
    resetAfterThread(stack, "parent", exit, "p")?.routes,
    [root, child],
    "it stays when only its parent goes",
  );
  const moved = resetWithDelegate([root, parent, about, settings], "p", child.params);
  assert.deepEqual(
    moved?.routes,
    [root, parent, { name: "Thread", params: child.params }, about, settings],
    "a fold under a sheet leaves the person in the delegate once that is closed",
  );
  assert.equal(resetWithDelegate(stack, "p", child.params), null, "it is there already");
  assert.equal(resetWithDelegate(stack, "gone", child.params), null);
  assert.ok(isAboveThread(stack, "c", "parent"));
  assert.ok(
    !isAboveThread(resetAfterThread(stack, "parent", exit, "p")!.routes, "c", "parent"),
    "Back would lead elsewhere",
  );
  assert.deepEqual(resetToSelected(stack, "other").routes, [
    root,
    { name: "Thread", params: { id: "other" } },
  ]);
  assert.deepEqual(
    resetToSelected([...stack, settings], "parent").routes,
    [root, { ...parent, params: { id: "parent" } }],
    "the same screen, which nobody has to wait for",
  );
});

test("an open thread is left once it is deleted, and never while it is still on its way", () => {
  const listeners = new Set<() => void>();
  let state = {
    sync: "live",
    liveGeneration: 1,
    snapshot: { projects: [], threads: [] as Thread[], turns: [] },
  };
  const show = (sync: string, ...ids: string[]) => {
    const threads = ids.map((id) => thread(id, id));
    state = { ...state, sync, snapshot: { ...state.snapshot, threads } };
    for (const listener of listeners) listener();
  };
  const machine = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as MachineClient;
  const left: string[][] = [];
  const stop = followGone(machine, "fork", ({ threads }) => left.push(threads.map(({ id }) => id)));
  show("live", "a");
  assert.deepEqual(left, [], "a fork opens before the list has it");
  show("live", "a", "fork");
  show("syncing", "a");
  assert.deepEqual(left, []);
  show("live", "b");
  show("live", "b");
  assert.deepEqual(left, [["a", "fork"]], "once, with the neighbors it had");
  stop();

  const gone: string[][] = [];
  const stopNext = followGone(machine, "next", ({ threads }) =>
    gone.push(threads.map((t) => t.id)),
  );
  show("cached", "b");
  state = { ...state, liveGeneration: 2 };
  show("live", "b");
  show("live", "b");
  assert.deepEqual(gone, [["b"]], "a new connection has all there is, so it was deleted meanwhile");
  stopNext();

  let opened = 0;
  const openNew = unlessGone(machine, "new", () => opened++);
  const openListed = unlessGone(machine, "b", () => opened++);
  const openBrief = unlessGone(machine, "brief", () => opened++);
  show("live", "a", "brief");
  show("live", "a");
  openListed();
  openBrief();
  assert.equal(opened, 0, "deleted while something closed first");
  openNew();
  assert.equal(opened, 1, "the list may not have a new one yet");
});

function outputHarness(limits?: Parameters<typeof createOutputStore>[1]) {
  const asked: Request[] = [];
  const waiting: ReturnType<typeof deferred<Reply>>[] = [];
  let state = {
    sync: "live",
    transport: "online",
    liveGeneration: 1,
    cursor: { epoch: "one", sequence: "1" },
  };
  const machine = {
    getState: () => state,
    request(request: Request) {
      asked.push(request);
      const next = deferred<Reply>();
      waiting.push(next);
      return next.promise;
    },
  } as unknown as Pick<MachineClient, "getState" | "request">;
  const store = createOutputStore(machine, limits);
  const settle = async (act: () => void) => {
    act();
    await flush();
  };
  return {
    store,
    /** What a reader sees while the record says `said`. */
    shown(said: string) {
      const { copy, status } = store.get(outputKey(output()));
      const current = copy && isCurrent(copy, { revision: [said], epoch: state.cursor.epoch });
      return [copy?.text, copy?.next, current ? "current" : "outdated", status];
    },
    offsets: () => asked.map((request) => (request.type === "read_text" ? request.offset : -1)),
    change: (next: Partial<typeof state>) => {
      state = { ...state, ...next };
    },
    answer: (text: string, next_offset: number | null = null, at = waiting.length - 1) =>
      settle(() => waiting[at]!.resolve({ type: "text", cursor: state.cursor, text, next_offset })),
    list: (files: ChangedFile[]) =>
      settle(() =>
        waiting.at(-1)!.resolve({
          type: "turn_changes",
          cursor: state.cursor,
          summary: { files: files.length, incomplete: false, with_others: 0 },
          files,
        }),
      ),
    fail: (at = waiting.length - 1) => settle(() => waiting[at]!.reject(new Error("refused"))),
  };
}

const output = (id = "w"): OutputItem => ({
  thread: "t",
  turn: "1",
  source: { type: "work", id },
});

test("a row and the Inspector share one loader, so no page is ever requested twice", async () => {
  const { store, offsets, shown, answer, fail } = outputHarness();
  const row = store.ensure(output(), ["done"]);
  const inspector = store.ensure(output(), ["done"]);
  assert.deepEqual(offsets(), [0]);
  await answer("first ", 6);
  await Promise.all([row, inspector]);

  await store.ensure(output(), ["done"]);
  void store.more(output());
  void store.more(output());
  assert.deepEqual(offsets(), [0, 6]);
  await fail();
  assert.deepEqual(shown("done"), ["first ", 6, "current", "failed"]);

  void store.more(output());
  await answer("second");
  await store.more(output());
  await store.ensure(output(), ["done"]);
  assert.deepEqual(shown("done"), ["first second", null, "current", "idle"]);
  assert.deepEqual(offsets(), [0, 6, 6]);
});

test("output is read again from the start once its record moves on, and outdated until then", async () => {
  const { store, offsets, shown, answer, fail, change } = outputHarness();
  void store.ensure(output(), ["running"]);
  void store.ensure(output(), ["done"]);
  assert.deepEqual(offsets(), [0]);
  await answer("half", 4);
  assert.deepEqual(shown("done"), ["half", 4, "outdated", "loading"]);
  await answer("whole ", 6);
  assert.deepEqual(shown("done"), ["whole ", 6, "current", "idle"]);

  // The record changes while a page is on its way, and the connection drops before it arrives.
  void store.more(output());
  void store.ensure(output(), ["failed"]);
  change({ liveGeneration: 2 });
  void store.ensure(output(), ["failed"]);
  assert.deepEqual(shown("failed"), ["whole ", 6, "outdated", "loading"]);
  await answer("");
  assert.deepEqual(shown("failed"), ["", null, "current", "idle"]);

  void store.ensure(output(), ["stopped"]);
  await fail();
  assert.deepEqual(shown("stopped"), ["", null, "outdated", "failed"]);
  await store.ensure(output(), ["stopped"]);
  void store.more(output());
  await answer("back");
  assert.deepEqual(shown("stopped"), ["back", null, "current", "idle"]);
  assert.deepEqual(offsets(), [0, 0, 6, 0, 0, 0]);
});

test("a host restart checks the last page, and keeps the pages before it if that still fits", async () => {
  const { store, offsets, shown, answer, change } = outputHarness();
  void store.ensure(output(), ["done"]);
  await answer("one ", 4);
  void store.more(output());
  await answer("two");
  assert.deepEqual(shown("done"), ["one two", null, "current", "idle"]);

  change({ cursor: { epoch: "two", sequence: "0" } });
  assert.deepEqual(shown("done"), ["one two", null, "outdated", "idle"]);
  void store.ensure(output(), ["done"]);
  await answer("two and ", 12);
  assert.deepEqual(shown("done"), ["one two and ", 12, "current", "idle"]);

  change({ cursor: { epoch: "three", sequence: "0" } });
  void store.ensure(output(), ["done"]);
  await answer("other");
  await answer("one other", 9);
  void store.more(output());
  await answer("");
  assert.deepEqual(shown("done"), ["one other", null, "current", "idle"]);

  change({ cursor: { epoch: "four", sequence: "0" } });
  void store.ensure(output(), ["done"]);
  await answer("new", 3);
  assert.deepEqual(shown("done"), ["new", 3, "current", "idle"], "an empty page proves nothing");
  assert.deepEqual(offsets(), [0, 4, 4, 4, 0, 9, 0]);
});

test("a text the host cuts once its turn ends stays in full until as much of it is read", async () => {
  const { store, offsets, shown, answer, change } = outputHarness();
  store.keep(output(), ["running"], "one two three");
  void store.ensure(output(), ["done"]);
  await answer("one ", 4);
  assert.deepEqual(shown("done"), ["one two three", null, "outdated", "loading"]);
  const { copy } = store.get(outputKey(output()));
  const standsIn = (start: string) => standsFor(copy!, start, false);
  assert.deepEqual(["one two", "one two three four", "two"].map(standsIn), [true, false, false]);
  await answer("two three four", 18);
  assert.deepEqual(shown("done"), ["one two three four", 18, "current", "idle"]);
  assert.deepEqual(offsets(), [0, 4]);

  store.keep(output(), ["running"], "one two three four five");
  void store.ensure(output(), ["failed"]);
  store.keep(output(), ["running"], "one two three four five six");
  await answer("one ", 4);
  assert.deepEqual(offsets(), [0, 4, 0], "a read nobody needs any more goes no further");
  void store.ensure(output(), ["stopped"]);
  await answer("stopped early", 13);
  assert.deepEqual(shown("stopped"), ["stopped early", 13, "current", "idle"]);

  store.clear();
  change({ transport: "revoked" });
  store.keep(output(), ["running"], "still in the record");
  assert.equal(shown("running")[0], undefined);
});

test("a read cut off by the connection resumes by itself, while a refused one waits for a retry", async () => {
  const { store, offsets, shown, answer, fail, change } = outputHarness();
  void store.ensure(output(), ["done"]);
  change({ sync: "cached" });
  await fail();
  assert.equal(shown("done").at(-1), "idle");
  change({ sync: "live" });
  void store.ensure(output(), ["done"]);
  await fail();
  assert.equal(shown("done").at(-1), "failed");
  await store.ensure(output(), ["done"]);
  assert.equal(offsets().length, 2);
  void store.more(output());
  await answer("read", 4);

  void store.more(output());
  change({ sync: "cached" });
  await fail();
  assert.deepEqual(shown("done"), ["read", 4, "current", "idle"]);
  change({ sync: "live", liveGeneration: 2 });
  void store.ensure(output(), ["done"]);
  change({ liveGeneration: 3 });
  void store.ensure(output(), ["done"]);
  assert.deepEqual(offsets().slice(3), [4, 4, 4]);
  await fail(4);
  assert.equal(shown("done").at(-1), "loading");
  await answer(" on");
  assert.deepEqual(shown("done"), ["read on", null, "current", "idle"]);
});

const cutText = (text: string) => ({ text, state: null, cut: true });

test("a whole text is every page of it as its record stands, or nothing", async () => {
  const { store, offsets, answer, fail, change } = outputHarness();
  let wanted = true;
  const whole = async (said: string, act = async () => {}) => {
    const text = store.whole(output(), cutText(said), () => wanted);
    await flush();
    await act();
    return text;
  };
  // A reader that has loaded all of it leaves nothing to ask for, even offline.
  void store.ensure(output(), textRevision(cutText("one")));
  await answer("one ", 4);
  void store.more(output());
  await answer("two ", 8);
  change({ sync: "cached" });
  assert.equal(await whole("one"), undefined);
  change({ sync: "live" });
  assert.equal(await whole("one", () => answer("three")), "one two three");
  change({ sync: "cached" });
  assert.equal(await whole("one"), "one two three");
  assert.equal(await whole("other"), undefined);
  assert.deepEqual(offsets(), [0, 4, 8]);

  change({ sync: "live" });
  const refused = async () => {
    await answer("one ", 4);
    await fail();
  };
  assert.equal(await whole("failed", refused), undefined, "not the text it had before");
  change({ sync: "cached" });
  assert.equal(await whole("failed"), undefined);
  change({ sync: "live" });
  assert.deepEqual(offsets().slice(3), [0, 4], "asked again only by a tap that can be answered");
  const rest = async () => {
    await answer("one ", 4);
    await answer("two");
  };
  assert.equal(await whole("failed", rest), "one two");

  const left = async () => {
    wanted = false;
    await answer("new ", 4);
  };
  assert.equal(await whole("left", left), undefined);
  assert.deepEqual(offsets().slice(5), [0, 4, 0]);
});

test("a slow copy never replaces a newer one, or lands after it was dropped", async () => {
  const written: string[] = [];
  let changes = 0;
  let refuse = false;
  const clipboard = createClipboard({
    clipboardChanges: () => changes,
    copyText: async (text, expected) => {
      await flush();
      if (refuse) throw new Error("refused");
      if (expected !== null && expected !== changes) return null;
      written.push(text);
      const after = ++changes;
      if (text === "before a system copy") changes++;
      return after;
    },
  });
  const slow = clipboard.begin();
  const slower = clipboard.begin();
  assert.deepEqual([slow, slower].map(clipboard.awaits), [false, true]);
  assert.equal(await clipboard.write("newer"), "copied");
  assert.equal(clipboard.awaits(slower), false);

  const besideSystemCopy = clipboard.begin();
  changes++;
  assert.equal(clipboard.awaits(besideSystemCopy), false);
  assert.equal(clipboard.holds(besideSystemCopy), true, "a tap on what it offers is newer still");
  assert.equal(await clipboard.write("late", clipboard.begin()), "copied");
  assert.equal(await clipboard.write("too late", besideSystemCopy), "outdated");

  const writing = clipboard.write("first");
  const begunMeanwhile = clipboard.begin();
  await writing;
  assert.equal(clipboard.awaits(begunMeanwhile), true);
  const crossed = clipboard.write("before a system copy");
  const slowest = clipboard.begin();
  await crossed;
  assert.equal(clipboard.awaits(slowest), false);

  const left = clipboard.begin();
  clipboard.drop();
  assert.deepEqual([clipboard.awaits(left), clipboard.holds(left)], [false, false]);
  const parents = clipboard.begin("parent");
  clipboard.drop("delegate");
  assert.equal(clipboard.holds(parents), true, "a delegate that closes takes only its own copy");
  clipboard.drop("parent");
  assert.equal(clipboard.holds(parents), false);

  refuse = true;
  assert.equal(await clipboard.write("lost"), "failed");
  assert.deepEqual(written, ["newer", "late", "first", "before a system copy"]);
});

test("stored output stays within its limits, keeps what is on screen, and is dropped on request", async () => {
  const { store, answer, list } = outputHarness({
    maxEntries: 3,
    maxBytes: 400,
    maxItemBytes: 200,
  });
  const copy = (item: OutputItem) => store.get(outputKey(item)).copy;
  const text = (id: string) => copy(output(id))?.text ?? "";
  const load = async (id: string, size = 10, next: number | null = null) => {
    void store.ensure(output(id), []);
    await answer("x".repeat(size), next);
  };
  await load("seen");
  let notices = 0;
  const leave = store.subscribe(outputKey(output("seen")), () => notices++);
  for (const id of ["b", "c", "d"]) await load(id);
  assert.deepEqual(
    ["seen", "b", "c", "d"].map((id) => text(id).length),
    [10, 0, 10, 10],
  );
  await load("large", 150, 150);
  assert.deepEqual(
    ["seen", "d", "large"].map((id) => text(id).length),
    [10, 10, 150],
  );
  assert.equal(copy(output("large"))?.full, true);

  const changes: OutputItem = { thread: "t", turn: "1", source: "changes" };
  void store.ensure(changes, []);
  await list([{ path: "src/RouteCard.tsx", kind: "modified" }]);
  assert.equal(copy(changes)?.files?.length, 1);
  void store.ensure(output("late"), []);
  store.clear();
  await answer("arrived after the machine was revoked");
  assert.deepEqual([text("seen"), text("late"), notices], ["", "", 1]);
  assert.equal(copy(changes), null);

  leave();
  const readers = ["a", "b", "c", "d", "e"].map((id) =>
    store.subscribe(outputKey(output(id)), () => {}),
  );
  for (const id of ["a", "b", "c", "d", "e"]) await load(id);
  assert.equal(text("a").length, 10);
  for (const stop of readers) stop();
  assert.deepEqual(
    ["a", "b", "c"].map((id) => text(id).length),
    [0, 0, 10],
  );
});

test("open rows are remembered per turn and forgotten oldest first", () => {
  const expansion = createExpansion();
  const at = (turn: number) => ({ thread: "t", turn: String(turn) });
  expansion.set(at(0), "row", true);
  expansion.set(at(1), "row", false);
  assert.deepEqual([expansion.get(at(0), "row"), expansion.get(at(1), "row")], [true, false]);
  assert.equal(expansion.get({ thread: "other", turn: "0" }, "row"), undefined);
  for (let turn = 2; turn <= 100; turn++) expansion.set(at(turn), "row", true);
  assert.equal(expansion.get(at(0), "row"), undefined);
  assert.equal(expansion.get(at(1), "row"), false);
});

function inspectorHarness() {
  const store = createInspectorStore<string>();
  const log: string[] = [];
  return {
    store,
    log,
    open: (owner: string) =>
      store.publish({
        owner,
        title: owner,
        content: owner,
        onClose: () => {
          log.push(`close ${owner}`);
          store.retract(owner);
        },
      }),
    run: (name: string) => () => log.push(name),
  };
}

test("inspector store holds other presentations until UIKit has dismissed the sheet", () => {
  const { store, log, open, run } = inspectorHarness();
  store.setHost("sheet");
  open("a");
  store.sheetWillAppear();
  store.closeAndRun(run("present"));
  assert.deepEqual(log, ["close a"]);
  assert.equal(store.isOpen(), false);
  assert.equal(store.getShown()?.owner, "a", "content stays mounted while the sheet animates out");
  store.sheetDismissed();
  assert.deepEqual(log, ["close a", "present"]);
  assert.equal(store.getShown(), null);
  store.sheetDismissed();
  assert.deepEqual(log, ["close a", "present"], "a repeated dismissal runs nothing twice");

  open("b");
  store.sheetWillAppear();
  store.sheetDismissedByUser();
  assert.equal(store.isOpen(), false);
  assert.equal(store.isSheetGone(), true);
  assert.equal(log.at(-1), "close b", "a native swipe reaches the screen that owns the pane");

  store.setHost("column");
  open("c");
  store.closeAndRun(run("beside column"));
  assert.deepEqual(log.slice(-2), ["close c", "beside column"]);

  open("d");
  store.closeAndRun(run("images"), { beside: true });
  assert.equal(log.at(-1), "images");
  assert.equal(store.isOpen(), true, "a full-screen viewer leaves the column as it was");
});

test("the image viewer loads only nearby pages and holds other presentations until it has gone", () => {
  const watches = new Set<{ readonly image: string }>();
  const watched = () => Array.from(watches, ({ image }) => image).sort();
  const states = new Map<string, ImageState<string>>();
  let refresh = () => {};
  const images = {
    getState: (_: string, image: string) => states.get(image) ?? ({ status: "loading" } as const),
    watch: (_: string, image: string, listener: () => void) => {
      const watch = { image };
      watches.add(watch);
      refresh = listener;
      return () => void watches.delete(watch);
    },
    retry: () => {},
  };
  const viewer = createImageViewer();
  const gallery = { thread: "t", images: ["a", "b", "c", "d"], sources: [], index: 0 };
  viewer.opening(images, gallery)();
  assert.deepEqual(watched(), ["a", "b"]);
  viewer.showPage(2);
  assert.deepEqual(watched(), ["b", "c", "d"]);
  states.set("c", { status: "ready", image: "handle", original: "ready" });
  refresh();
  assert.equal(viewer.getView()?.states[2], states.get("c"));

  const log: string[] = [];
  viewer.closeAndRun(() => log.push("pair"));
  assert.equal(viewer.getView()?.open, false);
  assert.equal(log.length, 0, "UIKit is still dismissing the viewer");
  viewer.dismissed();
  viewer.dismissed();
  assert.deepEqual(log, ["pair"]);
  assert.deepEqual(watched(), []);
  viewer.closeAndRun(() => log.push("settings"));
  assert.deepEqual(log, ["pair", "settings"]);

  const inspector = createInspectorStore<string>();
  const openAfterSheet = () => {
    inspector.setHost("sheet");
    inspector.publish({ owner: "p", title: "", content: "", onClose: () => {} });
    inspector.sheetWillAppear();
    inspector.closeAndRun(viewer.opening(images, gallery), { beside: true });
    assert.equal(viewer.getView(), null, "UIKit is still dismissing the sheet");
  };
  openAfterSheet();
  viewer.close();
  inspector.sheetDismissed();
  assert.equal(viewer.getView(), null, "its thread was left in the meantime");
  openAfterSheet();
  inspector.sheetDismissed();
  assert.equal(viewer.getView()?.open, true);
});

test("leaving a thread closes the pane that is this thread, and no other pane", () => {
  const store = createInspectorStore<{ readonly thread?: string }>();
  store.setHost("column");
  let closed = 0;
  const show = (thread?: string) =>
    store.publish({ owner: "parent", title: "", content: { thread }, onClose: () => closed++ });
  show("delegate");
  leaveBeside(store, "parent");
  assert.equal(closed, 0);
  leaveBeside(store, "delegate");
  assert.equal(closed, 1);
  assert.equal(store.isOpen(), false, "or it would read the thread that was just marked unread");
  store.retract("parent");
  show(undefined);
  leaveBeside(store, "delegate");
  assert.equal(closed, 1, "its output has taken its place");

  show("delegate");
  let actionsClosed = 0;
  const onClose = () => actionsClosed++;
  store.publish({ owner: "project", title: "", content: {}, onClose });
  assert.equal(closed, 2, "a project's actions take the place of the delegate");
  leaveBeside(store, "delegate");
  assert.equal(actionsClosed, 0, "and stay when that one is left");
  show("delegate");
  assert.deepEqual([closed, actionsClosed], [2, 1], "the newest wins the other way round too");
});

test("inspector sheet reopens only after its outstanding dismissal, so one event settles it", () => {
  const { store, log, open, run } = inspectorHarness();
  store.setHost("sheet");
  open("a");
  store.sheetWillAppear();
  store.setHost("column");
  assert.equal(store.isSheetOpen(), false);
  store.setHost("sheet");
  assert.equal(store.isSheetOpen(), false, "UIKit is still dismissing the first sheet");
  store.closeAndRun(run("pair"));
  assert.deepEqual(log, ["close a"]);
  store.sheetDismissed();
  assert.deepEqual(log, ["close a", "pair"]);
  assert.equal(store.isSheetOpen(), false);

  open("b");
  store.sheetWillAppear();
  store.closeAndRun(run("stale"));
  open("c");
  assert.equal(store.isSheetOpen(), false);
  store.sheetDismissed();
  assert.equal(store.isSheetOpen(), true, "the pane wanted now opens once the old one has gone");
  assert.equal(store.getShown()?.owner, "c");
  assert.equal(log.includes("stale"), false);
});

test("inspector content has one host while rotation moves it between sheet and column", () => {
  const { store, open } = inspectorHarness();
  store.setHost("sheet");
  open("a");
  store.sheetWillAppear();
  store.setHost("column");
  assert.equal(store.isOpen(), true);
  assert.equal(store.isSheetGone(), false, "the closing sheet still owns the content");
  store.sheetDismissed();
  assert.equal(store.isSheetGone(), true, "now the column may mount it");
  assert.equal(store.getShown()?.owner, "a");
  store.setHost("sheet");
  assert.equal(store.isSheetGone(), false, "the sheet takes it back in the same step");
});

test("a sheet UIKit never presented blocks nothing, and a late one still counts as on screen", () => {
  const { store, log, open, run } = inspectorHarness();
  store.setHost("sheet");
  open("a");
  store.closeAndRun(run("pair"));
  assert.deepEqual(log, ["close a", "pair"]);
  assert.equal(store.isSheetGone(), true);

  store.sheetWillAppear();
  store.closeAndRun(run("settings"));
  assert.equal(log.includes("settings"), false);
  store.sheetDismissed();
  assert.equal(log.at(-1), "settings");
});

test("one waiting action runs: the newest, except that nothing replaces a pairing link", () => {
  const { store, log, open, run } = inspectorHarness();
  const closing = (owner: string) => {
    open(owner);
    store.sheetWillAppear();
    store.closeAndRun(run("settings"));
  };
  store.setHost("sheet");
  closing("a");
  store.closeAndRun(run("rename"));
  store.sheetDismissed();
  assert.deepEqual(log, ["close a", "rename"]);

  log.length = 0;
  closing("b");
  store.closeAndRun(run("pair"), { keep: true });
  store.closeAndRun(run("new"));
  open("c");
  assert.equal(store.isOpen(), false, "no pane may open before the pairing link");
  store.sheetDismissed();
  assert.deepEqual(log, ["close b", "close c", "pair"]);
  assert.equal(store.isSheetOpen(), false);
});

test("a swipe that lands on a closing sheet closes the pane once, then runs the action", () => {
  const store = createInspectorStore<string>();
  const log: string[] = [];
  store.setHost("sheet");
  store.publish({ owner: "a", title: "a", content: "a", onClose: () => log.push("close") });
  store.sheetWillAppear();
  store.closeAndRun(() => log.push("pair"));
  store.sheetDismissedByUser();
  assert.deepEqual(log, ["close", "pair"]);
});

test("a screen that renders again before its close commits does not reopen the inspector", () => {
  const store = createInspectorStore<string>();
  const log: string[] = [];
  const pane = (content: string) => ({
    owner: "a",
    title: "a",
    content,
    onClose: () => log.push("close"),
  });
  store.setHost("sheet");
  store.publish(pane("one"));
  store.closeAndRun(() => log.push("pair"));
  store.publish(pane("two"));
  assert.equal(store.isSheetOpen(), false);
  store.retract("a");
  assert.deepEqual(log, ["close", "pair"]);

  store.publish(pane("three"));
  assert.equal(store.isSheetOpen(), true, "opening it again later still works");
});

test("the column reopens only after its hide is reported, however late, so B survives A's hide", () => {
  const { store, log, open } = inspectorHarness();
  store.setHost("column");
  open("a");
  assert.equal(store.isColumnOpen(), true);
  store.columnWillAppear();
  store.close();
  assert.equal(store.getShown()?.owner, "a", "content stays mounted while the column slides out");
  open("b");
  assert.equal(store.isColumnOpen(), false, "UIKit is still hiding A, so it cannot merge the two");
  assert.equal(store.columnHidden(), false, "A's hide is the app's");
  assert.equal(store.isColumnOpen(), true);
  assert.equal(store.getShown()?.owner, "b");
  assert.deepEqual(log, ["close a"]);

  store.columnWillAppear();
  assert.equal(store.columnHidden(), true, "nothing is left over to swallow the user's next hide");
  store.columnClosedByUser();
  assert.deepEqual(log, ["close a", "close b"]);
  assert.equal(store.getShown(), null, "a hidden column keeps no content");
});

test("a column closed before it appears blocks nothing, and a late appearance still waits", () => {
  const { store, open } = inspectorHarness();
  store.setHost("column");
  open("a");
  store.close();
  assert.equal(store.getShown(), null);
  open("b");
  assert.equal(store.isColumnOpen(), true);
  store.close();
  store.columnWillAppear();
  open("c");
  assert.equal(store.isColumnOpen(), false);
  assert.equal(store.columnHidden(), false);
  assert.equal(store.isColumnOpen(), true);
});

test("a column UIKit hides while a window narrows hands its pane to the sheet", () => {
  const { store, log, open } = inspectorHarness();
  store.setHost("column");
  open("a");
  store.columnWillAppear();
  assert.equal(store.columnHidden(), true);
  store.setHost("sheet");
  assert.equal(store.isSheetOpen(), true);
  assert.equal(store.getShown()?.owner, "a");
  assert.deepEqual(log, []);
});

test("a column change counts only when the user finished it", () => {
  const swipe = createColumnChange();
  swipe.willChange(true, false);
  assert.equal(swipe.didChange(true), true);

  swipe.willChange(true, false);
  swipe.willChange(false, false);
  assert.equal(swipe.didChange(false), false, "cancelled while opening");

  swipe.willChange(false, true);
  swipe.willChange(true, true);
  assert.equal(swipe.didChange(true), false, "cancelled while closing");

  swipe.willChange(false, false);
  swipe.willChange(true, true);
  assert.equal(swipe.didChange(false), false, "a late hide cannot close a column reopened since");

  swipe.willChange(true, true);
  assert.equal(swipe.didChange(true), false, "a late appearance cannot reopen what the app closed");
});

test("a project's pane never stays beside a thread of another project, nor for a project that is gone", () => {
  const pane = { project: "a" };
  const open = ["a", "b"];
  assert.equal(paneAfter(pane, "a", "a", open), pane, "another thread of the same project");
  assert.equal(paneAfter(pane, null, null, open), pane, "opened from the list, without a thread");
  assert.equal(
    paneAfter(pane, "b", "b", open),
    pane,
    "opened from the list, beside another's thread",
  );
  assert.equal(paneAfter(pane, "b", "a", open), pane, "its own thread is opened next");
  for (const after of ["b", null]) assert.equal(paneAfter(pane, "a", after, open), null);
  assert.equal(paneAfter(pane, "a", "a", ["b"]), null, "archived or removed");
});

test("an action has a place only once the person chose one, or while there is known to be just one", () => {
  const copies = [{ id: "c1", branch: "lever/c1", unavailable: null }];
  assert.equal(chosenPlace(undefined, [], true), null);
  assert.equal(chosenPlace(undefined, [], false), undefined, "read before, or being read");
  for (const now of [copies, undefined]) assert.equal(chosenPlace(undefined, now, true), undefined);
  assert.equal(chosenPlace("c1", copies, false), "c1");
  for (const now of [[], undefined])
    assert.equal(chosenPlace("c1", now, true), undefined, "a copy that is gone is not the folder");
  for (const now of [[], copies, undefined]) assert.equal(chosenPlace(null, now, false), null);
});

function actionRun(id: string, action: string, copy: string | null, status: string, mine = true) {
  const run = { id, project: "p", action, copy, status, elapsed_ms: 0, exit_code: null };
  return {
    run,
    mine,
    seen: false,
    lost: status === "lost",
    stopping: false,
    unsure: false,
  } as ActionRun;
}

test("every run of this device has a row to be read in, whatever is chosen or was removed", () => {
  const places = [null, "c1", "c2"];
  const runs = ["test", "gone"].flatMap((action) =>
    places.flatMap((copy) =>
      ["failed", "succeeded", "running", "lost"].map((status) =>
        actionRun(`${action} ${copy} ${status}`, action, copy, status),
      ),
    ),
  );
  for (const chosen of [undefined, ...places]) {
    const row = runsInRow(runs, "test", chosen);
    const removed = removedRuns(runs, [{ id: "test" }], undefined, []);
    assert.equal(new Set([...row, ...removed]).size, runs.length);
    if (chosen !== undefined)
      assert.equal(row.find(({ run }) => run.status !== "running")!.run.copy, chosen);
  }
  const other = actionRun("other", "gone", null, "failed", false);
  assert.deepEqual(removedRuns([other], [], undefined, []), []);
  assert.deepEqual(removedRuns([other], [], undefined, [{ maybe: "other" }]), [other]);
  const wrong = ({ run }: ActionRun) => run.status === "failed";
  const row = runsInRow(runs, "test", null);
  assert.ok(wrong(headline(row, wrong)!), "a failure that nobody has read of");
  assert.equal(
    headline(
      row.map((item) => ({ ...item, seen: true })),
      wrong,
    )!.run.status,
    "running",
  );
});

test("what was reviewed is what runs: another command, or perhaps another folder, is looked at again", () => {
  const action = { id: "test", name: "Test", command: "make", copy_setup: false };
  const shown = { id: "test", command: "make", revision: "r1" };
  for (const place of [null, "c1", undefined]) {
    assert.equal(needsReview(shown, action, "r1", place), undefined);
    assert.equal(needsReview(shown, { ...action, command: "rm" }, "r2", place), "command");
  }
  assert.equal(needsReview(shown, action, "r2", null), "folder");
  assert.equal(needsReview(shown, action, "r2", "c1"), undefined, "a copy is one folder");
});

test("every ask is in one row, under the name and command it was made with", () => {
  const listed = { id: "test", name: "Publish", command: "pnpm publish", copy_setup: false };
  const ask = (id: number, action: string, name: string, command: string) =>
    ({
      id,
      action,
      copy: null,
      as: { name, command },
      ask: { status: "asked" },
      seen: false,
    }) as const;
  const now = ask(1, "test", "Publish", "pnpm publish");
  const before = ask(2, "test", "Test", "pnpm test");
  const renamed = ask(4, "test", "Test", "pnpm publish");
  const edited = ask(5, "test", "Publish", "pnpm test");
  const asks = [now, before, ask(3, "gone", "Build", "make"), renamed, edited];
  const opened = { id: "test", command: "pnpm test" };
  assert.deepEqual(asksInRow(asks, listed, undefined), [now]);
  assert.deepEqual(asksInRow(asks, listed, opened), [edited], "the row still shows that command");
  for (const open of [undefined, opened]) {
    const rows = [...asksInRow(asks, listed, open), ...strayAsks(asks, [listed], open)];
    assert.deepEqual(rows.map(({ id }) => id).sort(), [1, 2, 3, 4, 5]);
  }
});

test("no two copies in one list have the same name", () => {
  const branch = null;
  const copies = [
    { id: "abcdef01", branch },
    { id: "abcdef02", branch },
    { id: "123456", branch },
    { id: "9", branch: "main" },
    { id: "8", branch: "Separate copy" },
  ];
  const names = [...copyNames(copies).values()];
  assert.equal(new Set(names).size, copies.length);
  assert.deepEqual(
    [names[0], names[2], names[3]],
    ["Separate copy · abcdef01", "Separate copy · 123456", "main"],
  );
  assert.deepEqual([...copyNames([{ id: "abc", branch }]).values()], ["Separate copy"]);
});
