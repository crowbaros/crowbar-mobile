import { z } from "zod";
import { SortKey } from "./core.ts";

const text = z.string();
const optionalText = text.nullable();
const count = z.uint32();

export const ProjectDetails = z.strictObject({
  icon: text,
  pinned: z.boolean(),
  archived: z.boolean(),
});
export type ProjectDetails = z.infer<typeof ProjectDetails>;
/** Lever's own order, with archived ones among them. `details` needs the `projects` feature. */
export const Project = z.strictObject({
  id: text,
  name: text,
  details: ProjectDetails.optional(),
});
export type Project = z.infer<typeof Project>;

/** Chosen by the app. The same request with the same key does its work once. */
export const Key = z.string().regex(/^[a-f0-9]{32}$/);
export type Key = z.infer<typeof Key>;
/**
 * Where a new thread works. Without one it starts in the project's folder, which Lever refuses where
 * `copy_by_default` is true.
 */
export const Place = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("folder") }),
  z.strictObject({ type: z.literal("copy"), id: text, key: Key }),
]);
export type Place = z.infer<typeof Place>;
export const CopyStart = z.discriminatedUnion("type", [
  /** The folder as it is, with work that is not committed. */
  z.strictObject({ type: z.literal("current") }),
  z.strictObject({ type: z.literal("branch"), name: text }),
  /** The default branch of `origin` as it was last fetched. */
  z.strictObject({ type: z.literal("remote_default") }),
]);
export type CopyStart = z.infer<typeof CopyStart>;
export const Branches = z.strictObject({
  /** Null when the folder is on a commit. */
  current: optionalText,
  /** Whether there is a commit to start from. */
  committed: z.boolean(),
  names: z.array(text),
  remote_default: optionalText,
});
export type Branches = z.infer<typeof Branches>;
/** A folder of its own that Lever manages. */
export const ProjectCopy = z.strictObject({
  id: text,
  branch: optionalText,
  /** Why a thread cannot start in it. */
  unavailable: optionalText,
});
export type ProjectCopy = z.infer<typeof ProjectCopy>;

export const ProjectAction = z.strictObject({
  id: text,
  name: text,
  command: text,
  /** The desktop offers to run it in each new copy. */
  copy_setup: z.boolean(),
});
export type ProjectAction = z.infer<typeof ProjectAction>;
export const RunStatus = z.enum([
  "starting",
  "running",
  "succeeded",
  "failed",
  "stopped",
  "timed_out",
]);
export type RunStatus = z.infer<typeof RunStatus>;
export const ProjectRun = z.strictObject({
  id: text,
  project: text,
  action: text,
  /** Null for the project's own folder. */
  copy: optionalText,
  status: RunStatus,
  elapsed_ms: count,
  exit_code: z.int32().nullable(),
  diagnostic: optionalText,
  /** The end of each stream, once the run has finished. */
  stdout: text,
  stderr: text,
  /** It printed more than they hold. */
  cut: z.boolean(),
});
export type ProjectRun = z.infer<typeof ProjectRun>;
export const ProjectNote = z.strictObject({
  id: text,
  kind: text,
  text,
  /** A web address, a message link or a file. */
  source: optionalText,
  source_unavailable: z.boolean(),
  from_agent: z.boolean(),
  updated: SortKey,
});
export type ProjectNote = z.infer<typeof ProjectNote>;

/** What archiving a project ends. */
export const ArchiveScope = z.strictObject({
  threads: count,
  attached: count,
  working: count,
  requests: count,
  queued: count,
  waits: count,
  schedules: count,
  session_jobs: count,
  actions: count,
  reports: count,
  /** Windows on the desktop that have to close first. */
  windows: count,
  working_titles: z.array(text),
  attached_titles: z.array(text),
});
export type ArchiveScope = z.infer<typeof ArchiveScope>;
