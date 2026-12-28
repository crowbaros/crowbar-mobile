import { useEffect, useState } from "react";
import { View } from "react-native";
import type { Instance, Request } from "@crowbar/contracts";
import { Action, Copy, Field, Notice, Page, styles } from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { Status, useAction, useMachine } from "../layout/session";
import { replaceWithThread } from "../router/navigation";
import { firstMessageChoices } from "./firstMessage";
import type { Screen } from "../router/routes";

type ChoiceResult = {
  key: string;
  instances: Instance[];
  failed: boolean;
};

function useChoices(project: string | null, thread: string | null) {
  const { machine, live, operate, liveGeneration, cursor, registration } = useMachine();
  const [attempt, retry] = useState(0);
  const requestKey = `${registration.id}:${liveGeneration ?? 0}:${cursor?.epoch ?? ""}:${project ?? ""}:${thread ?? ""}:${attempt}`;
  const [result, setResult] = useState<ChoiceResult | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch available Lever harnesses and models from host
  useEffect(() => {
    if (!live || !operate) return;
    let current = true;
    void machine
      .request({ type: "choices", project, thread })
      .then((reply) => {
        if (!current) return;
        if (reply.type !== "choices" || !reply.instances.length) {
          throw new Error();
        }
        setResult({ key: requestKey, instances: reply.instances, failed: false });
      })
      .catch(() => {
        if (current) {
          setResult({ key: requestKey, instances: [], failed: true });
        }
      });
    return () => {
      current = false;
      setResult(null);
    };
  }, [machine, live, operate, project, thread, requestKey]);

  const currentResult = result?.key === requestKey ? result : null;
  const instances = live && operate && currentResult ? currentResult.instances : [];
  const notice =
    !live || !operate
      ? ""
      : currentResult === null
        ? "Loading Models…"
        : currentResult.failed
          ? "No Models available. Check Lever Settings on your machine."
          : "";

  const feedback = notice ? (
    <View>
      <Copy kind="note">{notice}</Copy>
      {notice !== "Loading Models…" && (
        <Action title="Try again" onPress={() => retry(attempt + 1)} />
      )}
    </View>
  ) : null;
  return { instances, feedback };
}

type Option = { id: string | null; label: string };
function Picker({
  label,
  values,
  value,
  onChange,
  disabled,
}: {
  label: string;
  values: Option[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const [open, toggle] = useState(false);
  const current = values.find((v) => v.id === value);
  if (!values.length) return null;
  return (
    <View style={styles.group}>
      <Action
        title={label + " · " + (current?.label ?? value ?? "Choose")}
        disabled={disabled}
        expanded={open}
        onPress={() => toggle(!open)}
      />
      {open &&
        values.map((v) => (
          <Action
            key={JSON.stringify(v.id)}
            title={v.label}
            selected={v.id === value}
            disabled={disabled}
            onPress={() => {
              onChange(v.id);
              toggle(false);
            }}
          />
        ))}
    </View>
  );
}

const named = ({ id, name }: { id: string; name: string }) => ({
  id,
  label: name || id,
});
const defaultEffort = { id: null, label: "Default" };

export function New({ navigation }: Screen<"New">) {
  const { snapshot, machine, drafts, live, operate } = useMachine();
  const [project, setProject] = useState<string | null>(null);
  const [harness, setHarness] = useState<string | null>(null);
  const [modelId, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const { instances, feedback } = useChoices(project, null);
  const instance = instances.find((i) => i.id === harness) ?? instances[0];
  const { models, modes, model, activeMode, hint } = firstMessageChoices(instance, modelId, mode);
  const level = model?.efforts.find((e) => e.id === effort)?.id ?? null;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- announce first-message access hint to VoiceOver
  useEffect(() => {
    if (live && operate && hint) announcePoliteHint(hint);
  }, [hint, live, operate]);

  const { run, busy, error } = useAction();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- lock modal swipe-dismiss gesture while a send request is in flight
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [navigation, busy]);

  const text = drafts.get("new") ?? "";
  const canSend =
    live && operate && !busy && !!text.trim() && !!instance && !!model && !!activeMode;
  function send() {
    if (!canSend) return;
    void run(async () => {
      const reply = await machine.request({
        type: "send",
        target: {
          type: "new",
          project,
          instance: instance.id,
          model: model.id,
          effort: level,
          mode: activeMode,
        },
        text,
      });
      if (reply.type !== "sent" && reply.type !== "queued") throw new Error();
      if (machine.getState().drafts.get("new") === text) {
        machine.draft("new", "");
      }
      replaceWithThread(navigation, reply.thread);
    }, "Could not confirm the new thread. Check the thread list before trying again.");
  }
  return (
    <Page>
      <Status />
      <Field
        label="Message"
        value={text}
        multiline
        editable={!busy}
        onChangeText={(value) => machine.draft("new", value)}
      />
      <View style={styles.group}>
        <Picker
          label="Project"
          disabled={busy}
          value={project}
          values={[{ id: null, label: "No project" }, ...snapshot.projects.map(named)]}
          onChange={(value) => {
            setProject(value);
            setHarness(null);
            setModel(null);
            setEffort(null);
            setMode(null);
          }}
        />
        {feedback}
        {instance && (
          <>
            <Picker
              label="Harness"
              disabled={busy || !live}
              value={instance.id}
              values={instances.map(named)}
              onChange={(id) => {
                setHarness(id);
                setModel(null);
                setEffort(null);
                setMode(null);
              }}
            />
            <Picker
              label="Model"
              disabled={busy || !live}
              value={model?.id ?? null}
              values={models.map(named)}
              onChange={(id) => {
                setModel(id);
                setEffort(null);
              }}
            />
            {model && (
              <Picker
                label="Effort"
                disabled={busy || !live}
                value={level}
                values={[defaultEffort, ...model.efforts]}
                onChange={setEffort}
              />
            )}
            <Picker
              label="Mode"
              disabled={busy || !live}
              value={activeMode ?? null}
              values={modes}
              onChange={setMode}
            />
            {live && operate && hint && (
              <Copy kind="note" accessibilityLiveRegion="polite">
                {hint}
              </Copy>
            )}
          </>
        )}
      </View>
      <Notice text={error} />
      <Action title={busy ? "Sending…" : "Send"} primary disabled={!canSend} onPress={send} />
      <Action title="Close" disabled={busy} onPress={() => navigation.goBack()} />
    </Page>
  );
}

export function Options({ navigation, route }: Screen<"Options">) {
  const { id } = route.params;
  const { machine, snapshot, live, operate } = useMachine();
  const thread = snapshot.threads.find((t) => t.id === id);
  const { instances, feedback } = useChoices(thread?.project ?? null, id);
  const [harness, setHarness] = useState<string | null>(null);
  const [title, setTitle] = useState<string>();
  const { busy, error, run } = useAction();
  const disabled = !live || !operate || busy;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- lock modal swipe-dismiss gesture while a thread update is in flight
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !busy });
  }, [navigation, busy]);

  if (!thread)
    return (
      <Page>
        <Copy>This thread is no longer available.</Copy>
        <Action title="Back to threads" onPress={() => navigation.popToTop()} />
      </Page>
    );
  const current = instances.find((i) => i.id === thread.instance);
  const instance = instances.find((i) => i.id === harness) ?? current ?? instances[0];
  const model = current?.models.find((m) => m.id === thread.model);
  function update(request: Request, leave = false) {
    void run(async () => {
      await machine.request(request);
      if (leave) navigation.popToTop();
      else navigation.goBack();
    });
  }
  return (
    <Page>
      <Status />
      <View style={styles.group}>
        <Field
          label="Thread name"
          value={title ?? thread.title}
          editable={!disabled}
          onChangeText={setTitle}
        />
        <Action
          title="Rename"
          disabled={disabled || !title?.trim() || title === thread.title}
          onPress={() => update({ type: "rename", thread: id, title: title!.trim() })}
        />
      </View>
      <View style={styles.group}>
        {feedback}
        {instance && (
          <>
            <Picker
              label="Harness"
              value={instance.id}
              values={instances.map(named)}
              disabled={disabled}
              onChange={setHarness}
            />
            <Picker
              label="Model"
              value={instance === current ? thread.model : null}
              values={instance.models.map(named)}
              disabled={disabled}
              onChange={(value) =>
                value &&
                update({
                  type: "set_model",
                  thread: id,
                  instance: instance.id,
                  model: value,
                })
              }
            />
          </>
        )}
        {current && instance === current && (
          <>
            <Picker
              label="Effort"
              value={thread.effort}
              values={[defaultEffort, ...(model?.efforts ?? [])]}
              disabled={disabled}
              onChange={(effort) => update({ type: "set_effort", thread: id, effort })}
            />
            <Picker
              label="Mode"
              value={thread.mode}
              values={current.modes}
              disabled={disabled}
              onChange={(mode) => mode && update({ type: "set_mode", thread: id, mode })}
            />
          </>
        )}
      </View>
      <View style={styles.group}>
        <Action
          title="Mark unread"
          disabled={disabled}
          onPress={() => update({ type: "mark_unread", thread: id }, true)}
        />
        <Action
          title={thread.archived ? "Restore thread" : "Archive thread"}
          disabled={disabled}
          onPress={() => update({ type: "archive", thread: id, archived: !thread.archived }, true)}
        />
      </View>
      <Notice text={error} />
      <Action title="Cancel" disabled={busy} onPress={() => navigation.goBack()} />
    </Page>
  );
}
