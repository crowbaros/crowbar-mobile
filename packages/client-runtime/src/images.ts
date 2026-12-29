import type { Reply, Request } from "@crowbar/contracts";

export type ImageState<Image> =
  | { readonly status: "loading" | "offline" | "failed" | "unsupported" }
  | { readonly status: "ready"; readonly image: Image };

/** The platform's side: holds images outside JS as a thumbnail and the original it was made from. */
export interface ImageStore<Image> {
  /** `null` when the data is not an image that can safely be shown. The sizes are in bytes. */
  open(base64: string): Promise<{
    readonly image: Image;
    readonly thumbnail: number;
    readonly original: number;
  } | null>;
  /** Leaves only the thumbnail. */
  dropOriginal(image: Image): void;
  release(image: Image): void;
}

type Listener = () => void;

type Watch = {
  /** Images watched with the same group load in the order they were watched. */
  readonly group?: unknown;
  /** Full screen needs the original too, which is asked for again if it was dropped. */
  readonly original?: boolean;
};

type Entry<Image> = {
  readonly thread: string;
  readonly image: string;
  readonly watchers: Map<Listener, Watch>;
  group: unknown;
  state: ImageState<Image>;
  thumbnail: number;
  original: number;
  originalFailed: boolean;
  busy: boolean;
};

const mimeTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const loading = { status: "loading" } as const;
const offline = { status: "offline" } as const;
const failed = { status: "failed" } as const;
const unsupported = { status: "unsupported" } as const;
/** Lets remembered unsupported images count towards the limit too. */
const RECORD_BYTES = 1024;

/**
 * One machine's turn images, in memory only. Watching an image asks for it and keeps its thumbnail,
 * so rows never lose what they show. Everything else is dropped to stay within the limit, the least
 * recently watched first: originals before the thumbnails of rows that are gone.
 */
export class ImageCache<Image> {
  private entries = new Map<string, Entry<Image>>();
  private live = false;
  private offline = false;
  private connection = new AbortController();
  private active = 0;

  constructor(
    private readonly request: (request: Request, signal: AbortSignal) => Promise<Reply>,
    private readonly store: ImageStore<Image>,
    private readonly limits = { bytes: 64 * 1024 * 1024, requests: 2 },
  ) {}

  getState(thread: string, image: string): ImageState<Image> {
    return this.entries.get(keyOf(thread, image))?.state ?? this.waiting();
  }

  watch(thread: string, image: string, listener: Listener, watch: Watch = {}): () => void {
    const key = keyOf(thread, image);
    const entry = this.entries.get(key) ?? this.entry(thread, image);
    entry.watchers.set(listener, watch);
    entry.group = watch.group ?? entry;
    if (watch.original) entry.originalFailed = false;
    this.touch(key, entry);
    this.pump();
    return () => {
      const current = this.entries.get(key);
      if (!current?.watchers.delete(listener)) return;
      this.touch(key, current);
      this.evict(this.limits.bytes);
    };
  }

  retry(thread: string, image: string) {
    const entry = this.entries.get(keyOf(thread, image));
    if (entry?.state !== failed) return;
    this.publish(entry, this.waiting());
    this.pump();
  }

  connect() {
    if (this.live) return;
    this.live = true;
    this.offline = false;
    for (const entry of this.entries.values()) {
      entry.originalFailed = false;
      if (entry.state === offline || entry.state === failed) this.publish(entry, loading);
    }
    this.pump();
  }

  /** Between connections: nothing new is asked for, and what is shown stays. */
  pause() {
    if (!this.live) return;
    this.live = false;
    this.abandon();
  }

  disconnect() {
    this.pause();
    if (this.offline) return;
    this.offline = true;
    for (const entry of this.entries.values()) {
      if (entry.state === loading) this.publish(entry, offline);
    }
  }

  /** Drops everything but the thumbnails of mounted rows and what is open full screen. */
  trim() {
    this.evict(0);
  }

  clear() {
    this.abandon();
    const entries = Array.from(this.entries);
    this.entries.clear();
    const kept = entries.flatMap(([key, { thread, image, watchers, group, state }]) => {
      if (state.status === "ready") this.store.release(state.image);
      if (!watchers.size) return [];
      const entry = { ...this.entry(thread, image), watchers, group };
      this.entries.set(key, entry);
      return [entry];
    });
    for (const entry of kept) this.publish(entry, entry.state);
    this.pump();
  }

  private waiting() {
    return this.offline ? offline : loading;
  }

  private entry(thread: string, image: string): Entry<Image> {
    return {
      thread,
      image,
      watchers: new Map(),
      group: undefined,
      state: this.waiting(),
      thumbnail: 0,
      original: 0,
      originalFailed: false,
      busy: false,
    };
  }

  private touch(key: string, entry: Entry<Image>) {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private publish(entry: Entry<Image>, state: ImageState<Image>) {
    entry.state = state;
    for (const listener of Array.from(entry.watchers.keys())) listener();
  }

  /** A request can hang long after its connection is gone, so it must not hold up the next one. */
  private abandon() {
    this.connection.abort();
    this.connection = new AbortController();
    this.active = 0;
    for (const entry of this.entries.values()) entry.busy = false;
  }

  private wanted({ watchers, busy, state, original, originalFailed }: Entry<Image>) {
    if (busy || !watchers.size) return false;
    if (state.status !== "ready") return state === loading;
    return !original && !originalFailed && needsOriginal(watchers);
  }

  /** The newest group comes first, since a reader scrolling past leaves the older ones behind. */
  private pump() {
    while (this.live && this.active < this.limits.requests) {
      const wanted = Array.from(this.entries.values()).filter((entry) => this.wanted(entry));
      const newest = wanted.at(-1);
      if (!newest) return;
      void this.load(wanted.find((entry) => entry.group === newest.group) ?? newest);
    }
  }

  private async load(entry: Entry<Image>) {
    const { signal } = this.connection;
    const { thread, image } = entry;
    entry.busy = true;
    this.active++;
    try {
      const reply = await this.request({ type: "read_image", thread, image }, signal);
      if (reply.type !== "image") throw new Error("Unexpected reply.");
      const opened =
        !signal.aborted && mimeTypes.has(reply.mime_type)
          ? await this.store.open(reply.data_base64)
          : null;
      if (signal.aborted) {
        if (opened) this.store.release(opened.image);
        return;
      }
      const previous = entry.state;
      entry.thumbnail = opened?.thumbnail ?? RECORD_BYTES;
      entry.original = opened?.original ?? 0;
      this.publish(entry, opened ? { status: "ready", image: opened.image } : unsupported);
      if (previous.status === "ready") this.store.release(previous.image);
    } catch {
      // A dropped connection says nothing about the image, which is asked for again once live.
      if (signal.aborted) return;
      if (entry.state.status === "ready") entry.originalFailed = true;
      else this.publish(entry, failed);
    }
    entry.busy = false;
    this.active--;
    this.evict(this.limits.bytes);
    this.pump();
  }

  private evict(limit: number) {
    let total = 0;
    for (const { thumbnail, original } of this.entries.values()) total += thumbnail + original;
    for (const entry of this.entries.values()) {
      if (total <= limit) break;
      const { state, original, watchers } = entry;
      if (state.status !== "ready" || !original || needsOriginal(watchers)) continue;
      this.store.dropOriginal(state.image);
      total -= original;
      entry.original = 0;
    }
    for (const [key, { watchers, busy, state, thumbnail, original }] of Array.from(this.entries)) {
      if (watchers.size || busy || (thumbnail && total <= limit)) continue;
      if (state.status === "ready") this.store.release(state.image);
      this.entries.delete(key);
      total -= thumbnail + original;
    }
  }
}

function needsOriginal(watchers: ReadonlyMap<Listener, Watch>) {
  return Array.from(watchers.values()).some(({ original }) => original);
}

function keyOf(thread: string, image: string) {
  return JSON.stringify([thread, image]);
}
