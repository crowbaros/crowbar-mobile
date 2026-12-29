import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import type { Queued, State, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { MessageNote, Notice, StatusPill } from "../components/ui";
import type { TurnRef } from "./disclosures";
import { useHost } from "../layout/session";
import { queuedStanding, turnStanding } from "./stateLabels";
import { UserMessage } from "./UserMessage";

/**
 * Under the answer's last passage and nearer to it than to what follows, so it cannot seem to copy a
 * notice or the changed files. As tall as the Working pill's line, so a turn does not move as it ends.
 */
export function AnswerCopy({ children }: { readonly children: ReactNode }) {
  return <View style={{ flexDirection: "row", minHeight: 44, marginTop: -10 }}>{children}</View>;
}

export function statusPill(turn: Pick<Turn, "state" | "error">) {
  const standing = turnStanding(turn);
  if (!standing || !("label" in standing)) return null;
  return standing.tone === "working" || !standing.text ? standing : null;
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
  const working = standing?.tone === "working";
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
            <StatusPill
              label={pill.label}
              tone={working ? "working" : "neutral"}
              dot={working ? "working" : undefined}
              icon={pill.icon}
            />
          </View>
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
  newest,
  onExpand,
}: {
  readonly turn: TurnRef & Pick<Turn, "state">;
  readonly item: Queued;
  /** How the thread's newest turn stands. */
  readonly newest: State;
  readonly onExpand?: () => void;
}) {
  const standing = queuedStanding(state, turn.state, newest);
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

export function QueuedMessages({
  turn,
  onExpand,
}: {
  readonly turn: Turn;
  readonly onExpand?: () => void;
}) {
  const { machine } = useHost();
  const newest = useSyncExternalStore(
    machine.subscribe,
    () =>
      machine
        .getState()
        .snapshot.turns.filter((row) => row.thread === turn.thread)
        .at(-1)?.state,
  );
  return turn.queued.map((item) => (
    <QueuedMessage
      key={item.id}
      turn={turn}
      item={item}
      newest={newest ?? turn.state}
      onExpand={onExpand}
    />
  ));
}
