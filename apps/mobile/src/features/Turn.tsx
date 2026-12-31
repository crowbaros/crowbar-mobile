import { Fragment } from "react";
import { View } from "react-native";
import type { TextSource, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import { Copy, MessageNote, SelectionMenu } from "../components/ui";
import { Changes } from "./Changes";
import { agentImages, partKey, passageAt, turnParts, turnText } from "./content";
import { showsFailure } from "./failure";
import { Fold } from "./Fold";
import { ReplyMenu } from "./forking";
import type { InspectorPayload } from "./Inspector";
import { isReply } from "./latestReply";
import { Markdown } from "./Markdown";
import { MatchNote, useMatchIn } from "./MatchNote";
import { QuoteAnswer, useQuote } from "./quoting";
import { localTime } from "./localTime";
import { isLeftOver } from "./stateLabels";
import { steerPart } from "./steerPart";
import { TextDetail } from "./TextDetail";
import { CopyTextButton, useTextCopy } from "./TurnCopy";
import { TurnFailure } from "./TurnFailure";
import { TurnImages } from "./TurnImages";
import { AnswerCopy, QueuedMessages, statusPill, TurnStatus } from "./TurnStatus";
import { UserMessage } from "./UserMessage";
import { TurnTasks } from "./TurnTasks";
import { useTurnTasks } from "./useTasks";
import { useToday } from "./useToday";

const MESSAGE = { type: "message" } as const;

function textOf(turn: Turn, source: TextSource) {
  return { ...turnText(turn, source)!, source };
}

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
  const groups = useTurnTasks(turn);
  const today = useToday();
  const started = turn.details?.started ?? null;
  const sent = started === null ? undefined : localTime(started, today);
  const message = textOf(turn, { type: "message" });
  const answer = textOf(turn, { type: "answer" });
  const copyAnswer = useTextCopy(turn, answer, "answer");
  const running = turn.state === "running";
  const failed = showsFailure(turn);
  // While it is being written there is no whole answer to copy.
  const canCopy = !running && Boolean(turn.answer);
  const quote = useQuote();
  const copyControl = canCopy ? (
    <>
      <CopyTextButton copy={copyAnswer} place="below" />
      <QuoteAnswer turn={turn} source={answer} />
      {isReply(turn) && <ReplyMenu turn={turn} text={answer.text} />}
    </>
  ) : null;
  const besidePill = Boolean(statusPill(turn));
  const passages = parts.filter((part) => typeof part === "string" && part.trim());
  const lastPassage = parts.lastIndexOf(passages.at(-1) ?? "");
  const passage = useMatchIn(turn, { type: "reply" });
  const matchedAt = passage && passageAt(turn, passage.offset);
  const hasAgentContent =
    parts.length > 0 ||
    groups.length > 0 ||
    answer.cut ||
    agentImages(turn).length > 0 ||
    Boolean(turn.changes) ||
    turn.queued.some(isLeftOver) ||
    turn.state !== "done" ||
    Boolean(turn.error);

  return (
    <View style={{ gap: spacing.md }}>
      <View style={{ gap: spacing.xs }}>
        <UserMessage
          turn={turn}
          source={message}
          attachments={turn.attachments}
          part={MESSAGE}
          failed={failed ? turn : undefined}
          onInspect={onInspect}
          onExpand={onExpandDisclosure}
          onShorten={onShortenMessage}
        >
          {message.cut && (
            <TextDetail
              turn={turn}
              source={message.source}
              label="Full message"
              onInspect={onInspect}
            />
          )}
        </UserMessage>
        {sent ? <MessageNote spoken={`Sent ${sent}`}>{sent}</MessageNote> : null}
      </View>
      {hasAgentContent && (
        <View
          style={{
            gap: spacing.sm + 2,
            paddingBottom: spacing.xs + 1,
            // With `AnswerCopy`, what the run capsule gives up at the end, so the text stays put.
            marginBottom: running ? -spacing.sm : 0,
          }}
        >
          <Copy kind="note" tone="agent">
            Agent
          </Copy>
          {parts.map((part, i) => {
            const key = partKey(part, i);
            const last = running && i === parts.length - 1;
            if (typeof part === "string")
              return (
                <Fragment key={key}>
                  {passage && key === matchedAt && <MatchNote passage={passage} />}
                  <SelectionMenu
                    title={canCopy ? copyAnswer.title : ""}
                    onSelect={copyAnswer.run}
                    onQuote={quote}
                  >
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
                  <UserMessage
                    turn={turn}
                    source={{ text: part.text }}
                    attachments={part.attachments}
                    row={key}
                    part={steerPart(turn, part)}
                    onInspect={onInspect}
                    onExpand={onExpandDisclosure}
                  />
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
          {passage && !matchedAt && <MatchNote passage={passage} />}
          {answer.cut && (
            <TextDetail
              turn={turn}
              source={answer.source}
              label="Full answer"
              onInspect={onInspect}
            />
          )}
          <TurnTasks thread={turn.thread} groups={groups} />
          <TurnImages turn={turn} />
          <Changes turn={turn} onInspect={onInspect} onExpand={onExpandDisclosure} />
          {failed ? (
            <TurnFailure turn={turn} onExpand={onExpandDisclosure} />
          ) : (
            <TurnStatus turn={turn}>{copyControl}</TurnStatus>
          )}
          {turn.queued.length > 0 && (
            <QueuedMessages turn={turn} onInspect={onInspect} onExpand={onExpandDisclosure} />
          )}
        </View>
      )}
    </View>
  );
}
