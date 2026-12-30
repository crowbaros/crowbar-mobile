import { useSyncExternalStore } from "react";
import { View } from "react-native";
import type { Thread } from "@crowbar/contracts";
import { ComposerBar, SuggestionChip } from "../components/ui";
import { hasContent, hasDraft } from "@crowbar/client-runtime";
import { spacing } from "../design/tokens";
import { useAnnounced } from "../layout/platform";
import { useAccess, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { useAttachments } from "./attachments";
import { useChoices, useThreadChange } from "./choices";
import { composerAction, SEND, tapped } from "./composerAction";
import { replyControls } from "./content";
import { useExpanded } from "./disclosures";
import { useCommandMenu } from "./useCommandMenu";
import { changeProblem, changeUnderWay, CHOOSE_ACCESS, chipState, threadUse } from "./modelChoice";
import { offeredSuggestion } from "./suggestion";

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
  const { busy, pending, error, forgetError } = action;
  const { changes, change } = useThreadChange(id);
  const { field, stopTurn } = replyControls(live ? latest : undefined);
  const { instances, names } = useChoices(thread.project, id);
  const key = "thread:" + id;
  const text = useMachineValue((state) => state.drafts.get(key) ?? "");
  const unsaved = useMachineValue((state) => state.unsavedDrafts.has(key));
  const files = useAttachments(key, { thread: id, instance: null }, forgetError);
  const current = instances.find((i) => i.id === thread.instance);
  const gone = instances.length > 0 && Boolean(thread.instance) && !current;
  const inUse = threadUse(thread);
  const underWay = change?.status === "changing" ? change : null;
  const sending = change?.status === "sending";

  const blocked = thread.mode === CHOOSE_ACCESS;
  const suggestedAfter = thread.details?.suggestion?.turn ?? "";
  const [dismissed, setDismissed] = useExpanded({ thread: id, turn: suggestedAfter }, "suggestion");
  const outgoing = useSyncExternalStore(
    machine.outbox.subscribe,
    () => machine.outbox.get(key) !== undefined,
  );
  const suggestion = offeredSuggestion({
    thread,
    latest,
    ready: live && operate && !busy && !blocked && !dismissed && !underWay && !sending,
    drafted: Boolean(text) || files.attached || outgoing || files.unconfirmed,
  });

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    if (!hasContent(machine.getState().drafts, key)) return;
    forgetError();
    onEngage();
    const follow = followSend();
    // Otherwise it would show again between the cleared draft and the new turn.
    if (suggestedAfter) setDismissed(true);
    void changes.whileSending(id, async () => {
      const sent = await machine.outbox.deliver(key, { type: "thread", thread: id });
      if (typeof sent === "object") follow?.();
    });
  }

  function act(tap: string) {
    const now = changes.moment(id);
    // While its files go up a message has not reached the thread, so a turn can still be stopped.
    const uploading = machine.outbox.get(key)?.status === "uploading";
    const meant = tapped(tap, id, { ...now, busy: busy || (now.busy && !uploading) });
    if (meant === "cancel") files.cancel();
    else if (meant === "send" && !uploading) send();
    else if (meant === "stop" && now.stopTurn) onStop(now.stopTurn);
  }

  function dismissSuggestion() {
    onEngage();
    setDismissed(true);
  }

  /** It goes into the composer to be read and edited, and is never sent by itself. */
  function takeSuggestion() {
    const { drafts } = machine.getState();
    if (suggestion && !hasDraft(drafts, key)) machine.draft(key, suggestion);
    dismissSuggestion();
  }

  const changing = underWay ? changeUnderWay(names, inUse, underWay) : undefined;
  const problem =
    change?.status === "failed" ? changeProblem(names, inUse, change.choice) : error || undefined;
  // Lever takes a message meanwhile, but not as an answer.
  const waiting = thread.pending.length > 0;
  const note = blocked
    ? "Choose access before sending."
    : waiting && (text.trim() || files.attached)
      ? "The request keeps waiting."
      : undefined;
  // The sheet shows these too and leaves the saying to this, which stays mounted beneath it.
  useAnnounced(changing);
  useAnnounced(problem);
  useAnnounced(files.problem);
  const commands = useCommandMenu({
    thread: id,
    instance: null,
    draft: text,
    staged: files.staged,
  });
  const doubt = files.unconfirmed
    ? "Lever may already have this message. Check the thread before you send it again."
    : undefined;
  useAnnounced(doubt);
  const saved =
    unsaved || files.unsaved ? "Unsaved draft — free up storage" : "Draft saved on this device";
  return (
    // Always there, because the text would lose the keyboard as it moved to another parent.
    <View collapsable={false} pointerEvents="box-none" style={{ gap: spacing.sm }}>
      {suggestion ? (
        <SuggestionChip text={suggestion} onTake={takeSuggestion} onDismiss={dismissSuggestion} />
      ) : null}
      <ComposerBar
        value={text}
        onChangeText={(value) => {
          onEngage();
          machine.draft(key, value);
        }}
        onFocus={onEngage}
        inputLabel={
          (!live ? saved : waiting ? "Message. The request keeps waiting." : field) + files.spoken
        }
        placeholder={waiting ? "Message…" : stopTurn ? "Steer…" : "Reply…"}
        statusHint={changing ?? files.hint ?? (live ? (note ?? commands.note) : saved)}
        {...files.bar}
        error={[doubt, problem, files.problem].filter(Boolean).join("\n")}
        completion={commands.completion}
        chip={{
          ...chipState(names, inUse, gone ? "Not available" : undefined),
          disabled: !live,
          onPress: () => {
            onEngage();
            onChoose();
          },
        }}
        action={composerAction({
          thread: id,
          draft: text,
          attached: files.attached,
          cancels: files.cancels,
          stopTurn,
          live: live && operate,
          busy: busy || sending,
          changing: underWay !== null,
          blocked: blocked || files.blocked,
          pending: files.sending ? "send" : pending,
        })}
        onAction={act}
        onSubmit={() => act(SEND)}
      />
    </View>
  );
}
