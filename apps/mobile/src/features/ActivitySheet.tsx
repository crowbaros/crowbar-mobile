import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { canStop } from "@crowbar/client-runtime";
import {
  Copy,
  IconButton,
  ListRow,
  ListSection,
  Notice,
  Page,
  SwipeableRow,
  type SwipeAction,
} from "../components/ui";
import { spacing, useTheme } from "../design/tokens";
import { useHost, useMachineValue } from "../layout/session";
import type { Screen } from "../router/routes";
import { activityReader, type RunningCommand, type WaitingMessage } from "./activity";
import { openingWords, telling } from "./content";
import { ownWords } from "./messageParts";
import { MissedNotice } from "./MissedNotice";
import { useAccessProblem } from "./ModelSheet";
import { heldLabel, queuedStanding } from "./stateLabels";
import { useStop, useStops } from "./stops";
import { useQueueHeld } from "./useQueueHeld";
import { useWaits, Waits } from "./Waits";

/** Messages that wait, commands that run beside the turn and what starts a turn later, each with its own way to end it. */
export function ActivitySheet({ route }: Screen<"Activity">) {
  const { thread: id } = route.params;
  const open = useMachineValue((state) =>
    state.snapshot.threads.some((thread) => thread.id === id && !thread.archived),
  );
  // Lever holds the waits of an archived thread and keeps them.
  const { waits } = useWaits(id);
  if (!open && waits?.length) {
    return (
      <Page>
        <Waits thread={id} />
      </Page>
    );
  }
  if (!open) {
    return (
      <View style={{ padding: spacing.lg }}>
        <Notice
          tone="info"
          text="This thread is no longer open, so there is nothing to take back or stop here."
        />
      </View>
    );
  }
  return <ThreadActivity key={id} thread={id} />;
}

function ThreadActivity({ thread }: { readonly thread: string }) {
  const [read] = useState(() => activityReader(thread));
  const { messages, commands } = useMachineValue((state) => read(state.snapshot.turns));
  const problem = useAccessProblem();
  const { stops, offered, live } = useStops();
  const { waits } = useWaits(thread);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell the stop store that its notice was on screen once the sheet closes
  useEffect(() => () => stops.forgetMissed(thread), [stops, thread]);

  const waiting = messages.filter(({ item }) => item.state === "queued");
  // The Agent already has these, or is about to. They are no turns of their own to take back.
  const leaving = messages.filter(({ item }) => item.state !== "queued");
  const hold = useQueueHeld(thread);

  return (
    <Page>
      {problem ? <Notice tone="info" text={problem} /> : null}
      <MissedNotice thread={thread} />
      {hold ? <Notice tone="info" text={heldLabel(hold)} /> : null}
      {waiting.length > 0 ? (
        <ListSection
          title={live ? "Queued messages" : "Last seen waiting"}
          footer={
            offered
              ? `Each one goes out as its own turn. Swipe a message to take it back.${
                  // This device deleted its copies once the host had the message.
                  waiting.some(({ item }) => item.attachments?.length)
                    ? " Its attachments go with it, so attach them again if you still need them."
                    : ""
                }`
              : undefined
          }
        >
          {waiting.map((message) => (
            <MessageRow key={message.item.id} thread={thread} message={message} />
          ))}
        </ListSection>
      ) : null}
      {leaving.length > 0 ? (
        <ListSection title={live ? "Being sent" : "Last seen being sent"}>
          {leaving.map((message) => (
            <MessageRow key={message.item.id} thread={thread} message={message} />
          ))}
        </ListSection>
      ) : null}
      {commands.length > 0 ? (
        <ListSection title={live ? "Background commands" : "Last seen running"}>
          {commands.map((command) => (
            <CommandRow key={command.work.id} thread={thread} command={command} />
          ))}
        </ListSection>
      ) : null}
      <Waits thread={thread} />
      {messages.length + commands.length === 0 && waits?.length === 0 ? (
        <Copy kind="note">
          {live
            ? "Nothing is waiting or running in the background."
            : "Nothing was waiting or running when last seen."}
        </Copy>
      ) : null}
    </Page>
  );
}

function MessageRow({
  thread,
  message: { turn, item },
}: {
  readonly thread: string;
  readonly message: WaitingMessage;
}) {
  const theme = useTheme();
  const waits = item.state === "queued";
  const { live } = useHost();
  const { offered, underWay, problem, ask } = useStop(
    waits ? { kind: "message", thread, turn, id: item.id } : undefined,
  );
  const files = item.attachments?.length ?? 0;
  const attached = files > 0 ? `${files} ${files === 1 ? "attachment" : "attachments"}` : undefined;
  // What comes next is only known while live.
  const standing = waits || !live ? undefined : queuedStanding(item.state, "running")?.label;
  const takeBack = { id: "take-back", label: "Take back", icon: "arrow.uturn.backward" };
  const actions: SwipeAction[] =
    offered && !underWay ? [{ ...takeBack, tone: "danger", onPress: ask }] : [];
  // For a pointer, and for whoever holds the row instead of swiping it.
  const menu = actions.map(({ id, label, icon }) => ({
    id,
    title: label,
    icon,
    destructive: true,
  }));
  return (
    <SwipeableRow
      actions={actions}
      menuItems={menu}
      onMenuSelect={ask}
      disabled={actions.length === 0}
    >
      <ListRow
        title={ownWords(item.text) || attached || "Empty message"}
        subtitle={
          underWay ? "Taking back…" : (problem ?? standing ?? (item.text ? attached : undefined))
        }
        trailing={underWay ? <ActivityIndicator color={theme.text.muted} /> : undefined}
      />
    </SwipeableRow>
  );
}

function CommandRow({
  thread,
  command: { turn, work, subagent },
}: {
  readonly thread: string;
  readonly command: RunningCommand;
}) {
  const stoppable = canStop(work);
  const { offered, underWay, problem, ask } = useStop(
    stoppable ? { kind: "command", thread, turn, id: work.id } : undefined,
  );
  const said = telling(work.preview, stoppable);
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1 }}>
        <ListRow
          title={work.title}
          subtitle={underWay ? "Stopping…" : (problem ?? (stoppable ? (subagent ?? said) : said))}
        />
      </View>
      {/* Beside the row, which is one element to VoiceOver and would hide a button inside it. */}
      {offered ? (
        <View style={{ paddingRight: spacing.sm }}>
          <IconButton
            icon="stop.fill"
            accessibilityLabel={`Stop command, ${openingWords(work.title)}`}
            variant="quiet"
            inSheet
            loading={underWay}
            onPress={ask}
          />
        </View>
      ) : null}
    </View>
  );
}
