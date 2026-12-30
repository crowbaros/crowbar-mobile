import { isAtWork, type ActionRun, type RunPlace } from "@crowbar/client-runtime";
import type { ProjectCopy } from "@crowbar/contracts";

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

/** Runs whose action is gone have a row each, if they are at work, of this device or being read. */
export function removedRuns(
  runs: readonly ActionRun[],
  actions: readonly { readonly id: string }[],
  opened: string | undefined,
) {
  return runs.filter(
    (item) =>
      !actions.some(({ id }) => id === item.run.action) &&
      (isAtWork(item) || item.mine || item.run.id === opened),
  );
}
