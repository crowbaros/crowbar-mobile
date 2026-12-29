import { Fragment } from "react";
import { View } from "react-native";
import type { TextSource, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { Copy, MessageNote, SelectionMenu } from "../components/ui";
import { Changes } from "./Changes";
import { partKey, turnParts, turnText } from "./content";
import { Fold } from "./Fold";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { queuedStates } from "./stateLabels";
import { TextDetail } from "./TextDetail";
import { CopyTextButton, useTextCopy } from "./TurnCopy";
import { TurnImages } from "./TurnImages";
import { AnswerCopy, QueuedMessage, statusPill, TurnStatus } from "./TurnStatus";
import { UserMessage } from "./UserMessage";

function textOf(turn: Turn, source: TextSource) {
  return { ...turnText(turn, source)!, source };
}

export function TurnView({
  turn,
  onInspect,
  onExpandDisclosure,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpandDisclosure?: () => void;
}) {
  const parts = turnParts(turn);
  const message = textOf(turn, { type: "message" });
  const answer = textOf(turn, { type: "answer" });
  const copyAnswer = useTextCopy(turn, answer, "answer");
  const running = turn.state === "running";
  // While it is being written there is no whole answer to copy.
  const canCopy = !running && Boolean(turn.answer);
  const copyControl = canCopy ? <CopyTextButton copy={copyAnswer} place="below" /> : null;
  const besidePill = Boolean(statusPill(turn));
  const passages = parts.filter((part) => typeof part === "string" && part.trim());
  const lastPassage = parts.lastIndexOf(passages.at(-1) ?? "");
  const queued = turn.queued.filter((item) => queuedStates[item.state]);
  const hasAgentContent =
    parts.length > 0 ||
    answer.cut ||
    turn.images.length > 0 ||
    Boolean(turn.changes) ||
    queued.length > 0 ||
    turn.state !== "done" ||
    Boolean(turn.error);

  return (
    <View style={{ gap: spacing.md }}>
      <UserMessage turn={turn} source={message} onExpand={onExpandDisclosure}>
        {message.cut && (
          <TextDetail
            turn={turn}
            source={message.source}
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
          {parts.map((part, i) => {
            const key = partKey(part, i);
            const last = running && i === parts.length - 1;
            if (typeof part === "string")
              return (
                <Fragment key={key}>
                  <SelectionMenu title={canCopy ? copyAnswer.title : ""} onSelect={copyAnswer.run}>
                    <Markdown
                      text={part}
                      streaming={last}
                      turn={turn}
                      rowKey={key}
                      onResize={onExpandDisclosure}
                    />
                  </SelectionMenu>
                  {i === lastPassage && copyControl && !besidePill ? (
                    <AnswerCopy>{copyControl}</AnswerCopy>
                  ) : null}
                </Fragment>
              );
            if (part.type === "steer")
              return (
                <View key={key} style={{ gap: spacing.xs }}>
                  <UserMessage turn={turn} source={part} row={key} onExpand={onExpandDisclosure} />
                  <MessageNote icon="arrow.turn.down.right">Steered</MessageNote>
                </View>
              );
            return (
              <Fold
                key={key}
                part={part}
                turn={turn}
                live={last}
                onInspect={onInspect}
                onExpand={onExpandDisclosure}
              />
            );
          })}
          {answer.cut && (
            <TextDetail
              turn={turn}
              source={answer.source}
              label="Full answer"
              onInspect={onInspect}
            />
          )}
          <TurnImages turn={turn} />
          <Changes turn={turn} onInspect={onInspect} onExpand={onExpandDisclosure} />
          <TurnStatus turn={turn}>{copyControl}</TurnStatus>
          {queued.map((item) => (
            <QueuedMessage key={item.id} turn={turn} item={item} onExpand={onExpandDisclosure} />
          ))}
        </View>
      )}
    </View>
  );
}
