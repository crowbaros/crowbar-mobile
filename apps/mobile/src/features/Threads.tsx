import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { useIsFocused, useNavigationState } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hasDraft, type MachineClient } from "@crowbar/client-runtime";
import type { Snapshot } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { Button, Copy, IconButton, styles } from "../components/ui";
import { promptForText } from "../layout/platform";
import { ConnectionTitle, useAccess, useAction, useMachineValue } from "../layout/session";
import { Inspector, useWorkspaceLayout } from "../layout/workspace";
import {
  drillIntoThread,
  leaveThread,
  moveAboveParent,
  openActivity,
  openAddProject,
  openForkFrom,
  openModelSheet,
  openNewThread,
  openSettings,
  selectThread,
} from "../router/navigation";
import { matchTarget, type MatchTarget } from "../router/match";
import { headerActions, headerMenu, sidebarToggle } from "../router/headerItems";
import type { Screen } from "../router/routes";
import { ActionNotice } from "./ActionNotice";
import { isAboveThread } from "../router/state";
import { useAutoSelect, useThreadExit } from "./autoSelect";
import { Conversation } from "./Conversation";
import { DelegatePane } from "./DelegatePane";
import {
  InspectorActions,
  inspectorTitle,
  InspectorView,
  useInspected,
  type InspectorPayload,
} from "./Inspector";
import { knownReply } from "./latestReply";
import { ThreadListContent, useThreadSearchBar } from "./ThreadList";
import { useThreadActions, useThreadMenu } from "./threadActions";
import { followGone, unlessGone } from "./threadGone";
import { choiceOf } from "./threadMenu";
import { useStartThread } from "./useStartThread";
import { useProjectMenu } from "./useProjectMenu";
import { threadTitle } from "./threadTitle";

export function Threads({ navigation, route }: Screen<"Threads">) {
  const { live, operate, transport } = useAccess();
  const drafted = useMachineValue((state) => hasDraft(state.drafts, "new"));
  const { metrics, sidebarOpen, toggleSidebar, closeInspectorAndRun } = useWorkspaceLayout();
  const newThread = () => closeInspectorAndRun(() => openNewThread(navigation));
  const startThread = useStartThread(newThread);
  const { pending } = useAutoSelect({ navigation, route });
  const insets = useSafeAreaInsets();
  const canStartNew = operate && transport !== "revoked";
  const newLabel = drafted ? "Continue new thread" : "New thread";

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
              onSettings={() => closeInspectorAndRun(() => openSettings(navigation))}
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
                      onPress: startThread,
                    },
                  ]
                : []),
              {
                id: "settings",
                label: "Settings",
                icon: "gearshape",
                onPress: () => closeInspectorAndRun(() => openSettings(navigation)),
              },
            ],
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
    startThread,
    closeInspectorAndRun,
  ]);

  useThreadSearchBar(navigation, !metrics.showSidebar);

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
              title={drafted ? "Continue draft" : "Start a thread"}
              variant="primary"
              onPress={startThread}
            />
          )}
        </View>
      </View>
    );
  }

  return (
    <ThreadListContent
      onSelectThread={(id, turn) =>
        selectThread(navigation, id, turn ? matchTarget(turn) : undefined)
      }
      onSelectMatch={(found) =>
        selectThread(navigation, found.thread, matchTarget(found.turn, found))
      }
      forkOpener={() => (fork) => openForkFrom(navigation, fork)}
      onNewThread={newThread}
      onAddProject={() => closeInspectorAndRun(() => openAddProject(navigation))}
    />
  );
}

type OpenDelegate = { readonly id: string; readonly match?: MatchTarget };

/** Closing the Inspector takes a moment, in which the fork can be deleted. */
function forkOpener(
  navigation: Screen<"Thread">["navigation"],
  machine: MachineClient,
  closeInspectorAndRun: (run: () => void) => void,
) {
  return (made: string) =>
    openForkFrom(navigation, made, (open) => closeInspectorAndRun(unlessGone(machine, made, open)));
}

export function Thread({ navigation, route }: Screen<"Thread">) {
  const { id, auto, match, from } = route.params;
  const { machine } = useAccess();
  // Without the thread that it was opened from, a delegate is one like any other.
  const drilledIn = useNavigationState(({ routes }) => isAboveThread(routes, route.key, from));
  const { metrics, sidebarOpen, toggleSidebar, closeInspectorAndRun, opensBeside } =
    useWorkspaceLayout();
  const ownScreen = metrics.showSidebar && !drilledIn;
  const threadExit = useThreadExit();
  const [inspected, setInspected] = useInspected();
  const [delegate, setDelegate] = useState<OpenDelegate | null>(null);
  /** The last one that lost its column. */
  const [folded, setFolded] = useState<OpenDelegate | null>(null);
  const beside = useMachineValue(
    (state) => delegate && state.snapshot.threads.find((t) => t.id === delegate.id),
  );
  // It was deleted, here or on another device.
  if (delegate && !beside) setDelegate(null);
  else if (delegate && !opensBeside) {
    setFolded(delegate);
    setDelegate(null);
  }
  const theme = useTheme();
  const thread = useMachineValue((state) => state.snapshot.threads.find((t) => t.id === id));
  const action = useAction();
  const { run, busy } = action;
  const suppressSeenRef = useRef(false);
  const focused = useIsFocused();

  function engage() {
    if (auto) navigation.setParams({ auto: undefined });
  }

  const menuFor = useThreadMenu();
  const { items: projectItems, choose: chooseProject } = useProjectMenu(thread?.project);
  const { confirmDelete, fork, finish, openOriginal, retitle } = useThreadActions();
  const reply = useMachineValue(() => knownReply(machine, id));
  const title = thread?.title ?? "";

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
          defaultValue: title,
          confirmLabel: "Rename",
          appearance: theme.mode,
          onConfirm: (nextTitle) => {
            if (nextTitle !== title) {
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

    function toggleArchived(reason: "archive" | "restore") {
      opened();
      void run(async () => {
        await machine.request({ type: "archive", thread: id, archived: reason === "archive" });
        leaveThread(navigation, id, route.key, threadExit(id, reason));
      });
    }

    const items = thread
      ? [...projectItems, ...menuFor(thread, { place: "header", busy, reply })]
      : [];

    function select(item: string) {
      if (!thread) return;
      if (chooseProject(item)) return opened();
      const { action, reply: through, turns, finished } = choiceOf(item);
      if (action === "rename") rename();
      else if (action === "mark_unread") markUnread();
      else if (action === "archive" || action === "restore") toggleArchived(action);
      else opened();
      if (action === "retitle") retitle(thread);
      else if (action === "finish") void finish(id, turns, finished);
      else if (action === "fork")
        void fork(id, through, forkOpener(navigation, machine, closeInspectorAndRun));
      else if (action === "delete") closeInspectorAndRun(() => confirmDelete(thread));
      else if (action === "origin" && thread.history?.fork_of)
        openOriginal(id, thread.history.fork_of, (from, turn) =>
          selectThread(navigation, from, matchTarget(turn)),
        );
    }

    navigation.setOptions({
      title: title || "Thread",
      headerTitle: sidebarOpen
        ? undefined
        : () => (
            <ConnectionTitle
              title={title || "Thread"}
              barButtons={1 + Math.min(1, items.length)}
              onSettings={() => closeInspectorAndRun(() => openSettings(navigation))}
            />
          ),
      animation: ownScreen ? "none" : "default",
      headerBackVisible: !ownScreen,
      gestureEnabled: !ownScreen,
      ...sidebarToggle(metrics.canToggleSidebar ? toggleSidebar : undefined),
      ...headerMenu("Thread actions", items, select),
    });
  }, [
    navigation,
    machine,
    id,
    auto,
    route.key,
    thread,
    title,
    theme.mode,
    busy,
    reply,
    menuFor,
    projectItems,
    chooseProject,
    confirmDelete,
    fork,
    finish,
    openOriginal,
    retitle,
    ownScreen,
    metrics.canToggleSidebar,
    sidebarOpen,
    toggleSidebar,
    closeInspectorAndRun,
    run,
    threadExit,
  ]);

  const leaveGone = useEffectEvent((last: Snapshot) => {
    const { threads } = machine.getState().snapshot;
    const exit = threadExit(id, "delete", last);
    if (!exit) return;
    const next = exit.next.filter((other) => threads.some((t) => t.id === other && !t.archived));
    leaveThread(navigation, id, route.key, { ...exit, next });
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- take the navigator away from a thread that the host has deleted, whichever device asked for that
  useEffect(() => followGone(machine, id, leaveGone), [machine, id]);

  const openFork = forkOpener(navigation, machine, closeInspectorAndRun);
  const inFront = () => navigation.isFocused() && AppState.currentState === "active";

  function inspect(payload: InspectorPayload) {
    setDelegate(null);
    setInspected(payload);
  }

  function push(child: string, at?: MatchTarget) {
    engage();
    // It must not stand in the column and in the detail pane at once.
    closeInspectorAndRun(() => drillIntoThread(navigation, child, id, at));
  }

  function openDelegate(child: string, turn?: string) {
    const at = turn === undefined ? undefined : matchTarget(turn);
    if (!opensBeside) return push(child, at);
    engage();
    setInspected(null);
    setDelegate({ id: child, match: at });
  }

  const pushFolded = useEffectEvent(() => {
    if (folded) moveAboveParent(navigation, route.key, { ...folded, from: id });
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- push the delegate that stood in UIKit's column once a fold or a narrower window has taken that away
  useEffect(() => pushFolded(), [folded]);

  return (
    <>
      <Inspector
        open={inspected !== null || (opensBeside && Boolean(beside))}
        title={inspected ? inspectorTitle(inspected) : beside ? threadTitle(beside) : ""}
        thread={inspected ? undefined : delegate?.id}
        onClose={() => {
          setInspected(null);
          setDelegate(null);
        }}
        actions={
          inspected ? (
            <InspectorActions payload={inspected} />
          ) : delegate ? (
            <IconButton
              icon="arrow.up.left.and.arrow.down.right"
              accessibilityLabel="Open as thread"
              variant="plain"
              onPress={() => push(delegate.id)}
            />
          ) : null
        }
      >
        {inspected ? (
          <InspectorView payload={inspected} />
        ) : delegate ? (
          <DelegatePane
            key={delegate.id}
            id={delegate.id}
            match={delegate.match}
            focused={focused}
            inFront={inFront}
            onInspect={inspect}
            onOpenThread={(other, turn) =>
              closeInspectorAndRun(() => selectThread(navigation, other, matchTarget(turn)))
            }
            onOpenDelegate={openDelegate}
            onFork={openFork}
            onNewThread={() => closeInspectorAndRun(() => openNewThread(navigation))}
            onChooseModel={() =>
              closeInspectorAndRun(() => openModelSheet(navigation, delegate.id), { beside: true })
            }
            onActivity={() =>
              closeInspectorAndRun(() => openActivity(navigation, delegate.id), { beside: true })
            }
          />
        ) : null}
      </Inspector>
      <Conversation
        id={id}
        thread={thread}
        match={match}
        auto={auto}
        focused={focused}
        inFront={inFront}
        suppressSeenRef={suppressSeenRef}
        action={action}
        notices={thread?.project ? <ActionNotice project={thread.project} onOpen={engage} /> : null}
        onEngage={engage}
        underParent={drilledIn}
        openDelegate={delegate?.id}
        onInspect={inspect}
        onOpenThread={(other, turn) => selectThread(navigation, other, matchTarget(turn))}
        onOpenDelegate={openDelegate}
        onFork={openFork}
        onNewThread={() => closeInspectorAndRun(() => openNewThread(navigation))}
        onChooseModel={() =>
          closeInspectorAndRun(() => openModelSheet(navigation, id), { beside: true })
        }
        onActivity={() =>
          closeInspectorAndRun(() => openActivity(navigation, id), { beside: true })
        }
      />
    </>
  );
}
