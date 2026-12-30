export interface NewThreadSelection {
  readonly project: string | null;
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly mode: string | null;
  /** The IDs of those that are on. */
  readonly switches: readonly string[];
}

export const newThreadText = "new";
export const newThreadChoices = "new:choices";

export function readSelection(drafts: ReadonlyMap<string, string>): NewThreadSelection {
  let saved: Record<string, unknown> = {};
  try {
    saved = Object(JSON.parse(drafts.get(newThreadChoices) ?? "{}"));
  } catch {
    // An unreadable row falls back to the host's defaults.
  }
  const id = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    project: id(saved.project),
    harness: id(saved.harness),
    model: id(saved.model),
    effort: id(saved.effort),
    mode: id(saved.mode),
    switches: Array.isArray(saved.switches)
      ? saved.switches.filter((value) => typeof value === "string")
      : [],
  };
}

export function writeSelection(selection: NewThreadSelection) {
  const { project, harness, model, effort, mode, switches } = selection;
  const chosen =
    switches.length > 0 || [project, harness, model, effort, mode].some((value) => value !== null);
  return chosen ? JSON.stringify({ project, harness, model, effort, mode, switches }) : "";
}
