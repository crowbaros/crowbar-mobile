import assert from "node:assert/strict";
import test from "node:test";
import type { ChangedFile } from "@crowbar/contracts";
import {
  createChangesLoader,
  createTextLoader,
  type InspectorChangesState,
  type InspectorTextState,
} from "../src/features/inspectorLoader.ts";
import { createInspectorStore } from "../src/layout/inspectorStore.ts";
import { createSidebarSwipe } from "../src/layout/sidebarSwipe.ts";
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
  isTopThread,
  resetToThreadRoutes,
  resetToThreadsRoot,
} from "../src/router/state.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

  const leftThread = resetToThreadsRoot(threadWithSettings.routes);
  assert.deepEqual(leftThread, {
    index: 0,
    routes: [{ key: "threads-root", name: "Threads" }],
  });

  assert.equal(isTopThread(threadWithSettings, "t-1"), false);
  assert.equal(
    isTopThread(
      {
        routes: [
          { key: "threads-root", name: "Threads" },
          { key: "thread-a", name: "Thread", params: { id: "t-1" } },
          { key: "new-a", name: "New" },
        ],
      },
      "t-1",
    ),
    false,
  );
  assert.equal(
    isTopThread(
      {
        routes: [
          { key: "threads-root", name: "Threads" },
          { key: "thread-a", name: "Thread", params: { id: "t-1" } },
        ],
      },
      "t-1",
      "thread-a",
    ),
    true,
  );
  assert.equal(
    isTopThread(
      {
        routes: [
          { key: "threads-root", name: "Threads" },
          { key: "thread-reopened", name: "Thread", params: { id: "t-1" } },
        ],
      },
      "t-1",
      "thread-a",
    ),
    false,
  );
  assert.equal(
    isTopThread(
      {
        routes: [
          { key: "threads-root", name: "Threads" },
          { key: "thread-b", name: "Thread", params: { id: "t-2" } },
        ],
      },
      "t-1",
    ),
    false,
  );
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

test("inspector store holds other presentations until UIKit has dismissed the sheet", () => {
  const store = createInspectorStore<string>();
  const log: string[] = [];
  const pane = (owner: string) => ({
    owner,
    title: owner,
    content: owner,
    onClose: () => {
      log.push(`close ${owner}`);
      store.retract(owner);
    },
  });

  store.publish(pane("a"));
  store.requestSheet(true);
  store.closeAndRun(() => log.push("present"));
  assert.deepEqual(log, ["close a"]);
  assert.equal(store.isOpen(), false);
  assert.equal(store.getShown()?.owner, "a", "content stays mounted while the sheet animates out");
  store.sheetDismissed();
  assert.deepEqual(log, ["close a", "present"]);
  assert.equal(store.getShown(), null);

  store.publish(pane("b"));
  store.requestSheet(true);
  store.sheetDismissedByUser();
  assert.equal(store.isOpen(), false);
  assert.equal(log.at(-1), "close b", "a native swipe reaches the screen that owns the pane");

  store.publish(pane("c"));
  store.requestSheet(true);
  store.retract("c");
  store.closeAndRun(() => log.push("stale"));
  store.publish(pane("d"));
  store.requestSheet(true);
  store.sheetDismissed();
  assert.equal(store.isSheetGone(), false, "UIKit re-presents a pane reopened mid-dismissal");
  assert.equal(log.includes("stale"), false);

  store.close();
  store.sheetDismissed();
  assert.equal(log.at(-1), "settings");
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
  store.allowSheet(true);
  store.publish(pane("one"));
  store.closeAndRun(() => log.push("pair"));
  store.publish(pane("two"));
  assert.equal(store.isSheetOpen(), false);
  store.retract("a");
  assert.deepEqual(log, ["close", "pair"]);

  store.publish(pane("three"));
  assert.equal(store.isSheetOpen(), true, "opening it again later still works");
});

test("sidebar follows a finished swipe, not a cancelled one or the app's own change", () => {
  const swipe = createSidebarSwipe();
  swipe.willChange(true, false);
  assert.equal(swipe.didChange(true), true);

  swipe.willChange(true, false);
  swipe.willChange(false, false);
  assert.equal(swipe.didChange(false), false, "cancelled while opening");

  swipe.willChange(false, true);
  swipe.willChange(true, true);
  assert.equal(swipe.didChange(true), false, "cancelled while closing");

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
  assert.equal(collapsed(1194, true), false);
});
