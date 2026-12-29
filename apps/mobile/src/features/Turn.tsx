import { View } from "react-native";
import type { Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { Copy, Notice, StatusPill } from "../components/ui";
import { Changes } from "./Changes";
import { partKey, turnParts } from "./content";
import { Fold } from "./Fold";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { TextDetail } from "./TextDetail";
import { TurnImages } from "./TurnImages";
import { UserMessage } from "./UserMessage";

export function TurnView({
  turn,
  onInspect,
  onExpandDisclosure,
  onShortenMessage,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpandDisclosure?: () => void;
  readonly onShortenMessage?: () => void;
}) {
  const parts = turnParts(turn);
  const rowKey = `${turn.thread}:${turn.turn}`;
  const hasAgentContent =
    parts.length > 0 ||
    turn.cut.some((s) => s.type === "answer") ||
    turn.images.length > 0 ||
    Boolean(turn.changes) ||
    turn.queued.length > 0 ||
    turn.state !== "done" ||
    Boolean(turn.error);

  return (
    <View style={{ gap: spacing.md }}>
      <UserMessage
        text={turn.message}
        rowKey={rowKey}
        onExpand={onExpandDisclosure}
        onShorten={onShortenMessage}
      >
        {turn.cut.some((s) => s.type === "message") && (
          <TextDetail
            turn={turn}
            source={{ type: "message" }}
            label="Full message"
            onInspect={onInspect}
          />
        )}
      </UserMessage>
      {hasAgentContent && (
        <View style={{ gap: spacing.sm + 2, paddingBottom: spacing.xs + 1 }}>
          <Copy kind="note" tone="agent">
            Agent
          </Copy>
          {parts.map((part, i) =>
            typeof part === "string" ? (
              <Markdown
                key={partKey(part, i)}
                text={part}
                streaming={turn.state === "running" && i === parts.length - 1}
                rowKey={`${rowKey}:${i}`}
                onResize={onExpandDisclosure}
              />
            ) : (
              <Fold
                key={partKey(part, i)}
                part={part}
                turn={turn}
                live={turn.state === "running" && i === parts.length - 1}
                onInspect={onInspect}
                onExpand={onExpandDisclosure}
              />
            ),
          )}
          {turn.cut.some((s) => s.type === "answer") && (
            <TextDetail
              turn={turn}
              source={{ type: "answer" }}
              label="Full answer"
              onInspect={onInspect}
            />
          )}
          <TurnImages turn={turn} />
          <Changes turn={turn} onInspect={onInspect} onExpand={onExpandDisclosure} />
          {turn.queued.map((item) => (
            <Copy key={item.id} kind="note">
              {item.state} · {item.text}
            </Copy>
          ))}
          {turn.state !== "done" && (
            <StatusPill
              label={turn.state === "running" ? "Working…" : turn.state}
              tone={turn.state === "running" ? "working" : "neutral"}
              dot={turn.state === "running" ? "working" : undefined}
            />
          )}
          {turn.error && <Notice text={turn.error} />}
        </View>
      )}
    </View>
  );
}
