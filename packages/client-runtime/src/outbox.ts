import type { Key, Quote, Reply, Request, Target, UploadKind } from "@crowbar/contracts";
import { AuthError, InvalidError } from "./auth.ts";
import type { MachineClient } from "./client.ts";
import type { CommandPlace } from "./commands.ts";
import { RefusedError } from "./errors.ts";
import {
  copyRefuses,
  newThreadPlace,
  readPlace,
  sameChoice,
  writePlace,
  type LaunchInDoubt,
  type NewPlace,
  type PlaceChoice,
} from "./newPlace.ts";
import { newThreadChoices, newThreadText } from "./newThread.ts";
import { heldBack } from "./standing.ts";

export type AttachmentSource = "photos" | "camera" | "files";
export type StagedFile = {
  readonly kind: UploadKind;
  /** Names the copy in private storage. Never a path, because iOS moves the app's folder. */
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
};
type StagedQuote = Quote & { readonly kind: "quote"; readonly id: string };
export type Staged = StagedFile | StagedQuote;

export type Taken =
  | StagedFile
  | {
      readonly kind: "refused";
      readonly name: string;
      readonly why: "too_large" | "too_many" | "no_room" | "empty" | "unreadable";
    };

/** What one message can still take. */
export type Room = { readonly images: number; readonly documents: number; readonly bytes: number };

/** The platform's side: the pickers, and what was picked in private storage. */
export interface AttachmentFiles {
  readonly hasCamera: boolean;
  /** Settles once the person has chosen, with null when they backed out. */
  choose(source: AttachmentSource, limit: number): Promise<string | null>;
  /** Copies and converts what was chosen, pasted or dropped. Uses the batch up. */
  take(batch: string, machine: string, room: Room): Promise<readonly Taken[]>;
  drop(batch: string): void;
  /** One part as Base64. */
  read(machine: string, id: string, offset: number, length: number): Promise<string>;
  url(machine: string, id: string): string | null;
  remove(machine: string, ids: readonly string[]): void;
  /** Deletes every other file of this machine and says which of these exist. */
  keepOnly(machine: string, ids: readonly string[]): readonly string[];
  /** Deletes what belongs to any other machine. */
  keepMachines(ids: readonly string[]): void;
}

export type Outgoing =
  | { readonly status: "adding" }
  | { readonly status: "uploading"; readonly sent: number; readonly total: number }
  /** Lever makes the copy that the new thread will work in. The message has not gone out yet. */
  | { readonly status: "copying" }
  | { readonly status: "sending" }
  | {
      readonly status: "problem";
      readonly message: string;
      /** What another Send would do. Only true while the chosen place can be used. */
      readonly next?: string;
    };

/** `kept` is certain that nothing was sent. After `unknown` Lever may have the message. */
export type Delivery = { readonly thread: string } | "kept" | "unknown";

/** Where a new thread is to work, and how to name what Lever must do only once. */
export type PlaceWork = {
  readonly choice: PlaceChoice;
  readonly newKey: () => Key;
  /** The remote's default branch as the person saw it. */
  readonly from?: string;
};
type CopyWork = Omit<PlaceWork, "choice"> & {
  readonly choice: Exclude<PlaceChoice, { type: "folder" }>;
};
type NewTarget = Extract<Target, { type: "new" }>;

export const MOST_IMAGES = 6;
export const MOST_DOCUMENTS = 6;
/** What may wait on the host for one device, so more could never go out as one message. */
const MESSAGE_BYTES = 64 * 1024 * 1024;
const QUOTE_BYTES = 64 * 1024;
const BODY_BYTES = 1024 * 1024;
/** How long the host's names for uploads are. */
const UPLOAD_ID = 50;
const PART = 512 * 1024;
const LEAST_PART = 64 * 1024;

/**
 * Set while Lever may have a message that this draft still holds. Saved, so a restart keeps it. On a
 * full disk it lasts only as long as the app: not being able to write at all would be worse.
 */
const doubt = ":unconfirmed";
/** Which of them may have arrived: any message, or only ones that `new:place` can ask for again. */
const ANY = "1";
const IN_COPY = "copy";
export const unconfirmedKey = (key: string) => key + doubt;

const rejected = "This machine did not take the message. Nothing was sent.";
const archived = "This thread was archived before the message went out. Nothing was sent.";
const tooLong = "This message is too long to send. Shorten it or remove a quote.";
const lost = "The connection was lost. Nothing was sent. Send again once connected.";
const lostUploading =
  "The connection was lost before everything was uploaded. Nothing was sent. Send again to go on.";

const lostCopying =
  "The connection was lost during the copy. Nothing was sent. Send again to go on.";
const stillCopying = "Lever is still making this copy. Nothing was sent. Send again to go on.";
const cancelledCopying = "You cancelled the copy. Nothing was sent.";
const tooLate =
  "The copy is ready, but making it took too long. Nothing was sent. Send again to go on.";
const noStorage =
  "This device could not save the message, so nothing was sent. Free up some storage, then send again.";
const startedBefore =
  "This message may have started a thread that is no longer there, because it was archived or deleted. Look in Threads and Archived.";
const startNew = "Send again to start a new one.";
const freeCopy = "Restore that thread to go on there, or choose another place to send this again.";
const anotherCopy = "Send again to try with a new copy.";
const checkFirst = "Check Threads for your first message.";
const elsewhere = "Check Threads for this message. To send it again, choose another place first.";
const noProject = "Choose a project before sending. Nothing was sent.";

/** Lever says no more than that it is not done yet, so it is asked again. */
const ASK_AGAIN = 2000;
/** Lever gives a copy two minutes and the host gives Lever a little longer. */
const PATIENCE = 240_000;
/** The screen waits for this one. Lever takes up to 45 seconds to look the model up. */
const START_PATIENCE = 90_000;
/** The host's own words when it lost Lever, which may have started the thread by then. */
const LEVER_STOPPED = "Lever stopped before this finished.";
/**
 * Lever's own words once it has found no thread for the key, so they settle where that message went.
 * After an edit the other thread is most likely the message from before it.
 */
const COPY_IN_USE = "Another thread already uses this copy. Return to that thread";
/** Lever knows this very key, and what it was for is no longer there. */
const THREAD_GONE = "That launch is no longer available here.";
/** The copy is of no more use. Lever says so before it looks for a thread, which can be this one's own. */
const COPY_GONE = [
  "This copy was removed.",
  "This key belongs to a different copy.",
  "Another thread already uses this copy. Choose a different copy.",
  "Lever is removing this copy.",
  "The files of this copy are gone.",
  "The folder is missing or was replaced.",
  "The copy's Git folder or branch changed.",
  "The copy, its Git branch or its original folder is unavailable or changed.",
];
const isGone = ({ message }: Error) => COPY_GONE.some((words) => message.startsWith(words));
/** A copy of the current work that is older no longer has what the person means by that. */
const COPY_LASTS = 600_000;

const threadKey = "thread:";
const suffix = ":staged";
export const stagedKey = (key: string) => key + suffix;
export const hasDraft = (drafts: ReadonlyMap<string, string>, key: string) =>
  drafts.has(key) || drafts.has(stagedKey(key));

/** Whether there is anything to send. */
export const hasContent = (drafts: ReadonlyMap<string, string>, key: string) =>
  Boolean(drafts.get(key)?.trim()) || drafts.has(stagedKey(key));

const isFile = (item: Staged): item is StagedFile => item.kind !== "quote";
const order = { quote: 0, image: 1, document: 2 };
/** As the message will show them: quotes above the text, and Lever puts images before documents. */
const inOrder = (items: readonly Staged[]) =>
  Array.from(items).sort((a, b) => order[a.kind] - order[b.kind]);
/**
 * The host starts a new `> ` line only at LF, while Markdown also ends lines at CR. What follows one
 * would leave the quote and count as the person's own words. The others only look like line ends.
 */
const lines = (text: string) => text.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n");
const size = (text: string) => new TextEncoder().encode(text).length;

type Send = Extract<Request, { type: "send" }>;

function compose(
  target: Target,
  text = "",
  staged: readonly Staged[],
  uploads: readonly string[],
): Send {
  const quotes = staged.flatMap((item) =>
    item.kind === "quote" ? [{ text: item.text, comment: item.comment }] : [],
  );
  return {
    type: "send",
    target,
    text,
    // Even empty ones need a host that knows them.
    ...(quotes.length && { quotes }),
    ...(uploads.length && { uploads: [...uploads] }),
  };
}

const placeOf = (target: Target): CommandPlace =>
  target.type === "thread"
    ? { thread: target.thread, instance: null }
    : { thread: null, instance: target.instance };

const tooLarge = (request: Send) => size(JSON.stringify(request)) > BODY_BYTES;

/** The host turned the request itself down, so Lever never saw it. */
const refusedByHost = (error: unknown) =>
  error instanceof AuthError &&
  !(error instanceof InvalidError) &&
  [400, 401, 403].includes(error.status);

/** Lever was too slow for the host, or the host for the phone. */
const timedOut = (error: unknown) =>
  error instanceof AuthError && [0, 502, 503, 504].includes(error.status);

/** The copy to work in, once there is one. */
const copyOf = ({ choice, copying }: NewPlace) =>
  choice.type === "copy" ? choice.copy.id : copying?.made;
const asked = (copy: string | undefined, message: Send) => JSON.stringify([copy, message]);

const quotesOf = (staged: readonly Staged[]) => staged.filter((item) => item.kind === "quote");

function parse(raw: string): readonly Staged[] {
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((value): Staged[] => {
    const { kind, id, name, bytes, text, comment } = Object(value) as Record<string, unknown>;
    if (typeof id !== "string") return [];
    if (kind === "quote")
      return typeof text === "string" && typeof comment === "string"
        ? [{ kind, id, text, comment }]
        : [];
    if (kind !== "image" && kind !== "document") return [];
    return typeof name === "string" && typeof bytes === "number" ? [{ kind, id, name, bytes }] : [];
  });
}

const refusals: Record<Extract<Taken, { kind: "refused" }>["why"], (name: string) => string> = {
  too_large: (name) => `“${name}” is larger than 25 MB, the most Lever takes.`,
  no_room: (name) => `Attachments can be up to 64 MB together. “${name}” was not added.`,
  too_many: () => "A message can carry up to six images and six documents.",
  empty: (name) => `“${name}” is empty.`,
  unreadable: (name) => `Could not read “${name}”. Try again, or choose another file.`,
};

/** Says why for the first two. A longer notice would push the draft off a small screen. */
function refusal(taken: readonly Taken[]): string | undefined {
  const reasons = new Set(
    taken.flatMap((item) => (item.kind === "refused" ? [refusals[item.why](item.name)] : [])),
  );
  if (reasons.size === 0) return undefined;
  const more = reasons.size - 2;
  return [
    ...Array.from(reasons).slice(0, 2),
    ...(more > 0 ? [`${more} more ${more === 1 ? "was" : "were"} not added.`] : []),
  ].join(" ");
}

function unlessAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error("Given up."));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop);
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Something on this device stopped the message, such as a file it can't read while it is locked. */
class LocalError extends Error {
  constructor(
    message: string,
    readonly next?: string,
  ) {
    super(message);
  }
}

/** One go at a message. It lives on one connection, so nothing goes out long after the tap. */
type Attempt = {
  readonly key: string;
  readonly controller: AbortController;
  connection?: number;
  /** Smaller after a part that was too slow for the host. */
  part: number;
  /** The message itself is on its way, so nothing can call it back. */
  asked: boolean;
};

type Machine = Pick<
  MachineClient,
  "request" | "getState" | "subscribe" | "draft" | "draftUnsaved" | "commands" | "programOf"
>;

/**
 * What a draft holds besides its text, and the way out of it. Files are uploaded only once the
 * person sends, because the host forgets them after ten minutes. Text, files and quotes leave the
 * phone's storage only when the host has confirmed the message.
 */
export class Outbox {
  private readonly states = new Map<string, Outgoing>();
  private readonly attempts = new Map<string, Attempt>();
  private readonly parsed = new Map<string, { raw: string; items: readonly Staged[] }>();
  /** The host's name for each file it has, or has a part of. */
  private readonly uploads = new Map<string, string>();
  /** Uploads the host has been told to forget and has yet to answer for. */
  private readonly releasing = new Set<Promise<unknown>>();
  private readonly listeners = new Set<() => void>();
  private discarded = false;
  private count = 0;

  constructor(
    private readonly machine: Machine,
    private readonly id: string,
    private readonly files: AttachmentFiles,
    private readonly settle: (sent: ReadonlyMap<string, string>, key: string) => void,
  ) {}

  get hasCamera() {
    return this.files.hasCamera;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(key: string): Outgoing | undefined {
    return this.states.get(key);
  }

  /** Lever may already have what this draft says, so the person has to look before sending it again. */
  unconfirmed(key: string) {
    return !this.busy(key) && this.machine.getState().drafts.has(unconfirmedKey(key));
  }

  staged(key: string): readonly Staged[] {
    const raw = this.machine.getState().drafts.get(stagedKey(key)) ?? "";
    const known = this.parsed.get(key);
    if (known?.raw === raw) return known.items;
    const items = raw ? parse(raw) : [];
    this.parsed.set(key, { raw, items });
    return items;
  }

  thumbnail({ kind, id }: Staged): string | null {
    return kind === "image" ? this.files.url(this.id, id) : null;
  }

  async choose(key: string, source: AttachmentSource): Promise<void> {
    if (this.busy(key) || this.discarded) return;
    const { images, documents } = this.room(key);
    const limit = source === "files" ? images + documents : images;
    let batch: string | null;
    try {
      batch = await this.files.choose(source, limit);
    } catch (error) {
      return this.fail(key, error instanceof Error ? error.message : "Could not open this.");
    }
    if (batch !== null) await this.add(key, batch);
  }

  /** A picker can stay open for longer than the thread it was opened for. */
  private gone(key: string) {
    return key.startsWith(threadKey) && !this.thread(key);
  }

  private thread(key: string) {
    return this.machine.getState().snapshot.threads.find(({ id }) => threadKey + id === key);
  }

  /** Stages what a picker, the clipboard or a drop left in `batch`. */
  async add(key: string, batch: string): Promise<void> {
    if (this.busy(key) || this.discarded || this.gone(key)) return this.files.drop(batch);
    const attempt = this.begin(key, { status: "adding" });
    let taken: readonly Taken[];
    try {
      taken = await this.files.take(batch, this.id, this.room(key));
    } catch {
      taken = [{ kind: "refused", name: "Attachment", why: "unreadable" }];
    }
    const added = taken.filter((item) => item.kind !== "refused");
    if (attempt.controller.signal.aborted) {
      const ids = added.map(({ id }) => id);
      if (ids.length) this.files.remove(this.id, ids);
      return;
    }
    if (added.length) this.write(key, [...this.staged(key), ...added]);
    this.end(attempt, refusal(taken));
  }

  /** Why the draft can't go out with its files, by its text and what is known of the harness. */
  heldBack(key: string, place: CommandPlace): string | undefined {
    const staged = this.staged(key);
    // The host reads a message with a quote as prose.
    if (!staged.some(isFile) || !staged.every(isFile)) return undefined;
    const text = this.machine.getState().drafts.get(key) ?? "";
    const { commands } = this.machine;
    return heldBack(text, commands.get(place)?.commands, this.machine.programOf(place));
  }

  quote(key: string, passage: string): "added" | "busy" | "refused" {
    // The rest of a long answer can arrive after its thread was deleted.
    if (this.gone(key)) return "refused";
    if (this.busy(key) || this.discarded) return "busy";
    const text = lines(passage)
      .replace(/^\s*\n/, "")
      .trimEnd();
    if (!text) return "refused";
    if (size(text) > QUOTE_BYTES) {
      this.fail(key, "A quote can be up to 64 KB. Select the part you mean.");
      return "refused";
    }
    const staged = this.staged(key);
    let id: string;
    do id = `quote-${++this.count}`;
    while (staged.some((item) => item.id === id));
    this.write(key, [...staged, { kind: "quote", id, text, comment: "" }]);
    return "added";
  }

  comment(key: string, id: string, comment: string) {
    if (this.busy(key)) return;
    this.write(
      key,
      this.staged(key).map((item) =>
        item.kind === "quote" && item.id === id
          ? { ...item, comment: lines(comment).trim() }
          : item,
      ),
    );
  }

  remove(key: string, id: string) {
    if (this.busy(key)) return;
    const staged = this.staged(key);
    const item = staged.find((other) => other.id === id);
    if (!item) return;
    this.write(
      key,
      staged.filter((other) => other !== item),
    );
    if (isFile(item)) this.drop([item]);
  }

  /** Gives up adding, uploading or copying. A message that is on its way can't be called back. */
  cancel(key: string) {
    const status = this.get(key)?.status;
    if (status === "sending") return;
    const attempt = this.attempts.get(key);
    if (!attempt) return;
    attempt.controller.abort();
    this.release(this.staged(key));
    if (status === "copying") this.cancelCopy();
    this.end(attempt, status === "copying" ? cancelledCopying : undefined);
  }

  /** The key stays busy until Lever has given up, so the next copy needs another one. */
  private cancelCopy() {
    const { drafts, sync } = this.machine.getState();
    const place = readPlace(drafts);
    // One that was made, or that Lever can't be told of now, serves the next Send.
    if (!place?.copying || place.copying.made || sync !== "live") return;
    const { project, choice, copying } = place;
    this.savePlace({ project, choice });
    this.machine.request({ type: "cancel_copy", project, key: copying.key }).catch(() => {});
  }

  /** Sends the draft as it is saved by the time its files are with the host. Never throws. */
  async deliver(key: string, target: Target, work?: PlaceWork): Promise<Delivery> {
    const staged = this.staged(key);
    const { drafts, registration } = this.machine.getState();
    if (this.busy(key) || this.discarded || !hasContent(drafts, key)) return "kept";
    if (staged.length && !registration.features.includes("attachments")) {
      this.fail(key, "This machine can’t take attachments. Remove them to send.");
      return "kept";
    }
    if (target.type === "new" && target.switches && !registration.features.includes("details")) {
      this.fail(
        key,
        "This machine can’t start a thread with these switches. Update CrowbarOS on it.",
      );
      return "kept";
    }
    const place = work ?? (target.type === "new" && target.place);
    if (place && !registration.features.includes("projects")) {
      this.fail(key, "This machine can’t say where a thread works. Update CrowbarOS on it.");
      return "kept";
    }
    const held = this.heldBack(key, placeOf(target));
    if (held) {
      this.fail(key, held);
      return "kept";
    }
    if (this.thread(key)?.archived) {
      this.fail(key, archived);
      return "kept";
    }
    const files = staged.filter(isFile);
    if (work && target.type === "new") {
      const { choice } = work;
      if (choice.type === "folder") return this.deliver(key, { ...target, place: choice });
      const refused = copyRefuses(drafts.get(key) ?? "", quotesOf(staged), files.length);
      if (refused || target.project === null) {
        this.fail(key, refused ?? noProject);
        return "kept";
      }
      return this.deliverToCopy(target, target.project, staged, { ...work, choice });
    }
    // Before minutes of uploading, and again after them, because the text can still grow.
    const likely = files.map(() => "upload-".padEnd(UPLOAD_ID));
    if (tooLarge(compose(target, drafts.get(key), staged, likely))) {
      this.fail(key, tooLong);
      return "kept";
    }
    const attempt = this.begin(key, { status: "sending" });
    try {
      for (let again = false; ; again = true) {
        const uploads = await this.uploadAll(files, attempt);
        const result = await this.post(target, staged, uploads, attempt);
        if (!(result instanceof RefusedError)) {
          // Once sent, the attempt has ended with the draft.
          this.end(attempt);
          return result;
        }
        if (again || !(await this.expired(files, attempt))) throw result;
      }
    } catch (error) {
      const known = error instanceof RefusedError || error instanceof LocalError;
      this.end(attempt, known ? error.message : files.length ? lostUploading : lost);
      return "kept";
    }
  }

  /** Like an upload, the copy comes first, and nothing is sent until it is there. */
  private async deliverToCopy(
    target: NewTarget,
    project: string,
    staged: readonly Staged[],
    work: CopyWork,
  ): Promise<Delivery> {
    const until = Date.now() + PATIENCE;
    // Decided once, so that the copy the message goes into is the one that is saved with it.
    const place = this.goOn(target, project, work);
    const known = copyOf(place);
    const attempt = this.begin(newThreadText, { status: known ? "sending" : "copying" });
    try {
      const ready = known ? place : await this.prepareCopy(place, work, attempt, until);
      const result = await this.launch(target, ready, staged, work.newKey, attempt, until);
      this.end(attempt);
      return result;
    } catch (error) {
      const said = error instanceof RefusedError || error instanceof LocalError;
      const next = error instanceof LocalError ? error.next : undefined;
      this.end(attempt, said ? error.message : lostCopying, next);
      return "kept";
    }
  }

  /** The person chose a place. While the message as it stands is in doubt, the same choice changes nothing. */
  choosePlace(project: string, choice: PlaceChoice) {
    const { drafts } = this.machine.getState();
    const known = readPlace(drafts);
    const same = known?.project === project && sameChoice(known.choice, choice);
    const said = this.said();
    const stays = same && this.inDoubt(known).some((launch) => launch.said === said);
    if (!stays) this.startOver(project, choice);
    this.edited(newThreadText);
  }

  /**
   * Whether sending now asks again for the only message in doubt. With another one in doubt, that can
   * have started in this copy and left it since, and then Lever would start this one too.
   * Only then can the person be told that Lever starts it once.
   */
  startsOnce(target: NewTarget, choice: PlaceChoice): boolean {
    const { drafts } = this.machine.getState();
    const place = readPlace(drafts);
    if (drafts.get(unconfirmedKey(newThreadText)) !== IN_COPY || !place) return false;
    if (place.project !== target.project || !sameChoice(place.choice, choice)) return false;
    const doubts = this.inDoubt(place);
    return doubts.length === 1 && doubts[0]?.request === this.asks(target, place);
  }

  /**
   * Whether a Send goes on with the copy that is saved for the same choice. Only this decides it, because
   * what the screen says about the copy has to be what happens.
   */
  keepsCopy(target: NewTarget | null, project: string, from?: string): boolean {
    const place = readPlace(this.machine.getState().drafts);
    if (place?.project !== project) return false;
    const { choice, copying } = place;
    const doubts = this.inDoubt(place);
    if (doubts.length) {
      const said = this.said();
      const request = target && this.asks(target, place);
      // A copy that is taken is of no use to any other message, but it finds these again.
      return !copying?.taken || doubts.some((d) => d.request === request || d.said === said);
    }
    if (!copying || Math.abs(Date.now() - copying.at) >= COPY_LASTS) return false;
    // Without both names nobody can say that it is still the branch the person sees.
    const remote = choice.type === "new_copy" && choice.start.type === "remote_default";
    return !remote || (from !== undefined && copying.from === from);
  }

  /** What the person wrote and chose, however the host's own offers change. */
  private said() {
    const { drafts } = this.machine.getState();
    const quotes = quotesOf(this.staged(newThreadText)).map(({ text, comment }) => [text, comment]);
    return JSON.stringify([drafts.get(newThreadText), quotes, drafts.get(newThreadChoices)]);
  }

  private asks(target: NewTarget, place: NewPlace) {
    return asked(copyOf(place), this.composed(target));
  }

  private composed(target: NewTarget) {
    const text = this.machine.getState().drafts.get(newThreadText);
    return compose(target, text, this.staged(newThreadText), []);
  }

  private inDoubt(place: NewPlace): readonly LaunchInDoubt[] {
    const marked = this.machine.getState().drafts.has(unconfirmedKey(newThreadText));
    return (marked && place.doubts) || [];
  }

  /** What an earlier Send left for this one, or a new start. */
  private goOn(target: NewTarget, project: string, { choice, from }: CopyWork): NewPlace {
    const known = readPlace(this.machine.getState().drafts);
    const goesOn = known && sameChoice(known.choice, choice);
    if (!goesOn || !this.keepsCopy(target, project, from)) return this.startOver(project, choice);
    const { copying } = known;
    return this.inDoubt(known).length ? known : { project, choice, copying };
  }

  /** Gives up the copy, and with it the keys that could still find what is in doubt. */
  private startOver(project: string, choice: PlaceChoice): NewPlace {
    const { drafts } = this.machine.getState();
    const mark = unconfirmedKey(newThreadText);
    if (drafts.get(mark) === IN_COPY && readPlace(drafts)?.doubts) this.machine.draft(mark, ANY);
    const place = { project, choice };
    this.savePlace(place);
    return place;
  }

  private savePlace(place: NewPlace) {
    this.machine.draft(newThreadPlace, writePlace(place));
  }

  /** The same key gives the same copy, so every request may be repeated. */
  private async prepareCopy(
    { project, choice, copying: known }: NewPlace,
    { newKey, from }: CopyWork,
    attempt: Attempt,
    until: number,
  ): Promise<NewPlace> {
    if (choice.type !== "new_copy") throw new Error("Nothing to copy.");
    const { start } = choice;
    const named = start.type === "remote_default" && from !== undefined ? { from } : {};
    const copying = known ?? { key: newKey(), at: Date.now(), ...named };
    // First, so that a copy the app never hears of is found again.
    this.savePlace({ project, choice, copying });
    if (this.machine.draftUnsaved(newThreadPlace)) throw new LocalError(noStorage);
    const request = { type: "prepare_copy", project, key: copying.key, start } as const;
    for (;;) {
      await this.whenReady(attempt);
      // The app can have been asleep since the last answer.
      if (Date.now() >= until) throw new LocalError(stillCopying);
      const reply = await this.whileConnected(
        this.machine.request(request, attempt.controller.signal),
        attempt,
      ).catch((error: unknown) => {
        if (refusedByHost(error)) throw new LocalError(rejected);
        if (error instanceof RefusedError && isGone(error)) this.startOver(project, choice);
        if (!timedOut(error) || !this.connects(attempt)) throw error;
        return null;
      });
      if (reply?.type === "copy") {
        const place = { project, choice, copying: { ...copying, made: reply.copy.id } };
        this.savePlace(place);
        return place;
      }
      if (reply && reply.type !== "preparing") throw new Error("Unexpected reply.");
      await this.pause(ASK_AGAIN, attempt);
    }
  }

  /** Starts the thread in its copy. Throws only when this started nothing. */
  private async launch(
    target: NewTarget,
    place: NewPlace,
    staged: readonly Staged[],
    newKey: () => Key,
    attempt: Attempt,
    until: number,
  ): Promise<Delivery> {
    const { key } = attempt;
    const mark = unconfirmedKey(key);
    const { project, choice } = place;
    await this.whenReady(attempt);
    if (Date.now() >= until) throw new LocalError(tooLate);
    // What was typed during the copy belongs to the message too.
    const { drafts } = this.machine.getState();
    if (!hasContent(drafts, key)) return "kept";
    const refused = copyRefuses(drafts.get(key) ?? "", quotesOf(staged), 0);
    if (refused) throw new LocalError(refused);
    const copy = copyOf(place);
    if (copy === undefined) throw new Error("No copy.");
    const message = this.composed(target);
    const request = asked(copy, message);
    const doubts = this.inDoubt(place);
    const again = doubts.find((launch) => launch.request === request);
    const others = doubts.filter((launch) => launch !== again);
    const said = this.said();
    // The key stays, but the person may have come back to this by another way than the first time.
    const launch = { key: again?.key ?? newKey(), request, said };
    const before = drafts.get(mark);
    /** This one went nowhere, so the row is what it was, but for what the person chose since. */
    const undo = () => {
      const doubted = again ? [...others, launch] : doubts;
      this.savePlace(doubted.length ? { ...place, doubts: doubted } : place);
      this.machine.draft(mark, before ?? "");
    };
    this.show(key, { status: "sending" });
    this.savePlace({ ...place, doubts: [...others, launch] });
    this.machine.draft(mark, before ?? IN_COPY);
    const sent = this.machine.getState().drafts;
    // Without both, nothing would keep this from starting twice after a restart.
    if ([newThreadPlace, mark].some((name) => this.machine.draftUnsaved(name))) {
      undo();
      throw new LocalError(noStorage);
    }
    if (!this.ready(attempt)) {
      undo();
      throw new LocalError(lost);
    }
    attempt.asked = true;
    const placed = { ...target, place: { type: "copy", id: copy, key: launch.key } } as const;
    const answerBy = Date.now() + START_PATIENCE;
    for (let reached = false; ; reached = true) {
      try {
        const reply = await this.whileConnected(
          this.machine.request({ ...message, target: placed }),
          attempt,
        );
        if (reply.type === "sent" || reply.type === "queued") {
          this.finish(sent, key, [], attempt);
          return { thread: reply.thread };
        }
        if (reply.type !== "preparing") throw new Error("Unexpected reply.");
        // Only on this connection. After it the person sends again, and the same key finds the thread.
        await this.pause(ASK_AGAIN, attempt);
        await this.whenReady(attempt);
        if (Date.now() >= answerBy) return "unknown";
      } catch (error) {
        attempt.asked = false;
        if (!(error instanceof RefusedError)) {
          if (reached || !refusedByHost(error)) return "unknown";
          undo();
          throw new LocalError(rejected);
        }
        const inUse = error.message.startsWith(COPY_IN_USE);
        const gone = isGone(error);
        const over = error.message.startsWith(THREAD_GONE);
        // The host refuses some of them by itself, and then knows nothing of an earlier try.
        if (!inUse && !over && (reached || again || error.message.startsWith(LEVER_STOPPED))) {
          this.end(attempt, gone ? `${error.message} ${elsewhere}` : error.message);
          return "unknown";
        }
        if (over) {
          // The mark stays, because only the person can tell whether that thread is still wanted.
          this.startOver(project, choice);
          this.machine.draft(mark, ANY);
          if (choice.type === "copy") throw new LocalError(`${startedBefore} ${freeCopy}`);
          throw new LocalError(startedBefore, startNew);
        }
        // This one started nothing, which ends its doubt but no other.
        this.machine.draft(mark, !others.length && before === IN_COPY ? "" : (before ?? ""));
        const useless = inUse || gone;
        const { copying } = place;
        if (!useless) this.savePlace(others.length ? { ...place, doubts: others } : place);
        else if (!others.length) this.startOver(project, choice);
        else
          this.savePlace({
            ...place,
            doubts: others,
            ...(copying && { copying: { ...copying, taken: true } }),
          });
        if (!useless) throw error;
        const fresh = copying && !others.some((other) => other.said === said);
        throw new LocalError(
          others.length ? `${error.message} ${checkFirst}` : error.message,
          fresh ? anotherCopy : undefined,
        );
      }
    }
  }

  /**
   * Whether this attempt may go on at this very moment. A promise that has settled is acted on a
   * little later, and by then the person can have cancelled or the connection can have gone.
   */
  private ready(attempt: Attempt) {
    const { sync, liveGeneration } = this.machine.getState();
    return this.current(attempt) && sync === "live" && liveGeneration === attempt.connection;
  }

  private current(attempt: Attempt) {
    return !attempt.controller.signal.aborted && this.attempts.get(attempt.key) === attempt;
  }

  /** `connected`, and still so at this very moment. */
  private async whenReady(attempt: Attempt): Promise<void> {
    do await this.connected(attempt);
    while (!this.ready(attempt));
  }

  private connects(attempt: Attempt) {
    const { transport } = this.machine.getState();
    return !attempt.controller.signal.aborted && transport === "online";
  }

  /** Fails as soon as the connection does, because its requests can take much longer to. */
  private async whileConnected<Value>(work: Promise<Value>, attempt: Attempt): Promise<Value> {
    const gone = new AbortController();
    const unsubscribe = this.machine.subscribe(() => {
      if (!this.connects(attempt)) gone.abort();
    });
    const { signal } = attempt.controller;
    const stop = () => gone.abort();
    signal.addEventListener("abort", stop);
    if (!this.connects(attempt)) stop();
    try {
      return await unlessAborted(work, gone.signal);
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", stop);
    }
  }

  private async pause(time: number, attempt: Attempt) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, time);
    });
    try {
      await this.whileConnected(over, attempt);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Gives the host's name for each file, in order. Until it is done, nothing has been sent. */
  private async uploadAll(files: readonly StagedFile[], attempt: Attempt) {
    const total = files.reduce((sum, { bytes }) => sum + bytes, 0);
    const uploads: string[] = [];
    let before = 0;
    const progress = (received: number) => {
      if (this.current(attempt))
        this.show(attempt.key, { status: "uploading", sent: before + received, total });
    };
    for (const file of files) {
      progress(0);
      uploads.push(await this.upload(file, attempt, progress));
      before += file.bytes;
    }
    await this.connected(attempt);
    return uploads;
  }

  /** Throws only when nothing was sent. A refusal, which it returns, is just as certain. */
  private async post(
    target: Target,
    staged: readonly Staged[],
    uploads: readonly string[],
    attempt: Attempt,
  ): Promise<Delivery | RefusedError> {
    const { key } = attempt;
    if (!this.ready(attempt)) throw new Error("No connection.");
    // Uploads can take minutes, and what was typed meanwhile belongs to the message too.
    const sent = this.machine.getState().drafts;
    if (!hasContent(sent, key)) return "kept";
    const request = compose(target, sent.get(key), staged, uploads);
    if (tooLarge(request)) throw new LocalError(tooLong);
    const held = this.heldBack(key, placeOf(target));
    if (held) throw new LocalError(held);
    this.show(key, { status: "sending" });
    const doubted = sent.get(unconfirmedKey(key));
    // Before it goes, because the app can end while it is on its way.
    this.machine.draft(unconfirmedKey(key), ANY);
    /** This one did not arrive, which says nothing about one before it. */
    const settleDoubt = () => {
      this.machine.draft(unconfirmedKey(key), doubted ?? "");
    };
    const files = staged.filter(isFile);
    let thread: string;
    try {
      // Last of all, because whoever heard of the two changes above can have ended this.
      if (!this.ready(attempt)) throw new LocalError(files.length ? lostUploading : lost);
      attempt.asked = true;
      const reply = await this.machine.request(request);
      if (reply.type !== "sent" && reply.type !== "queued") throw new Error("Unexpected reply.");
      if (target.type === "thread" && reply.thread !== target.thread)
        throw new Error("Unexpected thread.");
      ({ thread } = reply);
    } catch (error) {
      attempt.asked = false;
      const certain = refusedByHost(error) ? new LocalError(rejected) : error;
      if (certain instanceof RefusedError || certain instanceof LocalError) {
        settleDoubt();
        // While the message was out, it could not be ended for this.
        this.endArchived(attempt);
        if (certain instanceof RefusedError) return certain;
        throw certain;
      }
      // The host never takes the same uploads twice, so another try starts them afresh.
      for (const file of files) this.uploads.delete(file.id);
      return "unknown";
    }
    this.finish(sent, key, files, attempt);
    return { thread };
  }

  /** Lever has the message, so the draft it came from goes. */
  private finish(
    sent: ReadonlyMap<string, string>,
    key: string,
    files: readonly StagedFile[],
    attempt: Attempt,
  ) {
    if (this.discarded) return;
    // Not if its thread went while the answer was on its way, which ended it already.
    if (this.current(attempt)) {
      this.attempts.delete(key);
      this.states.delete(key);
    }
    this.settle(sent, key);
    for (const file of files) this.uploads.delete(file.id);
    this.drop(files);
    this.notify();
  }

  /**
   * Whether a send was refused only because files expired while others went up. Then some are gone
   * and some are not. Lever's own answer uses up all of them, and would be the same again.
   */
  private async expired(files: readonly StagedFile[], attempt: Attempt): Promise<boolean> {
    let gone = 0;
    for (const { id } of files) {
      const upload = this.uploads.get(id);
      if (upload !== undefined && (await this.probe(id, upload, attempt)) === null) gone++;
    }
    return gone > 0 && gone < files.length;
  }

  /** How much of a file the host has, or null when it no longer knows of it. */
  private async probe(id: string, upload: string, attempt: Attempt): Promise<number | null> {
    try {
      // An empty part changes nothing.
      const request = { type: "append_upload", upload, offset: 0, data_base64: "" } as const;
      return (await this.ask(request, attempt)).received;
    } catch (error) {
      if (!(error instanceof RefusedError)) throw error;
      if (this.uploads.get(id) === upload) this.uploads.delete(id);
      return null;
    }
  }

  /** The person changed the draft, so what stopped the last one no longer matters. */
  edited(draft: string) {
    const key = draft.endsWith(suffix) ? draft.slice(0, -suffix.length) : draft;
    this.forgetEmpty(key);
    if (this.get(key)?.status !== "problem") return;
    this.states.delete(key);
    this.notify();
  }

  /** At start: deletes files no draft names, and takes back the names of files that are gone. */
  adopt() {
    // The draft can have been emptied while its message was on its way, just before the app ended.
    for (const key of [...this.keysWith(doubt), newThreadText]) this.forgetEmpty(key);
    const keys = this.keysWith(suffix);
    const ids = keys.flatMap((key) => this.staged(key).filter(isFile)).map(({ id }) => id);
    const found = new Set(this.files.keepOnly(this.id, ids));
    for (const key of keys) {
      const staged = this.staged(key);
      const kept = staged.filter((item) => !isFile(item) || found.has(item.id));
      if (kept.length === staged.length && staged.length) continue;
      this.write(key, kept);
      // A damaged row names nothing that could be missed.
      if (!staged.length) continue;
      this.fail(key, "Some attachments are no longer on this device. Attach them again.");
    }
  }

  /**
   * Deletes what waits for threads the host no longer has, so nobody could reach it any more. An
   * archived thread still counts: Lever lists it, and every snapshot has it. But it takes no message
   * until it is restored, so one whose files are still going up ends there, and its draft waits.
   */
  followThreads() {
    for (const attempt of Array.from(this.attempts.values())) this.endArchived(attempt);
    const { drafts } = this.machine.getState();
    const drafted = Array.from(drafts.keys(), (key) =>
      [suffix, doubt].reduce(
        (name, end) => (name.endsWith(end) ? name.slice(0, -end.length) : name),
        key,
      ),
    );
    const keys = [...drafted, ...this.attempts.keys()].filter((key) => this.gone(key));
    if (keys.length === 0) return;
    for (const key of new Set(keys)) {
      this.attempts.get(key)?.controller.abort();
      this.attempts.delete(key);
      this.states.delete(key);
      const staged = this.staged(key);
      for (const name of [key, stagedKey(key), unconfirmedKey(key)])
        if (this.machine.getState().drafts.has(name)) this.machine.draft(name, "");
      this.drop(staged.filter(isFile));
    }
    this.notify();
  }

  private endArchived(attempt: Attempt) {
    const { key } = attempt;
    if (!this.current(attempt) || !this.thread(key)?.archived) return;
    if (attempt.asked || this.get(key)?.status === "adding") return;
    attempt.controller.abort();
    this.release(this.staged(key));
    this.end(attempt, archived);
  }

  /** The machine is forgotten. Its files go with `keepMachines`, and late ones as they arrive. */
  discard() {
    this.discarded = true;
    for (const { controller } of this.attempts.values()) controller.abort();
    this.attempts.clear();
    this.states.clear();
    this.uploads.clear();
    this.notify();
  }

  /**
   * With nothing left to send, nothing can go out twice. The next message is another one, so it gets
   * a copy of its own instead of one from whenever this was written.
   */
  private forgetEmpty(key: string) {
    const { drafts } = this.machine.getState();
    if (this.busy(key) || hasContent(drafts, key)) return;
    if (drafts.has(unconfirmedKey(key))) this.machine.draft(unconfirmedKey(key), "");
    if (key !== newThreadText) return;
    const place = readPlace(drafts);
    if (place?.copying || place?.doubts)
      this.savePlace({ project: place.project, choice: place.choice });
  }

  private keysWith(ending: string) {
    return Array.from(this.machine.getState().drafts.keys()).flatMap((key) =>
      key.endsWith(ending) ? [key.slice(0, -ending.length)] : [],
    );
  }

  /** False while the draft is being added to or sent. */
  takesMore(key: string) {
    return !this.busy(key);
  }

  private busy(key: string) {
    return this.attempts.has(key);
  }

  private room(key: string): Room {
    const files = this.staged(key).filter(isFile);
    const images = files.filter(({ kind }) => kind === "image").length;
    return {
      images: Math.max(0, MOST_IMAGES - images),
      documents: Math.max(0, MOST_DOCUMENTS - (files.length - images)),
      bytes: Math.max(0, MESSAGE_BYTES - files.reduce((sum, { bytes }) => sum + bytes, 0)),
    };
  }

  private write(key: string, items: readonly Staged[]) {
    this.machine.draft(stagedKey(key), items.length ? JSON.stringify(inOrder(items)) : "");
  }

  private begin(key: string, state: Outgoing): Attempt {
    const attempt = { key, controller: new AbortController(), part: PART, asked: false };
    this.attempts.set(key, attempt);
    this.show(key, state);
    return attempt;
  }

  /** Later ends of an attempt that was given up change nothing. */
  private end(attempt: Attempt, problem?: string, next?: string) {
    const { key } = attempt;
    if (this.attempts.get(key) !== attempt) return;
    this.attempts.delete(key);
    this.forgetEmpty(key);
    // A revoked machine shows no composer, and coming back to it says nothing about this message.
    const revoked = this.machine.getState().transport === "revoked";
    if (problem !== undefined && !revoked) return this.fail(key, problem, next);
    this.states.delete(key);
    this.notify();
  }

  private fail(key: string, message: string, next?: string) {
    // Such as a picker that could not open, while the draft has been sent on meanwhile.
    if (!this.busy(key)) this.show(key, { status: "problem", message, ...(next && { next }) });
  }

  private show(key: string, state: Outgoing) {
    if (this.discarded) return;
    this.states.set(key, state);
    this.notify();
  }

  private notify() {
    for (const listener of Array.from(this.listeners)) listener();
  }

  private drop(files: readonly StagedFile[]) {
    const ids = files.map(({ id }) => id);
    if (ids.length) this.files.remove(this.id, ids);
    this.release(files);
  }

  /** Until they expire, uploads count toward what this device may have on the host in all threads. */
  private release(items: readonly Staged[]) {
    for (const { id } of items) {
      const upload = this.uploads.get(id);
      this.uploads.delete(id);
      if (upload !== undefined) this.forget(upload);
    }
  }

  /** Nothing waits for this, and what doesn't get through expires by itself. */
  private forget(upload: string) {
    if (this.machine.getState().sync !== "live") return;
    const asked = this.machine
      .request({ type: "cancel_upload", upload })
      .catch(() => {})
      .finally(() => this.releasing.delete(asked));
    this.releasing.add(asked);
  }

  /** An upload that is given up before its ID arrives is forgotten as soon as it does. */
  private async beginUpload(
    file: StagedFile,
    attempt: Attempt,
  ): Promise<Extract<Reply, { type: "upload" }>> {
    await this.connected(attempt);
    if (!this.ready(attempt)) return this.beginUpload(file, attempt);
    const { id, kind, name, bytes } = file;
    const { signal } = attempt.controller;
    const asked = this.machine.request({ type: "begin_upload", kind, name, bytes });
    asked.then(
      (reply) => {
        if (reply.type !== "upload") return;
        // At once, so a cancel right after this knows of it.
        if (signal.aborted) this.forget(reply.upload);
        else this.uploads.set(id, reply.upload);
      },
      () => {},
    );
    const reply = await unlessAborted(asked, signal);
    if (reply.type !== "upload") throw new Error("Unexpected reply.");
    return reply;
  }

  private async upload(
    file: StagedFile,
    attempt: Attempt,
    progress: (received: number) => void,
  ): Promise<string> {
    const known = this.uploads.get(file.id);
    const received = known === undefined ? null : await this.probe(file.id, known, attempt);
    if (known !== undefined && received !== null)
      return this.fill(file, known, received, attempt, progress);
    const begun = await this.beginUpload(file, attempt).catch(async (error) => {
      // What was just cancelled may still take up the room this one needs.
      if (!(error instanceof RefusedError) || !this.releasing.size) throw error;
      await unlessAborted(Promise.all(this.releasing), attempt.controller.signal);
      return this.beginUpload(file, attempt);
    });
    return this.fill(file, begun.upload, begun.received, attempt, progress);
  }

  private async fill(
    file: StagedFile,
    upload: string,
    start: number,
    attempt: Attempt,
    progress: (received: number) => void,
  ): Promise<string> {
    let received = start;
    progress(received);
    while (received < file.bytes) {
      const length = Math.min(attempt.part, file.bytes - received);
      const data_base64 = await this.files
        .read(this.id, file.id, received, length)
        .catch((): never => {
          throw new LocalError(
            `Could not read “${file.name}”. Try again, or remove it and attach it again.`,
          );
        });
      try {
        const reply = await this.ask(
          { type: "append_upload", upload, offset: received, data_base64 },
          attempt,
        );
        if (reply.received <= received) throw new Error("The upload does not advance.");
        received = reply.received;
      } catch (error) {
        // The host gives a request ten seconds to arrive. Tailscale's proxy then answers with 502.
        const slow = error instanceof AuthError && [0, 502, 503, 504].includes(error.status);
        if (attempt.controller.signal.aborted || !slow || attempt.part <= LEAST_PART) throw error;
        attempt.part /= 2;
      }
      progress(received);
    }
    return upload;
  }

  private async ask(
    request: Request,
    attempt: Attempt,
  ): Promise<Extract<Reply, { type: "upload" }>> {
    await this.connected(attempt);
    if (!this.ready(attempt)) return this.ask(request, attempt);
    const reply = await this.machine.request(request, attempt.controller.signal);
    if (reply.type !== "upload") throw new Error("Unexpected reply.");
    return reply;
  }

  /** Waits out a refresh, such as the one after Control Center, but never for another connection. */
  private async connected(attempt: Attempt): Promise<void> {
    if (!this.current(attempt)) throw new Error("Given up.");
    const { signal } = attempt.controller;
    const connection = await new Promise<number>((resolve, reject) => {
      const check = () => {
        const { sync, transport, liveGeneration } = this.machine.getState();
        const live = sync === "live";
        if (!signal.aborted && !live && transport === "online") return;
        unsubscribe();
        signal.removeEventListener("abort", check);
        if (live && !signal.aborted) resolve(liveGeneration);
        else reject(new Error("No connection."));
      };
      const unsubscribe = this.machine.subscribe(check);
      signal.addEventListener("abort", check);
      check();
    });
    attempt.connection ??= connection;
    if (attempt.connection !== connection) throw new Error("The connection changed.");
  }
}
