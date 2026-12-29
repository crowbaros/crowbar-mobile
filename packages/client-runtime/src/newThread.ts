export interface NewThreadSelection {
  readonly project: string | null;
  readonly harness: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly mode: string | null;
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
  };
}

export function writeSelection({ project, harness, model, effort, mode }: NewThreadSelection) {
  const chosen = [project, harness, model, effort, mode].some((value) => value !== null);
  return chosen ? JSON.stringify({ project, harness, model, effort, mode }) : "";
}
