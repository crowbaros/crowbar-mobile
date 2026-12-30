import { useLayoutEffect } from "react";
import { ScrollView, View } from "react-native";
import { hasContent, readSelection } from "@crowbar/client-runtime";
import {
  Button,
  ComposerBar,
  ComposerDock,
  Copy,
  DockAside,
  KeyboardPage,
  MenuPill,
  Notice,
  styles,
  UnderDock,
  type MenuItem,
} from "../components/ui";
import { useAnnounced } from "../layout/platform";
import { ConnectionTitle, StorageNotice, useAccess, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { headerActions, sidebarToggle } from "../router/headerItems";
import { openModelSheet, openSettings, replaceNewWithThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { useAttachments } from "./attachments";
import { useChoices } from "./choices";
import { CANCEL, cancelAction } from "./composerAction";
import { decodeOptionId, encodeOptionId, NULL_MENU_ID } from "./content";
import { newThreadChoices, newThreadTarget } from "./firstMessage";
import { chipState } from "./modelChoice";
import { useCommandMenu } from "./useCommandMenu";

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
    asking,
    retry,
    now: choicesNow,
  } = useChoices(savedProject, null);
  const { project, projectGone, harnessGone, instance, model, activeMode, level, hint } =
    newThreadChoices(projects, instances, selection);
  // What was offered before keeps the chip in place while the choices arrive, and only then.
  const likely = newThreadChoices(projects, choicesLoading ? names : instances, selection);
  const files = useAttachments("new");
  // From the tap on, what the message is addressed with stays as it is.
  const sending = newThread === "sending";
  // Files can take minutes to go up, and the person can leave or go on writing meanwhile.
  const busy = files.sending;

  const doubt = files.unconfirmed
    ? "Could not confirm the new thread. Check the thread list before trying again."
    : undefined;
  useAnnounced(doubt);
  useAnnounced(files.problem);
  useAnnounced(live && operate ? hint : undefined);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- sync sidebar and close header actions and lock swipe-back while the message itself goes out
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
  const commands = useCommandMenu({
    thread: null,
    instance: instance?.id ?? null,
    draft: text,
    staged: files.staged,
  });
  const ready =
    live &&
    operate &&
    !sending &&
    commands.held === undefined &&
    newThreadTarget({ project, projectGone, instance, model, activeMode, level }) !== null;

  /** What a message would be sent with now, unless that is no longer what is on screen. */
  function target() {
    const { drafts: saved, snapshot, newThread: state } = machine.getState();
    const now = newThreadChoices(snapshot.projects, choicesNow(), readSelection(saved));
    const chosen = newThreadTarget(now);
    const shown = newThreadTarget({ project, projectGone, instance, model, activeMode, level });
    const same = JSON.stringify(chosen) === JSON.stringify(shown);
    return state !== "sending" && same ? chosen : null;
  }

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    const { drafts: written } = machine.getState();
    if (!hasContent(written, "new") || commands.holds(written.get("new") ?? "")) return;
    const chosen = target();
    if (!chosen) return;
    void machine.sendNewThread(chosen).then((thread) => {
      // Only if this screen is still open, so nobody is taken away from where they have gone.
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
                <Notice
                  tone="info"
                  text={hint}
                  action={
                    harnessGone ? (
                      <Button
                        title="Look again"
                        variant="secondary"
                        size="compact"
                        loading={asking}
                        onPress={retry}
                      />
                    ) : undefined
                  }
                />
              </View>
            ) : null}
          </View>
        </ScrollView>
      </UnderDock>
      <ComposerDock>
        <DockAside>
          <View style={{ flexDirection: "row" }}>
            <MenuPill
              label={activeProjectLabel}
              icon="folder"
              menuTitle="Project"
              tone={projectGone ? "warn" : "default"}
              disabled={sending}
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
        </DockAside>
        <ComposerBar
          completion={commands.completion}
          value={text}
          onChangeText={(value) => machine.draft("new", value)}
          inputLabel={"Message" + files.spoken}
          statusHint={files.hint ?? (live ? (commands.held ?? commands.note) : undefined)}
          {...files.bar}
          placeholder="Ask Lever…"
          editable={!busy}
          error={[doubt, files.problem].filter(Boolean).join("\n")}
          chip={{
            ...chipState(
              names,
              {
                instance: likely.instance?.id ?? selection.harness,
                model: likely.model?.id ?? selection.model,
                effort: likely.level,
                mode: likely.activeMode ?? (likely.instance ? null : selection.mode),
              },
              instance && !activeMode ? "Choose access" : undefined,
            ),
            disabled: sending || !live,
            onPress: () => closeInspectorAndRun(() => openModelSheet(navigation, null)),
          }}
          action={
            files.cancels
              ? cancelAction(files.cancels)
              : {
                  id: "send",
                  icon: "arrow.up",
                  label: busy ? "Sending…" : "Send",
                  tone: "accent",
                  disabled: !ready || files.blocked || (!text.trim() && !files.attached),
                  loading: busy,
                }
          }
          onAction={(id) => (id === CANCEL ? files.cancel() : send())}
          onSubmit={send}
        />
      </ComposerDock>
    </KeyboardPage>
  );
}
