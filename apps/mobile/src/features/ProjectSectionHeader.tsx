import { View } from "react-native";
import type { ProjectStanding } from "@crowbar/client-runtime";
import type { Project } from "@crowbar/contracts";
import { Button, Copy, IconButton, ProjectHeading, type MenuItem } from "../components/ui";
import { spacing } from "../design/tokens";
import { useHost, useMachineValue } from "../layout/session";
import { runningLabel } from "./ActionNotice";
import { useActions } from "./ProjectActions";
import { projectIcon, projectMenu } from "./projectMenu";

const NO_MENU: readonly MenuItem[] = [];

/** Builds its menu itself, so that a list that renders again hands UIKit no new one. */
export function ProjectSectionHeader({
  project,
  focused,
  standing,
  ready,
  operate,
  startsThreads,
  onSelect,
  onNewThread,
  onRestore,
}: {
  readonly project: Project;
  readonly focused: boolean;
  readonly standing: ProjectStanding["status"] | undefined;
  /** A change can be asked for now. */
  readonly ready: boolean;
  readonly operate: boolean;
  readonly startsThreads: boolean;
  readonly onSelect: (project: Project, item: string) => void;
  readonly onNewThread: (project: string) => void;
  readonly onRestore: (project: string) => void;
}) {
  const { machine, live } = useHost();
  const running = runningLabel(useActions(machine, project.id), live);
  const access = useMachineValue(({ transport }) => transport !== "revoked");
  const name = project.name || project.id;
  const archived = Boolean(project.details?.archived);
  const busy = standing === "changing" || standing === "reviewing";
  const held = !ready || busy || standing === "waiting";
  if (archived)
    return (
      <View style={{ paddingBottom: spacing.xs + 2 }}>
        <ProjectHeading
          name={name}
          icon={projectIcon(project)}
          busy={busy}
          items={NO_MENU}
          onSelect={() => {}}
          trailing={
            operate ? (
              <Button
                title="Restore"
                variant="ghost"
                size="compact"
                accessibilityLabel={`Restore project ${name}`}
                disabled={held}
                onPress={() => onRestore(project.id)}
              />
            ) : undefined
          }
        />
        <Copy kind="note" style={{ paddingHorizontal: spacing.sm }}>
          Threads archived separately stay in Archived. Restore doesn’t renew access or restart
          work.
        </Copy>
      </View>
    );
  return (
    <ProjectHeading
      name={name}
      icon={projectIcon(project)}
      pinned={project.details?.pinned}
      busy={busy}
      items={projectMenu(project, { focused, operate, held, access, running })}
      onSelect={(item) => onSelect(project, item)}
      trailing={
        startsThreads ? (
          <IconButton
            icon="plus"
            accessibilityLabel={`New thread in ${name}`}
            variant="plain"
            onPress={() => onNewThread(project.id)}
          />
        ) : undefined
      }
    />
  );
}
