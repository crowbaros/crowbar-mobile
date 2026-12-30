import type { MenuItem } from "../components/ui";
import { useHost, useMachineValue } from "../layout/session";
import { runningLabel } from "./ActionNotice";
import { useActions } from "./ProjectActions";
import { paneItems, paneViewOf } from "./projectMenu";
import { useProjectPane } from "./projectPane";

const NONE: MenuItem[] = [];

/** The project's part of its thread's menu. `choose` says whether the item was one of these. */
export function useProjectMenu(project: string | null | undefined) {
  const { machine, live } = useHost();
  const { open } = useProjectPane();
  const running = runningLabel(useActions(machine, project ?? ""), live);
  const name = useMachineValue(({ snapshot, registration, transport }) => {
    if (transport === "revoked" || !registration.features.includes("projects")) return undefined;
    const found = snapshot.projects.find(({ id }) => id === project);
    return found?.details?.archived ? undefined : found?.name;
  });
  const items = name === undefined ? NONE : paneItems(name, running);
  function choose(item: string) {
    const view = paneViewOf(item);
    if (!project || !view) return false;
    open(project, view);
    return true;
  }
  return { items, choose };
}
