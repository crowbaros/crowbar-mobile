import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, FlatList, SectionList, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Request, Turn } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import {
  Button,
  ComposerBar,
  Copy,
  GroupedItemFrame,
  KeyboardPage,
  ListRow,
  MenuPill,
  Notice,
  PromptCard,
  SectionHeader,
  SegmentedControl,
  StatusDot,
  StatusPill,
  SwipeableRow,
  styles,
  type MenuItem,
  type SwipeAction,
} from "../components/ui";
import { promptForText } from "../layout/platform";
import { ConnectionTitle, StorageNotice, useAction, useMachine } from "../layout/session";
import { Inspector, useWorkspaceLayout } from "../layout/workspace";
import { leaveThread, openNewThread, openSettings, selectThread } from "../router/navigation";
import { headerActions, sidebarToggle, type HeaderAction } from "../router/headerItems";
import type { Screen } from "../router/routes";
import { useAutoSelect, useThreadExit } from "./autoSelect";
import { useChoices } from "./choices";
import {
  activity,
  decodeOptionId,
  encodeOptionId,
  grouped,
  historyPager,
  type HistoryPage,
  namedOption,
  NULL_MENU_ID,
  relativeActivity,
  replyControls,
  seenForOpenThread,
} from "./content";
import { InspectorView, type InspectorPayload } from "./Inspector";
import { TurnView } from "./Turn";
import { PromptView } from "./Prompts";
import { promptAccess } from "./promptAccess";

const THREAD_FILTER_OPTIONS = [
  { value: "current" as const, label: "Current" },
  { value: "archived" as const, label: "Archived" },
];

export function ThreadListContent({
  onSelectThread,
  onLeaveThread,
  selectedThreadId,
  inSidebar = false,
}: {
  readonly onSelectThread: (id: string) => void;
  readonly onLeaveThread?: (id: string, reason: "archive" | "unread") => () => void;
  readonly selectedThreadId?: string | null;
  readonly inSidebar?: boolean;
}) {
  const { machine, snapshot, drafts, live, operate, transport } = useMachine();
  const {
    threadArchivedFilter: archived,
    setThreadArchivedFilter: setArchived,
    getThreadListOffset,
    setThreadListOffset,
  } = useWorkspaceLayout();
  const { run, busy, error } = useAction();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const insets = useSafeAreaInsets();
  const listRef = useRef<SectionList<(typeof snapshot.threads)[number]>>(null);
  const pendingRestoreRef = useRef<number | null>(null);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- refresh relative activity clock periodically while active and on foreground return
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    function start() {
      if (timer !== null) return;
      timer = setInterval(() => setNowMs(Date.now()), 60_000);
    }
    function stop() {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    }
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setNowMs(Date.now());
        start();
      } else {
        stop();
      }
    });
    return () => {
      stop();
      sub.remove();
    };
  }, []);

  function tryRestoreList() {
    const target = pendingRestoreRef.current;
    if (target === null) return;
    if (contentHeightRef.current <= 0 || viewportHeightRef.current <= 0) return;
    const maxScroll = Math.max(0, contentHeightRef.current - viewportHeightRef.current);
    listRef.current
      ?.getScrollResponder()
      ?.scrollTo({ y: Math.min(target, maxScroll), animated: false });
    if (maxScroll >= target) {
      pendingRestoreRef.current = null;
    }
  }

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- restore saved list scroll offset when switching Current/Archived filters or mounting
  useLayoutEffect(() => {
    const target = getThreadListOffset(archived);
    if (target <= 0) {
      pendingRestoreRef.current = null;
      listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
      return;
    }
    pendingRestoreRef.current = target;
    listRef.current?.getScrollResponder()?.scrollTo({ y: target, animated: false });
  }, [archived, getThreadListOffset]);

  const canOperate = live && operate && transport !== "revoked" && !busy;

  return (
    <View
      style={{
        flex: 1,
        paddingTop: inSidebar ? insets.top : 0,
        paddingLeft: insets.left,
        paddingRight: inSidebar ? 0 : insets.right,
      }}
    >
      <View style={[styles.page, { gap: 12, flex: 1, paddingTop: 12, paddingBottom: 0 }]}>
        <StorageNotice />
        <SegmentedControl
          options={THREAD_FILTER_OPTIONS}
          value={archived ? "archived" : "current"}
          onChange={(next) => setArchived(next === "archived")}
        />
        <Notice text={error} />
        <SectionList
          ref={listRef}
          sections={grouped(snapshot, archived)}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
          onLayout={(event) => {
            viewportHeightRef.current = event.nativeEvent.layout.height;
            tryRestoreList();
          }}
          onTouchStart={() => {
            pendingRestoreRef.current = null;
          }}
          onScrollBeginDrag={() => {
            pendingRestoreRef.current = null;
          }}
          onScrollToTop={() => {
            pendingRestoreRef.current = null;
          }}
          onScroll={(event) => {
            if (pendingRestoreRef.current === null) {
              setThreadListOffset(archived, event.nativeEvent.contentOffset.y);
            }
          }}
          scrollEventThrottle={64}
          onContentSizeChange={(_w, contentHeight) => {
            contentHeightRef.current = contentHeight;
            tryRestoreList();
          }}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} topSpacing />}
          renderItem={({ item, index, section }) => {
            const hasDraft = drafts.has("thread:" + item.id);
            const timestamp = relativeActivity(item.updated, nowMs);
            const subtitle = [item.model, hasDraft && "Draft", timestamp]
              .filter(Boolean)
              .join(" · ");
            const statusText = activity(item);
            const needsAttention = item.pending.length > 0;
            const waitingDesktop = !needsAttention && item.desktop_waiting.length > 0;
            const leading = item.unread ? (
              <StatusDot tone="unread" />
            ) : needsAttention || waitingDesktop ? (
              <StatusDot tone="warn" />
            ) : item.working ? (
              <StatusDot tone="working" />
            ) : undefined;
            const statusPill = needsAttention ? (
              <StatusPill label="Needs you" tone="warn" />
            ) : waitingDesktop ? (
              <StatusPill label="Desktop" tone="warn" />
            ) : item.working ? (
              <StatusPill label="Working" tone="working" />
            ) : undefined;

            const swipeActions: SwipeAction[] = canOperate
              ? [
                  ...(!item.unread && !item.archived
                    ? [
                        {
                          id: "mark_unread",
                          label: "Unread",
                          icon: "envelope.badge",
                          tone: "accent" as const,
                          onPress: () => {
                            onLeaveThread?.(item.id, "unread")();
                            void run(async () => {
                              await machine.request({ type: "mark_unread", thread: item.id });
                            });
                          },
                        },
                      ]
                    : []),
                  {
                    id: "archive",
                    label: item.archived ? "Restore" : "Archive",
                    icon: item.archived ? "tray.and.arrow.up" : "archivebox",
                    tone: "neutral" as const,
                    onPress: () => {
                      const leave = item.archived ? undefined : onLeaveThread?.(item.id, "archive");
                      void run(async () => {
                        await machine.request({
                          type: "archive",
                          thread: item.id,
                          archived: !item.archived,
                        });
                        leave?.();
                      });
                    },
                  },
                ]
              : [];

            return (
              <GroupedItemFrame first={index === 0} last={index === section.data.length - 1}>
                <SwipeableRow actions={swipeActions} disabled={!canOperate}>
                  <ListRow
                    title={item.title || "Untitled thread"}
                    subtitle={subtitle || undefined}
                    statusLabel={statusText || undefined}
                    leading={leading}
                    meta={inSidebar ? statusPill : undefined}
                    trailing={inSidebar ? undefined : statusPill}
                    selected={inSidebar ? selectedThreadId === item.id : undefined}
                    selectionStyle={inSidebar ? "highlight" : "checkmark"}
                    chevron={!inSidebar}
                    onPress={() => onSelectThread(item.id)}
                  />
                </SwipeableRow>
              </GroupedItemFrame>
            );
          }}
          ListEmptyComponent={
            <Copy kind="note" style={{ paddingHorizontal: 8, paddingTop: 12 }}>
              {!live
                ? "No saved threads here."
                : archived
                  ? "No archived threads."
                  : operate
                    ? "Start a thread to ask the Agent."
                    : "Threads started on your machine will appear here."}
            </Copy>
          }
        />
      </View>
    </View>
  );
}

export function Threads({ navigation, route }: Screen<"Threads">) {
  const { drafts, live, operate, transport } = useMachine();
  const { pending } = useAutoSelect({ navigation, route });
  const { metrics, sidebarOpen, toggleSidebar } = useWorkspaceLayout();
  const insets = useSafeAreaInsets();
  const canStartNew = operate && transport !== "revoked";
  const newLabel = drafts.has("new") ? "Continue new thread" : "New thread";

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Settings, New thread, or Sidebar toggle into native navigation header
  useLayoutEffect(() => {
    navigation.setOptions({
      title: metrics.showSidebar ? "" : "Threads",
      headerTitle: sidebarOpen
        ? undefined
        : () => (
            <ConnectionTitle
              title="Threads"
              barButtons={!metrics.showSidebar && canStartNew ? 2 : 1}
              onSettings={() => openSettings(navigation)}
            />
          ),
      ...sidebarToggle(metrics.canToggleSidebar ? toggleSidebar : undefined),
      ...headerActions(
        metrics.showSidebar
          ? []
          : [
              ...(canStartNew
                ? [
                    {
                      id: "new",
                      label: newLabel,
                      icon: "square.and.pencil",
                      onPress: () => openNewThread(navigation),
                    },
                  ]
                : []),
              {
                id: "settings",
                label: "Settings",
                icon: "gearshape",
                onPress: () => openSettings(navigation),
              },
            ],
        { collapsed: false, menuLabel: "Thread list actions" },
      ),
    });
  }, [
    navigation,
    metrics.showSidebar,
    sidebarOpen,
    metrics.canToggleSidebar,
    toggleSidebar,
    canStartNew,
    newLabel,
  ]);

  if (metrics.showSidebar) {
    if (pending) return null;
    return (
      <View
        style={{
          flex: 1,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <View style={[styles.page, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
          <Copy kind="title" accessibilityRole="header">
            {live ? "No current threads" : "No saved threads"}
          </Copy>
          <Copy kind="note">
            {operate
              ? "Ask the Agent to work on your machine."
              : "Threads started on your machine will appear here."}
          </Copy>
          {operate && transport !== "revoked" && (
            <Button
              title={drafts.has("new") ? "Continue draft" : "Start a thread"}
              variant="primary"
              onPress={() => openNewThread(navigation)}
            />
          )}
        </View>
      </View>
    );
  }

  return <ThreadListContent onSelectThread={(id) => selectThread(navigation, id)} />;
}

export function Thread({ navigation, route }: Screen<"Thread">) {
  const { id, auto } = route.params;
  const {
    machine,
    snapshot,
    snapshotVersion,
    cursor,
    live,
    operate,
    drafts,
    unsavedDrafts,
    registration,
    transport,
  } = useMachine();
  const { metrics, headerActionsCollapsed, sidebarOpen, toggleSidebar, closeInspectorAndRun } =
    useWorkspaceLayout();
  const threadExit = useThreadExit();
  const [inspected, setInspected] = useState<InspectorPayload | null>(null);
  const theme = useTheme();
  const thread = snapshot.threads.find((t) => t.id === id);
  const turns = snapshot.turns.filter((t) => t.thread === id);
  const { field, action, stopTurn } = replyControls(live ? turns.at(-1) : undefined);
  const {
    instances,
    loading: choicesLoading,
    failed: choicesFailed,
    retry: retryChoices,
  } = useChoices(thread?.project ?? null, id);
  const key = "thread:" + id;
  const text = drafts.get(key) ?? "";
  const { run, busy, pending, error } = useAction();
  const list = useRef<FlatList<Turn>>(null);
  const [readingBack, setReadingBack] = useState(false);
  const follow = useRef(true);
  const draggingRef = useRef(false);
  const momentumRef = useRef(false);
  const scrollInteractionGenRef = useRef(0);
  const scrollMetricsRef = useRef({ offset: 0, content: 0, viewport: 0 });
  const suppressSeenRef = useRef(false);
  const focused = useIsFocused();
  const header = useHeaderHeight();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [page, setPage] = useState<HistoryPage>({ status: "ready" });
  const loading = live && page.status === "loading";
  const loadError = live && page.status === "failed" ? "Could not load this conversation." : "";
  const [seenError, setSeenError] = useState("");
  const visibleSeenError = thread?.unread === false ? "" : seenError;
  const [shouldMarkSeen] = useState(seenForOpenThread);
  const pagerRef = useRef<ReturnType<typeof historyPager> | null>(null);

  function engage() {
    if (auto) navigation.setParams({ auto: undefined });
  }

  function updateThread(request: Request) {
    engage();
    void run(async () => {
      await machine.request(request);
    });
  }

  const hasThread = Boolean(thread);
  const threadTitle = thread?.title ?? "";
  const threadArchived = Boolean(thread?.archived);
  const menuDisabled = !live || !operate || busy;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync thread title, sidebar toggle, and native overflow menu into navigation header
  useLayoutEffect(() => {
    // Mark unread doesn't count, because the thread is about to be left unread.
    function opened() {
      if (auto) navigation.setParams({ auto: undefined });
    }

    function rename() {
      opened();
      closeInspectorAndRun(() => {
        promptForText({
          title: "Rename thread",
          defaultValue: threadTitle,
          confirmLabel: "Rename",
          appearance: theme.mode,
          onConfirm: (nextTitle) => {
            if (nextTitle !== threadTitle) {
              void run(async () => {
                await machine.request({ type: "rename", thread: id, title: nextTitle });
              });
            }
          },
        });
      });
    }

    function markUnread() {
      void run(async () => {
        suppressSeenRef.current = true;
        try {
          await machine.request({ type: "mark_unread", thread: id });
          leaveThread(navigation, id, route.key, threadExit(id, "unread"));
        } catch (reason) {
          suppressSeenRef.current = false;
          throw reason;
        }
      });
    }

    function toggleArchived() {
      opened();
      void run(async () => {
        await machine.request({ type: "archive", thread: id, archived: !threadArchived });
        const reason = threadArchived ? "restore" : "archive";
        leaveThread(navigation, id, route.key, threadExit(id, reason));
      });
    }

    const actions: HeaderAction[] =
      operate && hasThread
        ? [
            {
              id: "rename",
              label: "Rename thread",
              icon: "pencil",
              disabled: menuDisabled,
              onPress: rename,
            },
            ...(threadArchived
              ? []
              : [
                  {
                    id: "mark_unread",
                    label: "Mark unread",
                    icon: "envelope.badge",
                    disabled: menuDisabled,
                    onPress: markUnread,
                  },
                ]),
            {
              id: "archive",
              label: threadArchived ? "Restore thread" : "Archive thread",
              icon: threadArchived ? "tray.and.arrow.up" : "archivebox",
              disabled: menuDisabled,
              onPress: toggleArchived,
            },
          ]
        : [];

    navigation.setOptions({
      title: threadTitle || "Thread",
      headerTitle: sidebarOpen
        ? undefined
        : () => (
            <ConnectionTitle
              title={threadTitle || "Thread"}
              barButtons={
                1 + (headerActionsCollapsed ? Math.min(1, actions.length) : actions.length)
              }
              onSettings={() => closeInspectorAndRun(() => openSettings(navigation))}
            />
          ),
      animation: metrics.showSidebar ? "none" : "default",
      headerBackVisible: !metrics.showSidebar,
      gestureEnabled: !metrics.showSidebar,
      ...sidebarToggle(metrics.canToggleSidebar ? toggleSidebar : undefined),
      ...headerActions(actions, {
        collapsed: headerActionsCollapsed,
        menuLabel: "Thread actions",
      }),
    });
  }, [
    navigation,
    machine,
    id,
    auto,
    route.key,
    hasThread,
    threadTitle,
    threadArchived,
    theme.mode,
    operate,
    menuDisabled,
    metrics.showSidebar,
    metrics.canToggleSidebar,
    headerActionsCollapsed,
    sidebarOpen,
    toggleSidebar,
    closeInspectorAndRun,
    run,
    threadExit,
  ]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to OS AppState foreground changes
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- dispatch remote Seen acknowledgement when an unread thread is active in foreground
  useEffect(() => {
    if (!focused) {
      suppressSeenRef.current = false;
      return;
    }
    if (suppressSeenRef.current) return;
    if (shouldMarkSeen(thread?.unread, !auto && live && focused && foreground && operate)) {
      void machine.request({ type: "seen", thread: id }).catch(() => {
        if (machine.getState().snapshot.threads.some((t) => t.id === id && t.unread)) {
          setSeenError("Could not mark as read. Reopen this thread to try again.");
        }
      });
    }
  }, [machine, id, auto, live, focused, foreground, operate, thread?.unread, shouldMarkSeen]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind thread history pager lifecycle to machine/thread identity
  useLayoutEffect(() => {
    const pager = historyPager((before) => machine.history(id, before), setPage);
    pagerRef.current = pager;
    return () => {
      pager.cancel();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [machine, id]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- trigger history page fetch when connection becomes live or snapshot refreshes
  useLayoutEffect(() => {
    const pager = pagerRef.current;
    if (live && pager) void pager.resume(snapshotVersion);
    return () => pager?.cancel();
  }, [live, snapshotVersion, machine, id]);

  function send() {
    engage();
    const startGen = scrollInteractionGenRef.current;
    void run(
      async () => {
        const reply = await machine.request({
          type: "send",
          target: { type: "thread", thread: id },
          text,
        });
        if ((reply.type !== "sent" && reply.type !== "queued") || reply.thread !== id) {
          throw new Error();
        }
        if (machine.getState().drafts.get(key) === text) machine.draft(key, "");
        if (scrollInteractionGenRef.current === startGen && !draggingRef.current) {
          momentumRef.current = false;
          follow.current = true;
          setReadingBack(false);
          list.current?.scrollToEnd({ animated: true });
        }
      },
      undefined,
      "send",
    );
  }

  function stopCurrentTurn() {
    if (!stopTurn) return;
    engage();
    void run(
      async () => {
        await machine.request({
          type: "stop",
          thread: id,
          turn: stopTurn,
        });
      },
      undefined,
      "stop",
    );
  }

  const showComposer = Boolean(thread && operate && !thread.archived && transport !== "revoked");
  const currentInstance = instances.find((i) => i.id === thread?.instance);
  const pickerInstance = currentInstance ?? instances[0];
  const currentModel = currentInstance?.models.find((m) => m.id === thread?.model);

  const harnessItems: MenuItem[] = instances.map((i) => ({
    ...namedOption(i),
    selected: i.id === currentInstance?.id,
    disabled: !i.models.some((m) => m.id.trim()),
  }));

  const modelItems: MenuItem[] = (pickerInstance?.models ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      ...namedOption(m),
      selected: Boolean(currentInstance) && m.id === thread?.model,
    }));

  const effortItems: MenuItem[] = currentModel
    ? [
        { id: NULL_MENU_ID, title: "Default", selected: !thread?.effort },
        ...currentModel.efforts.map((e) => ({
          id: encodeOptionId(e.id),
          title: e.label,
          selected: e.id === thread?.effort,
        })),
      ]
    : [];
  const activeEffortLabel =
    currentModel?.efforts.find((e) => e.id === thread?.effort)?.label ??
    (thread?.effort || "Default");

  const modeItems: MenuItem[] = (currentInstance?.modes ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      id: m.id,
      title: m.label,
      selected: m.id === thread?.mode,
    }));
  const activeModeLabel =
    currentInstance?.modes.find((m) => m.id === thread?.mode)?.label ??
    (thread?.mode || "Choose access");

  const composerDisabled = !live || busy;
  const missingHarness =
    !choicesLoading && Boolean(thread?.instance) && !currentInstance && instances.length > 0;
  const showHarnessPill = instances.length > 1 || (instances.length > 0 && !currentInstance);

  function syncFollowFromOffset(offsetY: number, contentHeight: number, viewportHeight: number) {
    scrollMetricsRef.current = {
      offset: offsetY,
      content: contentHeight,
      viewport: viewportHeight,
    };
    const atBottom = offsetY + viewportHeight >= contentHeight - 64;
    if (draggingRef.current || momentumRef.current) {
      follow.current = atBottom;
      setReadingBack(!atBottom);
    } else if (atBottom && readingBack) {
      follow.current = true;
      setReadingBack(false);
    }
  }

  return (
    <KeyboardPage headerOffset={header}>
      <Inspector
        open={inspected !== null}
        title={inspected?.title ?? ""}
        onClose={() => setInspected(null)}
      >
        {inspected ? <InspectorView payload={inspected} /> : null}
      </Inspector>
      <StorageNotice />
      <Notice text={visibleSeenError} />
      <View style={{ flex: 1 }} onTouchStart={engage}>
        <FlatList
          data={turns}
          ref={list}
          keyExtractor={(turn) => turn.turn}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 12, gap: 24 }}
          onLayout={(event) => {
            scrollMetricsRef.current.viewport = event.nativeEvent.layout.height;
            if (follow.current && !draggingRef.current && !momentumRef.current) {
              list.current?.scrollToEnd({ animated: false });
            }
          }}
          onContentSizeChange={(_w, contentHeight) => {
            scrollMetricsRef.current.content = contentHeight;
            if (follow.current && !draggingRef.current && !momentumRef.current) {
              list.current?.scrollToEnd({ animated: false });
            } else if (
              !follow.current &&
              !readingBack &&
              scrollMetricsRef.current.viewport > 0 &&
              scrollMetricsRef.current.offset + scrollMetricsRef.current.viewport <
                contentHeight - 64
            ) {
              setReadingBack(true);
            }
          }}
          onScrollBeginDrag={() => {
            scrollInteractionGenRef.current += 1;
            draggingRef.current = true;
            follow.current = false;
          }}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            syncFollowFromOffset(contentOffset.y, contentSize.height, layoutMeasurement.height);
          }}
          onScrollEndDrag={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            syncFollowFromOffset(contentOffset.y, contentSize.height, layoutMeasurement.height);
            draggingRef.current = false;
          }}
          onMomentumScrollBegin={() => {
            momentumRef.current = true;
          }}
          onMomentumScrollEnd={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            syncFollowFromOffset(contentOffset.y, contentSize.height, layoutMeasurement.height);
            momentumRef.current = false;
          }}
          onScrollToTop={() => {
            scrollInteractionGenRef.current += 1;
            draggingRef.current = false;
            momentumRef.current = false;
            follow.current = false;
            setReadingBack(true);
          }}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          ListHeaderComponent={
            <View style={{ gap: 8, alignItems: "center" }}>
              <Notice text={loadError} />
              {live && (page.before || loading || loadError !== "") && (
                <Button
                  title={loading ? "Loading…" : loadError ? "Try again" : "Earlier turns"}
                  variant="ghost"
                  size="compact"
                  loading={loading}
                  onPress={() => {
                    if (page.before) follow.current = false;
                    void pagerRef.current?.load(page.before);
                  }}
                />
              )}
            </View>
          }
          renderItem={({ item }) => (
            <TurnView
              turn={item}
              onInspect={setInspected}
              onExpandDisclosure={() => {
                follow.current = false;
              }}
            />
          )}
          ListEmptyComponent={
            !loading && !loadError ? (
              <Copy kind="note">{live ? "No turns yet." : "No saved turns."}</Copy>
            ) : undefined
          }
          ListFooterComponent={
            thread && (thread.desktop_waiting.length > 0 || thread.pending.length > 0) ? (
              <View style={{ gap: 16, paddingTop: 4 }}>
                {thread.desktop_waiting.map((wait) => (
                  <PromptCard
                    key={wait}
                    kind="desktop-wait"
                    eyebrow="Waiting on desktop"
                    title={wait === "root_ask" ? "Administrator approval" : "Window share"}
                    subtitle="Approve or cancel this request on your CrowbarOS machine."
                  />
                ))}
                {thread.pending.map((prompt) => (
                  <PromptView
                    key={JSON.stringify([cursor?.epoch, prompt.id])}
                    prompt={prompt}
                    thread={id}
                    access={promptAccess(
                      prompt.type,
                      registration.scopes,
                      transport,
                      live && focused && foreground,
                    )}
                  />
                ))}
              </View>
            ) : undefined
          }
        />
        {readingBack && (
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", bottom: 8, left: 0, right: 0, alignItems: "center" }}
          >
            <Button
              title="Latest turn"
              icon="arrow.down"
              variant="secondary"
              size="compact"
              onPress={() => {
                draggingRef.current = false;
                momentumRef.current = false;
                follow.current = true;
                setReadingBack(false);
                list.current?.scrollToEnd({ animated: true });
              }}
            />
          </View>
        )}
      </View>
      {!showComposer && <Notice text={error} />}
      {showComposer && thread && (
        <ComposerBar
          value={text}
          onChangeText={(value) => {
            engage();
            machine.draft(key, value);
          }}
          onFocus={engage}
          inputLabel={
            live ? field : unsavedDrafts.has(key) ? "Unsaved draft" : "Draft saved on this device"
          }
          placeholder={
            live
              ? action === "Steer"
                ? "Steer this turn…"
                : "Reply to Lever…"
              : "Draft saved on this device"
          }
          statusHint={
            !live
              ? unsavedDrafts.has(key)
                ? "Unsaved draft — free up storage"
                : "Draft saved on this device"
              : undefined
          }
          error={error || undefined}
          actionLabel={busy && pending === "send" ? "Working…" : action}
          actionDisabled={!text.trim() || !live || busy}
          actionLoading={busy && pending === "send"}
          onAction={send}
          stopLabel="Stop"
          stopDisabled={!live || busy}
          stopLoading={busy && pending === "stop"}
          onStop={stopTurn ? stopCurrentTurn : undefined}
          toolbar={
            <>
              {showHarnessPill ? (
                <MenuPill
                  label={
                    currentInstance
                      ? currentInstance.name || currentInstance.id
                      : thread.instance || "Choose harness"
                  }
                  menuTitle="Harness"
                  tone={currentInstance ? "default" : "warn"}
                  disabled={composerDisabled}
                  items={harnessItems}
                  onSelect={(nextInstanceId) => {
                    if (nextInstanceId === currentInstance?.id) return engage();
                    const nextInstance = instances.find((i) => i.id === nextInstanceId);
                    const nextModel = nextInstance?.models.find((m) => m.id.trim());
                    if (nextInstance && nextModel) {
                      updateThread({
                        type: "set_model",
                        thread: id,
                        instance: nextInstance.id,
                        model: nextModel.id,
                      });
                    }
                  }}
                />
              ) : null}
              {modelItems.length > 0 && pickerInstance ? (
                <MenuPill
                  label={currentModel?.name || thread.model || "Choose model"}
                  icon="sparkles"
                  menuTitle={
                    currentInstance
                      ? "Model"
                      : `Model · ${pickerInstance.name || pickerInstance.id}`
                  }
                  tone={currentInstance ? "default" : "warn"}
                  disabled={composerDisabled}
                  items={modelItems}
                  onSelect={(modelId) => {
                    if (currentInstance && modelId === thread.model) return engage();
                    updateThread({
                      type: "set_model",
                      thread: id,
                      instance: pickerInstance.id,
                      model: modelId,
                    });
                  }}
                />
              ) : thread.model ? (
                <MenuPill
                  label={thread.model}
                  icon="sparkles"
                  menuTitle="Model"
                  disabled
                  items={[{ id: thread.model, title: thread.model, selected: true }]}
                  onSelect={() => {}}
                />
              ) : null}
              {currentModel && currentModel.efforts.length > 0 ? (
                <MenuPill
                  label={activeEffortLabel}
                  menuTitle="Effort"
                  disabled={composerDisabled}
                  items={effortItems}
                  onSelect={(selected) => {
                    engage();
                    const nextEffort = decodeOptionId(selected);
                    if (nextEffort === (thread.effort ?? null)) return;
                    updateThread({
                      type: "set_effort",
                      thread: id,
                      effort: nextEffort,
                    });
                  }}
                />
              ) : null}
              {modeItems.length > 0 ? (
                <MenuPill
                  label={activeModeLabel}
                  menuTitle="Mode"
                  tone={thread.mode ? "accent" : "warn"}
                  disabled={composerDisabled}
                  items={modeItems}
                  onSelect={(modeId) => {
                    engage();
                    if (modeId === thread.mode) return;
                    updateThread({ type: "set_mode", thread: id, mode: modeId });
                  }}
                />
              ) : null}
              {(choicesFailed || missingHarness) && live ? (
                <Button
                  title="Retry models"
                  variant="ghost"
                  size="compact"
                  onPress={retryChoices}
                />
              ) : null}
            </>
          }
        />
      )}
    </KeyboardPage>
  );
}
