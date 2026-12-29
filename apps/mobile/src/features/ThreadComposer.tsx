import { useEffect } from "react";
import type { Thread } from "@crowbar/contracts";
import { ComposerBar } from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { useChoices, useThreadChange } from "./choices";
import { composerAction, SEND, tapped } from "./composerAction";
import { replyControls } from "./content";
import { changeProblem, changeUnderWay, CHOOSE_ACCESS, chipState } from "./modelChoice";

/** Says a message once, when it comes up or changes. */
function useAnnounced(message: string | undefined) {
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- pass a message that came up on screen to VoiceOver
  useEffect(() => {
    if (message) announcePoliteHint(message);
  }, [message]);
}

/** Writes to a thread and shows how the Agent works on it. */
export function ThreadComposer({
  thread,
  latest,
  action,
  onEngage,
  onStop,
  onChoose,
  followSend,
}: {
  readonly thread: Thread;
  readonly latest: ReturnType<typeof useLatestTurn>;
  /** Shared with the rest of the screen, because the host takes one change at a time. */
  readonly action: ReturnType<typeof useAction>;
  /** The person did something here, so the thread is no longer just the one that opened itself. */
  readonly onEngage: () => void;
  readonly onStop: (turn: string) => void;
  readonly onChoose: () => void;
  /** Call the result once the message is sent. */
  readonly followSend: () => (() => void) | undefined;
}) {
  const { id } = thread;
  const { machine, live, operate } = useAccess();
  const { run, busy, pending, error } = action;
  const { changes, change } = useThreadChange(id);
  const { field, stopTurn } = replyControls(live ? latest : undefined);
  const { instances, names } = useChoices(thread.project, id);
  const key = "thread:" + id;
  const text = useMachineValue((state) => state.drafts.get(key) ?? "");
  const unsaved = useMachineValue((state) => state.unsavedDrafts.has(key));
  const current = instances.find((i) => i.id === thread.instance);
  const gone = instances.length > 0 && Boolean(thread.instance) && !current;

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    const text = machine.getState().drafts.get(key) ?? "";
    if (!text.trim()) return;
    onEngage();
    const follow = followSend();
    void run(
      () =>
        changes.whileSending(id, async () => {
          const reply = await machine.request({
            type: "send",
            target: { type: "thread", thread: id },
            text,
          });
          if ((reply.type !== "sent" && reply.type !== "queued") || reply.thread !== id) {
            throw new Error();
          }
          if (machine.getState().drafts.get(key) === text) machine.draft(key, "");
          follow?.();
        }),
      undefined,
      "send",
    );
  }

  function act(tap: string) {
    const now = changes.moment(id);
    const meant = tapped(tap, id, { ...now, busy: busy || now.busy });
    if (meant === "send") send();
    else if (meant === "stop" && now.stopTurn) onStop(now.stopTurn);
  }

  const underWay = change?.status === "asked" || change?.status === "agreed" ? change : null;
  const changing = underWay ? changeUnderWay(names, thread, underWay.choice) : undefined;
  const problem =
    change?.status === "failed" ? changeProblem(names, thread, change.choice) : error || undefined;
  const blocked = thread.mode === CHOOSE_ACCESS;
  // Lever takes a message meanwhile, but not as an answer.
  const waiting = thread.pending.length > 0;
  const note = blocked
    ? "Choose access before sending."
    : waiting && text.trim()
      ? "The request keeps waiting."
      : undefined;
  // The sheet shows these too and leaves the saying to this, which stays mounted beneath it.
  useAnnounced(changing);
  useAnnounced(problem);
  const saved = unsaved ? "Unsaved draft — free up storage" : "Draft saved on this device";
  return (
    <ComposerBar
      value={text}
      onChangeText={(value) => {
        onEngage();
        machine.draft(key, value);
      }}
      onFocus={onEngage}
      inputLabel={!live ? saved : waiting ? "Message. The request keeps waiting." : field}
      placeholder={waiting ? "Message…" : stopTurn ? "Steer…" : "Reply…"}
      statusHint={!live ? saved : (changing ?? note)}
      error={problem}
      chip={{
        ...chipState(names, thread, gone ? "Not available" : undefined),
        disabled: !live,
        onPress: () => {
          onEngage();
          onChoose();
        },
      }}
      action={composerAction({
        thread: id,
        draft: text,
        stopTurn,
        live: live && operate,
        busy: busy || change?.status === "sending",
        changing: underWay !== null,
        blocked,
        pending,
      })}
      onAction={act}
      onSubmit={() => act(SEND)}
    />
  );
}
