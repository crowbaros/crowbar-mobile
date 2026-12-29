import type { ChangeKind, Changes, State } from "@crowbar/contracts";

/** The one place that turns the protocol's states into words, tones and symbols for these rows. */

export type StepState = State | null;

const stepStates: Record<
  State,
  { readonly status: "running" | "done" | "warn" | "error"; readonly label: string | undefined }
> = {
  running: { status: "running", label: undefined },
  done: { status: "done", label: undefined },
  stopped: { status: "warn", label: "Stopped" },
  interrupted: { status: "warn", label: "Interrupted" },
  failed: { status: "error", label: "Failed" },
};

/** `label` is only set for an outcome worth reading about. */
export function stepState(state: StepState) {
  return state ? stepStates[state] : { status: "neutral" as const, label: undefined };
}

/** Stands where a finished text says that it ended. */
export function unfinishedLabel(state: StepState) {
  return state === "running" ? "Still running" : undefined;
}

type OutputStanding = {
  readonly live: boolean;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly outdated: boolean;
  readonly more: boolean;
  readonly full: boolean;
};

/** What the shown text still lacks, or undefined when it is all there is. */
export function missingLabel({ live, loading, failed, outdated, more, full }: OutputStanding) {
  if (loading) return outdated ? "Loading the latest output…" : "Loading more…";
  if (outdated) return live ? "Newer output is not loaded" : "Connect to load the latest output";
  if (!more) return undefined;
  if (full) return "Read the rest on your desktop";
  if (failed) return "The rest is not loaded";
  return live ? "Scroll for more" : "Connect to load the rest";
}

/** Stands where there is no text to show. */
export function emptyLabel({ loading, outdated, more }: OutputStanding, state: StepState) {
  if (loading) return "Loading…";
  if (outdated || more) return "Connect to load this output.";
  return state === "running" ? "No output yet." : "No output.";
}

export function failureLabel(failures: number) {
  return failures > 0 ? `${failures} failed` : undefined;
}

export const changeKinds: Record<
  ChangeKind,
  {
    readonly label: string;
    readonly icon: string;
    readonly tone: "live" | "muted" | "danger";
  }
> = {
  added: { label: "Added", icon: "plus", tone: "live" },
  modified: { label: "Modified", icon: "pencil", tone: "muted" },
  deleted: { label: "Deleted", icon: "minus", tone: "danger" },
};

/** The desktop's wording. A shared file changed while a related thread worked too. */
export function changesLabel({ files, incomplete, with_others: shared }: Changes) {
  const title =
    files > 0
      ? `${files} changed ${files === 1 ? "file" : "files"}`
      : incomplete
        ? "File changes unavailable"
        : "No changes found";
  return {
    title,
    partial: incomplete && files > 0 ? "Partial" : undefined,
    shared: shared > 0 ? `${shared} may be another thread’s` : undefined,
  };
}

export function roleLabel(role: string) {
  return role.charAt(0).toUpperCase() + role.slice(1);
}
