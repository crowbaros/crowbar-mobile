type InspectorPane<Content> = {
  readonly owner: string;
  readonly title: string;
  readonly content: Content;
  readonly onClose: () => void;
};

/**
 * Tracks the pane a screen wants open and what UIKit still has on screen. The two differ while a
 * sheet animates away, and nothing else may be presented until it has gone.
 */
export function createInspectorStore<Content>() {
  let pane: InspectorPane<Content> | null = null;
  let shown: InspectorPane<Content> | null = null;
  let sheet: "gone" | "open" | "closing" = "gone";
  let afterDismiss: (() => void) | null = null;
  const listeners = new Set<() => void>();

  function notify() {
    for (const listener of listeners) listener();
  }

  function settle() {
    sheet = "gone";
    if (!pane) shown = null;
    const action = afterDismiss;
    afterDismiss = null;
    notify();
    action?.();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isOpen: () => pane !== null,
    isSheetGone: () => sheet === "gone",
    getShown: () => shown,
    publish(next: InspectorPane<Content>) {
      const previous = pane;
      pane = next;
      shown = next;
      if (previous?.owner !== next.owner) {
        afterDismiss = null;
        previous?.onClose();
      }
      if (
        previous?.owner !== next.owner ||
        previous.title !== next.title ||
        previous.content !== next.content
      ) {
        notify();
      }
    },
    retract(owner: string) {
      if (pane?.owner !== owner) return;
      pane = null;
      if (sheet === "open") sheet = "closing";
      notify();
    },
    requestSheet(open: boolean) {
      const next = open ? "open" : sheet === "open" ? "closing" : sheet;
      if (next === sheet) return;
      sheet = next;
      notify();
    },
    sheetDismissed() {
      // Reopened while it was animating away: UIKit presents it again without another event.
      if (sheet !== "open") settle();
    },
    sheetDismissedByUser() {
      const closing = pane;
      pane = null;
      settle();
      closing?.onClose();
    },
    columnHidden() {
      if (pane || sheet !== "gone") return;
      shown = null;
      notify();
    },
    close() {
      pane?.onClose();
    },
    closeAndRun(action: () => void) {
      if (sheet === "gone") {
        pane?.onClose();
        action();
        return;
      }
      afterDismiss = action;
      pane?.onClose();
    },
  };
}
