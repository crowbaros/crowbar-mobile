import { useMachineValue } from "../layout/session";
import { Inspector, useWorkspaceLayout } from "../layout/workspace";
import { ProjectActions } from "./ProjectActions";
import { ProjectNotes } from "./ProjectNotes";
import { usePane, type ChangePane, type ProjectPane } from "./projectPane";

const TITLES = { actions: "Actions", notes: "Notes" } as const;

/** Shows a project's actions or notes, whatever thread is open beside them. */
export function ProjectInspector({
  onOpenThread,
}: {
  readonly onOpenThread: (thread: string, turn: string) => void;
}) {
  const { pane, setPane, change } = usePane();
  const name = useMachineValue(
    ({ snapshot }) => snapshot.projects.find(({ id }) => id === pane?.project)?.name,
  );
  return (
    <Inspector
      open={pane !== null}
      title={pane ? `${TITLES[pane.view]} for ${name ?? "project"}` : ""}
      onClose={() => setPane(null)}
    >
      {pane && <PaneBody pane={pane} change={change} onOpenThread={onOpenThread} />}
    </Inspector>
  );
}

function PaneBody({
  pane,
  change,
  onOpenThread,
}: {
  readonly pane: ProjectPane;
  readonly change: ChangePane;
  readonly onOpenThread: (thread: string, turn: string) => void;
}) {
  const { closeInspectorAndRun } = useWorkspaceLayout();
  const { project, view } = pane;
  if (view === "actions") return <ProjectActions key={project} pane={pane} change={change} />;
  return (
    <ProjectNotes
      key={project}
      pane={pane}
      change={change}
      onOpenThread={(thread, turn) =>
        closeInspectorAndRun(() => onOpenThread(thread, turn), { beside: true })
      }
    />
  );
}
