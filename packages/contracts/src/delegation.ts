import { z } from "zod";
import { SortKey, TurnId } from "./core.ts";

const text = z.string();
const optionalText = text.nullable();
const count = z.uint32();
/** Unix seconds. */
const time = SortKey.nullable();

/** The thread and turn that gave a thread its work. The parent can be gone from the list. */
export const ThreadParent = z.strictObject({
  thread: text,
  turn: TurnId,
  task: text,
  /** It no longer stops with its parent. */
  independent: z.boolean(),
});
export type ThreadParent = z.infer<typeof ThreadParent>;

/** Something that starts a turn in its thread later. */
export const Wait = z.strictObject({
  id: text,
  thread: text,
  /** `time`, `window_opened`, `window_closed`, `process_exited`, `session`, or a newer word. */
  on: text,
  what: text,
  note: optionalText,
  repeat: z.boolean(),
  /** `stop`, `too-often`, `passed`, `goal`, a code that begins with `goal-`, or a newer word. */
  held: optionalText,
  next: time,
  /** Ending it ends every Claude Code job in its thread. */
  ends_session_jobs: z.boolean(),
});
export type Wait = z.infer<typeof Wait>;

export const TaskState = z.enum([
  "starting",
  "working",
  "done",
  "failed",
  "stopped",
  "interrupted",
  "refused",
]);
export type TaskState = z.infer<typeof TaskState>;
/** Work that a thread gave to a delegate. */
export const Task = z.strictObject({
  id: text,
  group: text,
  turn: TurnId,
  position: count,
  purpose: optionalText,
  state: TaskState,
  /** Why it has not started, or that Lever tries again after a failed start. */
  start_status: optionalText,
  instance: text,
  model: text,
  effort: optionalText,
  /** The delegate's own thread, on this machine. */
  child: z.strictObject({ thread: text, turn: TurnId }).nullable(),
  /** Another machine and what it last said, which can be old. Without a `state`, the work came from there. */
  paired: z.strictObject({ machine: text, state: optionalText }).nullable(),
  /** The delegate, or one under it, waits for the person. */
  waiting: z.boolean(),
  independent: z.boolean(),
  activity: optionalText,
  excerpt: optionalText,
  error: optionalText,
  started: SortKey,
  ended: time,
});
export type Task = z.infer<typeof Task>;

/** How many delegates a thread can still have at work. */
export const Places = z.strictObject({ limit: count, active: count, available: count });
export type Places = z.infer<typeof Places>;
export const DelegateTarget = z.strictObject({
  instance: text,
  name: text,
  available: z.boolean(),
  reason: text,
  allows: optionalText,
  models: z.array(z.strictObject({ id: text, efforts: z.array(text) })),
});
export type DelegateTarget = z.infer<typeof DelegateTarget>;

/** A null field was not compared. */
export const EvidenceTurn = z.strictObject({
  turn: TurnId,
  folder_changed: z.boolean().nullable(),
  settings_changed: z.boolean().nullable(),
});
export type EvidenceTurn = z.infer<typeof EvidenceTurn>;
/** Whether what a delegate read has changed since it answered. */
export const TaskEvidence = z.strictObject({
  task: text,
  checked: time,
  assigned: EvidenceTurn,
  /** Its last answer, when it answered again after its assignment. */
  latest: EvidenceTurn.nullable(),
});
export type TaskEvidence = z.infer<typeof TaskEvidence>;
