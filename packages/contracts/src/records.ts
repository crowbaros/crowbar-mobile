import { z } from "zod";
import { SortKey, TurnId } from "./core.ts";
import { ThreadParent, Wait } from "./delegation.ts";
import { Project } from "./projects.ts";

const text = z.string();
const optionalText = text.nullable();
const count = z.uint32();
/** Unix seconds. */
const time = z.int().nullable();

export const Choice = z.strictObject({ id: text, label: text });
export type Choice = z.infer<typeof Choice>;
/** A setting of a Model that is on or off, apart from its effort. */
export const Switch = z.strictObject({ id: text, label: text, description: text });
export type Switch = z.infer<typeof Switch>;
/** Switches by ID. One that is absent has not been chosen and is off. */
export const Switches = z.record(text, z.boolean());
export type Switches = z.infer<typeof Switches>;
/** `kind` is the program, such as `codex`. A newer host can name one this app does not know. */
export const HarnessMark = z.strictObject({
  kind: text,
  /** A color as `#RRGGBB`. */
  accent: text,
});
export type HarnessMark = z.infer<typeof HarnessMark>;
export const Model = z.strictObject({
  id: text,
  name: text,
  efforts: z.array(Choice),
  /** Absent until Lever has read them. */
  switches: z.array(Switch).optional(),
});
export type Model = z.infer<typeof Model>;
export const Instance = z.strictObject({
  id: text,
  name: text,
  models: z.array(Model),
  modes: z.array(Choice),
  mark: HarnessMark.optional(),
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
export const State = z.enum(["running", "done", "stopped", "failed", "interrupted"]);
export type State = z.infer<typeof State>;
/** A message the harness offers after the named turn. It is never sent by itself. */
export const Suggestion = z.strictObject({ turn: TurnId, text });
export type Suggestion = z.infer<typeof Suggestion>;
export const ThreadDetails = z.strictObject({
  finished: z.boolean(),
  /** A Model is writing the title. */
  titling: z.boolean(),
  /** Running while a subagent still works. Null before the first turn. */
  last_turn: State.nullable(),
  harness: optionalText,
  mark: HarnessMark.nullable(),
  /** Null until the host has read the thread's turns, which says nothing about them. */
  switches: Switches.nullable(),
  suggestion: Suggestion.nullable(),
});
export type ThreadDetails = z.infer<typeof ThreadDetails>;
export const ThreadHistory = z.strictObject({
  /** `finish` names this count. */
  turns: count,
  /** An archive or a delete waits for the thread's windows on the desktop. */
  closing: z.boolean(),
  fork_of: z.strictObject({ thread: text, turn: TurnId }).nullable(),
});
export type ThreadHistory = z.infer<typeof ThreadHistory>;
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
  details: ThreadDetails.optional(),
  history: ThreadHistory.optional(),
  /** Only on a thread that another one gave its work. */
  delegation: ThreadParent.optional(),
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
/** What became of the permission that an act asked for. */
export const Outcome = z.enum(["allowed", "always_allowed", "declined", "withdrawn", "answered"]);
export type Outcome = z.infer<typeof Outcome>;
export const Work = z.strictObject({
  id: text,
  title: text,
  state: State,
  preview: text,
  /** It runs on beside the turn, so it can be stopped by itself. */
  background: z.boolean().optional(),
  outcome: Outcome.optional(),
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
  /** The harness shortened the history it sends its Model. */
  z.strictObject({
    type: z.literal("compaction"),
    at: count,
    id: text,
    state: State,
    started: time,
    ended: time,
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

export const Cause = z.enum([
  "unreachable",
  "not_signed_in",
  "usage_limit",
  "rate_limited",
  "model_unavailable",
  "harness_missing",
  "harness_stopped",
  "other",
]);
export type Cause = z.infer<typeof Cause>;
export const Failure = z.strictObject({
  cause: Cause,
  /** One sentence for the person. Null for `other`, where the turn's `error` says it. */
  reason: optionalText,
  harness: text,
  resets_at: time,
  /** The person has to sign in on the desktop. */
  sign_in: z.boolean(),
});
export type Failure = z.infer<typeof Failure>;
/** The turn's message can be sent again. At most one turn of a thread offers it. */
export const Retry = z.strictObject({
  /** What to ask first, because work may happen twice. */
  warning: optionalText,
  /** What the message will lack when it is sent again. */
  leaves_out: optionalText,
  /** The message can go to another harness or Model instead. */
  choose_model: z.boolean(),
});
export type Retry = z.infer<typeof Retry>;
export const TurnDetails = z.strictObject({
  started: time,
  ended: time,
  failure: Failure.nullable(),
  retry: Retry.nullable(),
});
export type TurnDetails = z.infer<typeof TurnDetails>;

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
  details: TurnDetails.optional(),
});
export type Turn = z.infer<typeof Turn>;

export const Snapshot = z.strictObject({
  projects: z.array(Project),
  threads: z.array(Thread),
  turns: z.array(Turn),
  /** Absent when Lever could not read them, which says nothing about them. */
  waits: z.array(Wait).optional(),
});
export type Snapshot = z.infer<typeof Snapshot>;
