type InspectorPane<Content> = {
  readonly owner: string;
  readonly title: string;
  readonly content: Content;
  readonly onClose: () => void;
};

/**
 * Nothing may be presented until UIKit has dismissed the sheet, and reopening waits for that too.
 * A sheet closed before it appears settles at once, because UIKit never reports its dismissal.
 */
export function createInspectorStore<Content>() {
  let pane: InspectorPane<Content> | null = null;
  let paneClosing = false;
  let shown: InspectorPane<Content> | null = null;
  let sheet: "gone" | "requested" | "presented" | "closing" = "gone";
  let sheetAllowed = false;
  let afterDismiss: { readonly run: () => void; readonly keep: boolean } | null = null;
  const listeners = new Set<() => void>();

  const isOpen = () => pane !== null && !paneClosing;

  function closePane() {
    if (!pane || paneClosing) return;
    paneClosing = true;
    pane.onClose();
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  function reconcile() {
    const wanted = isOpen() && sheetAllowed;
    if (wanted && sheet === "gone") sheet = "requested";
    else if (!wanted && sheet === "presented") sheet = "closing";
    else if (!wanted && sheet === "requested") return settle();
    notify();
  }

  function settle() {
    sheet = "gone";
    if (!isOpen()) shown = null;
    const action = afterDismiss;
    afterDismiss = null;
    reconcile();
    action?.run();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isOpen,
    isSheetOpen: () => sheet === "requested" || sheet === "presented",
    /** The sheet owns the pane's content until it has gone, so the column must not mount it. */
    isSheetGone: () => sheet === "gone",
    getShown: () => shown,
    publish(next: InspectorPane<Content>) {
      const previous = pane;
      const previousClosing = paneClosing;
      pane = next;
      if (previous?.owner !== next.owner) {
        paneClosing = false;
        if (!previousClosing) previous?.onClose();
        if (afterDismiss?.keep) closePane();
        else afterDismiss = null;
      }
      // A screen can render once more with its pane open before its own close commits.
      if (!isOpen()) return;
      shown = next;
      if (
        previous?.owner !== next.owner ||
        previous.title !== next.title ||
        previous.content !== next.content
      ) {
        reconcile();
      }
    },
    retract(owner: string) {
      if (pane?.owner !== owner) return;
      pane = null;
      paneClosing = false;
      reconcile();
    },
    allowSheet(allowed: boolean) {
      if (sheetAllowed === allowed) return;
      sheetAllowed = allowed;
      reconcile();
    },
    sheetWillAppear() {
      if (sheet === "requested") sheet = "presented";
      // Given up on while UIKit was already presenting it: UIKit dismisses it next.
      else if (sheet === "gone") sheet = "closing";
      else return;
      notify();
    },
    sheetDismissed() {
      if (sheet === "closing") settle();
    },
    sheetDismissedByUser() {
      if (sheet === "gone") return;
      if (sheet === "closing") return settle();
      sheet = "closing";
      closePane();
      settle();
    },
    columnHidden() {
      if (isOpen() || sheet !== "gone") return;
      shown = null;
      notify();
    },
    close() {
      pane?.onClose();
    },
    /**
     * Two presentations cannot run at once, so a newer action replaces a waiting one. An action with
     * `keep` is only replaced by another such action, and no pane may open before it has run.
     */
    closeAndRun(run: () => void, { keep = false }: { readonly keep?: boolean } = {}) {
      if (sheet === "gone") {
        closePane();
        notify();
        run();
        return;
      }
      if (keep || !afterDismiss?.keep) afterDismiss = { run, keep };
      closePane();
      reconcile();
    },
  };
}
