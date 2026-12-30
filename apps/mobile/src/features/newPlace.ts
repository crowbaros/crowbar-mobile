import {
  sameChoice,
  type CopiesState,
  type NewPlace,
  type PlaceChoice,
  type StartState,
} from "@crowbar/client-runtime";
import type { Branches, CopyStart } from "@crowbar/contracts";

/** As many branches as Lever lists at most. With so many, one that is missing can still be there. */
const MOST_BRANCHES = 256;
const NEW_COPY = "New separate copy";
const FOLDER: PlaceChoice = { type: "folder" };
const CURRENT_WORK: PlaceChoice = { type: "new_copy", start: { type: "current" } };

export type PlaceRow = {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly section: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly choice: PlaceChoice;
};

export type PlaceNote = {
  readonly tone: "info" | "warn";
  readonly text: string;
  readonly action?: "copy" | "again";
};

function startIsGone(start: CopyStart, branches: Branches | null) {
  if (start.type === "current") return false;
  if (start.type === "remote_default") return !branches?.remote_default;
  if (!branches) return true;
  const { names, current } = branches;
  return names.length < MOST_BRANCHES && current !== start.name && !names.includes(start.name);
}

function startLabel(start: CopyStart, remote: string | null | undefined) {
  if (start.type === "current") return "Copy of current work";
  if (start.type === "branch") return `Copy of ${start.name}`;
  return `Copy of ${remote ?? "the default branch"}`;
}

/** Where the next thread of `project` would work, and what the person has to know about that. */
export function placeInEffect(
  project: string,
  saved: NewPlace | null,
  known: StartState | undefined,
) {
  const own = saved?.project === project ? saved : null;
  const start = known?.start;
  const choice = own?.choice ?? (start?.copy_by_default ? CURRENT_WORK : null);
  const inFolder = choice ? choice.type === "folder" : start !== undefined;
  // Only a message in doubt keeps its copy, wherever the default branch has gone since.
  const { doubts, copying } = own ?? {};
  const remote = doubts ? copying?.from : start?.branches?.remote_default;
  const label = !choice
    ? inFolder
      ? "Project folder"
      : "Where to work"
    : choice.type === "folder"
      ? "Project folder"
      : choice.type === "copy"
        ? ["Saved copy", choice.copy.branch].filter(Boolean).join(" ")
        : startLabel(choice.start, remote);
  // Send goes on with a copy of a branch that is there, but not with one of a default that has moved.
  const moves = choice?.type === "new_copy" && choice.start.type === "remote_default";
  const prepared = copying?.made !== undefined && (!moves || doubts !== undefined);
  const gone =
    choice?.type === "new_copy" &&
    start !== undefined &&
    !prepared &&
    startIsGone(choice.start, start.branches);

  function note(): PlaceNote | undefined {
    if (gone && choice.start.type !== "current") {
      const name = choice.start.type === "branch" ? `Branch ${choice.start.name}` : "This branch";
      return {
        tone: "warn",
        text: `${name} is no longer there. Choose where to work before sending.`,
      };
    }
    if (known?.status === "failed")
      return {
        tone: "warn",
        text: ["Lever can’t tell who else works here.", known.problem].filter(Boolean).join(" "),
        action: "again",
      };
    if (inFolder && start?.notice) return { tone: "info", text: start.notice, action: "copy" };
    if (!own && choice) return { tone: "info", text: "This project starts in a separate copy." };
    if (choice?.type === "new_copy" && start?.setup.length)
      return {
        tone: "info",
        text: `Setup doesn’t run in a new copy: ${start.setup.join(", ")}. Run it from Actions.`,
      };
    return undefined;
  }

  return {
    /** Null leaves it to Lever, which then works in the folder. */
    choice,
    inFolder,
    label,
    icon: choice && choice.type !== "folder" ? "doc.on.doc" : "folder",
    /** Nothing goes out until another place is chosen. */
    gone,
    note: note(),
  };
}

type InEffect = Pick<ReturnType<typeof placeInEffect>, "choice" | "inFolder">;

/**
 * The folder and what a new copy can start from. A menu has room only for the branch in use: with more
 * it is taller than a phone, and its last item, which leads to all of them, is out of sight.
 */
export function placeRows(
  { choice, inFolder }: InEffect,
  known: StartState | undefined,
  every = false,
): PlaceRow[] {
  const branches = known?.start?.branches;
  const row = (rest: Omit<PlaceRow, "section" | "selected">, section = NEW_COPY): PlaceRow => ({
    ...rest,
    section,
    selected: choice ? sameChoice(choice, rest.choice) : rest.choice === FOLDER && inFolder,
  });
  const copy = (id: string, title: string, start: CopyStart, subtitle?: string) =>
    row({ id, title, subtitle, choice: { type: "new_copy", start } });
  const rows = [
    row({ id: "folder", title: "Work in the folder itself", choice: FOLDER }, "Folder"),
    copy(
      "current",
      "Current work",
      { type: "current" },
      branches
        ? "With edits that are not committed"
        : branches === null
          ? "The files as they are now"
          : undefined,
    ),
  ];
  if (!branches) return rows;
  const { current, committed, names, remote_default: remote } = branches;
  const named = (name: string): CopyStart => ({ type: "branch", name });
  if (committed && current !== null)
    rows.push(
      copy(
        "commit",
        "Last commit",
        named(current),
        `${current}, without edits that are not committed`,
      ),
    );
  if (remote !== null)
    rows.push(
      copy("remote", remote, { type: "remote_default" }, "Default branch, as last fetched"),
    );
  const used =
    choice?.type === "new_copy" && choice.start.type === "branch" ? choice.start.name : null;
  const others = names.filter((name) => name !== current && (every || name === used));
  return [...rows, ...others.map((name) => copy(`branch:${name}`, `Branch ${name}`, named(name)))];
}

export function savedCopyRows({ choice }: InEffect, copies: CopiesState | undefined): PlaceRow[] {
  return (copies?.list ?? []).map((copy) => {
    const saved: PlaceChoice = { type: "copy", copy: { id: copy.id, branch: copy.branch } };
    return {
      id: `copy:${copy.id}`,
      title: copy.branch ?? "Separate copy",
      subtitle: copy.unavailable ?? undefined,
      section: "Saved copies",
      selected: choice !== null && sameChoice(choice, saved),
      disabled: copy.unavailable !== null,
      choice: saved,
    };
  });
}

/** What is said under the list, as the desktop says it. */
export function copyNote(branches: Branches | null | undefined) {
  if (branches === undefined) return undefined;
  const stays = "Edits in a copy leave the project’s folder as it is.";
  if (branches === null)
    return `${stays} A copy leaves out files with sensitive names and generated files.`;
  return [
    stays,
    "A copy has the committed files. It leaves out edits to those with sensitive names, and other files that have such names or are generated.",
    ...(branches.names.length >= MOST_BRANCHES
      ? [`Lever lists up to ${MOST_BRANCHES} branches.`]
      : []),
  ].join(" ");
}
