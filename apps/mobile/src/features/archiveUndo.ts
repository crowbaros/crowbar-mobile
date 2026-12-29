import type { MachineState } from "@crowbar/client-runtime";

/** One archive or restore made here, from its request until it can no longer be undone. */
export type ArchiveUndo = {
  readonly machine: string;
  readonly snapshotVersion: number;
  readonly thread: string;
  readonly title: string;
  readonly archived: boolean;
  readonly phase: "requested" | "offered" | "undoing" | "unconfirmed";
  /** Whether the machine's own records have shown the change. They can trail its reply. */
  readonly seen: boolean;
  readonly expiresAt: number | null;
};

type Observed = Pick<MachineState, "registration" | "snapshot" | "snapshotVersion">;

/** Follow from the request on, so a reversal that beats the reply is not missed. */
export function requestArchive(
  state: Observed,
  change: Pick<ArchiveUndo, "thread" | "title" | "archived">,
): ArchiveUndo {
  return {
    ...change,
    machine: state.registration.id,
    snapshotVersion: state.snapshotVersion,
    phase: "requested",
    seen: false,
    expiresAt: null,
  };
}

/**
 * Apply to every machine state in order. Null is final: the change expired, was reversed, belongs
 * to another machine, or a new snapshot replaced the events that proved it was still ours.
 */
export function followArchive(
  undo: ArchiveUndo | null,
  { registration, snapshot, snapshotVersion }: Observed,
  now: number,
): ArchiveUndo | null {
  if (!undo) return null;
  if (registration.id !== undo.machine || snapshotVersion !== undo.snapshotVersion) return null;
  if (undo.expiresAt !== null && now >= undo.expiresAt) return null;
  const thread = snapshot.threads.find((item) => item.id === undo.thread);
  if (!thread) return null;
  if (thread.archived !== undo.archived) return undo.seen ? null : undo;
  return undo.seen ? undo : { ...undo, seen: true };
}

/**
 * Whether a confirmed change is still in place. A new snapshot ends its undo without reversing it,
 * so once the undo is gone the machine's records decide.
 */
export function archiveStands(
  undo: ArchiveUndo | null,
  { snapshot }: Pick<Observed, "snapshot">,
  thread: string,
  archived: boolean,
): boolean {
  return (
    undo !== null ||
    snapshot.threads.some((item) => item.id === thread && item.archived === archived)
  );
}

/** The machine confirmed the change. */
export function offerUndo(undo: ArchiveUndo | null, expiresAt: number): ArchiveUndo | null {
  return undo?.phase === "requested" ? { ...undo, phase: "offered", expiresAt } : null;
}

export function requestUndo(
  undo: ArchiveUndo | null,
  state: Observed,
  now: number,
): ArchiveUndo | null {
  const current = followArchive(undo, state, now);
  if (current?.phase !== "offered" && current?.phase !== "unconfirmed") return null;
  return { ...current, phase: "undoing", expiresAt: null };
}

/** No reply came back, so the thread may be in either state until its records say otherwise. */
export function undoUnconfirmed(undo: ArchiveUndo | null, expiresAt: number): ArchiveUndo | null {
  return undo?.phase === "undoing" ? { ...undo, phase: "unconfirmed", expiresAt } : null;
}
