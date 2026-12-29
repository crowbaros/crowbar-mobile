import { useState } from "react";
import { View } from "react-native";
import type { TextSource, Turn } from "@crowbar/contracts";
import { Button, Copy, DisclosureRow, Notice, OutputText, OutputWell } from "../components/ui";
import { textWindow, telling, turnText, type Step } from "./content";
import { useExpanded, useTurnText } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { stepState } from "./stateLabels";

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
  const record = turnText(turn, source);
  if (!record) return undefined;
  return { kind: "text", thread: turn.thread, turn: turn.turn, source, title, command, record };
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
    turnState: turn.state,
    rows: turn.rows.length,
  };
  const output = useTurnText(turn, step.source, record);
  const [fromEnd] = useState(live);
  const [limit, setLimit] = useState(PAGE);
  const { shown, pieces, hidden } = textWindow(output.text, limit, fromEnd);
  const prose = step.kind === "thought";
  const failed = output.status === "failed";
  const loading = output.status === "loading";

  if (!output.text) {
    if (failed) return <ReadFailure onRetry={output.readMore} />;
    return (
      <Copy kind="note">
        {loading
          ? "Loading…"
          : live
            ? "No output yet."
            : record.cut
              ? "Connect to load this output."
              : "No output."}
      </Copy>
    );
  }

  function advance() {
    if (fromEnd) return;
    if (hidden) setLimit(Math.min(limit + PAGE, INLINE_LIMIT));
    else if (output.more && !output.full && output.live && output.status === "ready")
      output.readMore();
  }

  return (
    <>
      <OutputWell plain={prose} followEnd={fromEnd} onNearEnd={advance}>
        {hidden && fromEnd ? (
          <Button
            title="Earlier output in inspector"
            variant="ghost"
            size="compact"
            onPress={onInspect}
          />
        ) : null}
        {prose ? (
          <Markdown text={shown} />
        ) : (
          <View>
            {pieces.map((piece, index) => (
              <OutputText key={index}>{piece}</OutputText>
            ))}
          </View>
        )}
        {hidden ? (
          !fromEnd && limit >= INLINE_LIMIT ? (
            <Button
              title="Keep reading in inspector"
              variant="ghost"
              size="compact"
              onPress={onInspect}
            />
          ) : null
        ) : output.more && !failed ? (
          output.full ? (
            <Copy kind="note">Read the rest on your desktop.</Copy>
          ) : output.live ? (
            <Button
              title={loading ? "Loading more…" : "Load more"}
              variant="ghost"
              size="compact"
              loading={loading}
              onPress={output.readMore}
            />
          ) : (
            <Copy kind="note">Connect to load the rest.</Copy>
          )
        ) : null}
      </OutputWell>
      {failed ? <ReadFailure onRetry={output.readMore} /> : null}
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
  const { status, label } = stepState(step.state);
  const thought = step.kind === "thought";
  const running = thought ? live : status === "running";
  const line = telling(step.preview, status === "error" || status === "running");
  const summary = thought ? line?.replace(/[*#`]+/g, "") : line;

  function inspect() {
    const payload = thought
      ? inspectText(turn, step.source, step.title)
      : inspectText(turn, step.source, "Output", step.title);
    if (payload) onInspect(payload);
  }

  return (
    <DisclosureRow
      title={thought && live ? "Thinking" : step.title}
      summary={expanded ? undefined : summary}
      alert={label}
      status={running ? "running" : status}
      icon={thought ? "brain" : undefined}
      expanded={expanded}
      onPress={() => {
        if (!expanded) onExpand?.();
        onToggle?.();
        setExpanded(!expanded);
      }}
      onInspect={inspect}
    >
      <StepOutput turn={turn} step={step} live={running} onInspect={inspect} />
    </DisclosureRow>
  );
}
