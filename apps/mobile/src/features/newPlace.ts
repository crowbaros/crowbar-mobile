import {
  sameChoice,
  type CopiesState,
  type NewPlace,
  type PlaceChoice,
  type StartState,
} from "@crowbar/client-runtime";
import type { Branches, CopyStart, ProjectCopy } from "@crowbar/contracts";
import { copyName, copyNames } from "./copyNames";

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

/** As the sheet and Actions call it. One that is not listed yet can only go by what was chosen. */
function copyLabel(copy: Pick<ProjectCopy, "id" | "branch">, copies: readonly ProjectCopy[]) {
  if (copy.branch && !copies.some(({ id }) => id === copy.id))
    return copyNames([copy]).get(copy.id)!;
  return copyName(copy.id, copies);
}

/** Where the next thread of `project` would work, and what the person has to know about that. */
export function placeInEffect(
  project: string,
  saved: NewPlace | null,
  known: StartState | undefined,
  /** Whether a Send goes on with the copy that is saved, as `Outbox.keepsCopy` says. */
  keeps = false,
  /** As they were last listed. */
  copies: readonly ProjectCopy[] = [],
) {
  const own = saved?.project === project ? saved : null;
  const start = known?.start;
  const choice = own?.choice ?? (start?.copy_by_default ? CURRENT_WORK : null);
  const inFolder = choice ? choice.type === "folder" : start !== undefined;
  const copying = keeps ? own?.copying : undefined;
  const remote = copying ? copying.from : start?.branches?.remote_default;
  const label = !choice
    ? inFolder
      ? "Project folder"
      : "Where to work"
    : choice.type === "folder"
      ? "Project folder"
      : choice.type === "copy"
        ? copyLabel(choice.copy, copies)
        : startLabel(choice.start, remote);
  const gone =
    choice?.type === "new_copy" &&
    start !== undefined &&
    copying?.made === undefined &&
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
    const starts = !own && choice ? "This project starts in a separate copy." : undefined;
    const setup = choice?.type === "new_copy" && start?.setup.length ? start.setup.join(", ") : "";
    const text = [
      starts,
      setup &&
        `Setup doesn’t run ${starts ? "there" : "in a new copy"}: ${setup}. Run it from Actions.`,
    ];
    return starts || setup ? { tone: "info", text: text.filter(Boolean).join(" ") } : undefined;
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
  const names = copyNames(copies?.list ?? []);
  return (copies?.list ?? []).map((copy) => {
    const saved: PlaceChoice = { type: "copy", copy: { id: copy.id, branch: copy.branch } };
    return {
      id: `copy:${copy.id}`,
      title: names.get(copy.id)!,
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
