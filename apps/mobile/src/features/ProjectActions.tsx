import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { View } from "react-native";
import {
  isAtWork,
  type ActionAsk,
  type ActionRun,
  type ActionsState,
  type MachineClient,
  type RunPlace,
} from "@crowbar/client-runtime";
import type { ProjectAction } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Button,
  CodeBlock,
  Copy,
  DisclosureRow,
  ListMenuRow,
  ListSection,
  Notice,
  OutputText,
  OutputWell,
  Page,
  StatusPill,
  styles,
} from "../components/ui";
import { useAccess } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { copyNames } from "./copyNames";
import {
  askRow,
  asksInRow,
  chosenPlace,
  headline,
  needsReview,
  removedRuns,
  runsInRow,
  strayAsks,
  type OpenAction,
} from "./paneRules";
import type { ChangePane, ProjectPane } from "./projectPane";
import { actionChanged, folderChanged } from "./stateLabels";
import {
  askWords,
  ITS_FOLDER,
  outcomeLine,
  placeName,
  plainOutput,
  runLabel,
  visibleLines,
  wentWrong,
} from "./runWords";

const FOLDER = "folder";
const REMOVED = "An action that was removed";

export function useActions(machine: MachineClient, project: string): ActionsState {
  const { actions } = machine;
  return useSyncExternalStore(actions.subscribe, () => actions.get(project));
}

export function ProjectActions({
  pane,
  change,
}: {
  readonly pane: ProjectPane;
  readonly change: ChangePane;
}) {
  const { machine, live, operate } = useAccess();
  const { getInspectorScrollOffset, setInspectorScrollOffset } = useWorkspaceLayout();
  const { project } = pane;
  const state = useActions(machine, project);
  const { actions, status, runs } = state;
  const offsetKey = `actions ${project}`;

  const retry = (
    <Notice
      text="Could not read this project’s actions."
      action={
        <Button
          title="Try again"
          variant="ghost"
          size="compact"
          disabled={!live}
          onPress={() => machine.actions.refresh(project)}
        />
      }
    />
  );
  const failed = live && status === "failed";
  const removed = removedRuns(runs, actions ?? [], pane.action?.id, state.asks);

  const stray = strayAsks(state.asks, actions ?? [], pane.action);

  function toggle(id: string, command: string) {
    const { revision } = state;
    change({ action: pane.action?.id === id ? undefined : { id, command, revision } });
  }

  return (
    <Page
      initialScrollOffset={getInspectorScrollOffset(offsetKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(offsetKey, offset)}
    >
      <View style={styles.group}>
        {failed && retry}
        {actions?.length && operate && !live ? (
          <Copy kind="note">Reconnect to your machine to run an action.</Copy>
        ) : null}
        {actions?.length && !operate ? (
          <Copy kind="note">This device can see actions but not run them.</Copy>
        ) : null}
        {!actions && !failed ? (
          <Copy kind="note">
            {live ? "Reading actions…" : "Connect to read this project’s actions."}
          </Copy>
        ) : null}
        {actions?.length === 0 ? (
          <Copy kind="note">
            No actions yet. Set them up in Lever Settings on your desktop, or ask the Agent to
            prepare one.
          </Copy>
        ) : null}
        {(actions ?? []).map((action) => (
          <ActionRow
            key={action.id}
            action={action}
            state={state}
            live={live}
            pane={pane}
            change={change}
            onToggle={() => toggle(action.id, action.command)}
          />
        ))}
        {actions &&
          stray.map((item) => (
            <DisclosureRow
              key={askRow(item.id)}
              title={visibleLines(item.as.name)}
              icon="terminal"
              alert={askWords(item.ask).label}
              mutedAlert
              expanded={pane.action?.id === askRow(item.id)}
              onPress={() => toggle(askRow(item.id), "")}
            >
              <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>
                <CodeBlock inset>{visibleLines(item.as.command)}</CodeBlock>
                <Asked
                  item={item}
                  project={project}
                  runs={runs}
                  place={placeName(item.copy, state.copies)}
                />
              </View>
            </DisclosureRow>
          ))}
        {actions &&
          removed.map((item) => (
            <DisclosureRow
              key={item.run.id}
              title={item.as ? visibleLines(item.as.name) : REMOVED}
              icon="terminal"
              alert={runLabel(item, live)}
              status={wentWrong(item) ? "error" : "neutral"}
              mutedAlert={!wentWrong(item)}
              expanded={pane.action?.id === item.run.id}
              onPress={() => toggle(item.run.id, "")}
            >
              <RunView item={item} place={placeName(item.run.copy, state.copies)} />
            </DisclosureRow>
          ))}
      </View>
    </Page>
  );
}

function ActionRow({
  action,
  state,
  live,
  pane,
  change,
  onToggle,
}: {
  readonly action: ProjectAction;
  readonly state: ActionsState;
  readonly live: boolean;
  readonly pane: ProjectPane;
  readonly change: ChangePane;
  readonly onToggle: () => void;
}) {
  const { copies = [] } = state;
  const expanded = pane.action?.id === action.id;
  const place = chosenPlace(pane.copy, state.copies, state.copiesCurrent);
  const runs = runsInRow(state.runs, action.id, place);
  const named = copies.length > 0 || runs.some(({ run }) => run.copy !== null);
  const asks = asksInRow(state.asks, action, pane.action);
  const last = asks.at(-1);
  const told = headline(runs, wentWrong);
  const wrong = told !== undefined && wentWrong(told);
  // What was asked for last says more than how an earlier run ended, unless nobody has read of that.
  const asked =
    last && !(told && (isAtWork(told) || (wrong && !told.seen)))
      ? askWords(last.ask).label
      : undefined;
  const failed = wrong && !asked;
  const earlier = told && isEarlier(told, action) ? "Earlier version: " : "";

  return (
    <DisclosureRow
      title={visibleLines(action.name)}
      summary={expanded ? undefined : visibleLines(action.command).replace(/\s+/g, " ")}
      icon="terminal"
      status={failed ? "error" : "neutral"}
      alert={asked ?? (told && earlier + runLabel(told, live))}
      mutedAlert={!failed}
      expanded={expanded}
      onPress={onToggle}
    >
      <View style={{ gap: spacing.lg, paddingBottom: spacing.md }}>
        <Review
          action={action}
          state={state}
          project={pane.project}
          shown={expanded ? pane.action : undefined}
          place={place}
          asks={asks}
          change={change}
        />
        {runs.map((item) => (
          <RunView
            key={item.run.id}
            item={item}
            action={action}
            place={named ? placeName(item.run.copy, copies) : undefined}
          />
        ))}
      </View>
    </DisclosureRow>
  );
}

/** Whether it ran what this action no longer is. */
const isEarlier = ({ as }: ActionRun, { name, command }: ProjectAction) =>
  as === null || (as !== undefined && (as.name !== name || as.command !== command));

/** Stands for the question the desktop asks: the command, where it runs and what it may do. */
function Review({
  action,
  state,
  project,
  shown,
  place,
  asks,
  change,
}: {
  readonly action: ProjectAction;
  readonly state: ActionsState;
  readonly project: string;
  readonly shown: OpenAction | undefined;
  readonly place: RunPlace | undefined;
  /** One for each place at most. */
  readonly asks: readonly ActionAsk[];
  readonly change: ChangePane;
}) {
  const { machine, live, operate } = useAccess();
  const { actions: store } = machine;
  const { copies = [], moreCopies, revision } = state;
  const reading = state.status === "reading";
  const oneFolder = place === null && copies.length === 0;
  const footer =
    !state.copiesCurrent && !reading && live
      ? state.mayHaveCopy
        ? "This project may have a copy that isn’t listed yet."
        : "The project’s copies could not be read."
      : moreCopies
        ? "Only the newest 16 copies are listed."
        : undefined;
  const { id, command } = action;
  const names = copyNames(copies);
  const at = place === undefined ? undefined : { project, action: id, copy: place };
  // Also for what this action was before, because the host counts both as one.
  const starting = state.asks.some(
    ({ action: other, copy, ask }) => other === id && copy === place && ask.status === "asked",
  );
  const working = state.runs.some(
    (item) => isAtWork(item) && item.run.action === id && item.run.copy === place,
  );
  const changed = shown && needsReview(shown, action, revision, place);
  const named = copies.length > 0 || asks.some(({ copy }) => copy !== null);

  function reviewAgain() {
    for (const item of asks)
      if (item.copy === place && item.ask.status === "refused") store.putAwayAsk(project, item.id);
    change({ action: { id, command, revision } });
  }

  return (
    <View style={{ gap: spacing.md }}>
      <CodeBlock inset>{visibleLines(shown?.command ?? command)}</CodeBlock>
      {oneFolder ? (
        <Copy kind="note">Runs in its project folder.</Copy>
      ) : operate && reading && copies.length === 0 ? (
        <Copy kind="note">Checking where it can run…</Copy>
      ) : operate ? (
        <ListSection footer={footer}>
          <ListMenuRow
            title="Runs in"
            value={place === undefined ? "Choose where to run" : placeName(place, copies)}
            items={[
              { id: FOLDER, title: ITS_FOLDER, icon: "folder", selected: place === null },
              ...copies.map((copy) => ({
                id: `copy ${copy.id}`,
                title: names.get(copy.id)!,
                subtitle: copy.unavailable ?? undefined,
                icon: "square.on.square",
                selected: place === copy.id,
              })),
            ]}
            onSelect={(item) => change({ copy: item === FOLDER ? null : item.slice(5) })}
          />
        </ListSection>
      ) : null}
      {action.copy_setup ? (
        <Copy kind="note">The desktop offers this in each new copy.</Copy>
      ) : null}
      {operate ? (
        <Copy kind="note">
          It runs once with your access and can change files outside this folder.
        </Copy>
      ) : null}
      {changed ? (
        <Notice
          tone="warn"
          text={changed === "command" ? actionChanged : folderChanged}
          action={
            <Button title="Review again" variant="ghost" size="compact" onPress={reviewAgain} />
          }
        />
      ) : null}
      {asks.map((item) => (
        <Asked
          key={item.id}
          item={item}
          project={project}
          runs={state.runs}
          place={named ? placeName(item.copy, copies) : undefined}
        />
      ))}
      {operate && !changed && !working ? (
        <Button
          title={starting ? "Starting…" : "Run action"}
          icon="play.fill"
          variant="primary"
          disabled={!live || !at || revision === undefined}
          loading={starting}
          onPress={() => {
            if (at && revision !== undefined) void store.run({ ...at, revision, as: action });
          }}
        />
      ) : null}
    </View>
  );
}

/** What became of an ask, with its own place, since another can be chosen by now. */
function Asked({
  item: { id, ask, seen, maybe },
  project,
  runs,
  place,
}: {
  readonly item: ActionAsk;
  readonly project: string;
  readonly runs: readonly ActionRun[];
  readonly place: string | undefined;
}) {
  const { machine, live } = useAccess();
  const { actions: store } = machine;
  const run = runs.find((item) => item.run.id === maybe);
  const { text } = askWords(ask, run, live);
  useRead(text !== undefined && !seen, () => store.seeAsk(project, id));
  if (!text) return null;
  return (
    <Notice
      tone={ask.status === "refused" ? "error" : "warn"}
      text={place ? `${place}: ${text}` : text}
      action={
        <Button
          title="Dismiss"
          variant="ghost"
          size="compact"
          onPress={() => store.putAwayAsk(project, id)}
        />
      }
    />
  );
}

/** Tells that words are on screen. Nothing else may count as read, or it is never told of again. */
function useRead(unread: boolean, read: () => void) {
  const onRead = useEffectEvent(read);
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell the runtime which results the person has on screen
  useEffect(() => {
    if (unread) onRead();
  }, [unread]);
}

function RunView({
  item,
  action,
  place,
}: {
  readonly item: ActionRun;
  /** What its action is now, unless that was removed. */
  readonly action?: ProjectAction;
  readonly place?: string;
}) {
  const { machine, live, operate } = useAccess();
  const { run, as, mine, lost, seen, unsure, startedAt, stopping, stopProblem } = item;
  useRead(!isAtWork(item) && !seen, () => machine.actions.seeRun(run.project, run.id));
  const ran = !action || isEarlier(item, action);
  const where = (
    <>
      {place ? <Copy kind="note">{place}</Copy> : null}
      {ran && as ? (
        <Copy kind="note">{`Ran “${visibleLines(as.name)}”: ${visibleLines(as.command)}`}</Copy>
      ) : null}
      {ran && action && !mine ? (
        <Copy kind="note">The action was changed since, so this may have run something else.</Copy>
      ) : null}
    </>
  );

  if (isAtWork(item))
    return (
      <View style={{ gap: spacing.md }}>
        <View style={styles.row}>
          <StatusPill
            label={runLabel(item, live)}
            tone="accent"
            icon="terminal"
            since={live && !unsure ? startedAt : undefined}
          />
          {where}
        </View>
        {stopProblem ? <Notice text={stopProblem} /> : null}
        {live && operate ? (
          <Button
            title={stopping ? "Stopping…" : "Stop action"}
            icon="stop.fill"
            loading={stopping}
            onPress={() => void machine.actions.stop(run.id)}
          />
        ) : null}
        <Copy kind="note">
          {live && operate
            ? "Files it already changed stay changed. Output appears when the action ends."
            : "Output appears when the action ends."}
        </Copy>
      </View>
    );

  const output = plainOutput(run.stdout);
  const errors = plainOutput(run.stderr);
  return (
    <View style={{ gap: spacing.sm }}>
      <View>
        <Copy kind="label">{outcomeLine(item)}</Copy>
        {where}
      </View>
      {lost ? (
        <Copy kind="note">
          Lever disconnected. Check the project before running the action again.
        </Copy>
      ) : null}
      {run.diagnostic ? <Copy selectable>{visibleLines(run.diagnostic)}</Copy> : null}
      {output ? <Stream title="Output" text={output} /> : null}
      {errors ? <Stream title="Error output" text={errors} /> : null}
      {run.cut ? <Copy kind="note">Lever sent only the end of the output.</Copy> : null}
      {!lost && !output && !errors ? <Copy kind="note">No output.</Copy> : null}
    </View>
  );
}

function Stream({ title, text }: { readonly title: string; readonly text: string }) {
  return (
    <View style={{ gap: spacing.xs }}>
      <Copy kind="note">{title}</Copy>
      <OutputWell followEnd>
        <OutputText>{text}</OutputText>
      </OutputWell>
    </View>
  );
}
