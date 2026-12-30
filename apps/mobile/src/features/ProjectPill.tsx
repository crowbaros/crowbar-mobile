import { View } from "react-native";
import { MenuPill, type MenuItem } from "../components/ui";
import { useMachineValue } from "../layout/session";
import { decodeOptionId, encodeOptionId, projectOrder } from "./content";
import { openProjects } from "./firstMessage";
import { useFocusedProject, useProjectActions } from "./projectActions";
import { projectIcon } from "./projectMenu";

const ALL = "all";
const ADD = "add";

/** Shows one project or all of them, and the way to add another. */
export function ProjectPill({ onAddProject }: { readonly onAddProject: () => void }) {
  const projects = useMachineValue(({ snapshot }) => snapshot.projects);
  const { focused, focus } = useFocusedProject();
  const { operate } = useProjectActions();
  const items: MenuItem[] = [
    { id: ALL, title: "All projects", icon: "square.stack", selected: !focused },
    ...projectOrder(openProjects(projects)).map((project) => ({
      id: encodeOptionId(project.id),
      title: project.name || project.id,
      icon: projectIcon(project),
      selected: project.id === focused?.id,
      section: "_divider",
    })),
    ...(operate ? [{ id: ADD, title: "Add project…", icon: "folder.badge.plus" }] : []),
  ];
  return (
    <View style={{ flexDirection: "row", marginVertical: -6 }}>
      <MenuPill
        label={focused ? focused.name || focused.id : "All projects"}
        icon={focused ? projectIcon(focused) : "square.stack"}
        tone={focused ? "accent" : "default"}
        accessibilityLabel={`Projects, ${focused ? focused.name : "All projects"}`}
        items={items}
        onSelect={(id) => (id === ADD ? onAddProject() : focus(decodeOptionId(id)))}
      />
    </View>
  );
}
