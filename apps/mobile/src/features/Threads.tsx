import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, FlatList, SectionList, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Request, Turn } from "@crowbar/contracts";
import {
  Button,
  ComposerBar,
  Copy,
  GroupedItemFrame,
  HeaderMenuButton,
  IconButton,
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
import { Status, useAction, useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { openNewThread, openSettings, selectThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { DEFAULT_EFFORT_ID, namedOption, useChoices } from "./choices";
import {
  activity,
  grouped,
  historyPager,
  type HistoryPage,
  relativeActivity,
  replyControls,
  seenForOpenThread,
} from "./content";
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
  onNewThread,
  onSettings,
  selectedThreadId,
  inSidebar = false,
}: {
  readonly onSelectThread: (id: string) => void;
  readonly onLeaveThread?: (id: string) => void;
  readonly onNewThread: () => void;
  readonly onSettings?: () => void;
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
  const canStartNew = operate && transport !== "revoked";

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
        {inSidebar && (
          <View style={[styles.row, { justifyContent: "space-between", flexWrap: "nowrap" }]}>
            <Copy
              kind="title"
              accessibilityRole="header"
              numberOfLines={1}
              style={{ flexShrink: 1 }}
            >
              Threads
            </Copy>
            <View style={[styles.row, { gap: 0, flexWrap: "nowrap", flexShrink: 0 }]}>
              {canStartNew && (
                <IconButton
                  icon="square.and.pencil"
                  accessibilityLabel={drafts.has("new") ? "Continue new thread" : "New thread"}
                  variant="plain"
                  onPress={onNewThread}
                />
              )}
              {onSettings && (
                <IconButton
                  icon="gearshape"
                  accessibilityLabel="Settings"
                  variant="plain"
                  onPress={onSettings}
                />
              )}
            </View>
          </View>
        )}
        <Status />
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
                            if (selectedThreadId === item.id) onLeaveThread?.(item.id);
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
                    onPress: () =>
                      void run(async () => {
                        await machine.request({
                          type: "archive",
                          thread: item.id,
                          archived: !item.archived,
                        });
                        if (!item.archived && selectedThreadId === item.id) {
                          onLeaveThread?.(item.id);
                        }
                      }),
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

export function Threads({ navigation }: Screen<"Threads">) {
  const { drafts, operate, transport } = useMachine();
  const { metrics, toggleSidebar } = useWorkspaceLayout();
  const insets = useSafeAreaInsets();
  const canStartNew = operate && transport !== "revoked";
  const newLabel = drafts.has("new") ? "Continue new thread" : "New thread";

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Settings, New thread, or Sidebar toggle into native navigation header
  useLayoutEffect(() => {
    navigation.setOptions({
      title: metrics.showSidebar ? "" : "Threads",
      headerLeft: metrics.canToggleSidebar
        ? () => (
            <IconButton
              icon="sidebar.left"
              accessibilityLabel="Toggle sidebar"
              variant="plain"
              onPress={toggleSidebar}
            />
          )
        : undefined,
      headerRight: metrics.showSidebar
        ? undefined
        : () => (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              {canStartNew && (
                <IconButton
                  icon="square.and.pencil"
                  accessibilityLabel={newLabel}
                  variant="plain"
                  onPress={() => openNewThread(navigation)}
                />
              )}
              <IconButton
                icon="gearshape"
                accessibilityLabel="Settings"
                variant="plain"
                onPress={() => openSettings(navigation)}
              />
            </View>
          ),
    });
  }, [
    navigation,
    metrics.showSidebar,
    metrics.canToggleSidebar,
    toggleSidebar,
    canStartNew,
    newLabel,
  ]);

  if (metrics.showSidebar) {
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
            Select a thread
          </Copy>
          <Copy kind="note">Choose a conversation from the sidebar, or start a new thread.</Copy>
          {operate && transport !== "revoked" && (
            <Button
              title={drafts.has("new") ? "Continue new thread" : "New thread"}
              variant="primary"
              onPress={() => openNewThread(navigation)}
            />
          )}
        </View>
      </View>
    );
  }

  return (
    <ThreadListContent
      onSelectThread={(id) => selectThread(navigation, id)}
      onNewThread={() => openNewThread(navigation)}
    />
  );
}

export function Thread({ navigation, route }: Screen<"Thread">) {
  const { id } = route.params;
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
  const { metrics, toggleSidebar, closeInspectorAndRun } = useWorkspaceLayout();
  const thread = snapshot.threads.find((t) => t.id === id);
  const turns = snapshot.turns.filter((t) => t.thread === id);
  const { field, action, stopTurn } = replyControls(live ? turns.at(-1) : undefined);
  const {
    instances,
    failed: choicesFailed,
    retry: retryChoices,
  } = useChoices(thread?.project ?? null, id);
  const key = "thread:" + id;
  const text = drafts.get(key) ?? "";
  const { run, busy, error } = useAction();
  const list = useRef<FlatList<Turn>>(null);
  const [readingBack, setReadingBack] = useState(false);
  const follow = useRef(true);
  const userScrollingRef = useRef(false);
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

  function updateThread(request: Request, leave = false) {
    void run(async () => {
      await machine.request(request);
      if (leave) navigation.popToTop();
    });
  }

  const hasThread = Boolean(thread);
  const threadTitle = thread?.title ?? "";
  const threadArchived = Boolean(thread?.archived);
  const menuDisabled = !live || !operate || busy;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync thread title, sidebar toggle, and native overflow menu into navigation header
  useLayoutEffect(() => {
    const headerMenuItems: MenuItem[] = hasThread
      ? [
          { id: "rename", title: "Rename thread", icon: "pencil", disabled: menuDisabled },
          ...(!threadArchived
            ? [
                {
                  id: "mark_unread",
                  title: "Mark unread",
                  icon: "envelope.badge",
                  disabled: menuDisabled,
                },
              ]
            : []),
          {
            id: "archive",
            title: threadArchived ? "Restore thread" : "Archive thread",
            icon: threadArchived ? "tray.and.arrow.up" : "archivebox",
            disabled: menuDisabled,
          },
        ]
      : [];

    function onMenuSelect(actionId: string) {
      if (!hasThread) return;
      if (actionId === "rename") {
        closeInspectorAndRun(() => {
          promptForText({
            title: "Rename thread",
            defaultValue: threadTitle,
            confirmLabel: "Rename",
            onConfirm: (nextTitle) => {
              if (nextTitle !== threadTitle) {
                void run(async () => {
                  await machine.request({ type: "rename", thread: id, title: nextTitle });
                });
              }
            },
          });
        });
        return;
      }
      if (actionId === "mark_unread") {
        suppressSeenRef.current = true;
        void run(async () => {
          try {
            await machine.request({ type: "mark_unread", thread: id });
            navigation.popToTop();
          } catch (reason) {
            suppressSeenRef.current = false;
            throw reason;
          }
        });
        return;
      }
      if (actionId === "archive") {
        void run(async () => {
          await machine.request({ type: "archive", thread: id, archived: !threadArchived });
          navigation.popToTop();
        });
      }
    }

    navigation.setOptions({
      title: threadTitle || "Thread",
      headerBackVisible: !metrics.showSidebar,
      gestureEnabled: !metrics.showSidebar,
      headerLeft: metrics.canToggleSidebar
        ? () => (
            <IconButton
              icon="sidebar.left"
              accessibilityLabel="Toggle sidebar"
              variant="plain"
              onPress={toggleSidebar}
            />
          )
        : undefined,
      headerRight:
        operate && hasThread
          ? () => (
              <HeaderMenuButton
                accessibilityLabel="Thread actions"
                disabled={menuDisabled}
                items={headerMenuItems}
                onSelect={onMenuSelect}
              />
            )
          : undefined,
    });
  }, [
    navigation,
    machine,
    id,
    hasThread,
    threadTitle,
    threadArchived,
    operate,
    menuDisabled,
    metrics.showSidebar,
    metrics.canToggleSidebar,
    toggleSidebar,
    closeInspectorAndRun,
    run,
  ]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to OS AppState foreground changes
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- dispatch remote Seen acknowledgement when an unread thread is active in foreground
  useEffect(() => {
    if (suppressSeenRef.current) return;
    if (shouldMarkSeen(thread?.unread, live && focused && foreground && operate)) {
      void machine.request({ type: "seen", thread: id }).catch(() => {
        if (machine.getState().snapshot.threads.some((t) => t.id === id && t.unread)) {
          setSeenError("Could not mark as read. Reopen this thread to try again.");
        }
      });
    }
  }, [machine, id, live, focused, foreground, operate, thread?.unread, shouldMarkSeen]);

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
    void run(async () => {
      const reply = await machine.request({
        type: "send",
        target: { type: "thread", thread: id },
        text,
      });
      if ((reply.type !== "sent" && reply.type !== "queued") || reply.thread !== id) {
        throw new Error();
      }
      if (machine.getState().drafts.get(key) === text) machine.draft(key, "");
      userScrollingRef.current = false;
      follow.current = true;
      setReadingBack(false);
      list.current?.scrollToEnd({ animated: true });
    });
  }

  function stopCurrentTurn() {
    if (!stopTurn) return;
    void run(async () => {
      await machine.request({
        type: "stop",
        thread: id,
        turn: stopTurn,
      });
    });
  }

  const showComposer = Boolean(thread && operate && !thread.archived && transport !== "revoked");
  const currentInstance = instances.find((i) => i.id === thread?.instance);
  const currentModel = currentInstance?.models.find((m) => m.id === thread?.model);

  const harnessItems: MenuItem[] = instances.map((i) => ({
    ...namedOption(i),
    selected: i.id === currentInstance?.id,
    disabled: !i.models.some((m) => m.id.trim()),
  }));

  const modelItems: MenuItem[] = (currentInstance?.models ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      ...namedOption(m),
      selected: m.id === thread?.model,
    }));

  const effortItems: MenuItem[] = currentModel
    ? [
        { id: DEFAULT_EFFORT_ID, title: "Default", selected: !thread?.effort },
        ...currentModel.efforts.map((e) => ({
          id: e.id,
          title: e.label,
          selected: e.id === thread?.effort,
        })),
      ]
    : [];
  const activeEffortLabel =
    currentModel?.efforts.find((e) => e.id === thread?.effort)?.label ?? "Default";

  const modeItems: MenuItem[] = (currentInstance?.modes ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      id: m.id,
      title: m.label,
      selected: m.id === thread?.mode,
    }));
  const activeModeLabel =
    currentInstance?.modes.find((m) => m.id === thread?.mode)?.label ?? thread?.mode ?? "";

  const composerDisabled = !live || busy;

  return (
    <KeyboardPage headerOffset={header}>
      <Status />
      <Notice text={visibleSeenError} />
      <View style={{ flex: 1 }}>
        <FlatList
          data={turns}
          ref={list}
          keyExtractor={(turn) => turn.turn}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 12, gap: 24 }}
          onLayout={() => {
            if (follow.current) list.current?.scrollToEnd({ animated: false });
          }}
          onContentSizeChange={() => {
            if (follow.current) list.current?.scrollToEnd({ animated: false });
          }}
          onScrollBeginDrag={() => {
            userScrollingRef.current = true;
          }}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const atBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 64;
            if (userScrollingRef.current) {
              follow.current = atBottom;
              setReadingBack(!atBottom);
            } else if (atBottom && readingBack) {
              follow.current = true;
              setReadingBack(false);
            }
          }}
          onScrollEndDrag={(event) => {
            const { contentOffset, contentSize, layoutMeasurement, velocity } = event.nativeEvent;
            const atBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 64;
            if (userScrollingRef.current) {
              follow.current = atBottom;
              setReadingBack(!atBottom);
              if (Math.abs(velocity?.y ?? 0) < 0.05) {
                userScrollingRef.current = false;
              }
            }
          }}
          onMomentumScrollEnd={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
            const atBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 64;
            if (userScrollingRef.current) {
              follow.current = atBottom;
              setReadingBack(!atBottom);
              userScrollingRef.current = false;
            }
          }}
          onScrollToTop={() => {
            userScrollingRef.current = false;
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
                    follow.current = false;
                    void pagerRef.current?.load(page.before);
                  }}
                />
              )}
            </View>
          }
          renderItem={({ item }) => <TurnView turn={item} />}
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
                userScrollingRef.current = false;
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
          onChangeText={(value) => machine.draft(key, value)}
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
          actionLabel={busy ? "Working…" : action}
          actionDisabled={!text.trim() || !live || busy}
          actionLoading={busy}
          onAction={send}
          stopLabel="Stop"
          stopDisabled={!live || busy}
          onStop={stopTurn ? stopCurrentTurn : undefined}
          toolbar={
            <>
              {instances.length > 1 && currentInstance ? (
                <MenuPill
                  label={currentInstance.name || currentInstance.id}
                  menuTitle="Harness"
                  disabled={composerDisabled}
                  items={harnessItems}
                  onSelect={(nextInstanceId) => {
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
              {modelItems.length > 0 && currentInstance ? (
                <MenuPill
                  label={currentModel?.name || thread.model || "Model"}
                  icon="sparkles"
                  menuTitle="Model"
                  disabled={composerDisabled}
                  items={modelItems}
                  onSelect={(modelId) =>
                    updateThread({
                      type: "set_model",
                      thread: id,
                      instance: currentInstance.id,
                      model: modelId,
                    })
                  }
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
                  onSelect={(selected) =>
                    updateThread({
                      type: "set_effort",
                      thread: id,
                      effort: selected === DEFAULT_EFFORT_ID ? null : selected,
                    })
                  }
                />
              ) : null}
              {modeItems.length > 0 ? (
                <MenuPill
                  label={activeModeLabel}
                  menuTitle="Mode"
                  tone="accent"
                  disabled={composerDisabled}
                  items={modeItems}
                  onSelect={(modeId) =>
                    updateThread({ type: "set_mode", thread: id, mode: modeId })
                  }
                />
              ) : null}
              {choicesFailed && live ? (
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
