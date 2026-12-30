import type { ArchiveScope, Project } from "@crowbar/contracts";
import type { MenuItem } from "../components/ui";

/** The words of the host, which can learn more of them. */
const ICONS = [
  { id: "folder", title: "Folder", symbol: "folder" },
  { id: "pencil", title: "Pencil", symbol: "pencil" },
  { id: "image", title: "Image", symbol: "photo" },
  { id: "terminal", title: "Terminal", symbol: "terminal" },
  { id: "file", title: "File", symbol: "doc" },
] as const;

/** Draws as a folder what this app doesn't know. */
const iconOf = ({ details }: Project) => ICONS.find(({ id }) => id === details?.icon) ?? ICONS[0];

export const projectIcon = (project: Project) => iconOf(project).symbol;

export function iconChoices(project: Project) {
  return ICONS.map(({ id, title }) => ({ id, title, current: id === iconOf(project).id }));
}

const VIEWS = ["actions", "notes"] as const;
export type PaneView = (typeof VIEWS)[number];

type ProjectChoice =
  | { readonly action: "open"; readonly view: PaneView }
  | { readonly action: "focus"; readonly on: boolean }
  | { readonly action: "pin"; readonly on: boolean }
  | { readonly action: "icon" | "rename" | "remove" | "archive" };

/** An open menu keeps its items while the project changes, so an id has what the person was shown. */
const idOf = (choice: ProjectChoice) => JSON.stringify(choice);

export function projectChoiceOf(id: string) {
  return JSON.parse(id) as ProjectChoice;
}

/** What the Inspector shows of a project, for its own menu and for the menu of a thread in it. */
export function paneItems(section: string, running?: string): MenuItem[] {
  const id = (view: PaneView) => idOf({ action: "open", view });
  return [
    { id: id("actions"), title: "Actions…", subtitle: running, icon: "play", section },
    { id: id("notes"), title: "Notes…", icon: "note.text", section },
  ];
}

/** The pane that an item of `paneItems` opens, or undefined for one of a thread's own. */
export const paneViewOf = (item: string) =>
  VIEWS.find((view) => idOf({ action: "open", view }) === item);

/** The desktop's order and words. What can't be done now stays in its place, dimmed. */
export function projectMenu(
  { details }: Project,
  {
    focused,
    operate,
    held,
    access,
    running,
  }: {
    readonly focused: boolean;
    readonly operate: boolean;
    /** Nothing can be asked for, such as without a connection or while a change is under way. */
    readonly held: boolean;
    /** The machine still accepts this device. */
    readonly access: boolean;
    /** What the project's actions are at. */
    readonly running?: string;
  },
): MenuItem[] {
  const pinned = Boolean(details?.pinned);
  // Without a section between two groups that have one, iOS draws a line on both sides.
  const group = "_divider";
  const focus: MenuItem = {
    id: idOf({ action: "focus", on: !focused }),
    title: focused ? "All projects" : "Focus on project",
    icon: focused ? "square.stack" : "scope",
    section: group,
  };
  const first = details && access ? [focus, ...paneItems(group, running)] : [focus];
  if (!operate) return first;
  return [
    ...first,
    {
      id: idOf({ action: "pin", on: !pinned }),
      title: pinned ? "Unpin project" : "Pin project",
      icon: pinned ? "pin.slash" : "pin",
      disabled: held,
    },
    {
      id: idOf({ action: "rename" }),
      title: "Rename project",
      icon: "character.cursor.ibeam",
      disabled: held,
    },
    {
      id: idOf({ action: "icon" }),
      title: "Change icon…",
      icon: "square.grid.2x2",
      disabled: held,
    },
    {
      id: idOf({ action: "remove" }),
      title: "Remove project…",
      icon: "minus.circle",
      disabled: held,
      section: group,
    },
    {
      id: idOf({ action: "archive" }),
      title: "Archive project…",
      icon: "archivebox",
      disabled: held,
      section: group,
    },
  ];
}

function counted(count: number, what: string, names: readonly string[] = []) {
  if (count === 0) return [];
  const total = `${count} ${what}${count === 1 ? "" : "s"}`;
  if (!names.length) return [total];
  return [`${total} (${names.length < count ? "including " : ""}${names.join(", ")})`];
}

/** What archiving ends, in the desktop's words. A line about nothing is left out. */
export function archiveLines(name: string, scope: ArchiveScope) {
  const line = (before: string, parts: readonly string[], after = ".") =>
    parts.length ? [before + parts.join(" and ") + after] : [];
  const threads = `${scope.threads} thread${scope.threads === 1 ? "" : "s"}`;
  return [
    `“${name}”`,
    `Archive ${threads}.`,
    ...line(
      "Ask ",
      counted(scope.windows, "open window"),
      " to close first. If one stays open, nothing is archived.",
    ),
    ...line(
      "Stop also applies to ",
      counted(scope.attached, "attached thread", scope.attached_titles),
      " outside this project.",
    ),
    ...line("Stop ", [
      ...counted(scope.working, "working thread", scope.working_titles),
      ...counted(scope.actions, "running action"),
    ]),
    ...line("End ", counted(scope.session_jobs, "Claude Code job")),
    ...line("Withdraw ", counted(scope.requests, "request")),
    ...line("Drop ", [
      ...counted(scope.queued, "queued message"),
      ...counted(scope.reports, "pending report"),
    ]),
    ...line(
      "Hold ",
      [...counted(scope.waits, "wait"), ...counted(scope.schedules, "schedule")],
      " until you send another message in their thread.",
    ),
    "Keep messages, drafts, notes, settings, files and copies. Shares and allowances end.",
    "Restore and Undo only show the project again. They can’t restart work, restore access or recall anything already sent.",
  ];
}

const MOST_BYTES = 128;
// Characters that hide or reorder the text around them.
const UNSAFE = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;

export function validProjectName(name: string) {
  return name !== "" && new TextEncoder().encode(name).length <= MOST_BYTES && !UNSAFE.test(name);
}
