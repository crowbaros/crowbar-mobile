import { useEffect, useLayoutEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import {
  Button,
  ComposerBar,
  Copy,
  KeyboardPage,
  MenuPill,
  Notice,
  styles,
  type MenuItem,
} from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { ConnectionTitle, StorageNotice, useAction, useMachine } from "../layout/session";
import { openSettings, replaceWithThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { useChoices } from "./choices";
import { decodeOptionId, encodeOptionId, namedOption, NULL_MENU_ID } from "./content";
import { firstMessageChoices } from "./firstMessage";

export function New({ navigation }: Screen<"New">) {
  const { snapshot, machine, drafts, live, operate } = useMachine();
  const [project, setProject] = useState<string | null>(null);
  const [harness, setHarness] = useState<string | null>(null);
  const [modelId, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const {
    instances,
    loading: choicesLoading,
    failed: choicesFailed,
    retry,
  } = useChoices(project, null);
  const instance = instances.find((i) => i.id === harness) ?? instances[0];
  const { models, modes, model, activeMode, hint } = firstMessageChoices(instance, modelId, mode);
  const level = model?.efforts.find((e) => e.id === effort)?.id ?? null;
  const header = useHeaderHeight();
  const { run, busy, error } = useAction();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- announce first-message access hint to VoiceOver
  useEffect(() => {
    if (live && operate && hint) announcePoliteHint(hint);
  }, [hint, live, operate]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync Cancel header action and lock modal swipe-dismiss while sending
  useLayoutEffect(() => {
    navigation.setOptions({
      gestureEnabled: !busy,
      headerTitle: () => (
        <ConnectionTitle title="New thread" onSettings={() => openSettings(navigation)} />
      ),
      headerLeft: () => (
        <Button
          title="Cancel"
          variant="ghost"
          size="compact"
          disabled={busy}
          onPress={() => navigation.goBack()}
        />
      ),
    });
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

  const projectItems: MenuItem[] = [
    { id: NULL_MENU_ID, title: "No project", selected: project === null },
    ...snapshot.projects.map((p) => ({
      id: encodeOptionId(p.id),
      title: p.name || p.id,
      selected: p.id === project,
    })),
  ];
  const selectedProject = snapshot.projects.find((p) => p.id === project);
  const activeProjectLabel = selectedProject
    ? selectedProject.name || selectedProject.id
    : "No project";

  const harnessItems: MenuItem[] = instances.map((i) => ({
    ...namedOption(i),
    selected: i.id === instance?.id,
  }));

  const modelItems: MenuItem[] = models.map((m) => ({
    ...namedOption(m),
    selected: m.id === model?.id,
  }));

  const effortItems: MenuItem[] = model
    ? [
        { id: NULL_MENU_ID, title: "Default", selected: level === null },
        ...model.efforts.map((e) => ({
          id: encodeOptionId(e.id),
          title: e.label,
          selected: e.id === level,
        })),
      ]
    : [];
  const activeEffortLabel = model?.efforts.find((e) => e.id === level)?.label ?? "Default";

  const modeItems: MenuItem[] = modes.map((m) => ({
    id: m.id,
    title: m.label,
    selected: m.id === activeMode,
  }));
  const activeModeLabel = modes.find((m) => m.id === activeMode)?.label;

  return (
    <KeyboardPage headerOffset={header}>
      <StorageNotice />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          gap: 12,
          paddingVertical: 16,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.group}>
          <Copy kind="title" accessibilityRole="header">
            Start a thread
          </Copy>
          <Copy kind="note">
            Choose a project, model, and access level below, then send your first message.
          </Copy>
          {choicesLoading && <Copy kind="note">Loading Models…</Copy>}
          {choicesFailed && (
            <Notice
              tone="warn"
              text="No Models available. Check Lever Settings on your machine."
              action={
                <Button title="Try again" variant="secondary" size="compact" onPress={retry} />
              }
            />
          )}
          {live && operate && hint ? (
            <View accessibilityLiveRegion="polite">
              <Notice tone="info" text={hint} />
            </View>
          ) : null}
        </View>
      </ScrollView>
      <ComposerBar
        value={text}
        onChangeText={(value) => machine.draft("new", value)}
        inputLabel="Message"
        placeholder="Ask Lever…"
        editable={!busy}
        error={error || undefined}
        actionLabel={busy ? "Sending…" : "Send"}
        actionDisabled={!canSend}
        actionLoading={busy}
        onAction={send}
        toolbar={
          <>
            {instances.length > 1 && instance ? (
              <MenuPill
                label={instance.name || instance.id}
                menuTitle="Harness"
                disabled={busy || !live}
                items={harnessItems}
                onSelect={(selected) => {
                  if (selected === instance.id) return;
                  setHarness(selected);
                  setModel(null);
                  setEffort(null);
                  setMode(null);
                }}
              />
            ) : null}
            {models.length > 0 ? (
              <MenuPill
                label={model?.name || model?.id || "Choose model"}
                icon="sparkles"
                menuTitle="Model"
                tone={model ? "default" : "warn"}
                disabled={busy || !live}
                items={modelItems}
                onSelect={(selected) => {
                  if (selected === model?.id) return;
                  setModel(selected);
                  setEffort(null);
                }}
              />
            ) : null}
            {modes.length > 0 ? (
              <MenuPill
                label={activeModeLabel ?? "Choose access"}
                menuTitle="Mode"
                tone={activeMode ? "accent" : "warn"}
                disabled={busy || !live}
                items={modeItems}
                onSelect={setMode}
              />
            ) : null}
            <MenuPill
              label={activeProjectLabel}
              icon="folder"
              menuTitle="Project"
              disabled={busy}
              items={projectItems}
              onSelect={(selected) => {
                const nextProject = decodeOptionId(selected);
                if (nextProject === project) return;
                setProject(nextProject);
                setHarness(null);
                setModel(null);
                setEffort(null);
                setMode(null);
              }}
            />
            {model && model.efforts.length > 0 ? (
              <MenuPill
                label={activeEffortLabel}
                menuTitle="Effort"
                disabled={busy || !live}
                items={effortItems}
                onSelect={(selected) => setEffort(decodeOptionId(selected))}
              />
            ) : null}
          </>
        }
      />
    </KeyboardPage>
  );
}
