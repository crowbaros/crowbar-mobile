import { useSyncExternalStore } from "react";
import { Alert, Keyboard } from "react-native";
import {
  ProjectChanges,
  type AddProject,
  type MachineClient,
  type ProjectNews,
} from "@crowbar/client-runtime";
import type { Project } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { announcePoliteHint, promptForText } from "../layout/platform";
import { useAccess, useHost, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { archiveLines, iconChoices, projectChoiceOf, validProjectName } from "./projectMenu";
import { useProjectPane } from "./projectPane";

const stores = new WeakMap<MachineClient, ProjectChanges>();

export function newsText({ type, name }: ProjectNews) {
  switch (type) {
    case "archived":
      return "Project archived. Undo keeps work stopped.";
    case "restored":
      return "Project restored";
    case "removed":
      return "Project removed";
    case "added":
      return `Added “${name}”`;
    case "known":
      return `“${name}” is already in your projects`;
  }
}

function changesOf(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const changes = new ProjectChanges(machine);
  stores.set(machine, changes);
  let said: ProjectNews | undefined;
  changes.subscribe(() => {
    const { news } = changes.get();
    if (news && news !== said) announcePoliteHint(newsText(news));
    said = news;
  });
  return changes;
}

export function useOffersProjects() {
  return useMachineValue(({ registration }) => registration.features.includes("projects"));
}

/** What this app asked of the machine's projects, and what became of it. */
export function useProjects() {
  const changes = changesOf(useHost().machine);
  return useSyncExternalStore(changes.subscribe, changes.get);
}

/** The one project the list shows. A focus is over once its project is archived or gone. */
export function useFocusedProject() {
  const { projectFocus, setProjectFocus } = useWorkspaceLayout();
  const focused = useMachineValue(({ snapshot }) =>
    snapshot.projects.find(({ id, details }) => id === projectFocus && details?.archived === false),
  );
  return { focused, focus: setProjectFocus };
}

/** Asks again, with the reason, until Lever could take the name. */
function askName(
  appearance: "Light" | "Dark",
  text: string,
  problem: string | undefined,
  onName: (name: string) => void,
) {
  promptForText({
    title: "Rename project",
    message: problem,
    defaultValue: text,
    confirmLabel: "Rename",
    appearance,
    onConfirm: (name) =>
      validProjectName(name)
        ? onName(name)
        : askName(appearance, name, "Enter a name on one line, up to 128 bytes.", onName),
  });
}

export function useProjectActions() {
  const { machine } = useHost();
  const { live, operate, transport } = useAccess();
  const { focus } = useFocusedProject();
  const { open: openPane } = useProjectPane();
  const { mode } = useTheme();
  const changes = changesOf(machine);
  const appearance = { userInterfaceStyle: mode === "Dark" ? "dark" : "light" } as const;

  function rename(project: Project) {
    askName(mode, project.name, undefined, (name) => {
      if (name !== project.name) void changes.change(project.id, { type: "update", name });
    });
  }

  function chooseIcon(project: Project) {
    Alert.alert(
      "Change icon",
      `“${project.name}”`,
      [
        ...iconChoices(project).map(({ id, title, current }) => ({
          text: current ? `✓ ${title}` : title,
          onPress: () => {
            if (!current) void changes.change(project.id, { type: "update", icon: id });
          },
        })),
        { text: "Cancel", style: "cancel" as const },
      ],
      appearance,
    );
  }

  function remove(project: Project) {
    Alert.alert(
      `Remove ${project.name}?`,
      "Files and threads stay. To get it back, open its folder with Add project.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove from Lever",
          style: "destructive",
          onPress: () => void changes.change(project.id, { type: "remove" }),
        },
      ],
      appearance,
    );
  }

  /** Reads what archiving ends, and asks about exactly that. */
  async function archive(project: string) {
    const review = await changes.review(project);
    if (!review) return;
    Alert.alert(
      "Archive project?",
      archiveLines(review.name, review.scope).join("\n\n"),
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Archive project",
          style: "destructive",
          onPress: () => void changes.archive(review),
        },
      ],
      appearance,
    );
  }

  return {
    /** Whether a change can be asked for now. */
    ready: live && operate && transport !== "revoked",
    operate: operate && transport !== "revoked",
    archive,
    restore: (project: string) => void changes.change(project, { type: "restore" }),
    dismiss: (project: string) => changes.forget(project),
    dismissAdding: changes.forgetAdding,
    dismissNews: changes.forgetNews,

    async add(request: AddProject) {
      const added = await changes.add(request);
      const { adding } = changes.get();
      if (adding?.status === "failed") announcePoliteHint(adding.reason);
      return added;
    },

    /** Does what an item of `projectMenu` says, as it was when the menu opened. */
    select(project: Project, item: string) {
      const choice = projectChoiceOf(item);
      Keyboard.dismiss();
      switch (choice.action) {
        case "open":
          return openPane(project.id, choice.view);
        case "focus":
          return focus(choice.on ? project.id : null);
        case "pin":
          return void changes.change(project.id, { type: "update", pinned: choice.on });
        case "icon":
          return chooseIcon(project);
        case "rename":
          return rename(project);
        case "remove":
          return remove(project);
        case "archive":
          return void archive(project.id);
      }
    },
  };
}
