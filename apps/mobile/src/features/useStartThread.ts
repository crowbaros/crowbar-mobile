import { hasDraft } from "@crowbar/client-runtime";
import { useHost } from "../layout/session";
import { useFocusedProject } from "./projectRequests";
import { startFromList } from "./startInProject";

/** New thread without a project of its own starts in the focused one. One that was begun stays put. */
export function useStartThread(open: () => void) {
  const { machine } = useHost();
  const { focused } = useFocusedProject();
  return () => {
    if (focused && !hasDraft(machine.getState().drafts, "new")) startFromList(machine, focused.id);
    open();
  };
}
