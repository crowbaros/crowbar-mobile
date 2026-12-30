import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MachineClient, RunPlace } from "@crowbar/client-runtime";
import type { Snapshot } from "@crowbar/contracts";
import { useSession } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { paneAfter } from "./paneRules";
import type { PaneView } from "./projectMenu";

export interface OpenAction {
  readonly id: string;
  readonly command: string;
}

/** Outside the pane, which is mounted anew between column and sheet. */
export interface ProjectPane {
  readonly project: string;
  readonly view: PaneView;
  /** The action that is open, with the command as the person was shown it. */
  readonly action?: OpenAction;
  /** None until the person has chosen, where there is a choice. */
  readonly copy?: RunPlace;
  readonly query: string;
  /** Notes that are shown whole. */
  readonly whole: readonly string[];
  /** Kinds of notes that are shown to their last one. */
  readonly all: readonly string[];
}

export type ChangePane = (
  change: Partial<Pick<ProjectPane, "action" | "copy" | "query" | "whole" | "all">>,
) => void;

const PaneContext = createContext<{
  readonly pane: ProjectPane | null;
  readonly setPane: (next: ProjectPane | null) => void;
  readonly change: ChangePane;
} | null>(null);

const openProjects = ({ projects }: Snapshot) =>
  projects.flatMap(({ id, details }) => (details?.archived ? [] : [id]));

const never = () => () => {};

export function ProjectPaneProvider({
  openThread,
  children,
}: {
  readonly openThread: string | null;
  readonly children: ReactNode;
}) {
  const { machine } = useSession();
  const [scope, setScope] = useState<{
    readonly machine: MachineClient | undefined;
    readonly beside: string | null;
    readonly pane: ProjectPane | null;
  }>({ machine, beside: null, pane: null });
  const snapshot = useSyncExternalStore(machine?.subscribe ?? never, () => {
    if (!machine) return JSON.stringify([null, []]);
    const { snapshot: shown, transport, registration } = machine.getState();
    const beside = shown.threads.find(({ id }) => id === openThread)?.project ?? null;
    const offered = transport !== "revoked" && registration.features.includes("projects");
    // As text, so that a streamed word renders nothing here.
    return JSON.stringify([beside, offered ? openProjects(shown) : []]);
  });
  const [beside, open] = JSON.parse(snapshot) as [string | null, string[]];
  const pane = scope.machine === machine ? paneAfter(scope.pane, scope.beside, beside, open) : null;
  if (scope.machine !== machine || scope.beside !== beside || scope.pane !== pane)
    setScope({ machine, beside, pane });

  const project = pane?.project;
  const view = pane?.view;
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read a project from the desktop while its pane is open, which outlives each mount in the column or the sheet
  useEffect(() => {
    if (!machine || !project || !view) return;
    return (view === "actions" ? machine.actions : machine.notes).watch(project);
  }, [machine, project, view]);

  const setPane = (next: ProjectPane | null) => setScope((now) => ({ ...now, pane: next }));
  const change: ChangePane = (part) =>
    setScope((now) => (now.pane ? { ...now, pane: { ...now.pane, ...part } } : now));
  return <PaneContext.Provider value={{ pane, setPane, change }}>{children}</PaneContext.Provider>;
}

export function usePane() {
  const value = useContext(PaneContext);
  if (!value) throw new Error("ProjectPaneProvider missing");
  return value;
}

/** Opens a project's actions or notes, from beside a thread or without one. */
export function useProjectPane() {
  const { pane, setPane } = usePane();
  const { closeInspectorAndRun, closeSidebar } = useWorkspaceLayout();
  return {
    pane,
    open(project: string, view: PaneView, action?: OpenAction) {
      const next = { project, view, action, query: "", whole: [], all: [] };
      if (!pane) return closeInspectorAndRun(() => setPane(next));
      closeSidebar();
      if (pane.project !== project || pane.view !== view) setPane(next);
    },
  };
}
