import type { Snapshot } from "@crowbar/contracts";
import type { ThreadExit } from "../router/state";
import { grouped } from "./content";

function listOrder(snapshot: Snapshot): string[] {
  return grouped(snapshot, false).flatMap((section) => section.data.map((thread) => thread.id));
}

function neighbor(snapshot: Snapshot, id: string): string | null {
  // The host may already have archived the thread, so place it where the list last showed it.
  const threads = snapshot.threads.map((t) => (t.id === id ? { ...t, archived: false } : t));
  const order = listOrder({ ...snapshot, threads });
  const at = order.indexOf(id);
  return order[at + 1] ?? order[at - 1] ?? null;
}

export type ExitReason = "archive" | "restore" | "unread";

export function threadExit(
  snapshot: Snapshot,
  id: string,
  reason: ExitReason,
  wide: boolean,
): ThreadExit | null {
  if (reason === "restore" && wide) return null;
  const archiving = reason === "archive" ? id : undefined;
  if (!wide) return { next: null, archiving };
  return { next: neighbor(snapshot, id) ?? (archiving ? null : id), archiving };
}

export function rootSelection(snapshot: Snapshot, archiving: string | undefined) {
  const order = listOrder(snapshot);
  return {
    open: order.find((id) => id !== archiving) ?? null,
    archived: archiving !== undefined && !order.includes(archiving),
  };
}
