import { useLayoutEffect } from "react";
import { ScrollView, View } from "react-native";
import * as Crypto from "expo-crypto";
import {
  copyRefuses,
  hasContent,
  readPlace,
  readSelection,
  type StartState,
} from "@crowbar/client-runtime";
import {
  Button,
  ComposerBar,
  ComposerDock,
  Copy,
  DockAside,
  KeyboardPage,
  MenuPill,
  Notice,
  PromptDock,
  styles,
  UnderDock,
  type MenuItem,
} from "../components/ui";
import { spacing } from "../design/tokens";
import { useAnnounced } from "../layout/platform";
import { ConnectionTitle, StorageNotice, useAccess, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { headerActions, sidebarToggle } from "../router/headerItems";
import {
  openModelSheet,
  openPlaceSheet,
  openSettings,
  replaceNewWithThread,
} from "../router/navigation";
import type { Screen } from "../router/routes";
import { useAttachments } from "./attachments";
import { useChoices } from "./choices";
import { CANCEL, cancelAction } from "./composerAction";
import { decodeOptionId, encodeOptionId, NULL_MENU_ID } from "./content";
import { newThreadChoices, newThreadTarget, openProjects, turnedOn } from "./firstMessage";
import { chipState } from "./modelChoice";
import { placeInEffect } from "./newPlace";
import { PlacePill } from "./PlacePill";
import { useProjectStart } from "./places";
import { startInProject } from "./startInProject";
import { useCommandMenu } from "./useCommandMenu";

const remoteDefault = (known: StartState | undefined) =>
  known?.start?.branches?.remote_default ?? undefined;
const newKey = () => Crypto.randomUUID().replaceAll("-", "");

export function New({ navigation }: Screen<"New">) {
  const { machine, live, operate } = useAccess();
  const projects = openProjects(useMachineValue((state) => state.snapshot.projects));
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
  const { hint, harnessGone, ...chosenNow } = newThreadChoices(projects, instances, selection);
  const { project, projectGone, instance, activeMode } = chosenNow;
  // What was offered before keeps the chip in place while the choices arrive, and only then.
  const likely = newThreadChoices(projects, choicesLoading ? names : instances, selection);
  const files = useAttachments("new", { thread: null, instance: instance?.id ?? null });
  const staged = useMachineValue(() => machine.outbox.staged("new"));
  // From the tap on, what the message is addressed with stays as it is.
  const sending = newThread === "sending";
  // Files can take minutes to go up, and the person can leave or go on writing meanwhile.
  const busy = files.sending;

  const places = useMachineValue((state) => state.registration.features.includes("projects"));
  const placed = places ? (project?.id ?? null) : null;
  const start = useProjectStart(placed);
  const going = newThreadTarget(chosenNow);
  const keeps = useMachineValue(
    () => placed !== null && machine.outbox.keepsCopy(going, placed, remoteDefault(start.known)),
  );
  const place =
    placed === null
      ? undefined
      : placeInEffect(placed, readPlace(drafts), start.known, keeps, start.copies);
  const text = drafts.get("new") ?? "";
  const quotes = staged.flatMap((item) => (item.kind === "quote" ? [item] : []));
  const refused =
    place?.choice && place.choice.type !== "folder"
      ? copyRefuses(text, quotes, staged.length - quotes.length)
      : undefined;

  const startsOnce = useMachineValue(
    () =>
      going !== null && Boolean(place?.choice && machine.outbox.startsOnce(going, place.choice)),
  );
  const doubt = files.unconfirmed
    ? startsOnce
      ? "Could not confirm the new thread. Send again to check. Lever starts it only once."
      : "Could not confirm the new thread. Check the thread list before trying again."
    : undefined;
  useAnnounced(refused);
  useAnnounced(live && operate ? place?.note?.text : undefined);
  useAnnounced(doubt);
  // What a refusal of other settings advised is not what sending this again would do.
  const next = place?.gone || startsOnce ? undefined : files.next;
  const problem = [files.problem, next].filter(Boolean).join(" ");
  useAnnounced(problem || undefined);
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

  const commands = useCommandMenu({
    thread: null,
    instance: instance?.id ?? null,
    draft: text,
    staged: files.staged,
  });
  const ready =
    live && operate && !sending && !place?.gone && !refused && newThreadTarget(chosenNow) !== null;

  /** What a message would be sent with now, unless that is no longer what is on screen. */
  function target() {
    const { drafts: saved, snapshot, newThread: state } = machine.getState();
    const now = newThreadChoices(snapshot.projects, choicesNow(), readSelection(saved));
    const chosen = newThreadTarget(now);
    const shown = newThreadTarget(chosenNow);
    const known = start.now();
    const kept = placed && machine.outbox.keepsCopy(chosen, placed, remoteDefault(known));
    const where =
      placed && placeInEffect(placed, readPlace(saved), known, Boolean(kept), start.copies);
    const same =
      JSON.stringify([chosen, where && [where.choice, where.label]]) ===
      JSON.stringify([shown, placed && [place?.choice, place?.label]]);
    return state !== "sending" && same && !(where && where.gone) ? chosen : null;
  }

  function send() {
    // An edit reaches the store at once, but this screen only with its next render.
    if (!hasContent(machine.getState().drafts, "new")) return;
    const chosen = target();
    // A prepared copy gets too old without any event. Asking again also draws what is true now.
    if (!chosen) return start.look();
    const from = remoteDefault(start.now());
    const work = place?.choice ? { choice: place.choice, newKey, from } : undefined;
    void machine.sendNewThread(chosen, work).then((thread) => {
      // What Lever refused can be news about the folder or its branches.
      if (!thread) start.look();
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

  // The pills give way where a keyboard leaves little room, and then only this says it.
  const spokenPlace =
    place?.choice && place.choice.type !== "folder"
      ? // A saved copy goes by the name of its branch, which is as it is.
        `, ${place.choice.type === "copy" ? place.label : place.label.charAt(0).toLowerCase() + place.label.slice(1)}`
      : "";
  const pills = (
    <DockAside>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <View style={{ flexShrink: 1 }}>
          <MenuPill
            label={activeProjectLabel}
            icon="folder"
            menuTitle="Project"
            tone={projectGone ? "warn" : "default"}
            disabled={sending}
            items={projectItems}
            onSelect={(selected) => startInProject(machine, decodeOptionId(selected))}
          />
        </View>
        {place && placed !== null ? (
          <View style={{ flexShrink: 1 }}>
            <PlacePill
              place={place}
              known={start.known}
              disabled={sending || !operate}
              onChoose={(choice) => machine.chooseNewPlace(placed, choice)}
              onAll={() => closeInspectorAndRun(() => openPlaceSheet(navigation), { beside: true })}
            />
          </View>
        ) : null}
      </View>
    </DockAside>
  );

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
            {live && operate && place?.note && !sending ? (
              <View accessibilityLiveRegion="polite">
                <Notice
                  tone={place.note.tone}
                  text={place.note.text}
                  action={
                    place.note.action === "again" ? (
                      <Button
                        title="Check again"
                        variant="secondary"
                        size="compact"
                        loading={start.known?.status === "loading"}
                        onPress={start.look}
                      />
                    ) : place.note.action === "copy" ? (
                      <Button
                        title="Use a copy"
                        variant="secondary"
                        size="compact"
                        onPress={() => {
                          if (placed !== null)
                            machine.chooseNewPlace(placed, {
                              type: "new_copy",
                              start: { type: "current" },
                            });
                        }}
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
        <PromptDock status={pills}>
          <ComposerBar
            completion={commands.completion}
            value={text}
            onChangeText={(value) => machine.draft("new", value)}
            inputLabel={"Message" + spokenPlace + files.spoken}
            statusHint={
              files.copying
                ? `Copying ${activeProjectLabel}…`
                : (files.hint ?? refused ?? (live ? commands.note : undefined))
            }
            {...files.bar}
            placeholder="Ask Lever…"
            editable={!busy}
            error={[doubt, problem].filter(Boolean).join("\n")}
            chip={{
              ...chipState(
                names,
                {
                  instance: likely.instance?.id ?? selection.harness,
                  model: likely.model?.id ?? selection.model,
                  effort: likely.level,
                  mode: likely.activeMode ?? (likely.instance ? null : selection.mode),
                  switches: turnedOn(likely.switches),
                },
                instance && !activeMode ? "Choose access" : undefined,
              ),
              disabled: sending || !live,
              onPress: () =>
                closeInspectorAndRun(() => openModelSheet(navigation, null), { beside: true }),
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
        </PromptDock>
      </ComposerDock>
    </KeyboardPage>
  );
}
