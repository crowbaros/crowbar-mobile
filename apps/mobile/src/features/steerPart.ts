import type { MessagePart, Row, Turn } from "@crowbar/contracts";

/** Names a steer as the host does: by its place among the steers of its turn. */
export function steerPart({ rows }: Pick<Turn, "rows">, steer: Row): MessagePart {
  return { type: "steer", index: rows.filter(({ type }) => type === "steer").indexOf(steer) };
}
