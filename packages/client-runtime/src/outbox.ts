import type { Quote, Reply, Request, Target, UploadKind } from "@crowbar/contracts";
import { AuthError, InvalidError } from "./auth.ts";
import type { MachineClient } from "./client.ts";
import type { CommandPlace } from "./commands.ts";
import { RefusedError } from "./errors.ts";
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
  | { readonly status: "sending" }
  | { readonly status: "problem"; readonly message: string };

/** `kept` is certain that nothing was sent. After `unknown` Lever may have the message. */
export type Delivery = { readonly thread: string } | "kept" | "unknown";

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
export const unconfirmedKey = (key: string) => key + doubt;

const rejected = "This machine did not take the message. Nothing was sent.";
const archived = "This thread was archived before the message went out. Nothing was sent.";
const tooLong = "This message is too long to send. Shorten it or remove a quote.";
const lost = "The connection was lost. Nothing was sent. Send again once connected.";
const lostUploading =
  "The connection was lost before everything was uploaded. Nothing was sent. Send again to go on.";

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
class LocalError extends Error {}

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

type Machine = Pick<MachineClient, "request" | "getState" | "subscribe" | "draft" | "commands">;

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

  /** Why the draft can't go out with its files, by its text and whatever list is at hand. */
  heldBack(key: string, place: CommandPlace): string | undefined {
    const staged = this.staged(key);
    // The host reads a message with a quote as prose.
    if (!staged.some(isFile) || !staged.every(isFile)) return undefined;
    const text = this.machine.getState().drafts.get(key) ?? "";
    return heldBack(text, this.machine.commands.get(place)?.commands);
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

  /** Gives up adding or uploading. A message that is on its way can't be called back. */
  cancel(key: string) {
    if (this.get(key)?.status === "sending") return;
    const attempt = this.attempts.get(key);
    if (!attempt) return;
    attempt.controller.abort();
    this.release(this.staged(key));
    this.end(attempt);
  }

  /** Sends the draft as it is saved by the time its files are with the host. Never throws. */
  async deliver(key: string, target: Target): Promise<Delivery> {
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
    if (target.type === "new" && target.place && !registration.features.includes("projects")) {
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
    const doubted = sent.has(unconfirmedKey(key));
    // Before it goes, because the app can end while it is on its way.
    this.machine.draft(unconfirmedKey(key), "1");
    /** This one did not arrive, which says nothing about one before it. */
    const settleDoubt = () => {
      if (!doubted) this.machine.draft(unconfirmedKey(key), "");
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
    if (this.discarded) return { thread };
    // Not if its thread went while the answer was on its way, which ended it already.
    if (this.current(attempt)) {
      this.attempts.delete(key);
      this.states.delete(key);
    }
    this.settle(sent, key);
    for (const file of files) this.uploads.delete(file.id);
    this.drop(files);
    this.notify();
    return { thread };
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
    for (const key of this.keysWith(doubt)) this.forgetEmpty(key);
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

  /** With nothing left to send, nothing can go out twice. */
  private forgetEmpty(key: string) {
    if (!this.unconfirmed(key) || hasContent(this.machine.getState().drafts, key)) return;
    this.machine.draft(unconfirmedKey(key), "");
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
  private end(attempt: Attempt, problem?: string) {
    const { key } = attempt;
    if (this.attempts.get(key) !== attempt) return;
    this.attempts.delete(key);
    this.forgetEmpty(key);
    // A revoked machine shows no composer, and coming back to it says nothing about this message.
    const revoked = this.machine.getState().transport === "revoked";
    if (problem !== undefined && !revoked) return this.fail(key, problem);
    this.states.delete(key);
    this.notify();
  }

  private fail(key: string, message: string) {
    // Such as a picker that could not open, while the draft has been sent on meanwhile.
    if (!this.busy(key)) this.show(key, { status: "problem", message });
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
