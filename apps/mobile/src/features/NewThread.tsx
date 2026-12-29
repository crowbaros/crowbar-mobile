import { useEffect, useLayoutEffect } from "react";
import { ScrollView, View } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { readSelection } from "@crowbar/client-runtime";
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
import { useWorkspaceLayout } from "../layout/workspace";
import { headerActions, sidebarToggle } from "../router/headerItems";
import { openSettings, replaceNewWithThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { useChoices } from "./choices";
import { decodeOptionId, encodeOptionId, namedOption, NULL_MENU_ID } from "./content";
import { newThreadChoices } from "./firstMessage";

export function New({ navigation, route }: Screen<"New">) {
  const { snapshot, machine, drafts, live, operate } = useMachine();
  const { metrics, sidebarOpen, toggleSidebar, closeInspectorAndRun } = useWorkspaceLayout();
  const selection = readSelection(drafts);
  const savedProject = snapshot.projects.some((p) => p.id === selection.project)
    ? selection.project
    : null;
  const {
    instances,
    loading: choicesLoading,
    failed: choicesFailed,
    retry,
  } = useChoices(savedProject, null);
  const {
    project,
    projectGone,
    instance,
    harnessGone,
    models,
    modes,
    model,
    activeMode,
    level,
    hint,
  } = newThreadChoices(snapshot.projects, instances, selection);
  const header = useHeaderHeight();
  const { run, busy, error } = useAction();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- announce first-message access hint to VoiceOver
  useEffect(() => {
    if (live && operate && hint) announcePoliteHint(hint);
  }, [hint, live, operate]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync sidebar and close header actions and lock swipe-back while sending
  useLayoutEffect(() => {
    navigation.setOptions({
      animation: metrics.showSidebar ? "none" : "default",
      gestureEnabled: !busy && !metrics.showSidebar,
      headerBackVisible: !busy && !metrics.showSidebar,
      headerTitle: sidebarOpen
        ? undefined
        : () => (
            <ConnectionTitle
              title="New thread"
              onSettings={() => closeInspectorAndRun(() => openSettings(navigation))}
            />
          ),
      ...sidebarToggle(metrics.canToggleSidebar ? toggleSidebar : undefined),
      ...headerActions(
        metrics.showSidebar
          ? [
              {
                id: "close",
                label: "Close new thread",
                icon: "xmark",
                disabled: busy,
                onPress: () => navigation.goBack(),
              },
            ]
          : [],
        { collapsed: false, menuLabel: "New thread actions" },
      ),
    });
  }, [
    navigation,
    busy,
    metrics.showSidebar,
    metrics.canToggleSidebar,
    sidebarOpen,
    toggleSidebar,
    closeInspectorAndRun,
  ]);

  const text = drafts.get("new") ?? "";
  const canSend =
    live &&
    operate &&
    !busy &&
    !projectGone &&
    !!text.trim() &&
    !!instance &&
    !!model &&
    !!activeMode;

  function send() {
    if (!canSend) return;
    void run(async () => {
      const reply = await machine.request({
        type: "send",
        target: {
          type: "new",
          project: project?.id ?? null,
          instance: instance.id,
          model: model.id,
          effort: level,
          mode: activeMode,
        },
        text,
      });
      if (reply.type !== "sent" && reply.type !== "queued") throw new Error();
      machine.settleNewThread(text, selection);
      replaceNewWithThread(navigation, route.key, reply.thread);
    }, "Could not confirm the new thread. Check the thread list before trying again.");
  }

  const projectItems: MenuItem[] = [
    { id: NULL_MENU_ID, title: "No project", selected: selection.project === null },
    ...snapshot.projects.map((p) => ({
      id: encodeOptionId(p.id),
      title: p.name || p.id,
      selected: p.id === project?.id,
    })),
  ];
  const activeProjectLabel = projectGone
    ? "Choose project"
    : project
      ? project.name || project.id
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
            {instances.length > 1 || harnessGone ? (
              <MenuPill
                label={instance ? instance.name || instance.id : "Choose harness"}
                menuTitle="Harness"
                tone={instance ? "default" : "warn"}
                disabled={busy || !live}
                items={harnessItems}
                onSelect={(selected) => {
                  if (selected === instance?.id) return;
                  machine.chooseNewThread({
                    harness: selected,
                    model: null,
                    effort: null,
                    mode: null,
                  });
                }}
              />
            ) : null}
            {instance && models.length > 0 ? (
              <MenuPill
                label={model?.name || model?.id || "Choose model"}
                icon="sparkles"
                menuTitle="Model"
                tone={model ? "default" : "warn"}
                disabled={busy || !live}
                items={modelItems}
                onSelect={(selected) => {
                  if (selected === model?.id) return;
                  machine.chooseNewThread({
                    harness: instance.id,
                    model: selected,
                    effort: null,
                  });
                }}
              />
            ) : null}
            {instance && modes.length > 0 ? (
              <MenuPill
                label={activeModeLabel ?? "Choose access"}
                menuTitle="Mode"
                tone={activeMode ? "accent" : "warn"}
                disabled={busy || !live}
                items={modeItems}
                onSelect={(selected) =>
                  machine.chooseNewThread({ harness: instance.id, mode: selected })
                }
              />
            ) : null}
            <MenuPill
              label={activeProjectLabel}
              icon="folder"
              menuTitle="Project"
              tone={projectGone ? "warn" : "default"}
              disabled={busy}
              items={projectItems}
              onSelect={(selected) => {
                const nextProject = decodeOptionId(selected);
                if (nextProject === selection.project) return;
                machine.chooseNewThread({
                  project: nextProject,
                  harness: null,
                  model: null,
                  effort: null,
                  mode: null,
                });
              }}
            />
            {instance && model && model.efforts.length > 0 ? (
              <MenuPill
                label={activeEffortLabel}
                menuTitle="Effort"
                disabled={busy || !live}
                items={effortItems}
                onSelect={(selected) =>
                  machine.chooseNewThread({
                    harness: instance.id,
                    model: model.id,
                    effort: decodeOptionId(selected),
                  })
                }
              />
            ) : null}
          </>
        }
      />
    </KeyboardPage>
  );
}
