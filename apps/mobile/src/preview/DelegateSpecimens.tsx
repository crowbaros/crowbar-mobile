import { View } from "react-native";
import type { Task, Thread } from "@crowbar/contracts";
import { Copy, DelegateRow, HarnessMark, styles } from "../components/ui";
import { taskStanding } from "../features/delegates";
import { threadDetails } from "./details";
import { thread } from "./fixtures";

const now = Math.floor(Date.now() / 1000);
const task = (id: string, purpose: string, change: Partial<Task> = {}): Task => ({
  ...{ id, purpose, group: "g", position: 0, turn: "1", state: "done", start_status: null },
  ...{ instance: "codex", model: "gpt-6.3", effort: null, child: { thread: id, turn: "1" } },
  ...{ paired: null, waiting: false, independent: false, activity: null, excerpt: null },
  ...{ error: null, started: String(now - 95), ended: String(now - 5) },
  ...change,
});
const again = (change: Partial<Thread>) =>
  thread("again", "Again", { history: { turns: 2, closing: false, fork_of: null }, ...change });

const specimens: { task: Task; child?: Thread; offline?: true; selected?: true }[] = [
  {
    task: task("open", "Open beside its parent", { state: "working", activity: "Reading a file" }),
    selected: true,
  },
  {
    task: task("asks", "A question for you", {
      ...{ state: "working", waiting: true, activity: "Asks to run a command" },
    }),
  },
  {
    task: task("queued", "Not started yet", {
      ...{ state: "starting", start_status: "Waits for “Open beside its parent”", child: null },
    }),
  },
  { task: task("away", "Without a connection", { state: "working" }), offline: true },
  {
    task: task("paired", "On another machine, with a long name that needs a second line", {
      ...{ state: "working", paired: { machine: "Workshop", state: "Awaiting confirmation" } },
    }),
  },
  { task: task("done", "Finished", { excerpt: "Nothing is missing." }) },
  { task: task("goes-on", "Asked again"), child: again({ working: true }) },
  {
    task: task("again", "Failed when asked again"),
    child: again({ unread: true, details: threadDetails({ last_turn: "failed" }) }),
  },
  { task: task("gone", "Its thread was deleted", { child: null, excerpt: "Two names differ." }) },
  { task: task("failed", "Failed", { state: "failed", error: "The harness stopped." }) },
  { task: task("cut", "Interrupted", { state: "interrupted" }) },
  { task: task("stopped", "Stopped", { state: "stopped" }) },
];

export function DelegateSpecimens() {
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        Delegates
      </Copy>
      <View>
        {specimens.map(({ task, child, offline, selected }) => (
          <DelegateRow
            key={task.id}
            {...taskStanding(task, child, !offline, now * 1000)}
            mark={<HarnessMark kind="codex" name="Codex" size={14} tone="muted" />}
            title={task.purpose!}
            selected={selected}
            onPress={task.child ? () => {} : undefined}
          />
        ))}
      </View>
    </View>
  );
}
