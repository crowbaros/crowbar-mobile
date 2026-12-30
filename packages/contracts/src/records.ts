import { z } from "zod";
import { SortKey, TurnId } from "./core.ts";

const text = z.string();
const optionalText = text.nullable();
const count = z.uint32();

export const Project = z.strictObject({ id: text, name: text });
export type Project = z.infer<typeof Project>;
export const Choice = z.strictObject({ id: text, label: text });
export type Choice = z.infer<typeof Choice>;
export const Model = z.strictObject({ id: text, name: text, efforts: z.array(Choice) });
export type Model = z.infer<typeof Model>;
export const Instance = z.strictObject({
  id: text,
  name: text,
  models: z.array(Model),
  modes: z.array(Choice),
});
export type Instance = z.infer<typeof Instance>;

export const Question = z.strictObject({
  id: text,
  prompt: text,
  multi_select: z.boolean(),
  options: z.array(Choice),
});
export type Question = z.infer<typeof Question>;
export const SecretField = z.strictObject({ name: text, label: text, optional: z.boolean() });
export type SecretField = z.infer<typeof SecretField>;
export const Prompt = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("permission"),
    id: text,
    title: text,
    detail: optionalText,
    answers: z.array(Choice),
  }),
  z.strictObject({ type: z.literal("questions"), id: text, questions: z.array(Question) }),
  z.strictObject({
    type: z.literal("secret"),
    id: text,
    reason: text,
    fields: z.array(SecretField),
  }),
]);
export type Prompt = z.infer<typeof Prompt>;
export const DesktopWait = z.enum(["root_ask", "window_share"]);
export type DesktopWait = z.infer<typeof DesktopWait>;
export const Thread = z.strictObject({
  id: text,
  title: text,
  updated: SortKey,
  order: SortKey.nullable(),
  project: optionalText,
  instance: optionalText,
  model: optionalText,
  effort: optionalText,
  mode: optionalText,
  archived: z.boolean(),
  unread: z.boolean(),
  working: z.boolean(),
  pending: z.array(Prompt),
  desktop_waiting: z.array(DesktopWait),
});
export type Thread = z.infer<typeof Thread>;

function descending(a: SortKey | null, b: SortKey | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return BigInt(a) > BigInt(b) ? -1 : 1;
}

export function compareThreads(a: Thread, b: Thread): number {
  return descending(a.updated, b.updated) || descending(a.order, b.order);
}

export const TextSource = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("message") }),
  z.strictObject({ type: z.literal("answer") }),
  z.strictObject({ type: z.literal("work"), id: text }),
  z.strictObject({ type: z.literal("thought"), id: text }),
  z.strictObject({ type: z.literal("subagent_message"), subagent: text, index: count }),
  z.strictObject({ type: z.literal("subagent_work"), subagent: text, id: text }),
]);
export type TextSource = z.infer<typeof TextSource>;
export const State = z.enum(["running", "done", "stopped", "failed", "interrupted"]);
export type State = z.infer<typeof State>;
export const Work = z.strictObject({
  id: text,
  title: text,
  state: State,
  preview: text,
  /** It runs on beside the turn, so it can be stopped by itself. */
  background: z.boolean().optional(),
});
export type Work = z.infer<typeof Work>;
export const SubagentItem = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("message"), role: text, text }),
  z.strictObject({ type: z.literal("work"), work: Work }),
]);
export type SubagentItem = z.infer<typeof SubagentItem>;
/** A file sent with a message. A document cannot be read back. */
export const Attachment = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("image"),
    image: text,
    name: optionalText,
    width: count,
    height: count,
  }),
  z.strictObject({ type: z.literal("document"), name: text, mime_type: text, bytes: count }),
]);
export type Attachment = z.infer<typeof Attachment>;
const attachments = z.array(Attachment).optional();
export const Row = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("steer"), at: count, text, attachments }),
  z.strictObject({ type: z.literal("thought"), at: count, id: text, preview: text }),
  z.strictObject({ type: z.literal("work"), at: count, work: Work }),
  z.strictObject({
    type: z.literal("subagent"),
    at: count,
    id: text,
    title: text,
    state: State,
    items: z.array(SubagentItem),
  }),
]);
export type Row = z.infer<typeof Row>;

export const QueuedState = z.enum([
  "queued",
  "steering",
  "confirming",
  "uncertain",
  "going",
  "dropped",
  "sent",
  "removed",
]);
export type QueuedState = z.infer<typeof QueuedState>;
export const Queued = z.strictObject({ id: text, text, state: QueuedState, attachments });
export type Queued = z.infer<typeof Queued>;
export const Changes = z.strictObject({
  files: count,
  incomplete: z.boolean(),
  with_others: count,
});
export type Changes = z.infer<typeof Changes>;
export const ChangeKind = z.enum(["added", "modified", "deleted"]);
export type ChangeKind = z.infer<typeof ChangeKind>;
export const ChangedFile = z.strictObject({ path: text, kind: ChangeKind });
export type ChangedFile = z.infer<typeof ChangedFile>;

export const Turn = z.strictObject({
  thread: text,
  turn: TurnId,
  state: State,
  message: text,
  answer: text,
  error: optionalText,
  rows: z.array(Row),
  queued: z.array(Queued),
  cut: z.array(TextSource),
  images: z.array(text),
  changes: Changes.nullable().default(null),
  attachments,
});
export type Turn = z.infer<typeof Turn>;

export const Snapshot = z.strictObject({
  projects: z.array(Project),
  threads: z.array(Thread),
  turns: z.array(Turn),
});
export type Snapshot = z.infer<typeof Snapshot>;
