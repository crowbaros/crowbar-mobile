import type { Thread } from "@crowbar/contracts";
import { ComposerBar } from "../components/ui";
import { useAccess, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { useChoices } from "./choices";
import { composerAction, takesMessage, tapped } from "./composerAction";
import { replyControls } from "./content";
import { CHOOSE_ACCESS, chipState } from "./modelChoice";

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
  readonly onStop?: () => void;
  readonly onChoose: () => void;
  /** Call the result once the message is sent. */
  readonly followSend: () => (() => void) | undefined;
}) {
  const { id } = thread;
  const { machine, live } = useAccess();
  const { run, busy, pending, error } = action;
  const { field, stopTurn } = replyControls(live ? latest : undefined);
  const { instances, names, loading } = useChoices(thread.project, id);
  const key = "thread:" + id;
  const text = useMachineValue((state) => state.drafts.get(key) ?? "");
  const unsaved = useMachineValue((state) => state.unsavedDrafts.has(key));
  const current = instances.find((i) => i.id === thread.instance);
  const gone = !loading && instances.length > 0 && Boolean(thread.instance) && !current;

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    const text = machine.getState().drafts.get(key) ?? "";
    if (!text.trim()) return;
    onEngage();
    const follow = followSend();
    void run(
      async () => {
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
      },
      undefined,
      "send",
    );
  }

  const blocked = thread.mode === CHOOSE_ACCESS;
  const moment = { stopTurn, live, busy, blocked };
  const saved = unsaved ? "Unsaved draft — free up storage" : "Draft saved on this device";
  return (
    <ComposerBar
      value={text}
      onChangeText={(value) => {
        onEngage();
        machine.draft(key, value);
      }}
      onFocus={onEngage}
      inputLabel={live ? field : unsaved ? "Unsaved draft" : saved}
      placeholder={stopTurn ? "Steer…" : "Reply…"}
      statusHint={!live ? saved : blocked ? "Choose access before sending." : undefined}
      error={error || undefined}
      chip={{
        ...chipState(names, thread, gone ? "Not available" : undefined),
        disabled: !live,
        onPress: () => {
          onEngage();
          onChoose();
        },
      }}
      action={composerAction({ ...moment, draft: text, pending })}
      onAction={(tap) => {
        const meant = tapped(tap, stopTurn);
        if (meant === "send") send();
        else if (meant === "stop") onStop?.();
      }}
      onSubmit={() => {
        if (takesMessage(moment)) send();
      }}
    />
  );
}
