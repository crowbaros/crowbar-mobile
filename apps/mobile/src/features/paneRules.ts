import {
  isAtWork,
  type ActionAsk,
  type ActionRun,
  type ActionText,
  type RunPlace,
} from "@crowbar/client-runtime";
import type { ProjectAction, ProjectCopy } from "@crowbar/contracts";

/** The row that is open, with what the person was shown in it. */
export interface OpenAction {
  readonly id: string;
  readonly command: string;
  readonly revision?: string;
}

/**
 * A tap meant for one project's command must not land on another's. So the pane closes once the
 * thread beside it becomes one of another project or of none, and never turns into that project's.
 */
export function paneAfter<Pane extends { readonly project: string }>(
  pane: Pane | null,
  before: string | null,
  after: string | null,
  open: readonly string[],
): Pane | null {
  if (!pane || !open.includes(pane.project)) return null;
  return before !== after && after !== pane.project ? null : pane;
}

/**
 * Where an action would run, or undefined while that is still the person's to choose. Its project
 * folder is only taken for granted while it is known that there are no copies.
 */
export function chosenPlace(
  chosen: RunPlace | undefined,
  copies: readonly ProjectCopy[] | undefined,
  current: boolean,
): RunPlace | undefined {
  if (chosen === undefined) return current && copies?.length === 0 ? null : undefined;
  return chosen === null || copies?.some(({ id }) => id === chosen) ? chosen : undefined;
}

/**
 * Whether the person has to look again before this runs. An action can get another folder without a
 * word, since the host sends none: only the project's revision tells. A copy's folder can't change.
 */
export function needsReview(
  shown: OpenAction,
  { command }: ActionText,
  revision: string | undefined,
  place: RunPlace | undefined,
): "command" | "folder" | undefined {
  if (shown.command !== command) return "command";
  return place === null && shown.revision !== revision ? "folder" : undefined;
}

export const sameText = (a: ActionText, b: ActionText) =>
  a.name === b.name && a.command === b.command;

/** An ask belongs to the row that shows the very name and command it was made with. */
const isAskOf = (
  { action, as }: ActionAsk,
  listed: ProjectAction,
  opened: OpenAction | undefined,
) =>
  action === listed.id &&
  as.name === listed.name &&
  as.command === (opened?.id === action ? opened.command : listed.command);

export const asksInRow = (
  asks: readonly ActionAsk[],
  action: ProjectAction,
  opened: OpenAction | undefined,
) => asks.filter((ask) => isAskOf(ask, action, opened));

/** The others have a row each: their action was changed or removed since. */
export const strayAsks = (
  asks: readonly ActionAsk[],
  actions: readonly ProjectAction[],
  opened: OpenAction | undefined,
) => asks.filter((ask) => !actions.some((action) => isAskOf(ask, action, opened)));

/** Tells the row of a stray ask from those of actions and runs. */
export const askRow = (id: number) => `ask ${id}`;

/** Every run that the opened row of an action shows: those at work, the chosen place, the newest. */
export function runsInRow(
  runs: readonly ActionRun[],
  action: string,
  chosen: RunPlace | undefined,
): ActionRun[] {
  const rank = (item: ActionRun) => (isAtWork(item) ? 0 : item.run.copy === chosen ? 1 : 2);
  return runs
    .filter(({ run }) => run.action === action)
    .reverse()
    .sort((a, b) => rank(a) - rank(b));
}

/** The one of `runsInRow` that the closed row speaks of. A failure that nobody has read of comes first. */
export function headline(
  runs: readonly ActionRun[],
  wrong: (item: ActionRun) => boolean,
): ActionRun | undefined {
  return runs.find((item) => wrong(item) && !item.seen) ?? runs[0];
}

/** Runs whose action is gone have a row each if they are at work, being read, or perhaps this device's. */
export function removedRuns(
  runs: readonly ActionRun[],
  actions: readonly { readonly id: string }[],
  opened: string | undefined,
  asks: readonly Pick<ActionAsk, "maybe">[],
) {
  return runs.filter(
    (item) =>
      !actions.some(({ id }) => id === item.run.action) &&
      (isAtWork(item) ||
        item.mine ||
        item.run.id === opened ||
        asks.some(({ maybe }) => maybe === item.run.id)),
  );
}
