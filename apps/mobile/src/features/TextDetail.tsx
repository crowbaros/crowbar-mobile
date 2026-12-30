import { useState } from "react";
import { View } from "react-native";
import type { StopTarget } from "@crowbar/client-runtime";
import type { TextSource, Turn } from "@crowbar/contracts";
import { Button, Copy, DisclosureRow, Notice, OutputText, OutputWell } from "../components/ui";
import { openingLine, openingWords, telling, textWindow, turnText, type Step } from "./content";
import { useExpanded, useTurnText } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { emptyLabel, missingLabel, permissionLabel, stepStanding } from "./stateLabels";
import { useStop } from "./stops";

const PAGE = 8000;
/** Past this the Inspector reads better, and it lays out any length without slowing the list. */
const INLINE_LIMIT = 6 * PAGE;

type Inspect = (payload: InspectorPayload) => void;

function inspectText(
  turn: Turn,
  source: TextSource,
  title: string,
  command?: string,
): InspectorPayload | undefined {
  return turnText(turn, source) && { kind: "text", turn, source, title, command };
}

/** The rest of a message the host cut. Its start is already on the page, so this opens the whole. */
export function TextDetail({
  turn,
  source,
  label,
  onInspect,
}: {
  readonly turn: Turn;
  readonly source: TextSource;
  readonly label: string;
  readonly onInspect: Inspect;
}) {
  return (
    <DisclosureRow
      title={label}
      icon="text.alignleft"
      opensElsewhere
      onPress={() => {
        const payload = inspectText(turn, source, label);
        if (payload) onInspect(payload);
      }}
    />
  );
}

function StepOutput({
  turn,
  step,
  live,
  onInspect,
}: {
  readonly turn: Turn;
  readonly step: Step;
  readonly live: boolean;
  readonly onInspect: () => void;
}) {
  const record = turnText(turn, step.source) ?? {
    text: step.preview,
    state: step.state,
    cut: false,
  };
  const output = useTurnText(turn, step.source, record);
  const [fromEnd] = useState(live);
  const [limit, setLimit] = useState(PAGE);
  /** How long the text was when the reader left its end. What follows is added below that. */
  const [heldAt, setHeldAt] = useState<number | null>(null);
  const added = heldAt === null ? 0 : Math.max(0, output.text.length - heldAt);
  const { shown, pieces, hidden } = textWindow(
    output.text,
    Math.min(limit + added, INLINE_LIMIT),
    fromEnd,
  );
  const prose = step.kind === "thought";
  const { failed, loading, readMore } = output;
  const missing = missingLabel(output);
  const canLoad = output.live && output.more && !output.full && !output.outdated;

  if (!output.text) {
    if (failed) return <ReadFailure onRetry={readMore} />;
    return <Copy kind="note">{emptyLabel(output, record.state)}</Copy>;
  }

  function advance() {
    if (fromEnd) return;
    if (hidden) setLimit(Math.min(limit + PAGE, INLINE_LIMIT));
    else if (canLoad && !loading && !failed) readMore();
  }

  return (
    <>
      <OutputWell
        plain={prose}
        followEnd={fromEnd}
        onFollow={(following) => setHeldAt(following ? null : output.text.length)}
        onNearEnd={advance}
      >
        {hidden && fromEnd ? (
          <Button
            title="Earlier output in inspector"
            variant="ghost"
            size="compact"
            onPress={onInspect}
          />
        ) : null}
        {prose ? (
          <Markdown text={shown} streaming={live} turn={turn} rowKey={step.key} />
        ) : (
          <View>
            {pieces.map((piece, index) => (
              <OutputText key={index}>{piece}</OutputText>
            ))}
          </View>
        )}
        {hidden && !fromEnd ? (
          limit >= INLINE_LIMIT ? (
            <Button
              title="Keep reading in inspector"
              variant="ghost"
              size="compact"
              onPress={onInspect}
            />
          ) : null
        ) : failed || output.outdated || !missing ? null : loading || canLoad ? (
          <Button
            title={loading ? missing : "Load more"}
            variant="ghost"
            size="compact"
            loading={loading}
            onPress={readMore}
          />
        ) : (
          <Copy kind="note">{missing}.</Copy>
        )}
      </OutputWell>
      {failed ? <ReadFailure onRetry={readMore} /> : null}
      {/* Not while it loads: a line that comes and goes would move what follows. */}
      {output.outdated && !loading && !failed ? <Copy kind="note">{missing}.</Copy> : null}
    </>
  );
}

export function ReadFailure({
  text = "Could not load this output.",
  onRetry,
}: {
  readonly text?: string;
  readonly onRetry: () => void;
}) {
  return (
    <Notice
      text={text}
      action={<Button title="Try again" variant="secondary" size="compact" onPress={onRetry} />}
    />
  );
}

/** Set while the step runs beside its turn, which is when it can be stopped by itself. */
export function stopTarget(turn: Turn, { source, background }: Step): StopTarget | undefined {
  if (!background || !("id" in source)) return undefined;
  return { kind: "command", thread: turn.thread, turn: turn.turn, id: source.id };
}

/** One command, tool call or thought. `live` marks the one the Agent is on now. */
export function StepRow({
  turn,
  step,
  live,
  onInspect,
  onExpand,
  onToggle,
}: {
  readonly turn: Turn;
  readonly step: Step;
  readonly live: boolean;
  readonly onInspect: Inspect;
  readonly onExpand?: () => void;
  readonly onToggle?: () => void;
}) {
  const [expanded, setExpanded] = useExpanded(turn, step.key);
  const { status, label } = stepStanding(step);
  const permission = permissionLabel(step.outcome);
  const thought = step.kind === "thought";
  const running = thought ? live : status === "running";
  const line = thought
    ? openingLine(step.preview)
    : telling(step.preview, status === "error" || status === "running");
  // A finished thought is named by what it says. Open, its own text says it.
  const named = thought && !live && !expanded ? line : undefined;
  const stop = useStop(stopTarget(turn, step));

  function inspect() {
    const payload = thought
      ? inspectText(turn, step.source, step.title)
      : inspectText(turn, step.source, "Output", step.title);
    if (payload) onInspect(payload);
  }

  return (
    <DisclosureRow
      title={thought && live ? "Thinking" : (named ?? step.title)}
      spokenKind={named && step.title}
      summary={expanded || named ? undefined : line}
      alert={stop.alert ?? label}
      status={running ? "running" : status}
      icon={thought ? "brain" : undefined}
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        onToggle?.();
        setExpanded(!expanded);
      }}
      onInspect={inspect}
      stop={
        stop.offered
          ? {
              label: `Stop command, ${openingWords(step.title)}`,
              stopping: stop.underWay,
              onPress: stop.ask,
            }
          : undefined
      }
    >
      {stop.problem ? <Copy kind="note">{stop.problem}</Copy> : null}
      {permission ? <Copy kind="note">{permission}</Copy> : null}
      <StepOutput turn={turn} step={step} live={running} onInspect={inspect} />
    </DisclosureRow>
  );
}
