import { useSyncExternalStore } from "react";
import { Alert, View } from "react-native";
import { isActive, type MachineClient, type TaskGroup } from "@crowbar/client-runtime";
import type { Task } from "@crowbar/contracts";
import { spacing, useTheme, type Appearance } from "../design/tokens";
import { Copy, DelegateRow, HarnessMark, MoreButton, type MenuItem } from "../components/ui";
import { useAccess, useMachineValue } from "../layout/session";
import { taskStanding, taskTitle, waitsFor } from "./delegates";
import { useArchived } from "./disclosures";
import { useEnding, useTaskEndings } from "./endings";
import { groupQuestion, groupStop, groupStopLabel, type GroupStop } from "./groupStop";
import { useDelegates } from "./useTasks";
import { useToday } from "./useToday";

/** What a turn gave to delegates. Lever says no place in the text for them, so they follow it. */
export function TurnTasks({
  thread,
  groups,
}: {
  readonly thread: string;
  readonly groups: readonly TaskGroup[];
}) {
  return groups.map((group) => <Group key={group.id} thread={thread} group={group} />);
}

const ONE = "task:";
const GROUP = "group:";

/** The group can grow, and jobs can start, while its menu or this question is up. */
function stopGroup(
  machine: MachineClient,
  { thread, id }: { readonly thread: string; readonly id: string },
  agreed: Pick<GroupStop, "tasks" | "jobs">,
  mode: Appearance,
  onAgreed: () => void,
) {
  const tasks = machine.tasks.all(thread)?.filter(({ group }) => group === id) ?? [];
  const now = groupStop(machine.getState().snapshot, tasks);
  const question = groupQuestion(now, agreed);
  if (!question) return onAgreed();
  Alert.alert(
    "Stop this group?",
    question,
    [
      {
        text: "Stop group",
        style: "destructive",
        onPress: () => stopGroup(machine, { thread, id }, now, mode, onAgreed),
      },
      { text: "Cancel", style: "cancel" },
    ],
    { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
  );
}

const waitsToStart = ({ state, child, paired, start_status }: Task) =>
  state === "starting" && !child && !paired && start_status !== null;

function Group({ thread, group }: { readonly thread: string; readonly group: TaskGroup }) {
  const { id, tasks } = group;
  const { offered, underWay, problem, ask } = useEnding({ kind: "group", thread, id });
  const archived = useArchived(thread);
  const { machine } = useAccess();
  const { mode } = useTheme();
  const whole = useSyncExternalStore(machine.tasks.subscribe, () =>
    machine.tasks.isWhole(thread, id),
  );
  const unfinished = tasks.filter((task) => isActive(task) && !task.independent);
  const waiting = tasks.filter(waitsToStart);
  const single = useTaskEndings(
    thread,
    waiting.map((task) => task.id),
  );
  const heading = `${tasks.length} ${tasks.length === 1 ? "delegate" : "delegates"}`;
  const items: MenuItem[] = [
    // An open menu keeps its items, so each says which task it was for.
    ...waiting.map((task) => ({
      id: ONE + task.id,
      title: `Stop “${taskTitle(task)}”`,
      subtitle: "Tasks that need its result won’t start.",
      icon: "stop",
      disabled: single.underWay.includes(task.id),
    })),
    ...(whole && unfinished.length > 0
      ? [
          {
            // An open menu keeps its items, so this one says what the person was shown.
            id: GROUP + JSON.stringify(unfinished.map((task) => task.id)),
            title: "Stop group",
            subtitle: groupStopLabel(tasks),
            icon: "stop.fill",
            destructive: true,
          },
        ]
      : []),
  ];
  const stopping = underWay || single.underWay.length > 0;
  const failure = problem ?? single.problem;
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
        <Copy kind="note" style={{ flex: 1 }}>
          {stopping ? `${heading} · Stopping…` : heading}
        </Copy>
        {offered && !archived && !underWay && items.length > 0 ? (
          <MoreButton
            label={`More for ${heading}`}
            place="beside"
            items={items}
            onSelect={(item) => {
              if (item.startsWith(ONE)) return single.ask(item.slice(ONE.length));
              const shown = JSON.parse(item.slice(GROUP.length)) as string[];
              stopGroup(machine, { thread, id }, { tasks: shown, jobs: [] }, mode, ask);
            }}
          />
        ) : null}
      </View>
      {failure ? (
        <View style={{ paddingBottom: spacing.sm }}>
          <Copy kind="note">{failure}</Copy>
        </View>
      ) : null}
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </View>
  );
}

function TaskRow({ task }: { readonly task: Task }) {
  const { live } = useAccess();
  const today = useToday();
  const delegates = useDelegates();
  const child = useMachineValue(({ snapshot }) =>
    task.child ? snapshot.threads.find(({ id }) => id === task.child!.thread) : undefined,
  );
  // Another thread of the same harness knows its mark too.
  const details = useMachineValue(
    ({ snapshot }) =>
      child?.details ??
      snapshot.threads.find(({ instance, details }) => instance === task.instance && details)
        ?.details,
  );
  const needs = useMachineValue(({ snapshot }) => waitsFor(snapshot.threads, child?.id));
  const standing = taskStanding(task, child, live, today, needs);
  const { status, since, tone, active, line, spoken } = standing;
  const later = !isActive(task) && task.child && task.child.turn !== "1";
  return (
    <DelegateRow
      mark={
        <HarnessMark
          kind={details?.mark?.kind}
          name={details?.harness ?? task.instance}
          size={14}
          tone="muted"
        />
      }
      title={taskTitle(task)}
      status={status}
      since={since}
      tone={tone}
      active={active}
      line={line}
      spoken={spoken}
      selected={child !== undefined && delegates?.open === child.id}
      onPress={
        child && delegates
          ? () => delegates.onOpen(child.id, later ? task.child!.turn : undefined)
          : undefined
      }
    />
  );
}
