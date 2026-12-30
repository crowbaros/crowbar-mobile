import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import type { Queued, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { MessageNote, Notice, StatusPill } from "../components/ui";
import { useHost } from "../layout/session";
import { threadQueueHold, type QueueHold } from "./failure";
import type { InspectorPayload } from "./Inspector";
import { queuedStanding, turnStanding } from "./stateLabels";
import { UserMessage } from "./UserMessage";

/**
 * Under the answer's last passage and nearer to it than to what follows, so it cannot seem to copy a
 * notice or the changed files. With the gap above it, it is as tall as the run capsule, which goes as
 * it comes, so the text stays where it is when a turn ends.
 */
export function AnswerCopy({ children }: { readonly children: ReactNode }) {
  return <View style={{ flexDirection: "row", minHeight: 44, marginTop: -10 }}>{children}</View>;
}

export function statusPill(turn: Pick<Turn, "state" | "error">) {
  const standing = turnStanding(turn);
  if (!standing || !("label" in standing)) return null;
  return standing.text ? null : standing;
}

/** How the turn stands. A pill shares its line with the copy control, which then needs none of its own. */
export function TurnStatus({
  turn,
  children,
}: {
  readonly turn: Pick<Turn, "state" | "error">;
  readonly children?: ReactNode;
}) {
  const standing = turnStanding(turn);
  const pill = statusPill(turn);
  const error = pill ? null : standing;
  return (
    <>
      {error?.text ? (
        <Notice text={error.text} tone={error.tone === "warn" ? "warn" : "error"} />
      ) : null}
      {pill ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            minHeight: 44,
            marginVertical: -5,
            gap: spacing.md,
          }}
        >
          <View>
            <StatusPill label={pill.label} icon={pill.icon} />
          </View>
          {children}
        </View>
      ) : null}
    </>
  );
}

export function QueuedMessage({
  turn,
  item: { id, text, state, attachments },
  hold,
  onInspect,
  onExpand,
}: {
  readonly turn: Turn;
  readonly item: Queued;
  readonly hold: QueueHold | undefined;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const standing = queuedStanding(state, turn.state, hold);
  if (!standing) return null;
  return (
    <View style={{ gap: spacing.xs }}>
      <UserMessage
        turn={turn}
        source={{ text }}
        attachments={attachments}
        row={"queued:" + id}
        onInspect={onInspect}
        onExpand={onExpand}
      />
      <MessageNote icon={standing.icon} tone={standing.tone}>
        {standing.label}
      </MessageNote>
    </View>
  );
}

export function QueuedMessages({
  turn,
  ...rest
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const { machine } = useHost();
  const hold = useSyncExternalStore(machine.subscribe, () => threadQueueHold(machine, turn.thread));
  return turn.queued.map((item) => (
    <QueuedMessage key={item.id} turn={turn} item={item} hold={hold} {...rest} />
  ));
}
