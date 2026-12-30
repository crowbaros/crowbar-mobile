import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import type { StopTarget } from "@crowbar/client-runtime";
import type { Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  ActivityLine,
  Button,
  Copy,
  DisclosureList,
  DisclosureRow,
  DisclosureStack,
  OutputWell,
  styles,
} from "../components/ui";
import {
  countFailures,
  currentStep,
  lastStep,
  sourceKey,
  subagentParts,
  turnText,
  type Activity,
  type Step,
  type ActivityPart,
} from "./content";
import { useHost, useMachineValue } from "../layout/session";
import { useOpenGroup } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import {
  commandsLabel,
  compactionIcon,
  compactionStates,
  failureLabel,
  refusalLabel,
  roleLabel,
  stepState,
} from "./stateLabels";
import { useStops } from "./stops";
import { StepRow, stopTarget, TextDetail } from "./TextDetail";

/** Fewer steps than this read better as themselves than behind a count. */
const FOLD_FROM = 3;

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

/**
 * What a closed group says went wrong. What the person said no to takes that place only when nothing
 * else does, because an alert has one color.
 */
function trouble(steps: readonly Step[], taken: boolean) {
  const failed = failureLabel(countFailures(steps));
  const refused = refusalLabel(steps);
  const alone = !failed && !taken && refused !== undefined;
  return {
    alert: alone ? refused : failed,
    mutedAlert: alone,
    also: alone ? undefined : refused,
  };
}

function Burst({
  steps,
  turn,
  live,
  onInspect,
  onExpand,
}: RowProps & { readonly steps: readonly Step[] }) {
  const group = useOpenGroup(turn, "burst:" + steps[0]!.key, steps);
  const { expanded, earlier, shown } = group;
  const current = currentStep(steps, live);
  const count = countSteps(steps.length);
  const { alert, mutedAlert, also } = trouble(steps, current !== undefined);
  // Next to "1 failed", the name of the last step would read as the one that did.
  const last = alert ? undefined : lastStep(steps, (step) => step.kind === "work");
  const summary = [current && count, also].filter(Boolean).join(" · ") || last?.title;

  return (
    <DisclosureRow
      title={
        current && !expanded ? (current.kind === "thought" ? "Thinking" : current.title) : count
      }
      summary={expanded ? undefined : summary}
      alert={alert}
      mutedAlert={mutedAlert}
      status={current ? "running" : "neutral"}
      icon="list.bullet"
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        group.toggle();
      }}
    >
      <DisclosureList>
        {earlier.length > 0 ? (
          <EarlierItems
            count={earlier.length}
            failures={countFailures(earlier)}
            noun={earlier.length === 1 ? "step" : "steps"}
            onPress={() => {
              onExpand?.();
              group.showAll();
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
            onToggle={group.keepOpen}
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
        <Markdown text={part.text} turn={turn} rowKey={sourceKey(part.source)} />
      </OutputWell>
      {turnText(turn, part.source)?.cut ? (
        <TextDetail turn={turn} source={part.source} label="Full message" onInspect={onInspect} />
      ) : null}
    </View>
  );
}

/** A harness's own subagent has no stop, so this names what it does stop. */
function StopCommands({ targets }: { readonly targets: readonly StopTarget[] }) {
  const { stops, offered } = useStops();
  const left = useSyncExternalStore(
    stops.subscribe,
    () => targets.filter((target) => stops.get(target)?.status !== "underWay").length,
  );
  // As for one command: a saved turn on screen can still show what has ended.
  const open = useMachineValue(() => targets.filter((target) => stops.has(target)).length);
  if (!offered || open < 2) return null;
  return (
    <View style={{ alignItems: "flex-start" }}>
      <Button
        title={left > 0 ? `Stop ${commandsLabel(left)}` : "Stopping…"}
        variant="ghost"
        size="compact"
        icon="stop.fill"
        disabled={left === 0}
        onPress={() => void stops.ask(targets)}
      />
    </View>
  );
}

function Subagent({
  row,
  turn,
  onInspect,
  onExpand,
}: Omit<RowProps, "live"> & { readonly row: Extract<Activity, { type: "subagent" }>["row"] }) {
  const parts = subagentParts(row);
  const group = useOpenGroup(turn, "subagent:" + row.id, parts);
  const { expanded, earlier, shown } = group;
  const steps = parts.flatMap((part) => (part.type === "steps" ? part.steps : []));
  const { status, label } = stepState(row.state);
  const running = status === "running";
  const current = running ? lastStep(steps, (step) => step.state === "running") : undefined;
  const commands = steps.flatMap((step) => stopTarget(turn, step) ?? []);
  const { alert, mutedAlert, also } = trouble(steps, running || label !== undefined);
  // A subagent can be done while its commands run on.
  const rest = commands.length
    ? commandsLabel(commands.length)
    : steps.length
      ? countSteps(steps.length)
      : undefined;

  return (
    <DisclosureRow
      title={row.title}
      summary={expanded ? undefined : (current?.title ?? [rest, also].filter(Boolean).join(" · "))}
      alert={label ?? alert}
      mutedAlert={mutedAlert}
      status={status === "done" ? "neutral" : status}
      icon="person.2"
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        group.toggle();
      }}
    >
      <DisclosureList>
        {earlier.length > 0 ? (
          <EarlierItems
            count={earlier.length}
            failures={countFailures(
              earlier.flatMap((part) => (part.type === "steps" ? part.steps : [])),
            )}
            noun={earlier.length === 1 ? "item" : "items"}
            onPress={() => {
              onExpand?.();
              group.showAll();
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
        {commands.length > 1 ? <StopCommands targets={commands} /> : null}
      </DisclosureList>
    </DisclosureRow>
  );
}

function Compaction({ row }: { readonly row: Extract<Activity, { type: "compaction" }>["row"] }) {
  const { live } = useHost();
  const { label, tone } = compactionStates[row.state];
  const active = live && row.state === "running";
  return (
    <ActivityLine
      icon={compactionIcon}
      title={label}
      tone={tone}
      active={active}
      since={active && row.started !== null ? row.started * 1000 : undefined}
    />
  );
}

export function Fold({ part, ...rest }: RowProps & { readonly part: ActivityPart }) {
  const { live, ...row } = rest;
  const rows: ReactNode[] = part.items.map((item, index) =>
    item.type === "subagent" ? (
      <Subagent key={item.key} row={item.row} {...row} />
    ) : item.type === "compaction" ? (
      <Compaction key={item.key} row={item.row} />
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
