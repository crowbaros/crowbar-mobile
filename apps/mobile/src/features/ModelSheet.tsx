import { useState } from "react";
import { ActivityIndicator, FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readSelection } from "@crowbar/client-runtime";
import type { Thread } from "@crowbar/contracts";
import {
  Button,
  Copy,
  GroupedItemFrame,
  HarnessRail,
  ListMenuRow,
  ListRow,
  ListSection,
  Notice,
  SearchField,
} from "../components/ui";
import { spacing, useTheme } from "../design/tokens";
import { useAccess, useAction, useLatestTurn, useMachineValue } from "../layout/session";
import type { Screen } from "../router/routes";
import { useChoices } from "./choices";
import { decodeOptionId, encodeOptionId, NULL_MENU_ID } from "./content";
import { newThreadChoices } from "./firstMessage";
import {
  applyChoice,
  choiceRequest,
  choiceSelection,
  isWarnedMode,
  nameChoices,
  searchModels,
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
  return <ThreadChoices thread={thread} />;
}

function ThreadChoices({ thread }: { readonly thread: Thread }) {
  const { machine, live, operate } = useAccess();
  const latest = useLatestTurn(thread.id);
  const choices = useChoices(thread.project, thread.id);
  const { run, busy, error } = useAction();
  const [asked, setAsked] = useState<{ choice: Choice; before: Thread } | null>(null);
  // The host confirms a change before it sends the thread that shows it.
  const changing = asked && (busy || (!error && asked.before === thread)) ? asked.choice : null;
  const running = thread.working || latest?.state === "running";

  function choose(choice: Choice) {
    const request = choiceRequest(thread.id, thread, choice);
    if (!request) return;
    setAsked({ choice, before: thread });
    void run(async () => {
      await machine.request(request);
    }, "Could not confirm this change. What is shown here is what the thread uses.");
  }

  return (
    <Choices
      choices={choices}
      inUse={applyChoice(thread, changing)}
      changing={changing}
      error={error}
      locked={
        !live || !operate
          ? "Reconnect to your machine to change this."
          : running
            ? "Lever can change this once the current turn ends."
            : undefined
      }
      disabled={busy}
      moveHint={(name) => `Choose a model to move this thread to ${name}.`}
      onChoose={choose}
    />
  );
}

function NewThreadChoices() {
  const { machine, live } = useAccess();
  const drafts = useMachineValue((state) => state.drafts);
  const projects = useMachineValue((state) => state.snapshot.projects);
  const sending = useMachineValue((state) => state.newThread === "sending");
  const selection = readSelection(drafts);
  const project = projects.some((p) => p.id === selection.project) ? selection.project : null;
  const choices = useChoices(project, null);
  const { instance, model, level, activeMode } = newThreadChoices(
    projects,
    choices.instances,
    selection,
  );
  const inUse = {
    instance: instance?.id ?? null,
    model: model?.id ?? null,
    effort: level,
    mode: activeMode ?? null,
  };
  return (
    <Choices
      choices={choices}
      inUse={inUse}
      changing={null}
      error=""
      locked={live ? undefined : "Reconnect to your machine to change this."}
      disabled={sending}
      moveHint={(name) => `Choose a model to start with ${name}.`}
      onChoose={(choice) => machine.chooseNewThread(choiceSelection(inUse, choice))}
    />
  );
}

function Choices({
  choices: { instances, loading, failed, retry },
  inUse,
  changing,
  error,
  locked,
  disabled,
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
  readonly moveHint: (harness: string) => string;
  readonly onChoose: (choice: Choice) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [browsed, setBrowsed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const active = instances.find((i) => i.id === inUse.instance);
  const shown = instances.find((i) => i.id === browsed) ?? active ?? instances[0];
  const model = active?.models.find((m) => m.id === inUse.model);
  const names = nameChoices(instances, inUse);
  const off = disabled || locked !== undefined;
  const searchable = (shown?.models.length ?? 0) > SEARCHED_LENGTH;
  const models = shown ? searchModels(shown.models, searchable ? query : "") : [];
  const modes = active?.modes.filter((m) => m.id.trim()) ?? [];

  return (
    <View style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}>
      {locked || error || failed ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.sm }}>
          <Notice text={error} />
          {locked ? <Notice tone="info" text={locked} /> : null}
          {failed ? (
            <Notice
              tone="warn"
              text="No models available. Check Lever Settings on your machine."
              action={
                <Button title="Try again" variant="secondary" size="compact" onPress={retry} />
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
      <View
        style={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.sm,
          paddingBottom: Math.max(insets.bottom, spacing.lg),
        }}
      >
        {shown && shown !== active ? (
          <Copy kind="note">{moveHint(shown.name || shown.id)}</Copy>
        ) : active ? (
          <ListSection>
            {model && model.efforts.length > 0 ? (
              <ListMenuRow
                title="Effort"
                value={names.effort ?? "Default"}
                loading={changing?.type === "effort"}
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
            {modes.length > 0 ? (
              <ListMenuRow
                title="Mode"
                value={names.mode ?? "Choose access"}
                warn={isWarnedMode(inUse.mode)}
                loading={changing?.type === "mode"}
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
      </View>
    </View>
  );
}
