import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, Keyboard, SectionList, View } from "react-native";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ScreenStackHeaderSearchBarView,
  SearchBar,
  type SearchBarCommands,
} from "react-native-screens";
import { hasDraft, type MachineClient } from "@crowbar/client-runtime";
import type { Thread } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import {
  ActionToast,
  Copy,
  GroupedItemFrame,
  ListRow,
  Notice,
  SectionHeader,
  SegmentedControl,
  StatusDot,
  StatusPill,
  SwipeableRow,
  prepareSearchField,
  styles,
  type MenuItem,
  type SwipeAction,
} from "../components/ui";
import { announcePoliteHint, promptForText } from "../layout/platform";
import { StorageNotice, useAccess, useAction, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import {
  followArchive,
  offerUndo,
  requestArchive,
  requestUndo,
  sendArchived,
  undoUnconfirmed,
  type ArchiveUndo,
} from "./archiveUndo";
import { grouped, relativeActivity, threadStatuses } from "./content";

const UNDO_MS = 6000;
const SCREEN_READER_UNDO_MS = 30_000;

const THREAD_FILTER_OPTIONS = [
  { value: "current" as const, label: "Current" },
  { value: "archived" as const, label: "Archived" },
];

const SEARCH_FIELD = {
  placeholder: "Search threads",
  autoCapitalize: "none",
  hideWhenScrolling: false,
  obscureBackground: false,
} as const;

const STATUS_STYLE = {
  "Needs you": { tone: "warn", label: "Needs you" },
  "Waiting on desktop": { tone: "warn", label: "Desktop" },
  Failed: { tone: "danger", label: "Failed" },
  Working: { tone: "working", label: "Working" },
  Unread: { tone: "unread", label: undefined },
} as const;

function threadTitle(thread: Thread) {
  return thread.title || "Untitled thread";
}

async function undoDeadline() {
  const reading = await AccessibilityInfo.isScreenReaderEnabled();
  return Date.now() + (reading ? SCREEN_READER_UNDO_MS : UNDO_MS);
}

/** Holds the latest archive change and shows it every machine state, not only rendered ones. */
function useArchiveUndo(machine: MachineClient) {
  const latest = useRef<ArchiveUndo | null>(null);
  const [undo, setUndo] = useState<ArchiveUndo | null>(null);
  const expiresAt = undo?.expiresAt ?? null;

  function change(next: ArchiveUndo | null) {
    latest.current = next;
    setUndo(next);
    return next;
  }

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow every machine state, because one render can skip a reversal
  useLayoutEffect(() => {
    function follow(now: number) {
      latest.current = followArchive(latest.current, machine.getState(), now);
      setUndo(latest.current);
    }
    follow(Date.now());
    const unsubscribe = machine.subscribe(() => follow(Date.now()));
    const timer =
      expiresAt === null
        ? undefined
        : setTimeout(() => follow(expiresAt), Math.max(0, expiresAt - Date.now()));
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [machine, expiresAt]);

  return { undo, latest: () => latest.current, change };
}

function useSearchField(shown: boolean, visible: boolean) {
  const { threadQuery, setThreadQuery } = useWorkspaceLayout();
  const machineId = useMachineValue((state) => state.registration.id);
  const theme = useTheme();
  const bar = useRef<SearchBarCommands>(null);
  const latestQuery = useRef(threadQuery);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- remember the query for a native bar that mounts later
  useEffect(() => {
    latestQuery.current = threadQuery;
  }, [threadQuery]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- hand the native bar a query typed in the other placement, or clear it for another machine
  useEffect(() => {
    if (!shown) return;
    const frame = requestAnimationFrame(() => bar.current?.setText(latestQuery.current));
    return () => cancelAnimationFrame(frame);
  }, [shown, machineId]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- UIKit installs the bar only once its screen or column is on show, so prepare it each time that happens
  useEffect(() => {
    if (shown && visible) prepareSearchField(theme.text.muted);
  }, [shown, visible, theme]);

  return { bar, theme, setThreadQuery };
}

/** Puts thread search in a screen's native bar. Every bar shares the workspace's one query. */
export function useThreadSearchBar(
  navigation: { readonly setOptions: (options: Partial<NativeStackNavigationOptions>) => void },
  shown: boolean,
) {
  const { bar, theme, setThreadQuery } = useSearchField(shown, useIsFocused());

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- install the native search bar
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: shown
        ? {
            ...SEARCH_FIELD,
            ref: bar,
            tintColor: theme.accent,
            textColor: theme.text.primary,
            onChangeText: ({ nativeEvent }) => setThreadQuery(nativeEvent.text),
          }
        : undefined,
    });
  }, [navigation, shown, bar, setThreadQuery, theme]);
}

/** The same search for the sidebar's own native bar. */
export function SidebarSearch() {
  const { sidebarOpen } = useWorkspaceLayout();
  const { bar, theme, setThreadQuery } = useSearchField(true, sidebarOpen);
  return (
    <ScreenStackHeaderSearchBarView>
      <SearchBar
        {...SEARCH_FIELD}
        ref={bar}
        placement="stacked"
        tintColor={theme.accent}
        textColor={theme.text.primary}
        onChangeText={({ nativeEvent }) => setThreadQuery(nativeEvent.text)}
      />
    </ScreenStackHeaderSearchBarView>
  );
}

/** Clears the native search toolbar, which only the enclosing SafeAreaProvider can measure. */
function AboveToolbar({ children }: { readonly children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return <View style={{ paddingBottom: bottom + 8 }}>{children}</View>;
}

export function ThreadListContent({
  onSelectThread,
  onLeaveThread,
  selectedThreadId,
  inSidebar = false,
}: {
  readonly onSelectThread: (id: string) => void;
  /** Call before the request, and the function it returns once the thread should be left. */
  readonly onLeaveThread?: (id: string, reason: "archive" | "unread") => () => void;
  readonly selectedThreadId?: string | null;
  readonly inSidebar?: boolean;
}) {
  const { machine, live, operate, transport } = useAccess();
  const threads = useMachineValue((state) => state.snapshot.threads);
  const projects = useMachineValue((state) => state.snapshot.projects);
  const drafts = useMachineValue((state) => state.drafts);
  const runStarts = useMachineValue((state) => state.runStarts);
  const failedThreads = useMachineValue((state) => state.failedThreads);
  const {
    threadArchivedFilter: archived,
    setThreadArchivedFilter: setArchived,
    threadQuery,
    getThreadListOffset,
    setThreadListOffset,
  } = useWorkspaceLayout();
  const query = threadQuery.trim();
  const theme = useTheme();
  const { run, busy, error } = useAction();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const { undo, latest: latestUndo, change: changeUndo } = useArchiveUndo(machine);
  const insets = useSafeAreaInsets();
  // A bar that holds search is translucent, so UIKit lays the list out underneath it.
  const headerHeight = useContext(HeaderHeightContext);
  const listRef = useRef<SectionList<Thread>>(null);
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

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- start each search at the top, and restore the saved offset on mount, a filter switch or a cleared search
  useLayoutEffect(() => {
    const target = query ? 0 : getThreadListOffset(archived);
    if (target <= 0) {
      pendingRestoreRef.current = null;
      listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
      return;
    }
    pendingRestoreRef.current = target;
    listRef.current?.getScrollResponder()?.scrollTo({ y: target, animated: false });
  }, [archived, query, getThreadListOffset]);

  const canOperate = live && operate && transport !== "revoked";

  async function refresh() {
    setRefreshing(true);
    await machine.refresh();
    setRefreshing(false);
    if (machine.getState().sync !== "live") {
      announcePoliteHint("Could not refresh. Showing saved threads.");
    }
  }

  function markUnread(thread: Thread) {
    onLeaveThread?.(thread.id, "unread")();
    void run(async () => {
      await machine.request({ type: "mark_unread", thread: thread.id });
    });
  }

  function rename(thread: Thread) {
    promptForText({
      title: "Rename thread",
      defaultValue: thread.title,
      confirmLabel: "Rename",
      appearance: theme.mode,
      onConfirm: (title) => {
        if (title === thread.title) return;
        void run(async () => {
          await machine.request({ type: "rename", thread: thread.id, title });
        });
      },
    });
  }

  function toggleArchived(thread: Thread) {
    const next = !thread.archived;
    const title = threadTitle(thread);
    const leave = next ? onLeaveThread?.(thread.id, "archive") : undefined;
    Keyboard.dismiss();
    void run(async () => {
      changeUndo(requestArchive(machine.getState(), { thread: thread.id, title, archived: next }));
      let stands: boolean;
      try {
        stands = await sendArchived(machine, thread.id, next);
      } catch (reason) {
        changeUndo(null);
        throw reason;
      }
      if (!stands) return;
      leave?.();
      const deadline = await undoDeadline();
      const offered = changeUndo(offerUndo(latestUndo(), deadline));
      announcePoliteHint(
        `${next ? "Archived" : "Restored"} ${title}.${offered ? " Undo is available." : ""}`,
      );
    });
  }

  function undoArchive() {
    void run(async () => {
      const undoing = changeUndo(requestUndo(latestUndo(), machine.getState(), Date.now()));
      if (!undoing) return;
      const { thread, title, archived: undone } = undoing;
      const leave = undone ? undefined : onLeaveThread?.(thread, "archive");
      let stands: boolean;
      try {
        stands = await sendArchived(machine, thread, !undone);
      } catch {
        const deadline = await undoDeadline();
        if (changeUndo(undoUnconfirmed(latestUndo(), deadline))) {
          announcePoliteHint(`Could not confirm the undo. Check ${title}, then try again.`);
        }
        return;
      }
      changeUndo(null);
      if (!stands) return;
      leave?.();
      announcePoliteHint(`${undone ? "Restored" : "Archived"} ${title}.`);
    });
  }

  function threadActions(thread: Thread) {
    const swipe: SwipeAction[] = [];
    const menu: MenuItem[] = [{ id: "rename", title: "Rename", icon: "pencil" }];
    if (!thread.unread && !thread.archived) {
      swipe.push({
        id: "mark_unread",
        label: "Unread",
        icon: "envelope.badge",
        tone: "accent",
        onPress: () => markUnread(thread),
      });
      menu.push({ id: "mark_unread", title: "Mark unread", icon: "envelope.badge" });
    }
    const label = thread.archived ? "Restore" : "Archive";
    const icon = thread.archived ? "tray.and.arrow.up" : "archivebox";
    swipe.push({
      id: "archive",
      label,
      icon,
      tone: "neutral",
      onPress: () => toggleArchived(thread),
    });
    menu.push({ id: "archive", title: label, icon });
    return { swipe, menu };
  }

  function selectMenu(thread: Thread, id: string) {
    if (id === "rename") rename(thread);
    else if (id === "mark_unread") markUnread(thread);
    else if (id === "archive") toggleArchived(thread);
  }

  return (
    <View
      style={{
        flex: 1,
        paddingTop: headerHeight ?? (inSidebar ? insets.top : 0),
        paddingLeft: insets.left,
        paddingRight: inSidebar ? 0 : insets.right,
      }}
    >
      <SafeAreaProvider
        style={[styles.page, { gap: 12, flex: 1, paddingTop: 12, paddingBottom: 0 }]}
      >
        <StorageNotice />
        <SegmentedControl
          options={THREAD_FILTER_OPTIONS}
          value={archived ? "archived" : "current"}
          onChange={(next) => setArchived(next === "archived")}
        />
        <Notice text={error} />
        <SectionList
          ref={listRef}
          style={{ flex: 1 }}
          sections={grouped({ threads, projects }, archived, query)}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ paddingBottom: 16 }}
          refreshing={refreshing}
          onRefresh={() => void refresh()}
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
            if (pendingRestoreRef.current === null && !query) {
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
            const statuses = threadStatuses(item, failedThreads.has(item.id));
            const [status] = statuses;
            const shown = status && STATUS_STYLE[status];
            const subtitle = [
              item.model,
              hasDraft(drafts, "thread:" + item.id) && "Draft",
              relativeActivity(item.updated, nowMs),
            ]
              .filter(Boolean)
              .join(" · ");
            const pill =
              shown?.label === undefined ? undefined : (
                <StatusPill
                  label={shown.label}
                  tone={shown.tone}
                  since={live && status === "Working" ? runStarts.get(item.id)?.at : undefined}
                />
              );
            const { swipe, menu } = threadActions(item);
            return (
              <GroupedItemFrame first={index === 0} last={index === section.data.length - 1}>
                <SwipeableRow
                  actions={swipe}
                  menuItems={menu}
                  onMenuSelect={(id) => selectMenu(item, id)}
                  disabled={!canOperate || busy}
                >
                  <ListRow
                    title={threadTitle(item)}
                    subtitle={subtitle || undefined}
                    statusLabel={statuses.join(" · ") || undefined}
                    leading={shown && <StatusDot tone={shown.tone} />}
                    meta={inSidebar ? pill : undefined}
                    trailing={inSidebar ? undefined : pill}
                    emphasis={item.unread ? "strong" : status === "Working" ? "quiet" : "default"}
                    selected={inSidebar ? selectedThreadId === item.id : undefined}
                    selectionStyle={inSidebar ? "highlight" : "checkmark"}
                    chevron={!inSidebar}
                    onPress={() => onSelectThread(item.id)}
                    holdOpensMenu={canOperate && !busy}
                  />
                </SwipeableRow>
              </GroupedItemFrame>
            );
          }}
          ListEmptyComponent={
            query ? (
              <View style={[styles.group, { paddingHorizontal: 8, paddingTop: 12 }]}>
                <Copy kind="label" accessibilityRole="header">
                  {`No results for “${query}”`}
                </Copy>
                <Copy kind="note">
                  {archived
                    ? "Search looks through archived threads by title, project and model. Try Current."
                    : "Search looks through current threads by title, project and model. Try Archived."}
                </Copy>
              </View>
            ) : (
              <Copy kind="note" style={{ paddingHorizontal: 8, paddingTop: 12 }}>
                {!live
                  ? "No saved threads here."
                  : archived
                    ? "No archived threads."
                    : operate
                      ? "Start a thread to ask the Agent."
                      : "Threads started on your machine will appear here."}
              </Copy>
            )
          }
        />
        {undo && undo.phase !== "requested" && (
          <AboveToolbar>
            <ActionToast
              key={`${undo.thread}:${undo.archived}`}
              message={
                undo.phase === "unconfirmed"
                  ? `Could not confirm the undo of “${undo.title}”.`
                  : undo.phase === "undoing"
                    ? `${undo.archived ? "Restoring" : "Archiving"} “${undo.title}”…`
                    : `${undo.archived ? "Archived" : "Restored"} “${undo.title}”`
              }
              tone={undo.phase === "unconfirmed" ? "error" : "default"}
              actionLabel={undo.phase === "unconfirmed" ? "Try again" : "Undo"}
              actionDisabled={!canOperate || busy}
              onAction={undoArchive}
            />
          </AboveToolbar>
        )}
      </SafeAreaProvider>
    </View>
  );
}
