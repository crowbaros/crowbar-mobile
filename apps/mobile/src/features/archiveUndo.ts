import type { MachineClient, MachineState } from "@crowbar/client-runtime";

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

type Archivable = Pick<MachineClient, "getState" | "subscribe" | "request">;

/**
 * Sends the change and resolves once the machine confirms it, to whether it is still in place. It
 * watches for a reversal itself, because the list that asked can unmount before the reply.
 */
export async function sendArchived(
  machine: Archivable,
  thread: string,
  archived: boolean,
): Promise<boolean> {
  const { snapshotVersion } = machine.getState();
  const current = () =>
    machine.getState().snapshot.threads.find((item) => item.id === thread)?.archived;
  let last = current();
  let changed = false;
  let reversed = false;
  // Count only a switch: an earlier change may still be on its way, so the thread can already look
  // archived, or restored, before this request has done anything.
  const unsubscribe = machine.subscribe(() => {
    const now = current();
    if (now === last) return;
    if (now === archived) changed = true;
    else if (changed) reversed = true;
    last = now;
  });
  try {
    await machine.request({ type: "archive", thread, archived });
  } finally {
    unsubscribe();
  }
  if (current() === undefined) return false;
  // The event can trail the reply. A new snapshot replaces it, so then the records decide.
  return (
    current() === archived || (!reversed && machine.getState().snapshotVersion === snapshotVersion)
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
