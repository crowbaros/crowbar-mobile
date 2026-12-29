import type { Reply, Request } from "@crowbar/contracts";

export type ImageState<Image> =
  | { readonly status: "loading" | "offline" | "failed" | "unsupported" }
  | { readonly status: "ready"; readonly image: Image };

/** The platform's side: holds decoded images outside JS and frees them when told to. */
export interface ImageStore<Image> {
  /** `null` when the bytes are not an image that can safely be shown. */
  open(base64: string): Promise<{ readonly image: Image; readonly bytes: number } | null>;
  release(image: Image): void;
}

type Listener = () => void;

type Entry<Image> = {
  readonly thread: string;
  readonly image: string;
  readonly watchers: Set<Listener>;
  state: ImageState<Image>;
  bytes: number;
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
 * One machine's turn images, in memory only. Watching an image asks for it and keeps it, so what is
 * on screen is never evicted. The least recently watched others go first.
 */
export class ImageCache<Image> {
  private entries = new Map<string, Entry<Image>>();
  private live = false;
  private offline = false;
  private connection = 0;
  private active = 0;

  constructor(
    private readonly request: (request: Request) => Promise<Reply>,
    private readonly store: ImageStore<Image>,
    private readonly limits = { bytes: 64 * 1024 * 1024, requests: 2 },
  ) {}

  getState(thread: string, image: string): ImageState<Image> {
    return this.entries.get(keyOf(thread, image))?.state ?? this.waiting();
  }

  watch(thread: string, image: string, listener: Listener): () => void {
    const key = keyOf(thread, image);
    const entry = this.entries.get(key) ?? this.entry(thread, image);
    entry.watchers.add(listener);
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
      if (entry.state === offline || entry.state === failed) this.publish(entry, loading);
    }
    this.pump();
  }

  /** Between connections: nothing new is asked for, and what is shown stays. */
  pause() {
    if (!this.live) return;
    this.live = false;
    this.connection++;
  }

  disconnect() {
    this.pause();
    if (this.offline) return;
    this.offline = true;
    for (const entry of this.entries.values()) {
      if (entry.state === loading) this.publish(entry, offline);
    }
  }

  /** Drops everything that is not on screen. */
  trim() {
    this.evict(0);
  }

  clear() {
    const entries = Array.from(this.entries);
    this.entries.clear();
    const kept = entries.flatMap(([key, { thread, image, watchers, state }]) => {
      if (state.status === "ready") this.store.release(state.image);
      if (!watchers.size) return [];
      // A reply still on its way belongs to the old entry, so it is dropped when it lands.
      const entry = { ...this.entry(thread, image), watchers };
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
    const state = this.waiting();
    return { thread, image, watchers: new Set(), state, bytes: 0, busy: false };
  }

  private touch(key: string, entry: Entry<Image>) {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private publish(entry: Entry<Image>, state: ImageState<Image>) {
    entry.state = state;
    for (const listener of Array.from(entry.watchers)) listener();
  }

  /** The newest rows come first, since a reader scrolling past leaves the older ones behind. */
  private pump() {
    for (const [key, entry] of Array.from(this.entries).reverse()) {
      if (!this.live || this.active >= this.limits.requests) return;
      if (entry.watchers.size && !entry.busy && entry.state === loading) void this.load(key, entry);
    }
  }

  private async load(key: string, entry: Entry<Image>) {
    const { connection } = this;
    const { thread, image } = entry;
    entry.busy = true;
    this.active++;
    try {
      const reply = await this.request({ type: "read_image", thread, image });
      if (reply.type !== "image") throw new Error("Unexpected reply.");
      const current = () => this.entries.get(key) === entry;
      const opened =
        current() && mimeTypes.has(reply.mime_type)
          ? await this.store.open(reply.data_base64)
          : null;
      if (!current()) {
        if (opened) this.store.release(opened.image);
      } else if (opened) {
        entry.bytes = opened.bytes;
        this.publish(entry, { status: "ready", image: opened.image });
      } else {
        entry.bytes = RECORD_BYTES;
        this.publish(entry, unsupported);
      }
    } catch {
      // A dropped connection says nothing about the image, which is asked for again once live.
      if (connection === this.connection) this.publish(entry, failed);
    }
    entry.busy = false;
    this.active--;
    this.evict(this.limits.bytes);
    this.pump();
  }

  private evict(limit: number) {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.bytes;
    for (const [key, { watchers, busy, state, bytes }] of Array.from(this.entries)) {
      if (watchers.size || busy || (bytes && total <= limit)) continue;
      if (state.status === "ready") this.store.release(state.image);
      this.entries.delete(key);
      total -= bytes;
    }
  }
}

function keyOf(thread: string, image: string) {
  return JSON.stringify([thread, image]);
}
