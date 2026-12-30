import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { FolderBrowser } from "@crowbar/client-runtime";
import {
  Button,
  Copy,
  ListRow,
  ListSection,
  Notice,
  Page,
  SFSymbol,
  styles,
} from "../components/ui";
import { spacing, useTheme } from "../design/tokens";
import { promptForText, useAnnounced } from "../layout/platform";
import { useHost } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import type { Screen } from "../router/routes";
import { useAccessProblem } from "./ModelSheet";
import {
  useFocusedProject,
  useOffersProjects,
  useProjectActions,
  useProjects,
} from "./projectRequests";

const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const within = (path: string, folder: string) => (path ? `${path}/${folder}` : folder);

/** Goes through the folders of the person's home, to open one as a project or to create one. */
export function AddProjectSheet({ navigation }: Screen<"AddProject">) {
  const { machine, live } = useHost();
  const [browser] = useState(() => new FolderBrowser(machine));
  const view = useSyncExternalStore(browser.subscribe, browser.get);
  const { adding } = useProjects();
  const { ready, add, dismissAdding } = useProjectActions();
  const { openSidebar, setThreadArchivedFilter } = useWorkspaceLayout();
  const { focus } = useFocusedProject();
  const offered = useOffersProjects();
  const access = useAccessProblem();
  const problem = offered ? access : "Update CrowbarOS on your machine to add projects from here.";
  const { mode } = useTheme();
  const { path, folders, status } = view;
  const shown = path ? `~/${path}` : "~";
  useAnnounced(view.problem);
  const busy = adding?.status === "adding";
  const settled = status === "ready" && ready && !busy;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read the machine's folders as the sheet opens, and what is missing of them once there is a connection again
  useEffect(() => {
    if (live && offered) void browser.start();
  }, [browser, live, offered]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a refusal was on screen here, so the list behind the native sheet must not repeat it
  useEffect(() => dismissAdding, [dismissAdding]);

  async function ask(request: Parameters<typeof add>[0]) {
    // After the sheet has closed, the list alone tells how it went.
    if (!(await add(request)) || !navigation.isFocused()) return;
    setThreadArchivedFilter(false);
    focus(null);
    navigation.goBack();
    openSidebar();
  }

  function create() {
    promptForText({
      title: "Create folder",
      message: `In ${shown}. The new folder becomes a project.`,
      defaultValue: adding?.status === "failed" ? adding.name : undefined,
      confirmLabel: "Create folder",
      appearance: mode,
      onConfirm: (name) => void ask({ type: "create_project", parent: path, name }),
    });
  }

  function goTo() {
    promptForText({
      title: "Go to folder",
      message: "Start from your home folder, such as Projects/demo.",
      confirmLabel: "Go",
      appearance: mode,
      onConfirm: (typed) => void browser.go(typed.replace(/^~\/?/, "").replace(/\/+$/, "")),
    });
  }

  return (
    // From its top for each folder, and for a refusal, which would be out of sight from further down.
    <Page key={JSON.stringify([path, view.problem])}>
      {problem ? <Notice tone="info" text={problem} /> : null}
      {adding?.status === "failed" ? (
        <Notice
          text={`“${adding.name}”: ${adding.reason}`}
          action={
            <Button
              title="Dismiss"
              variant="ghost"
              size="compact"
              inSheet
              onPress={dismissAdding}
            />
          }
        />
      ) : null}
      <View style={[styles.group, { gap: spacing.md }]}>
        <View style={{ gap: 2 }}>
          <Copy kind="note">Folders in</Copy>
          <Copy kind="code" accessibilityLabel={path || "Home"}>
            {shown}
          </Copy>
          {view.repository ? <Copy kind="note">Git repository</Copy> : null}
        </View>
        <Button
          title={path ? "Open this folder" : "Choose a subfolder"}
          variant="primary"
          inSheet
          disabled={!settled || !path}
          loading={busy}
          onPress={() => void ask({ type: "open_project", path, project: null })}
        />
        <Button title="Create folder…" inSheet disabled={!settled} onPress={create} />
      </View>
      {view.problem ? (
        <Notice
          text={view.problem}
          action={
            <Button
              title="Try again"
              variant="ghost"
              size="compact"
              inSheet
              disabled={!ready}
              onPress={() => void browser.start()}
            />
          }
        />
      ) : null}
      <ListSection
        footer={[
          view.more && "Only the first 64 folders are listed.",
          "To clone a Git repository, use Add project on the desktop.",
        ]
          .filter(Boolean)
          .join("\n")}
      >
        {path ? (
          <ListRow
            title="Up one folder"
            leading={<SFSymbol name="arrow.turn.left.up" tone="muted" />}
            disabled={!ready || busy}
            onPress={() => void browser.go(parentOf(path))}
          />
        ) : null}
        {folders.map((folder) => (
          <ListRow
            key={folder}
            title={folder}
            leading={<SFSymbol name="folder" tone="muted" />}
            chevron
            disabled={!ready || busy}
            onPress={() => void browser.go(within(path, folder))}
          />
        ))}
        {!folders.length && status !== "failed" ? (
          <ListRow
            title={status === "loading" ? "Reading folders…" : "No folders in here."}
            emphasis="quiet"
          />
        ) : null}
        {view.more ? (
          <ListRow title="Go to folder…" disabled={!ready || busy} onPress={goTo} />
        ) : null}
      </ListSection>
    </Page>
  );
}
