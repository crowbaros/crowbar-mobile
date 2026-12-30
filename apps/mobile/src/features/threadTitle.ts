import type { Thread } from "@crowbar/contracts";

export function threadTitle({ title }: Pick<Thread, "title">) {
  return title || "Untitled thread";
}
