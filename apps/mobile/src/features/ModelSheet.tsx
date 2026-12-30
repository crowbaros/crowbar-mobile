import { useState, useSyncExternalStore } from "react";
import { ActivityIndicator, FlatList, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readSelection, UnsupportedVersion } from "@crowbar/client-runtime";
import type { Thread } from "@crowbar/contracts";
import {
  Button,
  Copy,
  GroupedItemFrame,
  HarnessRail,
  ListMenuRow,
  ListRow,
  ListSection,
  ListSwitchRow,
  Notice,
  SearchField,
} from "../components/ui";
import { spacing, useTheme } from "../design/tokens";
import { useAccess, useLatestTurn, useMachineValue } from "../layout/session";
import type { Screen } from "../router/routes";
import { useChoices, useThreadChange } from "./choices";
import { decodeOptionId, encodeOptionId, NULL_MENU_ID } from "./content";
import { openProjects } from "./firstMessage";
import {
  applyChoice,
  changeProblem,
  changeUnderWay,
  choiceSelection,
  isWarnedMode,
  nameChoices,
  newThreadUse,
  offers,
  searchModels,
  shownSwitches,
  threadUse,
  type Choice,
  type InUse,
} from "./modelChoice";

/** A list this short is quicker to read than to search. */
const SEARCHED_LENGTH = 6;

export function ModelSheet({ route }: Screen<"Model">) {
  const { thread: id } = route.params;
  const thread = useMachineValue((state) => state.snapshot.threads.find((t) => t.id === id));
  if (id === null) return <NewThreadChoices />;
  if (!thread || thread.archived) {
    return (
      <View style={{ padding: spacing.lg }}>
        <Notice tone="info" text="This thread is no longer open, so there is nothing to change." />
      </View>
    );
  }
  return <ThreadChoices key={id} thread={thread} />;
}

/** Why this device can change nothing now, or undefined while it can. */
export function useAccessProblem() {
  const { live, operate, transport } = useAccess();
  if (transport === "revoked")
    return "Your machine did not accept this device. Pair again in Settings if access was revoked.";
  if (transport === "unsupported") return UnsupportedVersion.guidance;
  if (!operate) return "This device can read threads but not change them.";
  return live ? undefined : "Reconnect to your machine to change this.";
}

/** An upload can take minutes. A message without one is gone before this could be read. */
function useUploadProblem(draft: string) {
  const { outbox } = useAccess().machine;
  const status = useSyncExternalStore(outbox.subscribe, () => outbox.get(draft)?.status);
  if (status === "copying")
    return "Lever is still making the copy for your message. You can change this once it has gone out, or if you cancel the copy.";
  return status === "uploading"
    ? "Your message’s files are still uploading. You can change this once it has gone out, or if you cancel sending."
    : undefined;
}

function ThreadChoices({ thread }: { readonly thread: Thread }) {
  const { machine } = useAccess();
  const latest = useLatestTurn(thread.id);
  const choices = useChoices(thread.project, thread.id, true);
  const { changes, change } = useThreadChange(thread.id);
  const accessProblem = useAccessProblem();
  const uploadProblem = useUploadProblem("thread:" + thread.id);
  const underWay = change?.status === "changing" ? change : null;
  const changing = underWay?.choice ?? null;
  const running = thread.working || latest?.state === "running";
  const inUse = threadUse(thread);

  return (
    <Choices
      choices={choices}
      inUse={applyChoice(inUse, changing)}
      changing={changing}
      error={change?.status === "failed" ? changeProblem(choices.names, inUse, change.choice) : ""}
      locked={
        underWay?.step === "checking"
          ? changeUnderWay(choices.names, inUse, underWay)
          : (accessProblem ??
            (running ? "Lever can change this once the current turn ends." : uploadProblem))
      }
      disabled={changing !== null || change?.status === "sending"}
      gone={choices.instances.length > 0 && Boolean(thread.instance)}
      moveHint={(name) => `Choose a model to move this thread to ${name}.`}
      onChoose={(choice) => {
        const now = machine.getState().snapshot.threads.find((t) => t.id === thread.id);
        if (now && offers(choices.now(), threadUse(now), choice))
          void changes.choose(thread.id, choice);
      }}
    />
  );
}

function NewThreadChoices() {
  const { machine } = useAccess();
  const drafts = useMachineValue((state) => state.drafts);
  const projects = openProjects(useMachineValue((state) => state.snapshot.projects));
  const sending = useMachineValue((state) => state.newThread === "sending");
  const selection = readSelection(drafts);
  const project = projects.some((p) => p.id === selection.project) ? selection.project : null;
  const choices = useChoices(project, null, true);
  const accessProblem = useAccessProblem();
  const uploadProblem = useUploadProblem("new");
  const offered = choices.failed ? choices.instances : choices.known;
  const inUse = newThreadUse(projects, offered, selection);

  return (
    <Choices
      choices={choices}
      inUse={inUse}
      changing={null}
      error=""
      locked={accessProblem ?? uploadProblem}
      disabled={sending}
      gone={choices.instances.length > 0 && selection.harness !== null}
      moveHint={(name) => `Choose a model to start with ${name}.`}
      onChoose={(choice) => {
        const { newThread, snapshot, drafts: saved } = machine.getState();
        const offered = choices.now();
        const now = newThreadUse(snapshot.projects, offered, readSelection(saved));
        if (newThread === "sending" || !offers(offered, now, choice)) return;
        machine.chooseNewThread(choiceSelection(now, choice));
      }}
    />
  );
}

function Choices({
  choices: { instances: offered, known, loading, asking, failed, retry },
  inUse,
  changing,
  error,
  locked,
  disabled,
  gone,
  moveHint,
  onChoose,
}: {
  readonly choices: ReturnType<typeof useChoices>;
  /** With the choice being made already in it. */
  readonly inUse: InUse;
  readonly changing: Choice | null;
  readonly error: string;
  /** Why nothing can be chosen now. */
  readonly locked: string | undefined;
  readonly disabled: boolean;
  /** Something is in use, so its harness is missing if the list lacks it. */
  readonly gone: boolean;
  readonly moveHint: (harness: string) => string;
  readonly onChoose: (choice: Choice) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [browsed, setBrowsed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // An older list stays to look at until the new one arrives.
  const instances = failed ? [] : known;
  const active = instances.find((i) => i.id === inUse.instance);
  const shown = instances.find((i) => i.id === browsed) ?? active ?? instances[0];
  const model = active?.models.find((m) => m.id === inUse.model);
  const names = nameChoices(instances, inUse);
  const missing = gone && !active;
  const moving = changing?.type === "model" && inUse.mode === null;
  const held = disabled || locked !== undefined;
  const off = held || offered.length === 0;
  const searchable = (shown?.models.length ?? 0) > SEARCHED_LENGTH;
  const models = shown ? searchModels(shown.models, searchable ? query : "") : [];
  const modes = active?.modes.filter((m) => m.id.trim()) ?? [];
  const browsing = shown !== active;
  // A missing harness has no place in the rail, so what it left on shows beside every other one, and
  // also when none answered.
  const switches =
    moving || (active && browsing) || (!shown && !failed)
      ? []
      : shownSwitches(instances, inUse, changing);

  return (
    <View style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}>
      {locked || error || failed || missing ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.sm }}>
          <Notice text={error} />
          {locked ? <Notice tone="info" text={locked} /> : null}
          {failed || missing ? (
            <Notice
              tone="warn"
              text={
                failed
                  ? "No models available. Check Lever Settings on your machine."
                  : "The harness in use did not answer. Look again, or choose another one."
              }
              action={
                <Button
                  title={failed ? "Try again" : "Look again"}
                  variant="secondary"
                  size="compact"
                  loading={asking}
                  onPress={retry}
                />
              }
            />
          ) : null}
        </View>
      ) : null}
      <View style={{ flex: 1, flexDirection: "row", overflow: "hidden" }}>
        {instances.length > 1 ? (
          <HarnessRail
            items={instances.map((i) => ({
              id: i.id,
              name: i.name || i.id,
              kind: i.mark?.kind,
              active: i === active,
            }))}
            shown={shown?.id}
            onShow={(id) => {
              setBrowsed(id);
              setQuery("");
            }}
          />
        ) : null}
        <View style={{ flex: 1 }}>
          {searchable ? (
            <View style={{ paddingHorizontal: spacing.md, paddingBottom: spacing.xs }}>
              <SearchField value={query} onChangeText={setQuery} placeholder="Search models" />
            </View>
          ) : null}
          <FlatList
            key={shown?.id}
            data={models}
            keyExtractor={(item) => item.id}
            extraData={[inUse, changing, off, theme]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.xs }}
            ListEmptyComponent={
              loading && instances.length === 0 ? (
                <View style={{ padding: spacing.lg, gap: spacing.sm, alignItems: "center" }}>
                  <ActivityIndicator color={theme.text.muted} />
                  <Copy kind="note">Loading models…</Copy>
                </View>
              ) : locked && !shown && names.model ? (
                <Copy kind="note" style={{ padding: spacing.sm }}>
                  {`In use: ${[names.harness, names.model, names.effort, ...names.switches, names.mode].filter(Boolean).join(", ")}.`}
                </Copy>
              ) : shown ? (
                <Copy kind="note" style={{ padding: spacing.sm }}>
                  {query.trim() ? `No models match “${query.trim()}”.` : "No models available."}
                </Copy>
              ) : undefined
            }
            renderItem={({ item, index }) => {
              const used = shown === active && item.id === inUse.model;
              const busy = used && changing?.type === "model";
              return (
                <GroupedItemFrame first={index === 0} last={index === models.length - 1}>
                  <ListRow
                    title={item.name || item.id}
                    selected={used}
                    showCheckmark={!busy}
                    trailing={busy ? <ActivityIndicator color={theme.text.muted} /> : undefined}
                    disabled={off}
                    onPress={() => {
                      if (shown) onChoose({ type: "model", instance: shown.id, model: item.id });
                    }}
                  />
                </GroupedItemFrame>
              );
            }}
          />
        </View>
      </View>
      <ScrollView
        style={{ flexGrow: 0, maxHeight: "60%" }}
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.sm,
          paddingBottom: Math.max(insets.bottom, spacing.lg),
          gap: spacing.sm,
        }}
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
      >
        {shown && browsing ? <Copy kind="note">{moveHint(shown.name || shown.id)}</Copy> : null}
        {(active && !browsing) || switches.length > 0 ? (
          <ListSection>
            {model && model.efforts.length > 0 ? (
              <ListMenuRow
                title="Effort"
                value={names.effort ?? (moving ? "Changing…" : "Default")}
                loading={changing?.type === "effort" || moving}
                disabled={off}
                items={[
                  { id: NULL_MENU_ID, title: "Default", selected: inUse.effort === null },
                  ...model.efforts.map(({ id, label }) => ({
                    id: encodeOptionId(id),
                    title: label,
                    selected: id === inUse.effort,
                  })),
                ]}
                onSelect={(id) => onChoose({ type: "effort", effort: decodeOptionId(id) })}
              />
            ) : null}
            {switches.map(({ id, name, description, on }) => (
              <ListSwitchRow
                key={"switch:" + id}
                title={name}
                subtitle={description}
                value={on}
                loading={changing?.type === "switch" && changing.id === id}
                disabled={failed ? held : off}
                onChange={(next) => onChoose({ type: "switch", id, on: next })}
              />
            ))}
            {modes.length > 0 ? (
              <ListMenuRow
                title="Mode"
                value={names.mode ?? (moving ? "Changing…" : "Choose access")}
                warn={isWarnedMode(inUse.mode)}
                loading={changing?.type === "mode" || moving}
                disabled={off}
                items={modes.map(({ id, label }) => ({
                  id,
                  title: label,
                  selected: id === inUse.mode,
                }))}
                onSelect={(mode) => onChoose({ type: "mode", mode })}
              />
            ) : null}
          </ListSection>
        ) : null}
      </ScrollView>
    </View>
  );
}
