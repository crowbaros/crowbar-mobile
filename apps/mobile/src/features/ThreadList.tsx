import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, SectionList, View } from "react-native";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ScreenStackHeaderSearchBarView,
  SearchBar,
  type SearchBarCommands,
} from "react-native-screens";
import { hasDraft, type MachineClient, type ProjectNews } from "@crowbar/client-runtime";
import type { Project, SearchMatch, Thread } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import {
  ActionToast,
  Copy,
  GroupedItemFrame,
  Notice,
  SectionHeader,
  SegmentedControl,
  prepareSearchField,
  styles,
  type SwipeAction,
} from "../components/ui";
import { announcePoliteHint, promptForText } from "../layout/platform";
import { StorageNotice, useAccess, useAction, useHost, useMachineValue } from "../layout/session";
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
import { grouped, sharedHarnessMarks, type ThreadGroup } from "./content";
import {
  MessageFooter,
  MessageItem,
  MessageSectionHeader,
  useMessageResults,
  useSearchesMessages,
  type MessageSection,
} from "./messageResults";
import {
  useFocusedProject,
  useOffersProjects,
  useProjectActions,
  useProjects,
} from "./projectRequests";
import { projectChoiceOf } from "./projectMenu";
import { ProjectNotice, ProjectToast } from "./ProjectNotice";
import { ProjectPill } from "./ProjectPill";
import { ProjectSectionHeader } from "./ProjectSectionHeader";
import { startFromList } from "./startInProject";
import { ThreadProblem } from "./ThreadActionNotice";
import { delegateActivity, rowOf } from "./delegates";
import { useDeletions, useThreadActions, useThreadMenu, type OpenFork } from "./threadActions";
import { choiceOf } from "./threadMenu";
import { ThreadRow } from "./ThreadRow";
import { threadTitle } from "./threadTitle";
import { undoTime } from "./undoTime";
import { useNow } from "./useNow";

type Row = Thread | MessageSection["data"][number];

const THREAD_FILTER_OPTIONS = [
  { value: "current" as const, label: "Current" },
  { value: "archived" as const, label: "Archived" },
];

/** News with a next step. VoiceOver alone hears of the rest, which the list shows. */
const OFFERED: ReadonlySet<ProjectNews["type"]> = new Set(["archived", "added", "known"]);

const SEARCH_FIELD = {
  autoCapitalize: "none",
  hideWhenScrolling: false,
  obscureBackground: false,
} as const;

const undoDeadline = async () => Date.now() + (await undoTime());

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
  const { machine } = useHost();
  const { focused } = useFocusedProject();
  const within = focused?.id ?? null;
  const placeholder = useSearchesMessages() ? "Search" : "Search threads";
  const theme = useTheme();
  const bar = useRef<SearchBarCommands>(null);
  const latestQuery = useRef(threadQuery);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- remember the query for a native bar that mounts later
  useEffect(() => {
    latestQuery.current = threadQuery;
  }, [threadQuery]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- hand the native bar a query typed in the other placement, or clear it for another machine, whose own search has to hear of it and of the project it looks in
  useEffect(() => {
    if (!shown) return;
    machine.search.ask(latestQuery.current, within);
    const frame = requestAnimationFrame(() => bar.current?.setText(latestQuery.current));
    return () => cancelAnimationFrame(frame);
  }, [shown, machine, within]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- UIKit installs the bar only once its screen or column is on show, so prepare it each time that happens
  useEffect(() => {
    if (shown && visible) prepareSearchField(theme.text.muted);
  }, [shown, visible, theme]);

  function change({ nativeEvent: { text } }: { readonly nativeEvent: { readonly text: string } }) {
    setThreadQuery(text);
    machine.search.ask(text, within);
  }

  function submit({ nativeEvent: { text } }: { readonly nativeEvent: { readonly text: string } }) {
    machine.search.ask(text, within, true);
  }

  return { bar, theme, placeholder, change, submit };
}

/** Puts thread search in a screen's native bar. Every bar shares the workspace's one query. */
export function useThreadSearchBar(
  navigation: { readonly setOptions: (options: Partial<NativeStackNavigationOptions>) => void },
  shown: boolean,
) {
  const { bar, theme, placeholder, change, submit } = useSearchField(shown, useIsFocused());

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- install the native search bar
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: shown
        ? {
            ...SEARCH_FIELD,
            placeholder,
            ref: bar,
            tintColor: theme.accent,
            textColor: theme.text.primary,
            onChangeText: change,
            onSearchButtonPress: submit,
          }
        : undefined,
    });
  }, [navigation, shown, bar, placeholder, change, submit, theme]);
}

/** The same search for the sidebar's own native bar. */
export function SidebarSearch() {
  const { sidebarOpen } = useWorkspaceLayout();
  const { bar, theme, placeholder, change, submit } = useSearchField(true, sidebarOpen);
  return (
    <ScreenStackHeaderSearchBarView>
      <SearchBar
        {...SEARCH_FIELD}
        placeholder={placeholder}
        ref={bar}
        placement="stacked"
        tintColor={theme.accent}
        textColor={theme.text.primary}
        onChangeText={change}
        onSearchButtonPress={submit}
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
  onSelectMatch,
  forkOpener,
  onLeaveThread,
  onKeepThread,
  onNewThread,
  onAddProject,
  selectedThreadId,
  inSidebar = false,
}: {
  /** `turn` is where to open the thread, if not where it was left. */
  readonly onSelectThread: (id: string, turn?: string) => void;
  readonly onSelectMatch: (match: SearchMatch) => void;
  /** Call before a fork is asked for. */
  readonly forkOpener: () => OpenFork;
  /** Something was opened beside the open thread, so that was meant. */
  readonly onKeepThread?: () => void;
  /** Call before the request, and the function it returns once the thread should be left. */
  readonly onLeaveThread?: (id: string, reason: "archive" | "unread") => () => void;
  readonly onNewThread: () => void;
  readonly onAddProject: () => void;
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
  const offersProjects = useOffersProjects();
  const { focused } = useFocusedProject();
  const { standings, news } = useProjects();
  const projectActions = useProjectActions();
  const within = focused?.id ?? null;
  const found = grouped({ threads, projects }, archived, query, within);
  const threadsFound = found.some(({ data }) => data.length > 0);
  const messages = useMessageResults(query, archived, threadsFound, within);
  const sections: (ThreadGroup | MessageSection)[] = [...found, ...messages.sections];
  const theme = useTheme();
  const { run, busy, error } = useAction();
  const nowMs = useNow();
  const [refreshing, setRefreshing] = useState(false);
  const { undo, latest: latestUndo, change: changeUndo } = useArchiveUndo(machine);
  const menuFor = useThreadMenu();
  const { confirmDelete, fork, finish, openOriginal, retitle } = useThreadActions();
  const deletions = useDeletions();
  const [acted, setActed] = useState<string>();
  const insets = useSafeAreaInsets();
  // A bar that holds search is translucent, so UIKit lays the list out underneath it.
  const headerHeight = useContext(HeaderHeightContext);
  const listRef = useRef<SectionList<Row, ThreadGroup | MessageSection>>(null);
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

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- start each search and each focus at the top, and restore the saved offset on mount, a filter switch, a cleared search or the end of a focus
  useLayoutEffect(() => {
    const target = query || within ? 0 : getThreadListOffset(archived);
    if (target <= 0) {
      pendingRestoreRef.current = null;
      listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
      return;
    }
    pendingRestoreRef.current = target;
    listRef.current?.getScrollResponder()?.scrollTo({ y: target, animated: false });
  }, [archived, query, within, getThreadListOffset]);

  const canOperate = live && operate && transport !== "revoked";
  const sharedMarks = sharedHarnessMarks(threads);
  const underWay = delegateActivity(threads);
  const selectedRow =
    selectedThreadId && !query ? rowOf(threads, selectedThreadId) : selectedThreadId;

  function originOf({ delegation }: Thread) {
    if (!delegation) return undefined;
    if (delegation.independent) return "Independent";
    const parent = threads.find(({ id }) => id === delegation.thread);
    return parent ? `From “${threadTitle(parent)}”` : "From another thread";
  }

  async function refresh() {
    setRefreshing(true);
    await machine.refresh();
    setRefreshing(false);
    if (machine.getState().sync !== "live") {
      announcePoliteHint("Could not refresh. Showing saved threads.");
    } else if (query) machine.search.refresh();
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

  function newThreadIn(project: string) {
    startFromList(machine, project);
    onNewThread();
  }

  /** Both offers stand in the same place, and the newer one counts. */
  function selectProject(project: Project, item: string) {
    const { action } = projectChoiceOf(item);
    if (action !== "focus" && action !== "open") changeUndo(null);
    if (action === "open") onKeepThread?.();
    projectActions.select(project, item);
  }

  function toggleArchived(thread: Thread, next: boolean) {
    projectActions.dismissNews();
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
    if (!thread.unread && !thread.archived) {
      swipe.push({
        id: "mark_unread",
        label: "Unread",
        icon: "envelope.badge",
        tone: "accent",
        onPress: () => markUnread(thread),
      });
    }
    swipe.push({
      id: thread.archived ? "restore" : "archive",
      label: thread.archived ? "Restore" : "Archive",
      icon: thread.archived ? "tray.and.arrow.up" : "archivebox",
      tone: "neutral",
      onPress: () => toggleArchived(thread, !thread.archived),
    });
    const menu = menuFor(thread, { place: "row", busy });
    const usable = menu.filter((item) => !item.disabled).map(({ id }) => id);
    // Open original stays possible where nothing can be changed, so a swipe is offered only while its
    // menu item is. A row that is off as a whole keeps its swipe actions, so that they slide shut.
    const offered = usable.length ? swipe.filter(({ id }) => usable.includes(id)) : swipe;
    return { swipe: offered, menu, disabled: !usable.length };
  }

  /** Undo of an archiving would also call the deletion off. */
  function remove(thread: Thread) {
    confirmDelete(thread, () => {
      if (latestUndo()?.thread === thread.id) changeUndo(null);
    });
  }

  function selectMenu(thread: Thread, id: string) {
    const { action, turns, finished } = choiceOf(id);
    if (action === "rename") rename(thread);
    else if (action === "mark_unread") markUnread(thread);
    else if (action === "archive" || action === "restore")
      toggleArchived(thread, action === "archive");
    else {
      setActed(thread.id);
      if (action === "origin" && thread.history?.fork_of)
        openOriginal(thread.id, thread.history.fork_of, onSelectThread);
      else if (action === "retitle") retitle(thread);
      else if (action === "finish") void finish(thread.id, turns, finished);
      else if (action === "fork") void fork(thread.id, undefined, forkOpener());
      else if (action === "delete") remove(thread);
    }
  }

  const nothing = query
    ? null
    : !live
      ? "No saved threads here."
      : archived
        ? focused
          ? `No archived threads in ${focused.name}.`
          : "No archived threads."
        : operate
          ? "Start a thread to ask the Agent."
          : "Threads started on your machine will appear here.";
  const nothingNote = nothing ? (
    <Copy kind="note" style={{ paddingHorizontal: 8, paddingTop: 12 }}>
      {nothing}
    </Copy>
  ) : undefined;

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
        {offersProjects && <ProjectPill onAddProject={onAddProject} />}
        <Notice text={error} />
        <ProjectNotice />
        {/* The open thread beside the list says it itself. */}
        {acted !== selectedThreadId && <ThreadProblem thread={acted} named opener={forkOpener} />}
        <SectionList
          ref={listRef}
          style={{ flex: 1 }}
          sections={sections}
          keyExtractor={(item) => ("type" in item ? item.key : item.id)}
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
            if (pendingRestoreRef.current === null && !query && !within) {
              setThreadListOffset(archived, event.nativeEvent.contentOffset.y);
            }
          }}
          scrollEventThrottle={64}
          onContentSizeChange={(_w, contentHeight) => {
            contentHeightRef.current = contentHeight;
            tryRestoreList();
          }}
          renderSectionHeader={({ section }) =>
            "messages" in section ? (
              <MessageSectionHeader section={section} />
            ) : offersProjects && section.project?.details ? (
              <ProjectSectionHeader
                project={section.project}
                focused={section.project.id === within}
                standing={standings.get(section.project.id)?.status}
                ready={projectActions.ready}
                operate={projectActions.operate}
                startsThreads={projectActions.operate && !archived}
                onSelect={selectProject}
                onNewThread={newThreadIn}
                onRestore={projectActions.restore}
              />
            ) : (
              <SectionHeader title={section.title} topSpacing />
            )
          }
          renderItem={({ item, index, section }) => {
            if ("type" in item)
              return (
                <MessageItem
                  row={item}
                  first={index === 0}
                  last={index === section.data.length - 1}
                  chevron={!inSidebar}
                  onSelect={(match) => {
                    Keyboard.dismiss();
                    onSelectMatch(match);
                  }}
                />
              );
            const { swipe, menu, disabled } = threadActions(item);
            return (
              <GroupedItemFrame first={index === 0} last={index === section.data.length - 1}>
                <ThreadRow
                  thread={item}
                  failed={failedThreads.has(item.id)}
                  drafted={hasDraft(drafts, "thread:" + item.id)}
                  now={nowMs}
                  startedAt={runStarts.get(item.id)?.at}
                  live={live}
                  deleting={deletions.get(item.id)?.status === "deleting"}
                  namesHarness={sharedMarks.has(item.details?.mark?.kind ?? "")}
                  under={query || archived ? undefined : underWay.get(item.id)}
                  origin={originOf(item)}
                  inSidebar={inSidebar}
                  selected={selectedRow === item.id}
                  swipe={swipe}
                  menu={menu}
                  onMenuSelect={(id) => selectMenu(item, id)}
                  disabled={disabled}
                  onPress={() => onSelectThread(item.id)}
                />
              </GroupedItemFrame>
            );
          }}
          ListFooterComponent={
            <>
              {/* Headings of projects keep the list from counting as empty. */}
              {found.length > 0 && !threadsFound && nothingNote}
              <MessageFooter results={messages} />
            </>
          }
          ListEmptyComponent={
            query ? (
              <View style={[styles.group, { paddingHorizontal: 8, paddingTop: 12 }]}>
                <Copy kind="label" accessibilityRole="header">
                  {`No results for “${query}”`}
                </Copy>
                <Copy kind="note">
                  {focused
                    ? `Search looks in ${focused.name} only. Choose All projects to look everywhere.`
                    : archived
                      ? "Search looks through archived threads by title, project and model. Try Current."
                      : messages.nothing
                        ? "No thread, project or message on this machine matches. Try Archived."
                        : "Search looks through current threads by title, project and model. Try Archived."}
                </Copy>
              </View>
            ) : (
              nothingNote
            )
          }
        />
        {news && (!undo || undo.phase === "requested") && OFFERED.has(news.type) && (
          <AboveToolbar>
            <ProjectToast
              key={`${news.type}:${news.project}`}
              news={news}
              onNewThread={newThreadIn}
            />
          </AboveToolbar>
        )}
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
