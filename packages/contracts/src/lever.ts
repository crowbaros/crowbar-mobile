import { z } from "zod";
import { Cursor, TurnId, type Feature, type Scope } from "./core.ts";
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

/** A passage and what the person says about it, both Markdown. */
export const Quote = z.strictObject({ text, comment: text });
export type Quote = z.infer<typeof Quote>;
/** An image is a PNG that the Model sees. A document is any other file. */
export const UploadKind = z.enum(["image", "document"]);
export type UploadKind = z.infer<typeof UploadKind>;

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
  z.strictObject({
    type: z.literal("read_diff"),
    thread,
    turn,
    file: z.uint32(),
    path: text,
    offset: z.uint32(),
  }),
  z.strictObject({
    type: z.literal("commands"),
    thread: thread.nullable(),
    instance: text.nullable(),
  }),
  z.strictObject({
    type: z.literal("send"),
    target: Target,
    text,
    quotes: z.array(Quote).optional(),
    uploads: z.array(text).optional(),
  }),
  z.strictObject({
    type: z.literal("begin_upload"),
    kind: UploadKind,
    name: text,
    bytes: z.uint32(),
  }),
  z.strictObject({
    type: z.literal("append_upload"),
    upload: text,
    offset: z.uint32(),
    data_base64: text,
  }),
  z.strictObject({ type: z.literal("cancel_upload"), upload: text }),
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
  z.strictObject({ type: z.literal("unqueue"), thread, queued: text }),
  z.strictObject({ type: z.literal("stop_command"), thread, work: text }),
  z.strictObject({ type: z.literal("withdraw_task"), thread, task: text }),
  z.strictObject({ type: z.literal("stop_group"), thread, group: text }),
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
  read_diff: "lever:read",
  commands: "lever:read",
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
  begin_upload: "lever:operate",
  append_upload: "lever:operate",
  cancel_upload: "lever:operate",
  unqueue: "lever:operate",
  stop_command: "lever:operate",
  withdraw_task: "lever:operate",
  stop_group: "lever:operate",
} satisfies Record<Request["type"], Scope>;

export function requiredScope(request: Request): Scope {
  return scopes[request.type];
}

const features: Partial<Record<Request["type"], Feature>> = {
  read_diff: "diffs",
  commands: "commands",
  unqueue: "commands",
  stop_command: "commands",
  withdraw_task: "commands",
  stop_group: "commands",
  begin_upload: "attachments",
  append_upload: "attachments",
  cancel_upload: "attachments",
};

/** What the host must have agreed to before it accepts this request. */
export function requiredFeature(request: Request): Feature | undefined {
  if (request.type === "send" && (request.quotes || request.uploads)) return "attachments";
  return features[request.type];
}

export const FileDiff = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text,
    next_offset: z.uint32().nullable(),
    /** The host kept only the start of this diff. */
    truncated: z.boolean(),
  }),
  z.strictObject({ type: z.literal("binary") }),
  z.strictObject({ type: z.literal("unavailable") }),
]);
export type FileDiff = z.infer<typeof FileDiff>;

/** A `skill` is typed as `$name`, every other kind as `/name`. */
export const CommandKind = z.enum([
  "slash",
  "skill",
  "compact",
  "planning",
  "speed",
  "context",
  "limits",
]);
export type CommandKind = z.infer<typeof CommandKind>;
export const Command = z.strictObject({
  kind: CommandKind,
  name: text,
  description: text,
  hint: text.nullable(),
});
export type Command = z.infer<typeof Command>;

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
  z.strictObject({ type: z.literal("diff"), cursor, diff: FileDiff }),
  z.strictObject({
    type: z.literal("commands"),
    cursor,
    commands: z.array(Command),
    /** False while the harness has yet to say what it offers. */
    known: z.boolean(),
    more: z.boolean(),
  }),
  z.strictObject({ type: z.literal("upload"), upload: text, received: z.uint32() }),
]);
export type Reply = z.infer<typeof Reply>;

export const Event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("projects"), projects: z.array(Project) }),
  z.strictObject({ type: z.literal("threads"), threads: z.array(Thread), removed: z.array(text) }),
  z.strictObject({ type: z.literal("turn"), turn: Turn }),
  z.strictObject({ type: z.literal("answer_delta"), thread, turn, text }),
  z.strictObject({ type: z.literal("turn_changes"), thread, turn, summary }),
  z.strictObject({ type: z.literal("commands_changed"), thread }),
]);
export type Event = z.infer<typeof Event>;

export const Frame = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("event"), cursor, event: Event }),
  z.strictObject({ type: z.literal("resync"), cursor, snapshot: Snapshot }),
]);
export type Frame = z.infer<typeof Frame>;
