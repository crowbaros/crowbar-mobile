import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AppState, View } from "react-native";
import type { Thread } from "@crowbar/contracts";
import { Button, ComposerDock, KeyboardPage, Notice } from "../components/ui";
import { StorageNotice, useAccess, useLatestTurn, type useAction } from "../layout/session";
import type { MatchTarget } from "../router/match";
import { seenForOpenThread } from "./content";
import { ParentLink, WaitingDelegates } from "./DelegateNotices";
import { ForkProvider } from "./forking";
import type { InspectorPayload } from "./Inspector";
import { MissedNotice } from "./MissedNotice";
import { Prompts } from "./Prompts";
import { QuoteProvider } from "./quoting";
import { RecoveryProvider } from "./recovery";
import { RunCapsule } from "./RunCapsule";
import { useStops } from "./stops";
import { ForkOrigin, ThreadEnding, ThreadProblem } from "./ThreadActionNotice";
import type { OpenFork } from "./threadActions";
import { ThreadComposer } from "./ThreadComposer";
import { DelegateContext, useTaskWatch } from "./useTasks";
import { Transcript, type TranscriptHandle } from "./Transcript";

/** All of a live thread below its bar. What is around it knows the routes and columns, and this does not. */
export function Conversation({
  id,
  thread,
  match,
  auto = false,
  focused,
  inFront,
  suppressSeenRef,
  action,
  beside = false,
  underParent = false,
  openDelegate,
  notices,
  onEngage,
  onInspect,
  onOpenThread,
  onOpenDelegate,
  onFork,
  onNewThread,
  onChooseModel,
  onActivity,
}: {
  readonly id: string;
  /** Undefined until the list has it. */
  readonly thread: Thread | undefined;
  readonly match?: MatchTarget;
  /** Nobody chose to open it yet, so it doesn't count as read. */
  readonly auto?: boolean;
  /** Nothing of the app is over it. */
  readonly focused: boolean;
  /** The same now, for replies that outlive the render that asked, and only while the app is in front. */
  readonly inFront: () => boolean;
  /** Set while the thread is about to be left unread. */
  readonly suppressSeenRef: RefObject<boolean>;
  readonly action: ReturnType<typeof useAction>;
  /** Another conversation has the detail pane, and this one is quieter. */
  readonly beside?: boolean;
  /** It was opened from the thread that gave it its work, so nothing has to lead back there. */
  readonly underParent?: boolean;
  /** The delegate that is open beside this. */
  readonly openDelegate?: string;
  /** Stands below what the thread says about itself. */
  readonly notices?: ReactNode;
  readonly onEngage: () => void;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onOpenThread: (thread: string, turn: string) => void;
  /** `turn` is where to open it, if not at its end. */
  readonly onOpenDelegate: (thread: string, turn?: string) => void;
  readonly onFork: OpenFork;
  readonly onNewThread: () => void;
  readonly onChooseModel: () => void;
  readonly onActivity: () => void;
}) {
  const { machine, live, operate, transport } = useAccess();
  const latest = useLatestTurn(id);
  const { stops } = useStops();
  const { run, error } = action;
  const tasks = useTaskWatch(id);
  const transcript = useRef<TranscriptHandle>(null);
  const [readingBack, setReadingBack] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [seenError, setSeenError] = useState("");
  const visibleSeenError = thread?.unread === false ? "" : seenError;
  const [shouldMarkSeen] = useState(seenForOpenThread);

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
  }, [
    machine,
    id,
    auto,
    live,
    focused,
    foreground,
    operate,
    thread?.unread,
    shouldMarkSeen,
    suppressSeenRef,
  ]);

  function stop(turn: string, rest?: "rest") {
    onEngage();
    void run(
      async () => {
        await stops.stopThread(id, turn);
      },
      `Could not confirm that ${rest ? "all work" : "the turn"} was stopped. Check the thread before you stop it again.`,
      "stop",
    );
  }

  function showActivity() {
    onEngage();
    onActivity();
  }

  const followSend = () => transcript.current?.followSend();
  const asked = Boolean(thread && (thread.pending.length || thread.desktop_waiting.length));
  const showComposer = Boolean(thread && operate && !thread.archived && transport !== "revoked");

  return (
    <KeyboardPage>
      <StorageNotice />
      <Notice text={visibleSeenError} />
      <MissedNotice thread={id} dismissible />
      <ThreadProblem thread={id} opener={() => onFork} />
      {thread && <ThreadEnding thread={thread} action={action} />}
      {thread && <ForkOrigin thread={thread} onOpen={onOpenThread} />}
      {thread?.delegation && !underParent && <ParentLink thread={thread} onOpen={onOpenThread} />}
      <WaitingDelegates thread={id} open={openDelegate} onOpen={onOpenDelegate} />
      {tasks.failed && (
        <Notice
          text="Could not load this thread’s delegates."
          action={<Button title="Try again" variant="ghost" size="compact" onPress={tasks.retry} />}
        />
      )}
      {notices}
      <QuoteProvider thread={id} watching={focused}>
        <RecoveryProvider
          thread={id}
          inFront={inFront}
          onEngage={onEngage}
          onChooseModel={onChooseModel}
          followSend={followSend}
        >
          <ForkProvider thread={id} watching={focused} onFork={onFork} onNewThread={onNewThread}>
            <DelegateContext.Provider value={{ open: openDelegate, onOpen: onOpenDelegate }}>
              <Transcript
                key={id}
                ref={transcript}
                thread={id}
                match={match}
                // Only for haptics.
                watching={!beside && focused && foreground}
                onTouch={onEngage}
                onInspect={onInspect}
                onReadingBack={setReadingBack}
              />
            </DelegateContext.Provider>
          </ForkProvider>
        </RecoveryProvider>
      </QuoteProvider>
      <ComposerDock>
        {!showComposer && <Notice text={error} />}
        <Prompts
          thread={thread ?? { id, desktop_waiting: [], pending: [] }}
          watching={focused && foreground}
          onEngage={onEngage}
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
              onEngage={onEngage}
              onStop={stop}
              onChoose={onChooseModel}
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
