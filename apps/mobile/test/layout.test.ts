import assert from "node:assert/strict";
import test from "node:test";
import type { ChangedFile, Snapshot, Thread } from "@crowbar/contracts";
import {
  createChangesLoader,
  createTextLoader,
  type InspectorChangesState,
  type InspectorTextState,
} from "../src/features/inspectorLoader.ts";
import { rootSelection, threadExit } from "../src/features/threadOrder.ts";
import { createColumnChange } from "../src/layout/columnChange.ts";
import { connectionCopy, SettledConnection } from "../src/layout/connection.ts";
import type { ImageState } from "@crowbar/client-runtime";
import { createImageViewer } from "../src/layout/imageViewer.ts";
import { createInspectorStore } from "../src/layout/inspectorStore.ts";
import {
  classifyWidth,
  collapsesHeaderActions,
  deriveWorkspaceMetrics,
  EXPANDED_MIN_WIDTH,
  MEDIUM_MIN_WIDTH,
  MIN_DETAIL_WIDTH,
} from "../src/layout/widthClass.ts";
import {
  activeThreadFromState,
  hasModalRoute,
  resetAfterThread,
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

test("wide layouts fill the detail pane in the order the list shows", () => {
  const row = (id: string, project: string | null, updated: number, archived = false) =>
    thread(id, id, { project, updated: String(updated), archived });
  const snapshot = (...threads: Thread[]): Snapshot => ({ projects: [], threads, turns: [] });
  const list = [row("a1", "a", 9), row("b1", "b", 8), row("a2", "a", 7), row("old", "a", 10, true)];

  assert.equal(rootSelection(snapshot(...list), undefined).open, "a1");
  assert.equal(threadExit(snapshot(...list), "a1", "archive", true)?.next[0], "a2");
  assert.equal(threadExit(snapshot(...list), "a2", "unread", true)?.next[0], "b1");
  assert.equal(threadExit(snapshot(...list), "b1", "archive", true)?.next[0], "a2");
  assert.equal(threadExit(snapshot(...list), "a1", "archive", false)?.next[0], undefined);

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
});

test("inspector text loader rejects stale page-0 responses and preserves pages across reconnect", async () => {
  const pending: Array<ReturnType<typeof deferred<{ text: string; next_offset: number | null }>>> =
    [];
  const states: InspectorTextState[] = [];
  const loader = createTextLoader(
    () => {
      const next = deferred<{ text: string; next_offset: number | null }>();
      pending.push(next);
      return next.promise;
    },
    (state) => states.push(state),
  );

  const auto = loader.ensureLoaded();
  assert.equal(states.at(-1)?.status, "loading");

  const manualFirst = loader.loadMoreOrRefresh();
  pending[1]!.resolve({ text: "first", next_offset: 5 });
  await manualFirst;
  assert.equal(states.at(-1)?.text, "first");
  assert.equal(states.at(-1)?.nextOffset, 5);

  const manualSecond = loader.loadMoreOrRefresh();
  pending[2]!.resolve({ text: "second", next_offset: null });
  await manualSecond;
  assert.equal(states.at(-1)?.text, "firstsecond");
  assert.equal(states.at(-1)?.nextOffset, null);

  pending[0]!.resolve({ text: "stale", next_offset: 5 });
  await auto;
  assert.equal(states.at(-1)?.text, "firstsecond");
  assert.equal(states.at(-1)?.nextOffset, null);

  const countBeforeReconnect = pending.length;
  await loader.ensureLoaded();
  assert.equal(pending.length, countBeforeReconnect);
});

test("inspector changes loader exposes loading and error states instead of empty results", async () => {
  const states: InspectorChangesState[] = [];
  let fail = true;
  const loader = createChangesLoader(
    async (): Promise<readonly ChangedFile[]> => {
      if (fail) throw new Error("offline");
      return [{ path: "src/RouteCard.tsx", kind: "modified" }];
    },
    (state) => states.push(state),
  );

  await loader.ensureLoaded();
  assert.equal(states[0]?.status, "loading");
  assert.equal(states.at(-1)?.status, "error");
  assert.match(states.at(-1)?.error ?? "", /Could not read the changed files/);

  fail = false;
  await loader.refresh();
  assert.equal(states.at(-1)?.status, "ready");
  assert.equal(states.at(-1)?.files?.length, 1);
});

test("inspector loader recovers cleanly when cancelled mid-load and reseeded after remount", async () => {
  const pending: Array<ReturnType<typeof deferred<{ text: string; next_offset: number | null }>>> =
    [];
  let cached: InspectorTextState | undefined;
  const first = createTextLoader(
    () => {
      const next = deferred<{ text: string; next_offset: number | null }>();
      pending.push(next);
      return next.promise;
    },
    (next) => {
      if (next.status === "ready") cached = next;
    },
  );

  const interrupted = first.ensureLoaded();
  first.cancel();
  pending[0]!.resolve({ text: "dropped", next_offset: null });
  await interrupted;
  assert.equal(cached, undefined);

  const states: InspectorTextState[] = [];
  const second = createTextLoader(
    () => {
      const next = deferred<{ text: string; next_offset: number | null }>();
      pending.push(next);
      return next.promise;
    },
    (next) => {
      if (next.status === "ready") cached = next;
      states.push(next);
    },
    cached,
  );

  const resumed = second.ensureLoaded();
  assert.equal(pending.length, 2);
  pending[1]!.resolve({ text: "recovered", next_offset: null });
  await resumed;
  assert.equal(states.at(-1)?.status, "ready");
  assert.equal(states.at(-1)?.text, "recovered");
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

test("header actions collapse by the width the detail really has", () => {
  const collapsed = (width: number, inspectorOpen: boolean, inset = 0) =>
    collapsesHeaderActions(deriveWorkspaceMetrics(width, 800, inset), inspectorOpen);
  assert.equal(collapsed(390, false), true);
  assert.equal(collapsed(700, false), false);
  assert.equal(collapsed(956, false, 124), false);
  assert.equal(collapsed(980, false), false);
  assert.equal(collapsed(980, true), true, "a 360pt detail beside the inspector");
  assert.equal(collapsed(1376, true), true, "any bar beside an inspector column");
});
