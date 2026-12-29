import type { ReactNode } from "react";
import { View } from "react-native";
import type { Queued, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { MessageNote, Notice, StatusPill } from "../components/ui";
import type { TurnRef } from "./disclosures";
import { queuedStates, turnStanding } from "./stateLabels";
import { UserMessage } from "./UserMessage";

/** How the turn stands, and its copy control. Both share one line, so a turn does not move as it ends. */
export function TurnStatus({
  turn,
  children,
}: {
  readonly turn: Pick<Turn, "state" | "error">;
  readonly children?: ReactNode;
}) {
  const standing = turnStanding(turn);
  const working = standing?.tone === "working";
  const pill = standing && "label" in standing && (working || !standing.text) ? standing : null;
  const error = standing && !pill ? standing : null;
  const line = pill || children;
  return (
    <>
      {error?.text ? (
        <Notice text={error.text} tone={error.tone === "warn" ? "warn" : "error"} />
      ) : null}
      {line ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            minHeight: 44,
            marginVertical: -5,
            gap: spacing.md,
          }}
        >
          {pill ? (
            <View>
              <StatusPill
                label={pill.label}
                tone={working ? "working" : "neutral"}
                dot={working ? "working" : undefined}
                icon={pill.icon}
              />
            </View>
          ) : null}
          {children}
        </View>
      ) : null}
      {working && turn.error ? <Notice text={turn.error} /> : null}
    </>
  );
}

export function QueuedMessage({
  turn,
  item: { id, text, state },
  onExpand,
}: {
  readonly turn: TurnRef;
  readonly item: Queued;
  readonly onExpand?: () => void;
}) {
  const standing = queuedStates[state];
  if (!standing) return null;
  return (
    <View style={{ gap: spacing.xs }}>
      <UserMessage turn={turn} source={{ text }} row={"queued:" + id} onExpand={onExpand} />
      <MessageNote icon={standing.icon} tone={standing.tone}>
        {standing.label}
      </MessageNote>
    </View>
  );
}
