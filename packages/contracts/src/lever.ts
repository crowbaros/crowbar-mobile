import { z } from "zod";
import { Cursor, SortKey, TaskPage, TurnId, type Feature, type Scope } from "./core.ts";
import { DelegateTarget, Places, Task, TaskEvidence, Wait } from "./delegation.ts";
import {
  ArchiveScope,
  Branches,
  CopyStart,
  Key,
  Place,
  Project,
  ProjectAction,
  ProjectCopy,
  ProjectNote,
  ProjectRun,
} from "./projects.ts";
import {
  ChangedFile,
  Changes,
  Instance,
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
    place: Place.optional(),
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
  z.strictObject({ type: z.literal("waits") }),
  z.strictObject({ type: z.literal("end_wait"), thread, wait: text }),
  /** Also starts the `task` events of this thread. */
  z.strictObject({ type: z.literal("tasks"), thread, before: TaskPage.nullable() }),
  z.strictObject({ type: z.literal("delegate_targets"), thread }),
  /** Takes the delegate's own thread. */
  z.strictObject({ type: z.literal("task_evidence"), thread }),
  z.strictObject({ type: z.literal("project_start"), project: text }),
  z.strictObject({ type: z.literal("project_copies"), project: text, before: text.nullable() }),
  z.strictObject({ type: z.literal("project_actions"), project: text }),
  z.strictObject({
    type: z.literal("project_notes"),
    project: text,
    search: text.nullable(),
    before: text.nullable(),
  }),
  z.strictObject({ type: z.literal("preview_project_archive"), project: text }),
  /** A path starts at the person's home, which is the empty one. */
  z.strictObject({ type: z.literal("list_folders"), path: text }),
  /** With a `project` the folder is added to that one. */
  z.strictObject({ type: z.literal("open_project"), path: text, project }),
  z.strictObject({ type: z.literal("create_project"), parent: text, name: text }),
  z.strictObject({ type: z.literal("make_project"), thread, name: text }),
  /** Null leaves a field as it is. */
  z.strictObject({
    type: z.literal("update_project"),
    project: text,
    name: text.nullable(),
    pinned: z.boolean().nullable(),
    icon: text.nullable(),
  }),
  /** `revision` is the one the person was shown the preview of. */
  z.strictObject({ type: z.literal("archive_project"), project: text, revision: text }),
  z.strictObject({ type: z.literal("restore_project"), project: text }),
  z.strictObject({ type: z.literal("remove_project"), project: text }),
  z.strictObject({
    type: z.literal("prepare_copy"),
    project: text,
    key: Key,
    start: CopyStart,
  }),
  z.strictObject({ type: z.literal("cancel_copy"), project: text, key: Key }),
  /** `revision` is the one the person saw the command at. */
  z.strictObject({
    type: z.literal("run_action"),
    project: text,
    action: text,
    revision: text,
    copy: text.nullable(),
  }),
  z.strictObject({ type: z.literal("stop_action"), run: text }),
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
  waits: "lever:read",
  end_wait: "lever:operate",
  tasks: "lever:read",
  delegate_targets: "lever:read",
  task_evidence: "lever:read",
  project_start: "lever:read",
  project_copies: "lever:read",
  project_actions: "lever:read",
  project_notes: "lever:read",
  preview_project_archive: "lever:read",
  list_folders: "lever:operate",
  open_project: "lever:operate",
  create_project: "lever:operate",
  make_project: "lever:operate",
  update_project: "lever:operate",
  archive_project: "lever:operate",
  restore_project: "lever:operate",
  remove_project: "lever:operate",
  prepare_copy: "lever:operate",
  cancel_copy: "lever:operate",
  run_action: "lever:operate",
  stop_action: "lever:operate",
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
  waits: "delegation",
  end_wait: "delegation",
  tasks: "delegation",
  delegate_targets: "delegation",
  task_evidence: "delegation",
  project_start: "projects",
  project_copies: "projects",
  project_actions: "projects",
  project_notes: "projects",
  preview_project_archive: "projects",
  list_folders: "projects",
  open_project: "projects",
  create_project: "projects",
  make_project: "projects",
  update_project: "projects",
  archive_project: "projects",
  restore_project: "projects",
  remove_project: "projects",
  prepare_copy: "projects",
  cancel_copy: "projects",
  run_action: "projects",
  stop_action: "projects",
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
    ...(target.type === "new" && target.place ? (["projects"] as const) : []),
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
  z.strictObject({ type: z.literal("waits"), cursor, waits: z.array(Wait) }),
  z.strictObject({
    type: z.literal("tasks"),
    cursor,
    thread,
    /** Newest group first. */
    tasks: z.array(Task),
    before: TaskPage.nullable(),
  }),
  z.strictObject({
    type: z.literal("delegate_targets"),
    cursor,
    thread,
    /** Null when Lever could not count them. */
    places: Places.nullable(),
    targets: z.array(DelegateTarget),
  }),
  z.strictObject({
    type: z.literal("task_evidence"),
    cursor,
    thread,
    /** Null when there is nothing to compare. */
    evidence: TaskEvidence.nullable(),
  }),
  z.strictObject({
    type: z.literal("project_start"),
    cursor,
    /** Lever refuses a new thread here without a `place`. */
    copy_by_default: z.boolean(),
    /** Null when the folder is not the root of a Git repository. */
    branches: Branches.nullable(),
    /** Names of actions the desktop offers to run in a new copy. */
    setup: z.array(text),
    /** Who else can change files in the folder now. */
    notice: text.nullable(),
  }),
  z.strictObject({
    type: z.literal("project_copies"),
    cursor,
    copies: z.array(ProjectCopy),
    before: text.nullable(),
  }),
  z.strictObject({
    type: z.literal("project_actions"),
    cursor,
    revision: text,
    actions: z.array(ProjectAction),
    runs: z.array(ProjectRun),
  }),
  z.strictObject({
    type: z.literal("project_notes"),
    cursor,
    notes: z.array(ProjectNote),
    total: z.uint32(),
    before: text.nullable(),
  }),
  z.strictObject({
    type: z.literal("archive_preview"),
    cursor,
    revision: text,
    scope: ArchiveScope,
  }),
  z.strictObject({
    type: z.literal("folders"),
    path: text,
    folders: z.array(text),
    /** The root of a Git repository. */
    repository: z.boolean(),
    /** There may be folders that are not listed. */
    more: z.boolean(),
  }),
  z.strictObject({ type: z.literal("project_saved"), project: text }),
  z.strictObject({ type: z.literal("copy"), copy: ProjectCopy }),
  /** The work goes on. The same request with the same key says how it went. */
  z.strictObject({ type: z.literal("preparing") }),
  z.strictObject({ type: z.literal("run"), run: text }),
]);
export type Reply = z.infer<typeof Reply>;

export const Event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("projects"), projects: z.array(Project) }),
  z.strictObject({ type: z.literal("threads"), threads: z.array(Thread), removed: z.array(text) }),
  z.strictObject({ type: z.literal("turn"), turn: Turn }),
  z.strictObject({ type: z.literal("answer_delta"), thread, turn, text }),
  z.strictObject({ type: z.literal("turn_changes"), thread, turn, summary }),
  z.strictObject({ type: z.literal("commands_changed"), thread }),
  z.strictObject({ type: z.literal("waits"), waits: z.array(Wait), removed: z.array(text) }),
  z.strictObject({ type: z.literal("task"), thread, task: Task }),
  z.strictObject({ type: z.literal("notes_changed"), project: text }),
  z.strictObject({ type: z.literal("project_run"), run: ProjectRun }),
]);
export type Event = z.infer<typeof Event>;

export const Frame = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("event"), cursor, event: Event }),
  z.strictObject({ type: z.literal("resync"), cursor, snapshot: Snapshot }),
]);
export type Frame = z.infer<typeof Frame>;
