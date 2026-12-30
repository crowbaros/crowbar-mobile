import { CopyStart, Key, type ProjectCopy, type Quote } from "@crowbar/contracts";

export type PlaceChoice =
  | { readonly type: "folder" }
  | { readonly type: "new_copy"; readonly start: CopyStart }
  | { readonly type: "copy"; readonly copy: Pick<ProjectCopy, "id" | "branch"> };

/** A message that went into the copy and may have arrived. Lever starts it once for its key. */
export interface LaunchInDoubt {
  readonly key: Key;
  /** The copy and all that was asked for. The key is good for exactly this. */
  readonly request: string;
  /** The person's part of it, because what the host offers can change without them. */
  readonly said: string;
}

/** Where the next new thread works. One row, because its parts have to be saved together. */
export interface NewPlace {
  /** The choice counts for this project only, until another one is made or the message is sent. */
  readonly project: string;
  readonly choice: PlaceChoice;
  /**
   * The same key always gives the same copy, so it goes with its message or when it is old. But it
   * stays while something is in doubt, because one copy takes only one thread.
   */
  readonly copying?: {
    readonly key: Key;
    /** By this device's clock. */
    readonly at: number;
    /** What the remote's default branch was then. */
    readonly from?: string;
    readonly made?: ProjectCopy["id"];
    /** Lever said that a thread has it, so an edited message can’t start in it. */
    readonly taken?: true;
  };
  /** Each until its own answer, an edit or a choice by the person that gives it up, or the draft’s end. */
  readonly doubts?: readonly LaunchInDoubt[];
}

export const newThreadPlace = "new:place";

const fields = (value: unknown) => Object(value) as Record<string, unknown>;

function readChoice(value: unknown): PlaceChoice | null {
  const { type, start, copy } = fields(value);
  if (type === "folder") return { type };
  if (type === "new_copy") {
    const parsed = CopyStart.safeParse(start);
    return parsed.success ? { type, start: parsed.data } : null;
  }
  const { id, branch } = fields(copy);
  if (type !== "copy" || typeof id !== "string") return null;
  return { type, copy: { id, branch: typeof branch === "string" ? branch : null } };
}

/** Null when nothing was chosen, and when the row is damaged. */
export function readPlace(drafts: ReadonlyMap<string, string>): NewPlace | null {
  let saved: Record<string, unknown>;
  try {
    saved = fields(JSON.parse(drafts.get(newThreadPlace) ?? "null"));
  } catch {
    return null;
  }
  const choice = readChoice(saved.choice);
  if (typeof saved.project !== "string" || !choice) return null;
  const { key, at, from, made, taken } = fields(saved.copying);
  const copying = Key.safeParse(key);
  const doubts = (Array.isArray(saved.doubts) ? saved.doubts : []).flatMap((item) => {
    const { key: launched, request, said } = fields(item);
    const parsed = Key.safeParse(launched);
    const whole = parsed.success && typeof request === "string" && typeof said === "string";
    return whole ? [{ key: parsed.data, request, said }] : [];
  });
  return {
    project: saved.project,
    choice,
    ...(copying.success && {
      copying: {
        key: copying.data,
        at: typeof at === "number" ? at : 0,
        ...(typeof from === "string" && { from }),
        ...(typeof made === "string" && { made }),
        ...(taken === true && { taken }),
      },
    }),
    ...(doubts.length > 0 && { doubts }),
  };
}

export const writePlace = (place: NewPlace) => JSON.stringify(place);

export function sameChoice(a: PlaceChoice, b: PlaceChoice): boolean {
  if (a.type === "copy" && b.type === "copy") return a.copy.id === b.copy.id;
  if (a.type !== "new_copy" || b.type !== "new_copy") return a.type === b.type;
  if (a.start.type === "branch" && b.start.type === "branch") return a.start.name === b.start.name;
  return a.start.type === b.start.type;
}

const MOST_BYTES = 16 * 1024;
/** What Lever refuses in a message that starts a thread in a copy, besides its size. */
const HIDDEN = /(?![\n\t])[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;

/** As the host joins them. */
function compose(text: string, quotes: readonly Quote[]) {
  if (!quotes.length) return text;
  const quoted = quotes.flatMap(({ text: passage, comment }) => [
    passage.trim() &&
      passage
        .trimEnd()
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n"),
    comment.trim(),
  ]);
  return [...quoted, text.trim()].filter(Boolean).join("\n\n");
}

/** Why a first message can't start in a copy, although the project's folder would take it. */
export function copyRefuses(
  text: string,
  quotes: readonly Quote[],
  files: number,
): string | undefined {
  if (files)
    return "The first message in a copy can’t carry files. Remove them, or work in the folder itself.";
  const message = compose(text, quotes);
  if (new TextEncoder().encode(message).length > MOST_BYTES)
    return "The first message in a copy can be up to 16 KB with its quotes. Shorten it, or work in the folder itself.";
  if (HIDDEN.test(message))
    return "This message has a hidden character that a copy can’t take. Remove it, or work in the folder itself.";
  return undefined;
}
