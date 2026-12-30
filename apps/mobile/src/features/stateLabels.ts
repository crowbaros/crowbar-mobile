import type { FileDiffState } from "@crowbar/client-runtime";
import type {
  ChangeKind,
  Changes,
  DesktopWait,
  Outcome,
  Queued,
  QueuedState,
  RunStatus,
  State,
  Turn,
} from "@crowbar/contracts";
import type { QueueHold } from "./failure";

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
  readonly tone: "neutral" | "warn";
  readonly icon?: string;
  /** Said when the host gives no reason. A state without one needs none. */
  readonly reason?: string;
};

const turnStates: Record<State, TurnLabel | null> = {
  // The capsule above the composer says it.
  running: null,
  // The answer says it.
  done: null,
  stopped: { label: "Stopped", tone: "neutral", icon: "stop.circle" },
  interrupted: {
    label: "Interrupted",
    tone: "warn",
    reason: "Lever or the Agent went away before this turn finished.",
  },
  // The failure card says it.
  failed: null,
};

/** How a turn stands. `text` is only set when there is more to say than the label. */
export function turnStanding({ state, error }: Pick<Turn, "state" | "error">) {
  const standing = turnStates[state];
  if (!standing) return error ? ({ tone: "error", text: error } as const) : null;
  const reason = error || standing.reason;
  return { ...standing, text: reason && `${standing.label}. ${reason}` };
}

type QueuedLabel = {
  readonly label: string;
  readonly icon: string;
  readonly tone: "muted" | "warn";
};

/** Both mean that the Agent has it. It can still end up queued, or not arrive. */
const onItsWay: QueuedLabel = {
  label: "The Agent will read this when the current step ends.",
  icon: "arrow.up.circle",
  tone: "muted",
};

const queuedStates: Record<QueuedState, QueuedLabel | null> = {
  queued: { label: "Queued for a later turn", icon: "clock", tone: "muted" },
  steering: onItsWay,
  confirming: onItsWay,
  uncertain: {
    label: "May not have arrived. Lever won’t send it again, so check the answer first.",
    icon: "exclamationmark.triangle",
    tone: "warn",
  },
  going: { label: "Starting a new turn…", icon: "arrow.up.circle", tone: "muted" },
  dropped: { label: "Not sent.", icon: "xmark.circle", tone: "warn" },
  sent: null,
  removed: null,
};

/** Whether the message still belongs with its turn. */
export function isLeftOver({ state }: Queued) {
  return queuedStates[state] !== null;
}

/**
 * Messages in `thread` that go out later, one at a time and each as its own turn. One stays with the
 * turn it was left with, which can be over by now. The Agent already has the others, or never will.
 * Give it the live snapshot's turns: a saved turn can still hold a message that has gone out since.
 */
export function waitingCount(thread: string, turns: readonly Pick<Turn, "thread" | "queued">[]) {
  let count = 0;
  for (const turn of turns) {
    if (turn.thread !== thread) continue;
    count += turn.queued.filter(({ state }) => state === "queued").length;
  }
  return count;
}

/** Why messages still wait although no turn runs, as far as the host says. */
export function heldLabel(hold: QueueHold) {
  if (hold !== "goes") return holds[hold];
  return "The last turn has ended, but Lever hasn’t sent these. Check the thread on your desktop.";
}

export function commandsLabel(count: number) {
  return `${count} background ${count === 1 ? "command" : "commands"}`;
}

const holds: Record<Exclude<QueueHold, "goes">, string> = {
  retry: "Waiting, because the last turn did not finish. Retry it or send another message.",
  send: "Waiting, because the last turn did not finish. Send another message to go on.",
  unsure: "Queued, but the last turn failed. If this does not start soon, send another message.",
};

/**
 * What became of a message left with `turn`, or null when it went on as its own turn or was taken
 * back. Without a `hold` a waiting one goes by itself.
 */
export function queuedStanding(
  state: QueuedState,
  turn: State,
  hold?: QueueHold,
): QueuedLabel | null {
  const standing = queuedStates[state];
  if (!standing) return null;
  if (state === "queued" && hold && hold !== "goes") return { ...standing, label: holds[hold] };
  if (state === "dropped" && turn === "stopped")
    return { ...standing, label: "Not sent. The turn was stopped." };
  return standing;
}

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
    readonly tone: "added" | "muted" | "danger";
  }
> = {
  added: { label: "Added", icon: "plus", tone: "added" },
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

type Counts = { readonly added: number; readonly deleted: number };
type DiffState = FileDiffState<{
  readonly content: Counts & { readonly rows: readonly unknown[] };
}>;

/** The host gives no changes of an archived thread until it is restored. */
export const archivedChanges = "File changes aren’t available while a thread is archived.";

/** Stands below a file's diff, or in its place. */
export function diffNote(
  state: DiffState,
  { live, archived }: { readonly live: boolean; readonly archived: boolean },
): { readonly text: string; readonly retry?: boolean } | undefined {
  if (state.status !== "ready") {
    if (archived) return { text: archivedChanges };
    if (state.status === "failed") return { text: "Could not load this diff.", retry: live };
    return { text: live ? "Loading diff…" : "Connect to load this diff." };
  }
  const { diff } = state;
  switch (diff.type) {
    case "binary":
      return { text: "Binary file, no preview." };
    case "unavailable":
      return { text: "Lever could not compare this file, or had no room for its diff." };
    case "text": {
      const { rows } = diff.document.content;
      if (diff.truncated)
        return {
          text: rows.length
            ? "Lever kept only the start of this diff. Open the file on your desktop to see the rest."
            : "This diff is too long for Lever to keep. Open the file on your desktop.",
        };
      return rows.length ? undefined : { text: "Empty file." };
    }
  }
}

/** Numbers only for a diff that was read whole. The file list itself has none. */
export function diffCounts(state: DiffState | undefined): Counts | string | undefined {
  if (state?.status !== "ready" || state.diff.type !== "text") return undefined;
  if (state.diff.truncated) return "Cut short";
  const { rows, added, deleted } = state.diff.document.content;
  return rows.length ? { added, deleted } : undefined;
}

/** What these files add up to, or how far reading them has come. */
export function diffTotal(states: readonly DiffState[], live: boolean) {
  const read = states.filter(({ status }) => status !== "waiting").length;
  if (read < states.length)
    return {
      text: live ? `Read ${read} of ${states.length} files…` : "Connect to load the rest.",
    };
  const counts = { added: 0, deleted: 0 };
  let partial = false;
  for (const state of states) {
    if (state.status !== "ready" || state.diff.type === "unavailable") partial = true;
    else if (state.diff.type === "text") {
      const { added, deleted } = state.diff.document.content;
      counts.added += added;
      counts.deleted += deleted;
      partial ||= state.diff.truncated;
    }
  }
  if (!counts.added && !counts.deleted) return undefined;
  return { text: partial ? "At least" : undefined, counts };
}

/** The desktop's wording for a turn whose list has no files. */
export function noFilesLabel({ incomplete }: Changes) {
  return incomplete
    ? "Lever couldn’t compare the files for this turn."
    : "The files Lever checked were the same at the start and end of this turn.";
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

const outcomes: Record<Outcome, { readonly label: string; readonly refused: boolean }> = {
  allowed: { label: "Allowed", refused: false },
  always_allowed: { label: "Always allowed", refused: false },
  answered: { label: "Answered", refused: false },
  declined: { label: "Declined", refused: true },
  withdrawn: { label: "Withdrawn", refused: true },
};

/** Whether the act was not done because its permission was not given. */
export function isRefused(outcome: Outcome | undefined) {
  return outcome !== undefined && outcomes[outcome].refused;
}

type Act = { readonly state: StepState; readonly outcome?: Outcome };

/** A refusal says more than the state it left the act in, which is mostly `failed`. */
export function stepStanding({ state, outcome }: Act) {
  if (outcome && isRefused(outcome) && state !== "running")
    return { status: "stopped" as const, label: outcomes[outcome].label };
  return stepState(state);
}

/** Only for an opened row, because a permission that was given is no news. */
export function permissionLabel(outcome: Outcome | undefined) {
  return outcome && !isRefused(outcome) ? outcomes[outcome].label : undefined;
}

export function refusalLabel(steps: readonly Act[]) {
  const ended = steps.filter(({ state }) => state !== "running");
  const count = (which: Outcome) => ended.filter(({ outcome }) => outcome === which).length;
  const declined = count("declined");
  const withdrawn = count("withdrawn");
  return (
    [declined && `${declined} declined`, withdrawn && `${withdrawn} withdrawn`]
      .filter(Boolean)
      .join(" · ") || undefined
  );
}

export const compactionIcon = "arrow.down.right.and.arrow.up.left";

/** The host turns a state it does not know into `interrupted`, so that one claims nothing. */
export const compactionStates: Record<State, { readonly label: string; readonly tone?: "danger" }> =
  {
    running: { label: "Compacting…" },
    done: { label: "Context compacted" },
    failed: { label: "Compaction failed", tone: "danger" },
    stopped: { label: "Compaction cancelled" },
    interrupted: { label: "Context compaction" },
  };

/** A run belongs to the person, not the Agent. `wrong` is for one that needs a look. */
export const runStates: Record<RunStatus, { readonly label: string; readonly wrong: boolean }> = {
  starting: { label: "Starting", wrong: false },
  running: { label: "Running", wrong: false },
  succeeded: { label: "Succeeded", wrong: false },
  failed: { label: "Failed", wrong: true },
  stopped: { label: "Stopped", wrong: false },
  timed_out: { label: "Timed out", wrong: true },
};

/** The host's words when it refuses a run for this, so that they read the same before it is asked. */
export const actionChanged =
  "This action or its project changed. Review it again before running it.";

export const folderChanged =
  "This action, or the folder it runs in, may have changed. Review it again before running it.";

/** The desktop's kinds in its order. The protocol leaves them open. */
export const noteKinds: Readonly<Record<string, string>> = {
  decision: "Decisions",
  fact: "Facts",
  question: "Questions",
  reference: "References",
};

export const otherNotes = "Other notes";
