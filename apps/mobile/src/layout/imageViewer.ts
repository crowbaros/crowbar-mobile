import type { ImageCache, ImageState } from "@crowbar/client-runtime";

type Images = Pick<ImageCache<string>, "getState" | "watch" | "retry">;

export type Gallery = {
  readonly thread: string;
  readonly images: readonly string[];
  readonly index: number;
  /** Where each image is shown inline, for the viewer to open from and close into. */
  readonly sources: readonly string[];
};

type View = {
  /** Every opening is its own native presentation, even one that starts as the last one ends. */
  readonly id: number;
  readonly gallery: Gallery;
  readonly states: readonly ImageState<string>[];
  readonly open: boolean;
};

/**
 * The full-screen viewer belongs to the shell, not to the transcript row that opened it, because a
 * row can unmount underneath. UIKit still owns the screen until `dismissed`, so nothing else may be
 * presented before then.
 */
export function createImageViewer() {
  let cache: Images | null = null;
  let view: View | null = null;
  let current = 0;
  let openings = 0;
  let waiting = 0;
  let watches = new Map<string, () => void>();
  let afterDismiss: (() => void)[] = [];
  const listeners = new Set<() => void>();

  function publish(next: View | null) {
    view = next;
    for (const listener of listeners) listener();
  }

  function refresh() {
    if (!view || !cache) return;
    const { gallery, states: previous } = view;
    const states = gallery.images.map((image) => cache!.getState(gallery.thread, image));
    if (states.some((state, index) => state !== previous[index])) publish({ ...view, states });
  }

  function watchNearby() {
    if (!view || !cache) return;
    const { images, thread } = view.gallery;
    const next = new Map<string, () => void>();
    const watch = { group: {}, original: true };
    for (const index of [current, current + 1, current - 1]) {
      const image = images[index];
      if (image !== undefined)
        next.set(
          image,
          cache.watch(thread, image, () => refresh(), watch),
        );
    }
    for (const stop of watches.values()) stop();
    watches = next;
    refresh();
  }

  function close() {
    waiting = 0;
    if (view?.open) publish({ ...view, open: false });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getView: () => view,
    isPresented: () => view !== null,
    /** Returns what opens the gallery once nothing else is presented, unless `close` came first. */
    opening(images: Images, gallery: Gallery) {
      const id = ++openings;
      waiting = id;
      return () => {
        if (view || waiting !== id) return;
        cache = images;
        current = gallery.index;
        const states = gallery.images.map((image) => images.getState(gallery.thread, image));
        publish({ id, gallery, states, open: true });
        watchNearby();
      };
    },
    showPage(index: number) {
      current = index;
      watchNearby();
    },
    retry(index: number) {
      const image = view?.gallery.images[index];
      if (view && image !== undefined) cache?.retry(view.gallery.thread, image);
    },
    close,
    closeAndRun(run: () => void) {
      if (!view) return run();
      afterDismiss.push(run);
      close();
    },
    dismissed() {
      if (!view) return;
      for (const stop of watches.values()) stop();
      watches = new Map();
      cache = null;
      publish(null);
      const actions = afterDismiss;
      afterDismiss = [];
      for (const run of actions) run();
    },
  };
}
