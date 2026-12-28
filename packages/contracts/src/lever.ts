import { z } from "zod";
import { Cursor, TurnId, type Scope } from "./core.ts";
import {
  ChangedFile,
  Changes,
  Instance,
  Project,
  QueuedState,
  Snapshot,
  TextSource,
  Thread,
  Turn,
} from "./records.ts";

const text = z.string();
const thread = text;
const turn = TurnId;
const cursor = Cursor;
const summary = Changes;
const archived = z.boolean();
const project = text.nullable();
const effort = text.nullable();
const responses = z.record(text, text);

export const Target = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("thread"), thread }),
  z.strictObject({
    type: z.literal("new"),
    project,
    instance: text,
    model: text,
    effort,
    mode: text,
  }),
]);
export type Target = z.infer<typeof Target>;
export const SecretAnswer = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("provide"), values: responses }),
  z.strictObject({ type: z.literal("decline") }),
]);
export type SecretAnswer = z.infer<typeof SecretAnswer>;

export const Request = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("projects") }),
  z.strictObject({ type: z.literal("threads"), archived }),
  z.strictObject({ type: z.literal("turns"), thread, before: TurnId.nullable() }),
  z.strictObject({ type: z.literal("choices"), project, thread: thread.nullable() }),
  z.strictObject({
    type: z.literal("read_text"),
    thread,
    turn,
    source: TextSource,
    offset: z.uint32(),
  }),
  z.strictObject({ type: z.literal("turn_changes"), thread, turn }),
  z.strictObject({ type: z.literal("read_image"), thread, image: text }),
  z.strictObject({ type: z.literal("send"), target: Target, text }),
  z.strictObject({ type: z.literal("stop"), thread, turn }),
  z.strictObject({ type: z.literal("answer"), thread, prompt: text, answer: text, responses }),
  z.strictObject({ type: z.literal("answer_secret"), thread, prompt: text, answer: SecretAnswer }),
  z.strictObject({ type: z.literal("seen"), thread }),
  z.strictObject({ type: z.literal("mark_unread"), thread }),
  z.strictObject({ type: z.literal("set_model"), thread, instance: text, model: text }),
  z.strictObject({ type: z.literal("set_effort"), thread, effort }),
  z.strictObject({ type: z.literal("set_mode"), thread, mode: text }),
  z.strictObject({ type: z.literal("rename"), thread, title: text }),
  z.strictObject({ type: z.literal("archive"), thread, archived }),
]);
export type Request = z.infer<typeof Request>;

const scopes = {
  projects: "lever:read",
  threads: "lever:read",
  turns: "lever:read",
  choices: "lever:read",
  read_text: "lever:read",
  turn_changes: "lever:read",
  read_image: "lever:read",
  send: "lever:operate",
  stop: "lever:operate",
  answer: "lever:operate",
  answer_secret: "lever:secrets",
  seen: "lever:operate",
  mark_unread: "lever:operate",
  set_model: "lever:operate",
  set_effort: "lever:operate",
  set_mode: "lever:operate",
  rename: "lever:operate",
  archive: "lever:operate",
} satisfies Record<Request["type"], Scope>;

export function requiredScope(request: Request): Scope {
  return scopes[request.type];
}

export const Reply = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ok") }),
  z.strictObject({ type: z.literal("error"), message: text }),
  z.strictObject({ type: z.literal("sent"), thread }),
  z.strictObject({ type: z.literal("queued"), thread, turn, id: text, state: QueuedState }),
  z.strictObject({ type: z.literal("projects"), cursor, projects: z.array(Project) }),
  z.strictObject({ type: z.literal("threads"), cursor, threads: z.array(Thread) }),
  z.strictObject({ type: z.literal("turns"), cursor, turns: z.array(Turn), more: z.boolean() }),
  z.strictObject({ type: z.literal("choices"), cursor, instances: z.array(Instance) }),
  z.strictObject({ type: z.literal("text"), cursor, text, next_offset: z.uint32().nullable() }),
  z.strictObject({ type: z.literal("turn_changes"), cursor, summary, files: z.array(ChangedFile) }),
  z.strictObject({ type: z.literal("image"), cursor, mime_type: text, data_base64: text }),
]);
export type Reply = z.infer<typeof Reply>;

export const Event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("projects"), projects: z.array(Project) }),
  z.strictObject({ type: z.literal("threads"), threads: z.array(Thread), removed: z.array(text) }),
  z.strictObject({ type: z.literal("turn"), turn: Turn }),
  z.strictObject({ type: z.literal("answer_delta"), thread, turn, text }),
  z.strictObject({ type: z.literal("turn_changes"), thread, turn, summary }),
]);
export type Event = z.infer<typeof Event>;

export const Frame = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("event"), cursor, event: Event }),
  z.strictObject({ type: z.literal("resync"), cursor, snapshot: Snapshot }),
]);
export type Frame = z.infer<typeof Frame>;
