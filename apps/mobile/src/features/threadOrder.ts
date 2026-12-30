import type { ThreadExit } from "../router/state";
import { grouped, type ThreadIndex } from "./content";

function listOrder(snapshot: ThreadIndex): string[] {
  return grouped(snapshot, false).flatMap((section) => section.data.map((thread) => thread.id));
}

function neighbors(snapshot: ThreadIndex, id: string): string[] {
  // The host may already have archived the thread, so place it where the list last showed it.
  const threads = snapshot.threads.map((t) => (t.id === id ? { ...t, archived: false } : t));
  const order = listOrder({ ...snapshot, threads });
  const at = order.indexOf(id);
  return [...order.slice(at + 1), ...order.slice(0, Math.max(0, at)).reverse()];
}

export type ExitReason = "archive" | "restore" | "unread" | "delete";

export function threadExit(
  snapshot: ThreadIndex,
  id: string,
  reason: ExitReason,
  wide: boolean,
): ThreadExit | null {
  if (reason === "restore" && wide) return null;
  if (reason === "delete") return { next: wide ? neighbors(snapshot, id) : [] };
  const archiving = reason === "archive" ? id : undefined;
  if (!wide) return { next: [], archiving };
  return { next: [...neighbors(snapshot, id), ...(archiving ? [] : [id])], archiving };
}

export function rootSelection(snapshot: ThreadIndex, archiving: readonly string[] = []) {
  const order = listOrder(snapshot);
  const pending = archiving.filter((id) => order.includes(id));
  return {
    open: order.find((id) => !archiving.includes(id)) ?? null,
    pending,
    settled: pending.length < archiving.length,
  };
}
