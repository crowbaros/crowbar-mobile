import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hasDraft, type MachineClient } from "@crowbar/client-runtime";
import type { Snapshot } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { Button, ComposerDock, Copy, KeyboardPage, Notice, styles } from "../components/ui";
import { promptForText } from "../layout/platform";
import {
  ConnectionTitle,
  StorageNotice,
  useAccess,
  useAction,
  useLatestTurn,
  useMachineValue,
} from "../layout/session";
import { Inspector, useWorkspaceLayout } from "../layout/workspace";
import {
  leaveThread,
  openActivity,
  openForkFrom,
  openModelSheet,
  openNewThread,
  openSettings,
  selectThread,
} from "../router/navigation";
import { matchTarget } from "../router/match";
import { headerActions, headerMenu, sidebarToggle } from "../router/headerItems";
import type { Screen } from "../router/routes";
import { useAutoSelect, useThreadExit } from "./autoSelect";
import { seenForOpenThread } from "./content";
import { ForkProvider } from "./forking";
import { InspectorActions, inspectorTitle, InspectorView, useInspected } from "./Inspector";
import { knownReply } from "./latestReply";
import { MissedNotice } from "./MissedNotice";
import { Prompts } from "./Prompts";
import { QuoteProvider } from "./quoting";
import { RecoveryProvider } from "./recovery";
import { ThreadListContent, useThreadSearchBar } from "./ThreadList";
import { RunCapsule } from "./RunCapsule";
import { useStops } from "./stops";
import { ForkOrigin, ThreadEnding, ThreadProblem } from "./ThreadActionNotice";
import { useThreadActions, useThreadMenu } from "./threadActions";
import { ThreadComposer } from "./ThreadComposer";
import { followGone, unlessGone } from "./threadGone";
import { choiceOf } from "./threadMenu";
import { Transcript, type TranscriptHandle } from "./Transcript";

export function Threads({ navigation, route }: Screen<"Threads">) {
  const { live, operate, transport } = useAccess();
  const drafted = useMachineValue((state) => hasDraft(state.drafts, "new"));
  const { pending } = useAutoSelect({ navigation, route });
  const { metrics, sidebarOpen, toggleSidebar } = useWorkspaceLayout();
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
              onPress={() => openNewThread(navigation)}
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
    />
  );
}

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
  const { id, auto, match } = route.params;
  const { machine, live, operate, transport } = useAccess();
  const { metrics, sidebarOpen, toggleSidebar, closeInspectorAndRun } = useWorkspaceLayout();
  const threadExit = useThreadExit();
  const [inspected, setInspected] = useInspected();
  const theme = useTheme();
  const thread = useMachineValue((state) => state.snapshot.threads.find((t) => t.id === id));
  const latest = useLatestTurn(id);
  const { stops } = useStops();
  const action = useAction();
  const { run, busy, error } = action;
  const transcript = useRef<TranscriptHandle>(null);
  const [readingBack, setReadingBack] = useState(false);
  const suppressSeenRef = useRef(false);
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [seenError, setSeenError] = useState("");
  const visibleSeenError = thread?.unread === false ? "" : seenError;
  const [shouldMarkSeen] = useState(seenForOpenThread);

  function engage() {
    if (auto) navigation.setParams({ auto: undefined });
  }

  const menuFor = useThreadMenu();
  const { confirmDelete, fork, finish, openOriginal, retitle } = useThreadActions();
  const reply = useMachineValue(() => knownReply(machine, id));
  const threadTitle = thread?.title ?? "";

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

    function toggleArchived(reason: "archive" | "restore") {
      opened();
      void run(async () => {
        await machine.request({ type: "archive", thread: id, archived: reason === "archive" });
        leaveThread(navigation, id, route.key, threadExit(id, reason));
      });
    }

    const items = thread ? menuFor(thread, { place: "header", busy, reply }) : [];

    function select(item: string) {
      if (!thread) return;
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
      title: threadTitle || "Thread",
      headerTitle: sidebarOpen
        ? undefined
        : () => (
            <ConnectionTitle
              title={threadTitle || "Thread"}
              barButtons={1 + Math.min(1, items.length)}
              onSettings={() => closeInspectorAndRun(() => openSettings(navigation))}
            />
          ),
      animation: metrics.showSidebar ? "none" : "default",
      headerBackVisible: !metrics.showSidebar,
      gestureEnabled: !metrics.showSidebar,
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
    threadTitle,
    theme.mode,
    busy,
    reply,
    menuFor,
    confirmDelete,
    fork,
    finish,
    openOriginal,
    retitle,
    metrics.showSidebar,
    metrics.canToggleSidebar,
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

  const leaveGone = useEffectEvent((last: Snapshot) => {
    const { threads } = machine.getState().snapshot;
    const exit = threadExit(id, "delete", last);
    if (!exit) return;
    const next = exit.next.filter((other) => threads.some((t) => t.id === other && !t.archived));
    leaveThread(navigation, id, route.key, { ...exit, next });
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- take the navigator away from a thread that the host has deleted, whichever device asked for that
  useEffect(() => followGone(machine, id, leaveGone), [machine, id]);

  function stop(turn: string, rest?: "rest") {
    engage();
    void run(
      async () => {
        await stops.stopThread(id, turn);
      },
      `Could not confirm that ${rest ? "all work" : "the turn"} was stopped. Check the thread before you stop it again.`,
      "stop",
    );
  }

  function showActivity() {
    engage();
    closeInspectorAndRun(() => openActivity(navigation, id));
  }

  function chooseModel() {
    closeInspectorAndRun(() => openModelSheet(navigation, id));
  }

  const followSend = () => transcript.current?.followSend();
  const openFork = forkOpener(navigation, machine, closeInspectorAndRun);
  const asked = Boolean(thread && (thread.pending.length || thread.desktop_waiting.length));
  const showComposer = Boolean(thread && operate && !thread.archived && transport !== "revoked");

  return (
    <KeyboardPage>
      <Inspector
        open={inspected !== null}
        title={inspected ? inspectorTitle(inspected) : ""}
        onClose={() => setInspected(null)}
        actions={inspected ? <InspectorActions payload={inspected} /> : null}
      >
        {inspected ? <InspectorView payload={inspected} /> : null}
      </Inspector>
      <StorageNotice />
      <Notice text={visibleSeenError} />
      <MissedNotice thread={id} dismissible />
      <ThreadProblem thread={id} opener={() => openFork} />
      {thread && <ThreadEnding thread={thread} action={action} />}
      {thread && (
        <ForkOrigin
          thread={thread}
          onOpen={(from, turn) => selectThread(navigation, from, matchTarget(turn))}
        />
      )}
      <QuoteProvider thread={id} watching={focused}>
        <RecoveryProvider
          thread={id}
          inFront={() => navigation.isFocused() && AppState.currentState === "active"}
          onEngage={engage}
          onChooseModel={chooseModel}
          followSend={followSend}
        >
          <ForkProvider
            thread={id}
            watching={focused}
            onFork={openFork}
            onNewThread={() => closeInspectorAndRun(() => openNewThread(navigation))}
          >
            <Transcript
              key={id}
              ref={transcript}
              thread={id}
              match={match}
              watching={focused && foreground}
              onTouch={engage}
              onInspect={setInspected}
              onReadingBack={setReadingBack}
            />
          </ForkProvider>
        </RecoveryProvider>
      </QuoteProvider>
      <ComposerDock>
        {!showComposer && <Notice text={error} />}
        <Prompts
          thread={thread ?? { id, desktop_waiting: [], pending: [] }}
          watching={focused && foreground}
          onEngage={engage}
          status={
            <RunCapsule
              key={id}
              thread={id}
              latest={latest}
              action={action}
              onStop={showComposer ? stop : undefined}
              onActivity={showActivity}
              onLatest={readingBack ? () => transcript.current?.goToEnd() : undefined}
              belowPrompt={asked}
            />
          }
        >
          {showComposer && thread ? (
            <ThreadComposer
              key={id}
              thread={thread}
              latest={latest}
              action={action}
              onEngage={engage}
              onStop={stop}
              onChoose={chooseModel}
              followSend={followSend}
            />
          ) : (
            // The capsule needs a dock below it, as VoiceOver finds nothing in one without a height.
            <View style={{ height: 1 }} />
          )}
        </Prompts>
      </ComposerDock>
    </KeyboardPage>
  );
}
