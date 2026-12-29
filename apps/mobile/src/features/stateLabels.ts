import type {
  ChangeKind,
  Changes,
  DesktopWait,
  QueuedState,
  State,
  Turn,
} from "@crowbar/contracts";

/**
 * The one place that turns the protocol's states into words, tones and symbols. Each record names
 * every value, so a new one in the contract fails the type check. The host turns a state it does not
 * know into `interrupted` or `uncertain` before it sends it.
 */

export type StepState = State | null;

const stepStates: Record<
  State,
  {
    readonly status: "running" | "done" | "stopped" | "warn" | "error";
    readonly label: string | undefined;
  }
> = {
  running: { status: "running", label: undefined },
  done: { status: "done", label: undefined },
  stopped: { status: "stopped", label: "Stopped" },
  interrupted: { status: "warn", label: "Interrupted" },
  failed: { status: "error", label: "Failed" },
};

/** `label` is only set for an outcome worth reading about. */
export function stepState(state: StepState) {
  return state ? stepStates[state] : { status: "neutral" as const, label: undefined };
}

type TurnLabel = {
  readonly label: string;
  readonly tone: "working" | "neutral" | "warn" | "error";
  readonly icon?: string;
  /** Said when the host gives no reason. A state without one needs none. */
  readonly reason?: string;
};

const turnStates: Record<State, TurnLabel | null> = {
  running: { label: "Working…", tone: "working" },
  // The answer says it.
  done: null,
  stopped: { label: "Stopped", tone: "neutral", icon: "stop.circle" },
  interrupted: {
    label: "Interrupted",
    tone: "warn",
    reason: "Lever or the Agent went away before this turn finished.",
  },
  failed: { label: "Failed", tone: "error", reason: "Lever gave no reason." },
};

/** How a turn stands. `text` is only set when there is more to say than the label. */
export function turnStanding({ state, error }: Pick<Turn, "state" | "error">) {
  const standing = turnStates[state];
  if (!standing) return error ? ({ tone: "error", text: error } as const) : null;
  const reason = error || standing.reason;
  return { ...standing, text: reason && `${standing.label}. ${reason}` };
}

/** Null for a message that went on as its own turn, or that was taken back. */
export const queuedStates: Record<
  QueuedState,
  { readonly label: string; readonly icon: string; readonly tone: "muted" | "warn" } | null
> = {
  queued: { label: "Queued for a later turn", icon: "clock", tone: "muted" },
  steering: {
    label: "Sending. The Agent reads it when the current step ends.",
    icon: "arrow.up.circle",
    tone: "muted",
  },
  confirming: {
    label: "Sent. Waiting for the Agent to confirm.",
    icon: "ellipsis.circle",
    tone: "muted",
  },
  uncertain: {
    label: "May not have arrived. Lever won’t send it again, so check the answer first.",
    icon: "exclamationmark.triangle",
    tone: "warn",
  },
  going: { label: "Starting a new turn…", icon: "arrow.up.circle", tone: "muted" },
  dropped: { label: "Not sent. The turn was stopped.", icon: "xmark.circle", tone: "warn" },
  sent: null,
  removed: null,
};

export const desktopWaits: Record<DesktopWait, string> = {
  root_ask: "Administrator approval",
  window_share: "Window share",
};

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

/** The protocol leaves roles open, so one this app does not know gets a plain word. */
export function roleLabel(role: string) {
  if (role === "prompt") return "Prompt";
  return role === "answer" ? "Answer" : "Message";
}

/** For a setting whose own label is not loaded or no longer offered. */
export function idLabel(id: string) {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
