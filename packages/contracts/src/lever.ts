import { z } from "zod";
import { Cursor, SortKey, TurnId, type Feature, type Scope } from "./core.ts";
import {
  ChangedFile,
  Changes,
  Instance,
  Project,
  QueuedState,
  Snapshot,
  Switches,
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
    /** Every switch that is not named starts off. */
    switches: Switches.optional(),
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

/** A place in the results of one search text and project. */
export const SearchCursor = z.strictObject({ record: SortKey, part: z.uint32() });
export type SearchCursor = z.infer<typeof SearchCursor>;
export const MessagePart = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("message") }),
  z.strictObject({ type: z.literal("reply") }),
  /** Counted from zero among the messages sent while the turn ran. */
  z.strictObject({ type: z.literal("steer"), index: z.uint32() }),
]);
export type MessagePart = z.infer<typeof MessagePart>;
export const SearchMatch = z.strictObject({
  thread,
  project,
  turn,
  part: MessagePart,
  /** Where the match begins in the whole text, in UTF-8 bytes. */
  offset: z.uint32(),
  excerpt: text,
});
export type SearchMatch = z.infer<typeof SearchMatch>;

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
  z.strictObject({ type: z.literal("set_switch"), thread, switch: text, on: z.boolean() }),
  z.strictObject({ type: z.literal("rename"), thread, title: text }),
  z.strictObject({ type: z.literal("archive"), thread, archived }),
  z.strictObject({ type: z.literal("unqueue"), thread, queued: text }),
  z.strictObject({ type: z.literal("stop_command"), thread, work: text }),
  z.strictObject({ type: z.literal("withdraw_task"), thread, task: text }),
  z.strictObject({ type: z.literal("stop_group"), thread, group: text }),
  z.strictObject({ type: z.literal("search"), text, project, cursor: SearchCursor.nullable() }),
  z.strictObject({ type: z.literal("delete"), thread }),
  z.strictObject({ type: z.literal("regenerate_title"), thread }),
  /** `turns` is the count the person saw. */
  z.strictObject({
    type: z.literal("finish"),
    thread,
    turns: z.uint32(),
    finished: z.boolean(),
  }),
  /** The same `key` gives the same fork again. With `before` the fork leaves the message out. */
  z.strictObject({
    type: z.literal("fork"),
    thread,
    key: text,
    turn,
    part: MessagePart,
    before: z.boolean(),
  }),
  /** `repeat` says that the person read `confirm_retry` and chose to go on. */
  z.strictObject({ type: z.literal("retry"), thread, turn, repeat: z.boolean() }),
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
  set_switch: "lever:operate",
  search: "lever:read",
  delete: "lever:operate",
  regenerate_title: "lever:operate",
  finish: "lever:operate",
  fork: "lever:operate",
  retry: "lever:operate",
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
  set_switch: "details",
  search: "history",
  delete: "history",
  regenerate_title: "history",
  finish: "history",
  fork: "history",
  retry: "history",
};

/** What the host must have agreed to before it accepts this request. */
export function requiredFeatures(request: Request): Feature[] {
  if (request.type !== "send") {
    const feature = features[request.type];
    return feature ? [feature] : [];
  }
  const { quotes, uploads, target } = request;
  return [
    ...(target.type === "new" && target.switches ? (["details"] as const) : []),
    ...(quotes || uploads ? (["attachments"] as const) : []),
  ];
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
  /** Without a cursor, because it changes no record. */
  z.strictObject({
    type: z.literal("search_results"),
    matches: z.array(SearchMatch),
    next: SearchCursor.nullable(),
  }),
  z.strictObject({ type: z.literal("deleted"), thread, warning: text.nullable() }),
  /** `left_copy`: the source works in a copy of its project, and the fork does not. */
  z.strictObject({ type: z.literal("forked"), thread, left_copy: z.boolean() }),
  /** Nothing was sent yet. */
  z.strictObject({ type: z.literal("confirm_retry"), ask: text }),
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
