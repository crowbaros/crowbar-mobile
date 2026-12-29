import type { Request, Thread } from "@crowbar/contracts";
import { Button, ComposerBar, MenuPill, type MenuItem } from "../components/ui";
import { useAccess, useMachineValue, type useAction, type useLatestTurn } from "../layout/session";
import { useChoices } from "./choices";
import {
  decodeOptionId,
  encodeOptionId,
  namedOption,
  NULL_MENU_ID,
  replyControls,
} from "./content";
import { idLabel } from "./stateLabels";

/** Writes to a thread and chooses how the Agent works on it. */
export function ThreadComposer({
  thread,
  latest,
  action,
  onEngage,
  onStop,
  followSend,
}: {
  readonly thread: Thread;
  readonly latest: ReturnType<typeof useLatestTurn>;
  /** Shared with the rest of the screen, because the host takes one change at a time. */
  readonly action: ReturnType<typeof useAction>;
  /** The person did something here, so the thread is no longer just the one that opened itself. */
  readonly onEngage: () => void;
  readonly onStop?: () => void;
  /** Call the result once the message is sent. */
  readonly followSend: () => (() => void) | undefined;
}) {
  const { id } = thread;
  const { machine, live } = useAccess();
  const { run, busy, pending, error } = action;
  const { field, action: verb } = replyControls(live ? latest : undefined);
  const {
    instances,
    loading: choicesLoading,
    failed: choicesFailed,
    retry: retryChoices,
  } = useChoices(thread.project ?? null, id);
  const key = "thread:" + id;
  const text = useMachineValue((state) => state.drafts.get(key) ?? "");
  const unsaved = useMachineValue((state) => state.unsavedDrafts.has(key));

  function updateThread(request: Request) {
    onEngage();
    void run(async () => {
      await machine.request(request);
    });
  }

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    const text = machine.getState().drafts.get(key) ?? "";
    if (!live || busy || !text.trim()) return;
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

  const currentInstance = instances.find((i) => i.id === thread.instance);
  const pickerInstance = currentInstance ?? instances[0];
  const currentModel = currentInstance?.models.find((m) => m.id === thread.model);

  const harnessItems: MenuItem[] = instances.map((i) => ({
    ...namedOption(i),
    selected: i.id === currentInstance?.id,
    disabled: !i.models.some((m) => m.id.trim()),
  }));

  const modelItems: MenuItem[] = (pickerInstance?.models ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      ...namedOption(m),
      selected: Boolean(currentInstance) && m.id === thread.model,
    }));

  const effortItems: MenuItem[] = currentModel
    ? [
        { id: NULL_MENU_ID, title: "Default", selected: !thread.effort },
        ...currentModel.efforts.map((e) => ({
          id: encodeOptionId(e.id),
          title: e.label,
          selected: e.id === thread.effort,
        })),
      ]
    : [];
  const activeEffortLabel =
    currentModel?.efforts.find((e) => e.id === thread.effort)?.label ??
    (thread.effort ? idLabel(thread.effort) : "Default");

  const modeItems: MenuItem[] = (currentInstance?.modes ?? [])
    .filter((m) => m.id.trim())
    .map((m) => ({
      id: m.id,
      title: m.label,
      selected: m.id === thread.mode,
    }));
  const activeModeLabel =
    currentInstance?.modes.find((m) => m.id === thread.mode)?.label ??
    (thread.mode ? idLabel(thread.mode) : "Choose access");

  const composerDisabled = !live || busy;
  const missingHarness =
    !choicesLoading && Boolean(thread.instance) && !currentInstance && instances.length > 0;
  const showHarnessPill = instances.length > 1 || (instances.length > 0 && !currentInstance);

  return (
    <ComposerBar
      value={text}
      onChangeText={(value) => {
        onEngage();
        machine.draft(key, value);
      }}
      onFocus={onEngage}
      inputLabel={live ? field : unsaved ? "Unsaved draft" : "Draft saved on this device"}
      placeholder={
        live
          ? thread.pending.length > 0
            ? "Add a message. The request keeps waiting."
            : verb === "Steer"
              ? "Steer this turn…"
              : "Reply to Lever…"
          : "Draft saved on this device"
      }
      statusHint={
        !live
          ? unsaved
            ? "Unsaved draft — free up storage"
            : "Draft saved on this device"
          : undefined
      }
      error={error || undefined}
      actionLabel={busy && pending === "send" ? "Working…" : verb}
      actionDisabled={!text.trim() || !live || busy}
      actionLoading={busy && pending === "send"}
      onAction={send}
      stopLabel="Stop"
      stopDisabled={!live || busy}
      stopLoading={busy && pending === "stop"}
      onStop={onStop}
      toolbar={
        <>
          {showHarnessPill ? (
            <MenuPill
              label={
                currentInstance
                  ? currentInstance.name || currentInstance.id
                  : thread.instance
                    ? idLabel(thread.instance)
                    : "Choose harness"
              }
              menuTitle="Harness"
              tone={currentInstance ? "default" : "warn"}
              disabled={composerDisabled}
              items={harnessItems}
              onSelect={(nextInstanceId) => {
                if (nextInstanceId === currentInstance?.id) return onEngage();
                const nextInstance = instances.find((i) => i.id === nextInstanceId);
                const nextModel = nextInstance?.models.find((m) => m.id.trim());
                if (nextInstance && nextModel) {
                  updateThread({
                    type: "set_model",
                    thread: id,
                    instance: nextInstance.id,
                    model: nextModel.id,
                  });
                }
              }}
            />
          ) : null}
          {modelItems.length > 0 && pickerInstance ? (
            <MenuPill
              label={currentModel?.name || thread.model || "Choose model"}
              icon="sparkles"
              menuTitle={
                currentInstance ? "Model" : `Model · ${pickerInstance.name || pickerInstance.id}`
              }
              tone={currentInstance ? "default" : "warn"}
              disabled={composerDisabled}
              items={modelItems}
              onSelect={(modelId) => {
                if (currentInstance && modelId === thread.model) return onEngage();
                updateThread({
                  type: "set_model",
                  thread: id,
                  instance: pickerInstance.id,
                  model: modelId,
                });
              }}
            />
          ) : thread.model ? (
            <MenuPill
              label={thread.model}
              icon="sparkles"
              menuTitle="Model"
              disabled
              items={[{ id: thread.model, title: thread.model, selected: true }]}
              onSelect={() => {}}
            />
          ) : null}
          {currentModel && currentModel.efforts.length > 0 ? (
            <MenuPill
              label={activeEffortLabel}
              menuTitle="Effort"
              disabled={composerDisabled}
              items={effortItems}
              onSelect={(selected) => {
                onEngage();
                const nextEffort = decodeOptionId(selected);
                if (nextEffort === (thread.effort ?? null)) return;
                updateThread({
                  type: "set_effort",
                  thread: id,
                  effort: nextEffort,
                });
              }}
            />
          ) : null}
          {modeItems.length > 0 ? (
            <MenuPill
              label={activeModeLabel}
              menuTitle="Mode"
              tone={thread.mode ? "accent" : "warn"}
              disabled={composerDisabled}
              items={modeItems}
              onSelect={(modeId) => {
                onEngage();
                if (modeId === thread.mode) return;
                updateThread({ type: "set_mode", thread: id, mode: modeId });
              }}
            />
          ) : null}
          {(choicesFailed || missingHarness) && live ? (
            <Button title="Retry models" variant="ghost" size="compact" onPress={retryChoices} />
          ) : null}
        </>
      }
    />
  );
}
