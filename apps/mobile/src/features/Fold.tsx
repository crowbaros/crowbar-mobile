import type { ReactNode } from "react";
import { View } from "react-native";
import type { Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Copy,
  DisclosureList,
  DisclosureRow,
  DisclosureStack,
  OutputWell,
  Surface,
  styles,
} from "../components/ui";
import {
  countFailures,
  lastStep,
  subagentParts,
  turnText,
  type Activity,
  type Step,
  type TurnPart,
} from "./content";
import { useAnyExpanded, useExpanded } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { failureLabel, roleLabel, stepState } from "./stateLabels";
import { StepRow, TextDetail } from "./TextDetail";

/** Fewer steps than this read better as themselves than behind a count. */
const FOLD_FROM = 3;
/** An opened group shows its newest items first, so it never pushes the conversation far away. */
const SHOWN_AT_ONCE = 8;

type RowProps = {
  readonly turn: Turn;
  /** Nothing follows this yet in a turn or subagent that is still running. */
  readonly live: boolean;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
};

const countSteps = (count: number) => `${count} ${count === 1 ? "step" : "steps"}`;

function EarlierItems({
  count,
  failures,
  noun,
  onPress,
}: {
  readonly count: number;
  readonly failures: number;
  readonly noun: string;
  readonly onPress: () => void;
}) {
  return (
    <DisclosureRow
      title={`Show ${count} earlier ${noun}`}
      alert={failureLabel(failures)}
      icon="ellipsis"
      onPress={onPress}
    />
  );
}

function Burst({
  steps,
  turn,
  live,
  onInspect,
  onExpand,
}: RowProps & { readonly steps: readonly Step[] }) {
  const key = "burst:" + steps[0]!.key;
  const [chosen, setExpanded] = useExpanded(turn, key);
  const [showAll = false, setShowAll] = useExpanded(turn, key + ":all");
  // A step opened before its neighbours arrived must not vanish when they fold together.
  const stepOpen = useAnyExpanded(
    turn,
    steps.map((step) => step.key),
  );
  const expanded = chosen ?? stepOpen;
  const running = lastStep(steps, (step) => step.state === "running");
  const current = running ?? (live ? steps.at(-1) : undefined);
  const count = countSteps(steps.length);
  const failures = countFailures(steps);
  // Next to "1 failed", the name of the last step would read as the one that did.
  const last = failures ? undefined : lastStep(steps, (step) => step.kind === "work");
  const earlier = showAll ? 0 : Math.max(0, steps.length - SHOWN_AT_ONCE);
  const shown = steps.slice(earlier);

  return (
    <DisclosureRow
      title={
        current && !expanded ? (current.kind === "thought" ? "Thinking" : current.title) : count
      }
      summary={expanded ? undefined : current ? count : last?.title}
      alert={failureLabel(failures)}
      status={current ? "running" : "neutral"}
      icon="list.bullet"
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        else setShowAll(false);
        setExpanded(!expanded);
      }}
    >
      <DisclosureList>
        {earlier > 0 ? (
          <EarlierItems
            count={earlier}
            failures={countFailures(steps.slice(0, earlier))}
            noun={earlier === 1 ? "step" : "steps"}
            onPress={() => {
              onExpand?.();
              setShowAll(true);
            }}
          />
        ) : null}
        {shown.map((step, index) => (
          <StepRow
            key={step.key}
            turn={turn}
            step={step}
            live={live && index === shown.length - 1}
            onInspect={onInspect}
            onExpand={onExpand}
          />
        ))}
      </DisclosureList>
    </DisclosureRow>
  );
}

function Steps({ steps, live, ...rest }: RowProps & { readonly steps: readonly Step[] }) {
  if (steps.length >= FOLD_FROM) return <Burst steps={steps} live={live} {...rest} />;
  return steps.map((step, index) => (
    <StepRow key={step.key} step={step} live={live && index === steps.length - 1} {...rest} />
  ));
}

function SubagentMessage({
  part,
  turn,
  onInspect,
}: Pick<RowProps, "turn" | "onInspect"> & {
  readonly part: Extract<ReturnType<typeof subagentParts>[number], { type: "message" }>;
}) {
  const label = roleLabel(part.role);
  return (
    <View style={[styles.group, { paddingVertical: spacing.xs }]}>
      <Copy kind="note" tone="agent">
        {label}
      </Copy>
      <OutputWell plain>
        <Markdown text={part.text} />
      </OutputWell>
      {turnText(turn, part.source)?.cut ? (
        <TextDetail turn={turn} source={part.source} label="Full message" onInspect={onInspect} />
      ) : null}
    </View>
  );
}

function Subagent({
  row,
  turn,
  onInspect,
  onExpand,
}: Omit<RowProps, "live"> & { readonly row: Extract<Activity, { type: "subagent" }>["row"] }) {
  const key = "subagent:" + row.id;
  const [expanded = false, setExpanded] = useExpanded(turn, key);
  const [showAll = false, setShowAll] = useExpanded(turn, key + ":all");
  const parts = subagentParts(row);
  const steps = parts.flatMap((part) => (part.type === "steps" ? part.steps : []));
  const { status, label } = stepState(row.state);
  const running = status === "running";
  const current = running ? lastStep(steps, (step) => step.state === "running") : undefined;
  const earlier = showAll ? 0 : Math.max(0, parts.length - SHOWN_AT_ONCE);
  const hidden = parts.slice(0, earlier);
  const shown = parts.slice(earlier);

  return (
    <DisclosureRow
      title={row.title}
      summary={
        expanded
          ? undefined
          : (current?.title ?? (steps.length ? countSteps(steps.length) : undefined))
      }
      alert={label ?? failureLabel(countFailures(steps))}
      status={status === "done" ? "neutral" : status}
      icon="person.2"
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        else setShowAll(false);
        setExpanded(!expanded);
      }}
    >
      <DisclosureList>
        {earlier > 0 ? (
          <EarlierItems
            count={earlier}
            failures={countFailures(
              hidden.flatMap((part) => (part.type === "steps" ? part.steps : [])),
            )}
            noun={earlier === 1 ? "item" : "items"}
            onPress={() => {
              onExpand?.();
              setShowAll(true);
            }}
          />
        ) : null}
        {shown.map((part, index) =>
          part.type === "message" ? (
            <SubagentMessage key={part.key} part={part} turn={turn} onInspect={onInspect} />
          ) : (
            <Steps
              key={part.key}
              steps={part.steps}
              turn={turn}
              live={running && index === shown.length - 1}
              onInspect={onInspect}
              onExpand={onExpand}
            />
          ),
        )}
      </DisclosureList>
    </DisclosureRow>
  );
}

export function Fold({ part, ...rest }: RowProps & { readonly part: Exclude<TurnPart, string> }) {
  if (part.type === "steer") {
    return (
      <Surface>
        <Copy kind="note" tone="agent">
          Steered
        </Copy>
        <Copy selectable>{part.text}</Copy>
      </Surface>
    );
  }
  const { live, ...row } = rest;
  const rows: ReactNode[] = part.items.map((item, index) =>
    item.type === "subagent" ? (
      <Subagent key={item.key} row={item.row} {...row} />
    ) : (
      <Steps
        key={item.key}
        steps={item.steps}
        live={live && index === part.items.length - 1}
        {...row}
      />
    ),
  );
  return <DisclosureStack>{rows}</DisclosureStack>;
}
