import type { ThreadExit } from "../router/state";
import { rowOf } from "./delegates";
import { grouped, type ThreadIndex } from "./content";

/** With a focus its threads come first and the others stay, so that a focus never closes a thread. */
function listOrder(snapshot: ThreadIndex, focused: string | null): string[] {
  const groups = grouped(snapshot, false);
  const first = groups.filter(({ project }) => project && project.id === focused);
  return [...first, ...groups.filter((group) => !first.includes(group))].flatMap(({ data }) =>
    data.map((thread) => thread.id),
  );
}

function neighbors(snapshot: ThreadIndex, id: string, focused: string | null): string[] {
  // The host may already have archived the thread, so place it where the list last showed it.
  const threads = snapshot.threads.map((t) => (t.id === id ? { ...t, archived: false } : t));
  const order = listOrder({ ...snapshot, threads }, focused);
  // A delegate gives way to the thread whose row stood for it.
  const row = rowOf(threads, id);
  const at = order.indexOf(row);
  if (row !== id) return [row, ...order.filter((other) => other !== row)];
  return [...order.slice(at + 1), ...order.slice(0, Math.max(0, at)).reverse()];
}

export type ExitReason = "archive" | "restore" | "unread" | "delete";

export function threadExit(
  snapshot: ThreadIndex,
  id: string,
  reason: ExitReason,
  wide: boolean,
  focused: string | null = null,
): ThreadExit | null {
  if (reason === "restore" && wide) return null;
  if (reason === "delete") return { next: wide ? neighbors(snapshot, id, focused) : [] };
  const archiving = reason === "archive" ? id : undefined;
  if (!wide) return { next: [], archiving };
  return { next: [...neighbors(snapshot, id, focused), ...(archiving ? [] : [id])], archiving };
}

export function rootSelection(
  snapshot: ThreadIndex,
  archiving: readonly string[] = [],
  focused: string | null = null,
) {
  const order = listOrder(snapshot, focused);
  const pending = archiving.filter((id) => order.includes(id));
  return {
    open: order.find((id) => !archiving.includes(id)) ?? null,
    pending,
    settled: pending.length < archiving.length,
  };
}
