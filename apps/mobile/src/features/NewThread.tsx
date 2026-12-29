import { useEffect, useLayoutEffect } from "react";
import { ScrollView, View } from "react-native";
import { readSelection } from "@crowbar/client-runtime";
import {
  Button,
  ComposerBar,
  ComposerDock,
  Copy,
  KeyboardPage,
  MenuPill,
  Notice,
  styles,
  UnderDock,
  type MenuItem,
} from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { ConnectionTitle, StorageNotice, useAccess, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { headerActions, sidebarToggle } from "../router/headerItems";
import { openModelSheet, openSettings, replaceNewWithThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { useChoices } from "./choices";
import { decodeOptionId, encodeOptionId, NULL_MENU_ID } from "./content";
import { newThreadChoices } from "./firstMessage";
import { chipState } from "./modelChoice";

export function New({ navigation }: Screen<"New">) {
  const { machine, live, operate } = useAccess();
  const projects = useMachineValue((state) => state.snapshot.projects);
  const drafts = useMachineValue((state) => state.drafts);
  const newThread = useMachineValue((state) => state.newThread);
  const { metrics, sidebarOpen, toggleSidebar, closeInspectorAndRun } = useWorkspaceLayout();
  const selection = readSelection(drafts);
  const savedProject = projects.some((p) => p.id === selection.project) ? selection.project : null;
  const {
    instances,
    names,
    loading: choicesLoading,
    failed: choicesFailed,
    retry,
  } = useChoices(savedProject, null);
  const { project, projectGone, instance, model, activeMode, level, hint } = newThreadChoices(
    projects,
    instances,
    selection,
  );
  // What another project offered keeps the chip in place until this one's choices arrive.
  const likely = newThreadChoices(projects, names, selection);
  const busy = newThread === "sending";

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
  const ready = live && operate && !busy && !projectGone && !!instance && !!model && !!activeMode;

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    if (!ready || !machine.getState().drafts.get("new")?.trim()) return;
    void machine
      .sendNewThread({
        type: "new",
        project: project?.id ?? null,
        instance: instance.id,
        model: model.id,
        effort: level,
        mode: activeMode,
      })
      .then((thread) => {
        if (thread) replaceNewWithThread(navigation, thread);
      });
  }

  const projectItems: MenuItem[] = [
    { id: NULL_MENU_ID, title: "No project", selected: selection.project === null },
    ...projects.map((p) => ({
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

  return (
    <KeyboardPage>
      <StorageNotice />
      <UnderDock rest="center">
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingVertical: 16 }}
          keyboardDismissMode="interactive"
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
      </UnderDock>
      <ComposerDock>
        <View style={{ flexDirection: "row" }}>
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
        </View>
        <ComposerBar
          value={text}
          onChangeText={(value) => machine.draft("new", value)}
          inputLabel="Message"
          placeholder="Ask Lever…"
          editable={!busy}
          error={
            newThread === "unconfirmed"
              ? "Could not confirm the new thread. Check the thread list before trying again."
              : undefined
          }
          chip={{
            ...chipState(
              names,
              {
                instance: likely.instance?.id ?? selection.harness,
                model: likely.model?.id ?? selection.model,
                effort: likely.level,
                mode: likely.activeMode ?? null,
              },
              instance && !activeMode ? "Choose access" : undefined,
            ),
            disabled: busy || !live,
            onPress: () => closeInspectorAndRun(() => openModelSheet(navigation, null)),
          }}
          action={{
            id: "send",
            icon: "arrow.up",
            label: busy ? "Sending…" : "Send",
            tone: "accent",
            disabled: !ready || !text.trim(),
            loading: busy,
          }}
          onAction={send}
          onSubmit={send}
        />
      </ComposerDock>
    </KeyboardPage>
  );
}
