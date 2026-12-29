import { useEffect } from "react";
import { useIsFocused } from "@react-navigation/native";
import { useHost, useMachineValue, useSession } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { autoSelectThread, closeAutoThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { rootSelection, threadExit, type ExitReason } from "./threadOrder";

export function useThreadExit() {
  const { machine } = useHost();
  const { showsSidebarNow } = useWorkspaceLayout();
  return (id: string, reason: ExitReason) =>
    threadExit(machine.getState().snapshot, id, reason, showsSidebarNow());
}

export function useAutoSelect({ navigation, route }: Screen<"Threads">) {
  const threads = useMachineValue((state) => state.snapshot.threads);
  const projects = useMachineValue((state) => state.snapshot.projects);
  const { incoming } = useSession();
  const { metrics } = useWorkspaceLayout();
  const focused = useIsFocused();
  const { open, pending, settled } = rootSelection({ threads, projects }, route.params?.archiving);
  const wide = metrics.showSidebar;
  const target = wide && focused && !incoming ? open : null;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fill the navigator's empty detail pane beside a visible thread list, and empty it again when the list is all that fits
  useEffect(() => {
    if (!wide) closeAutoThread(navigation);
    if (target) autoSelectThread(navigation, target);
    else if (settled) navigation.setParams({ archiving: pending.length ? pending : undefined });
  }, [navigation, wide, target, settled, pending]);

  return { pending: open !== null };
}
