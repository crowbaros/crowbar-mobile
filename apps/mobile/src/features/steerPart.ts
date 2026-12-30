import type { Attachment, MessagePart, Row, Turn } from "@crowbar/contracts";

/** Names a steer as the host does: by its place among the steers of its turn. */
export function steerPart({ rows }: Pick<Turn, "rows">, steer: Row): MessagePart {
  return { type: "steer", index: rows.filter(({ type }) => type === "steer").indexOf(steer) };
}

export function attachmentsOf(
  { attachments = [], rows }: Pick<Turn, "attachments" | "rows">,
  part: MessagePart,
): readonly Attachment[] {
  if (part.type !== "steer") return attachments;
  return (
    rows.flatMap((row) => (row.type === "steer" ? [row.attachments ?? []] : []))[part.index] ?? []
  );
}
