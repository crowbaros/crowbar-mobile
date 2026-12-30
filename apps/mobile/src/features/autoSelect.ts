import { useEffect } from "react";
import { useIsFocused } from "@react-navigation/native";
import type { Snapshot } from "@crowbar/contracts";
import { useHost, useMachineValue, useSession } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { autoSelectThread, closeAutoThread } from "../router/navigation";
import type { Screen } from "../router/routes";
import { useFocusedProject } from "./projectRequests";
import { rootSelection, threadExit, type ExitReason } from "./threadOrder";

export function useThreadExit() {
  const { machine } = useHost();
  const { showsSidebarNow } = useWorkspaceLayout();
  const { focused } = useFocusedProject();
  /** `last` is the newest list that had the thread, where it is gone by now. */
  return (id: string, reason: ExitReason, last?: Snapshot) =>
    threadExit(last ?? machine.getState().snapshot, id, reason, showsSidebarNow(), focused?.id);
}

export function useAutoSelect({ navigation, route }: Screen<"Threads">) {
  const threads = useMachineValue((state) => state.snapshot.threads);
  const projects = useMachineValue((state) => state.snapshot.projects);
  const { incoming } = useSession();
  const { metrics } = useWorkspaceLayout();
  const onScreen = useIsFocused();
  const { focused } = useFocusedProject();
  const { open, pending, settled } = rootSelection(
    { threads, projects },
    route.params?.archiving,
    focused?.id,
  );
  const wide = metrics.showSidebar;
  const target = wide && onScreen && !incoming ? open : null;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fill the navigator's empty detail pane beside a visible thread list, and empty it again when the list is all that fits
  useEffect(() => {
    if (!wide) closeAutoThread(navigation);
    if (target) autoSelectThread(navigation, target);
    else if (settled) navigation.setParams({ archiving: pending.length ? pending : undefined });
  }, [navigation, wide, target, settled, pending]);

  return { pending: open !== null };
}
