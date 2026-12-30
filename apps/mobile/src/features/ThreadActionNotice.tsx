import type { Thread } from "@crowbar/contracts";
import { Button, Copy, Notice } from "../components/ui";
import { useAnnounced } from "../layout/platform";
import { useAccess, useMachineValue, type useAction } from "../layout/session";
import {
  useDeletions,
  useForkState,
  useLeftCopy,
  useThreadActions,
  useThreadProblem,
  type OpenFork,
} from "./threadActions";
import { threadTitle } from "./threadTitle";

/** What became of the last thing asked of a thread. A list also names it, as its row can be away. */
export function ThreadProblem({
  thread,
  named = false,
  opener,
}: {
  readonly thread: string | undefined;
  readonly named?: boolean;
  /** Gives the way to open a fork that is asked for once more. */
  readonly opener: () => OpenFork;
}) {
  const problem = useThreadProblem(thread);
  const fork = useForkState();
  const { forkAgain } = useThreadActions();
  const { live } = useAccess();
  const record = useMachineValue((state) => state.snapshot.threads.find(({ id }) => id === thread));
  const text =
    problem && (named && record ? `“${threadTitle(record)}”: ${problem.text}` : problem.text);
  // Shown only from the second try on. A fork that takes a moment would move what is being read.
  const opening = fork?.thread === thread && fork?.status === "again";
  useAnnounced(text);
  if (opening) return <Notice tone="info" text="Opening fork…" />;
  if (!problem || !text) return null;
  return (
    <Notice
      text={text}
      tone={"tone" in problem ? problem.tone : "error"}
      action={
        <>
          {problem.canRepeat && (
            <Button
              title="Try again"
              variant="ghost"
              size="compact"
              disabled={!live}
              onPress={() => void forkAgain(opener())}
            />
          )}
          <Button title="Dismiss" variant="ghost" size="compact" onPress={problem.dismiss} />
        </>
      }
    />
  );
}

/** A thread that is on its way out: Lever deletes it, or it waits for its windows on the desktop. */
export function ThreadEnding({
  thread: { id, archived, history },
  action,
}: {
  readonly thread: Thread;
  readonly action: ReturnType<typeof useAction>;
}) {
  const { machine, live, operate } = useAccess();
  const status = useDeletions().get(id)?.status;
  const waiting = status === "waiting";
  if (status === "deleting") return <Notice tone="info" text="Deleting…" />;
  if (!waiting && !history?.closing) return null;

  const text = [
    "Waiting on desktop. Windows this thread opened have to close first.",
    waiting && "Then it is deleted.",
    !archived && !waiting && operate && "Send it a message to keep it.",
  ];
  function keep() {
    void action.run(async () => {
      await machine.request({ type: "archive", thread: id, archived: false });
    });
  }
  return (
    <Notice
      tone="info"
      text={text.filter(Boolean).join(" ")}
      action={
        // Of an archived thread this would undo the archiving too.
        waiting && !archived ? (
          <Button
            title="Keep thread"
            variant="ghost"
            size="compact"
            disabled={!live || action.busy}
            onPress={keep}
          />
        ) : undefined
      }
    />
  );
}

/** Where a fork comes from, until it has turns of its own. After that its menu still leads back. */
export function ForkOrigin({
  thread: { id, history },
  onOpen,
}: {
  readonly thread: Thread;
  readonly onOpen: (thread: string) => void;
}) {
  const { left, forget } = useLeftCopy(id);
  const from = history?.fork_of;
  const original = useMachineValue((state) =>
    state.snapshot.threads.find((thread) => thread.id === from?.thread),
  );
  const fresh = from && history.turns <= Number(from.turn);
  return (
    <>
      {left && (
        <Notice
          tone="info"
          text="This fork works in the project’s own folder. The original works in a separate copy."
          action={<Button title="Dismiss" variant="ghost" size="compact" onPress={forget} />}
        />
      )}
      {fresh && original ? (
        <Button
          title={`From turn ${from.turn} · ${threadTitle(original)}`}
          icon="arrow.triangle.branch"
          variant="ghost"
          size="compact"
          onPress={() => onOpen(original.id)}
        />
      ) : null}
      {fresh && !original ? (
        <Copy kind="note" style={{ textAlign: "center" }}>
          {`From turn ${from.turn} · Original unavailable`}
        </Copy>
      ) : null}
    </>
  );
}
