type NativeClipboard = {
  /** Writes unless the clipboard has changed since `expectedChanges`. Gives the count after it, or null. */
  readonly copyText?: (text: string, expectedChanges: number | null) => Promise<number | null>;
  readonly clipboardChanges?: () => number;
};

/** A copy whose text is still on its way, and how often the clipboard had changed when it was asked for. */
export type PendingCopy = { changes: number | undefined; readonly owner?: string };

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
    /** Starts a copy whose text has yet to load. It can end together with its `owner`. */
    begin(owner?: string) {
      const copy: PendingCopy = { changes: native?.clipboardChanges?.(), owner };
      hold(copy);
      return copy;
    },
    /** Whether no other copy has begun since, and nobody has dropped this one. */
    holds: (copy: PendingCopy) => copy === pending,
    /** Whether this copy may still ask or write by itself. */
    awaits: (copy: PendingCopy) =>
      copy === pending && copy.changes === native?.clipboardChanges?.(),
    /** Forgets the copy that is still loading, or only one that belongs to `owner`. */
    drop(owner?: string) {
      if (owner === undefined || pending?.owner === owner) hold(null);
    },
    /** `after` is the pending copy this text was loaded for, which gives way to a newer one. */
    async write(text: string, after?: PendingCopy): Promise<"copied" | "outdated" | "failed"> {
      hold(null);
      if (!native?.copyText) return "failed";
      try {
        const changes = await native.copyText(text, after?.changes ?? null);
        if (changes === null) return "outdated";
        // Begun while this was on its way, so this change is not a newer copy to give way to.
        if (pending) pending.changes = changes;
        return "copied";
      } catch {
        return "failed";
      }
    },
  };
}
