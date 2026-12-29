import { useEffect } from "react";
import { useIsFocused } from "@react-navigation/native";
import { useMachine, useSession } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { autoSelectThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { rootSelection, threadExit } from "./threadOrder";

export function useThreadExit() {
  const { machine } = useMachine();
  const { metrics } = useWorkspaceLayout();
  return (id: string, reason: "archive" | "unread") =>
    threadExit(machine.getState().snapshot, id, reason, metrics.showSidebar);
}

export function useAutoSelect({ navigation, route }: Screen<"Threads">) {
  const { snapshot } = useMachine();
  const { incoming } = useSession();
  const { metrics } = useWorkspaceLayout();
  const focused = useIsFocused();
  const { open, archived } = rootSelection(snapshot, route.params?.archiving);
  const target = metrics.showSidebar && focused && !incoming ? open : null;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fill the navigator's empty detail pane beside a visible thread list
  useEffect(() => {
    if (target) autoSelectThread(navigation, target);
    else if (archived) navigation.setParams({ archiving: undefined });
  }, [navigation, target, archived]);

  return { pending: open !== null };
}
