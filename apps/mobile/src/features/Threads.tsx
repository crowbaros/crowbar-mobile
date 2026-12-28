import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, FlatList, SectionList, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Turn } from "@crowbar/contracts";
import {
  Action,
  Button,
  Copy,
  Field,
  IconButton,
  KeyboardPage,
  Notice,
  styles,
} from "../components/ui";
import { Status, useAction, useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { openNewThread, openSettings, openThreadOptions, selectThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import {
  activity,
  grouped,
  historyPager,
  type HistoryPage,
  replyControls,
  seenForOpenThread,
} from "./content";
import { TurnView } from "./Turn";
import { PromptView } from "./Prompts";
import { promptAccess } from "./promptAccess";

export function ThreadListContent({
  onSelectThread,
  onNewThread,
  onSettings,
  selectedThreadId,
  inSidebar = false,
}: {
  readonly onSelectThread: (id: string) => void;
  readonly onNewThread: () => void;
  readonly onSettings?: () => void;
  readonly selectedThreadId?: string | null;
  readonly inSidebar?: boolean;
}) {
  const { snapshot, drafts, live, operate, transport } = useMachine();
  const {
    threadArchivedFilter: archived,
    setThreadArchivedFilter: setArchived,
    getThreadListOffset,
    setThreadListOffset,
  } = useWorkspaceLayout();
  const insets = useSafeAreaInsets();
  const listRef = useRef<SectionList<(typeof snapshot.threads)[number]>>(null);
  const pendingRestoreRef = useRef<number | null>(null);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);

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

  return (
    <View
      style={{
        flex: 1,
        paddingTop: inSidebar ? insets.top : 0,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: inSidebar ? 0 : insets.right,
      }}
    >
      <View style={[styles.page, { gap: 12, flex: 1 }]}>
        {inSidebar && (
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Copy kind="title" accessibilityRole="header">
              Threads
            </Copy>
            {onSettings && (
              <IconButton
                icon="gearshape"
                accessibilityLabel="Settings"
                variant="plain"
                onPress={onSettings}
              />
            )}
          </View>
        )}
        <Status />
        <View style={styles.row}>
          <Action title="Current" selected={!archived} onPress={() => setArchived(false)} />
          <Action title="Archived" selected={archived} onPress={() => setArchived(true)} />
        </View>
        <SectionList
          ref={listRef}
          sections={grouped(snapshot, archived)}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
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
          renderSectionHeader={({ section }) => (
            <Copy
              kind="label"
              accessibilityRole="header"
              style={{ marginTop: 16, marginBottom: 4 }}
            >
              {section.title}
            </Copy>
          )}
          renderItem={({ item }) => {
            const detail = [activity(item), drafts.has("thread:" + item.id) && "Draft", item.model]
              .filter(Boolean)
              .join(" · ");
            return (
              <Action
                title={item.title || "Untitled thread"}
                selected={inSidebar && selectedThreadId === item.id}
                onPress={() => onSelectThread(item.id)}
              >
                {detail && <Copy kind="note">{detail}</Copy>}
              </Action>
            );
          }}
          ListEmptyComponent={
            <Copy kind="note">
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
        {operate && transport !== "revoked" && (
          <Action
            title={drafts.has("new") ? "Continue new thread" : "New thread"}
            primary
            onPress={onNewThread}
          />
        )}
      </View>
    </View>
  );
}

export function Threads({ navigation }: Screen<"Threads">) {
  const { drafts, operate, transport } = useMachine();
  const { metrics, toggleSidebar } = useWorkspaceLayout();
  const insets = useSafeAreaInsets();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Settings or Sidebar toggle into native navigation header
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
        : () => <Action title="Settings" onPress={() => openSettings(navigation)} />,
    });
  }, [navigation, metrics.showSidebar, metrics.canToggleSidebar, toggleSidebar]);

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
  const key = "thread:" + id;
  const text = drafts.get(key) ?? "";
  const { run, busy, error } = useAction();
  const list = useRef<FlatList<Turn>>(null);
  const [readingBack, setReadingBack] = useState(false);
  const follow = useRef(true);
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

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync thread title, sidebar toggle, and Options button into native navigation header
  useLayoutEffect(() => {
    navigation.setOptions({
      title: thread?.title || "Thread",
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
      headerRight: operate
        ? () => (
            <Action
              title="Options"
              onPress={() => closeInspectorAndRun(() => openThreadOptions(navigation, id))}
            />
          )
        : undefined,
    });
  }, [
    navigation,
    id,
    thread?.title,
    operate,
    metrics.showSidebar,
    metrics.canToggleSidebar,
    toggleSidebar,
    closeInspectorAndRun,
  ]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to OS AppState foreground changes
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- dispatch remote Seen acknowledgement when an unread thread is active in foreground
  useEffect(() => {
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
      follow.current = true;
    });
  }

  return (
    <KeyboardPage headerOffset={header}>
      <Status />
      <Notice text={visibleSeenError} />
      <FlatList
        data={turns}
        ref={list}
        keyExtractor={(turn) => turn.turn}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingVertical: 12, gap: 24 }}
        onContentSizeChange={() => {
          if (follow.current) list.current?.scrollToEnd({ animated: false });
        }}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          follow.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 64;
          setReadingBack(!follow.current);
        }}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        ListHeaderComponent={
          <View>
            <Notice text={loadError} />
            {live && (page.before || loading || loadError !== "") && (
              <Action
                disabled={loading}
                title={loading ? "Loading…" : loadError ? "Try again" : "Earlier turns"}
                onPress={() => void pagerRef.current?.load(page.before)}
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
          <View style={{ gap: 16 }}>
            {thread?.desktop_waiting.map((wait) => (
              <Copy key={wait} kind="label">
                Waiting on desktop ·{" "}
                {wait === "root_ask" ? "Administrator approval" : "Window share"}
              </Copy>
            ))}
            {thread?.pending.map((prompt) => (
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
        }
      />
      {readingBack && (
        <Action
          title="Latest turn"
          onPress={() => {
            follow.current = true;
            list.current?.scrollToEnd({ animated: false });
          }}
        />
      )}
      <Notice text={error} />
      {thread && operate && !thread.archived && transport !== "revoked" && (
        <View style={styles.group}>
          <Field
            label={
              live ? field : unsavedDrafts.has(key) ? "Unsaved draft" : "Draft saved on this device"
            }
            value={text}
            multiline
            onChangeText={(value) => machine.draft(key, value)}
            style={{ maxHeight: 112 }}
          />
          <View style={[styles.row, { justifyContent: "flex-end" }]}>
            {thread.model && (
              <Copy
                kind="note"
                numberOfLines={1}
                accessibilityLabel={`Model ${thread.model}`}
                style={{ flex: 1 }}
              >
                {thread.model}
              </Copy>
            )}
            {stopTurn && (
              <Action
                title="Stop"
                disabled={!live || busy}
                onPress={() =>
                  void run(async () => {
                    await machine.request({
                      type: "stop",
                      thread: id,
                      turn: stopTurn,
                    });
                  })
                }
              />
            )}
            <Action
              title={busy ? "Working…" : action}
              primary
              disabled={!text.trim() || !live || busy}
              onPress={send}
            />
          </View>
        </View>
      )}
    </KeyboardPage>
  );
}
