import type { Reply, Request } from "@crowbar/contracts";

export type ImageState<Image> =
  | { readonly status: "loading" | "offline" | "failed" | "unsupported" }
  | {
      readonly status: "ready";
      readonly image: Image;
      /** Dropped to save memory, the original is asked for again only while the image is full screen. */
      readonly original: "ready" | "loading" | "offline" | "failed";
    };

/** The platform's side: holds images outside JS as a thumbnail and the original it was made from. */
export interface ImageStore<Image> {
  /** `null` when the data is not an image that can safely be shown. The sizes are in bytes. */
  open(base64: string): Promise<Opened<Image> | null>;
  /** Leaves only the thumbnail. */
  dropOriginal(image: Image): void;
  release(image: Image): void;
}

type Opened<Image> = {
  readonly image: Image;
  readonly thumbnail: number;
  readonly original: number;
};

type Listener = () => void;

type Watch = {
  readonly listener: Listener;
  /** Images watched with the same group load in the order they were watched. */
  readonly group: unknown;
  /** Full screen needs the original too. */
  readonly original: boolean;
  readonly order: number;
};

type Entry<Image> = {
  readonly thread: string;
  readonly image: string;
  readonly watches: Set<Watch>;
  state: ImageState<Image>;
  thumbnail: number;
  original: number;
};

const mimeTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** One object each, so a listener can tell that nothing changed. */
const states = {
  loading: { status: "loading" },
  offline: { status: "offline" },
  failed: { status: "failed" },
  unsupported: { status: "unsupported" },
} as const;
/** Lets remembered unsupported images count towards the limit too. */
const RECORD_BYTES = 1024;

/**
 * One machine's turn images, in memory only. Watching an image asks for it and keeps its thumbnail,
 * so rows never lose what they show. Everything else is dropped to stay within the limit, the least
 * recently watched first: originals before the thumbnails of rows that are gone.
 */
export class ImageCache<Image> {
  private entries = new Map<string, Entry<Image>>();
  /** A request can hang long after it was given up, so it is forgotten as soon as it is aborted. */
  private running = new Map<Entry<Image>, AbortController>();
  /** Decoding can't be cancelled, so it keeps its place until it ends, whether or not it was given up. */
  private opening = new Set<AbortController>();
  private scheduled = false;
  private live = false;
  private offline = false;
  private watched = 0;

  constructor(
    private readonly request: (request: Request, signal: AbortSignal) => Promise<Reply>,
    private readonly store: ImageStore<Image>,
    private readonly limits = { bytes: 64 * 1024 * 1024, requests: 2 },
  ) {}

  getState(thread: string, image: string): ImageState<Image> {
    return this.entries.get(keyOf(thread, image))?.state ?? states[this.waiting()];
  }

  watch(
    thread: string,
    image: string,
    listener: Listener,
    {
      group = {},
      original = false,
    }: { readonly group?: unknown; readonly original?: boolean } = {},
  ): () => void {
    const key = keyOf(thread, image);
    const entry = this.entries.get(key) ?? this.entry(thread, image);
    const watch = { listener, group, original, order: ++this.watched };
    entry.watches.add(watch);
    this.touch(key, entry);
    if (original && entry.state.status === "ready" && entry.state.original === "failed")
      this.publish(entry, outstanding(entry.state, this.waiting()));
    this.pump();
    return () => {
      if (!entry.watches.delete(watch) || this.entries.get(key) !== entry) return;
      this.touch(key, entry);
      this.evict(this.limits.bytes);
      this.pump();
    };
  }

  retry(thread: string, image: string) {
    const entry = this.entries.get(keyOf(thread, image));
    if (!entry || progress(entry.state) !== "failed") return;
    this.publish(entry, outstanding(entry.state, this.waiting()));
    this.pump();
  }

  connect() {
    if (this.live) return;
    this.live = true;
    this.offline = false;
    this.replace(["offline", "failed"], "loading");
    this.pump();
  }

  /** Between connections: nothing new is asked for, and what is shown stays. */
  pause() {
    this.live = false;
    this.abandon(Array.from(this.running.keys()));
  }

  disconnect() {
    this.pause();
    if (this.offline) return;
    this.offline = true;
    this.replace(["loading"], "offline");
  }

  /** Drops everything but the thumbnails of mounted rows and what is open full screen. */
  trim() {
    this.abandon(Array.from(this.running.keys()).filter((entry) => !needed(entry)));
    this.evict(0);
  }

  clear() {
    this.abandon(Array.from(this.running.keys()));
    for (const [key, entry] of Array.from(this.entries)) {
      const { state, watches } = entry;
      entry.state = states[this.waiting()];
      entry.thumbnail = 0;
      entry.original = 0;
      if (state.status === "ready") this.store.release(state.image);
      if (!watches.size) this.entries.delete(key);
    }
    for (const entry of Array.from(this.entries.values())) this.publish(entry, entry.state);
    this.pump();
  }

  private waiting() {
    return this.offline ? "offline" : "loading";
  }

  private entry(thread: string, image: string): Entry<Image> {
    return {
      thread,
      image,
      watches: new Set(),
      state: states[this.waiting()],
      thumbnail: 0,
      original: 0,
    };
  }

  private touch(key: string, entry: Entry<Image>) {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private publish(entry: Entry<Image>, state: ImageState<Image>) {
    entry.state = state;
    for (const { listener } of Array.from(entry.watches)) listener();
  }

  private replace(from: readonly string[], to: "loading" | "offline") {
    const changed = Array.from(this.entries.values()).filter(({ state }) =>
      from.includes(progress(state)),
    );
    // All of them first, because a listener can change the connection again.
    for (const entry of changed) entry.state = outstanding(entry.state, to);
    for (const entry of changed) this.publish(entry, entry.state);
  }

  private abandon(entries: readonly Entry<Image>[]) {
    for (const entry of entries) {
      const controller = this.running.get(entry);
      this.running.delete(entry);
      controller?.abort();
    }
  }

  /** Full screen comes first, then the newest group, since a reader scrolling past leaves the older ones behind. */
  private next() {
    const waiting = Array.from(this.entries.values())
      .filter((entry) => !this.running.has(entry) && needed(entry))
      .flatMap((entry) => Array.from(entry.watches, (watch) => ({ entry, ...watch })))
      .sort((a, b) => a.order - b.order);
    const newest = waiting.filter(({ original }) => original).at(-1) ?? waiting.at(-1);
    return waiting.find(({ group }) => group === newest?.group)?.entry;
  }

  /** Rows come and go many at a time, so what to load is decided once they all have. */
  private pump() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.fill();
    });
  }

  private fill() {
    while (this.live) {
      const next = this.next();
      if (!next) return;
      const asking = Array.from(this.running).filter(([, request]) => !this.opening.has(request));
      if (asking.length + this.opening.size >= this.limits.requests) {
        const unneeded = asking.find(([entry]) => !needed(entry));
        if (!unneeded) return;
        this.abandon([unneeded[0]]);
      }
      void this.load(next);
    }
  }

  private async load(entry: Entry<Image>) {
    const { thread, image } = entry;
    const controller = new AbortController();
    const { signal } = controller;
    this.running.set(entry, controller);
    let opened: Opened<Image> | null = null;
    let problem: "failed" | "unsupported" = "failed";
    try {
      const reply = await this.request({ type: "read_image", thread, image }, signal);
      if (reply.type !== "image") throw new Error("Unexpected reply.");
      if (!signal.aborted && mimeTypes.has(reply.mime_type)) {
        this.opening.add(controller);
        opened = await this.store.open(reply.data_base64);
      }
      problem = "unsupported";
    } catch {
      // Whatever went wrong, the image can be asked for again.
    }
    this.opening.delete(controller);
    if (signal.aborted) {
      if (opened) this.store.release(opened.image);
      this.pump();
      return;
    }
    // Listeners can come back in here, so everything is settled before they hear of it.
    this.running.delete(entry);
    const { state } = entry;
    if (opened) {
      entry.thumbnail = opened.thumbnail;
      entry.original = opened.original;
      this.publish(entry, { status: "ready", image: opened.image, original: "ready" });
      if (state.status === "ready") this.store.release(state.image);
    } else if (state.status === "ready") {
      this.publish(entry, outstanding(state, "failed"));
    } else {
      if (problem === "unsupported") entry.thumbnail = RECORD_BYTES;
      this.publish(entry, states[problem]);
    }
    this.evict(this.limits.bytes);
    this.pump();
  }

  private evict(limit: number) {
    const entries = Array.from(this.entries);
    let total = 0;
    for (const [, { thumbnail, original }] of entries) total += thumbnail + original;
    const unwatched = entries.filter(([, { watches }]) => !watches.size);
    const mounted = entries.filter(([, { watches }]) => watches.size && !needsOriginal(watches));
    for (const [, entry] of [...unwatched, ...mounted]) {
      if (total <= limit) break;
      if (entry.state.status !== "ready" || !entry.original) continue;
      this.store.dropOriginal(entry.state.image);
      total -= entry.original;
      entry.original = 0;
      entry.state = outstanding(entry.state, this.waiting());
    }
    for (const [key, entry] of unwatched) {
      const { state, thumbnail } = entry;
      if (this.running.has(entry) || (thumbnail && total <= limit)) continue;
      if (state.status === "ready") this.store.release(state.image);
      this.entries.delete(key);
      total -= thumbnail + entry.original;
    }
  }
}

/** How far along whatever an image still lacks is: all of it, or only its original. */
function progress<Image>(state: ImageState<Image>) {
  return state.status === "ready" ? state.original : state.status;
}

function outstanding<Image>(
  state: ImageState<Image>,
  status: "loading" | "offline" | "failed",
): ImageState<Image> {
  return state.status === "ready" ? { ...state, original: status } : states[status];
}

function needed<Image>({ watches, state }: Entry<Image>) {
  if (state.status === "ready") return state.original === "loading" && needsOriginal(watches);
  return state.status === "loading" && watches.size > 0;
}

function needsOriginal(watches: ReadonlySet<Watch>) {
  return Array.from(watches).some(({ original }) => original);
}

function keyOf(thread: string, image: string) {
  return JSON.stringify([thread, image]);
}
