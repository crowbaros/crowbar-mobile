type NativeClipboard = {
  readonly copyText?: (text: string) => Promise<void>;
  readonly clipboardChanges?: () => number;
};

/** A copy whose text is still on its way, and how often the clipboard had changed when it was asked for. */
export type PendingCopy = { readonly changes: number | undefined };

/**
 * The one way onto the system clipboard. The newest copy wins: whatever is copied while a text is
 * still loading, here or through the system's own Copy, takes the clipboard from it.
 */
export function createClipboard(native: NativeClipboard | null) {
  let pending: PendingCopy | null = null;
  const watchers = new Set<() => void>();

  function hold(next: PendingCopy | null) {
    if (pending === next) return;
    pending = next;
    for (const watcher of watchers) watcher();
  }

  return {
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    /** Starts a copy whose text has yet to load. */
    begin() {
      const copy: PendingCopy = { changes: native?.clipboardChanges?.() };
      hold(copy);
      return copy;
    },
    /** Whether no other copy has begun since, and nobody has dropped this one. */
    holds: (copy: PendingCopy) => copy === pending,
    /** Whether this copy may still ask or write by itself. */
    awaits: (copy: PendingCopy) =>
      copy === pending && copy.changes === native?.clipboardChanges?.(),
    /** Forgets the copy that is still loading. */
    drop: () => hold(null),
    async write(text: string) {
      hold(null);
      if (!native?.copyText) return false;
      try {
        await native.copyText(text);
        return true;
      } catch {
        return false;
      }
    },
  };
}
