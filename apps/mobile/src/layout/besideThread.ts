import type { createInspectorStore } from "./inspectorStore";

export interface Beside {
  /** The thread whose whole conversation the pane is. */
  readonly thread?: string;
}

/** Closes the pane that is this thread, because it is to be left like one with a screen of its own. */
export function leaveBeside<Content extends Beside>(
  store: Pick<
    ReturnType<typeof createInspectorStore<Content>>,
    "isOpen" | "getShown" | "closeAndRun"
  >,
  thread: string,
) {
  if (!store.isOpen() || store.getShown()?.content.thread !== thread) return;
  // Unlike `close`, this counts as closed at once, before a host can answer what is asked next.
  store.closeAndRun(() => {});
}
