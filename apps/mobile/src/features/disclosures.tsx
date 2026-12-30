import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { DiffCache, type MachineClient } from "@crowbar/client-runtime";
import type { ChangedFile, TextSource, Turn } from "@crowbar/contracts";
import { canReviewDiffs, clipboard, diffDocuments, type ReviewPlace } from "../components/ui";
import { useHost, useMachineValue, useSession } from "../layout/session";
import { firstShown, openedFrom, type TurnText } from "./content";
import { createExpansion, type Opened } from "./expansion";
import {
  createOutputStore,
  isCurrent,
  NOTHING,
  outputKey,
  standsFor,
  textRevision,
  type OutputItem,
  type OutputRevision,
} from "./outputStore";
import { createReviews } from "./reviews";

export type TurnRef = Pick<Turn, "thread" | "turn">;

const NO_TURN: TurnRef = { thread: "", turn: "" };

function createScope(machine: MachineClient | undefined) {
  return {
    machine,
    expansion: createExpansion(),
    outputs: machine ? createOutputStore(machine) : null,
    diffs: machine
      ? new DiffCache((request, signal) => machine.request(request, signal), diffDocuments)
      : null,
    reviews: createReviews(),
  };
}

const DisclosureContext = createContext<ReturnType<typeof createScope> | null>(null);

/** Holds what transcript rows must not lose when they unmount, for the selected machine only. */
export function DisclosureProvider({
  openThread,
  children,
}: {
  /** The thread in front, if any. A copy still loading is dropped when this changes. */
  readonly openThread: string | null;
  readonly children: ReactNode;
}) {
  const { machine } = useSession();
  const [scope, setScope] = useState(() => createScope(machine));
  if (scope.machine !== machine) setScope(createScope(machine));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- drop text read from the machine as soon as its client reports this device revoked, and a copy that is still loading also once its thread or machine is left
  useEffect(() => {
    const { machine: source, outputs } = scope;
    const unsubscribe = source?.subscribe(() => {
      if (source.getState().transport !== "revoked") return;
      outputs?.clear();
      clipboard.drop();
    });
    return () => {
      unsubscribe?.();
      clipboard.drop();
    };
  }, [scope, openThread]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tie private in-memory diffs to the machine's connection, access and OS memory warnings
  useEffect(() => {
    const { machine: source, diffs } = scope;
    if (!source || !diffs) return;
    function follow() {
      const { sync, transport } = source!.getState();
      if (transport === "online" && sync === "live") return diffs!.connect();
      diffs!.pause();
      if (transport === "revoked") diffs!.clear();
    }
    const stop = source.subscribe(follow);
    follow();
    const memory = AppState.addEventListener("memoryWarning", () => diffs.trim());
    return () => {
      stop();
      memory.remove();
      diffs.pause();
      diffs.clear();
    };
  }, [scope]);

  return <DisclosureContext.Provider value={scope}>{children}</DisclosureContext.Provider>;
}

function useScope() {
  const scope = useContext(DisclosureContext);
  if (!scope?.outputs || !scope.diffs) throw new Error("DisclosureProvider missing");
  const { expansion, outputs, diffs, reviews } = scope;
  return { expansion, outputs, diffs, reviews };
}

/** Outside a thread there is no turn, and the row then remembers only while it is mounted. */
export function useExpanded(turn: TurnRef | undefined, row: string) {
  const scope = useContext(DisclosureContext);
  const [own] = useState(createExpansion);
  const expansion = (turn && scope?.expansion) ?? own;
  const place = turn ?? NO_TURN;
  const expanded = useSyncExternalStore(expansion.subscribe, () =>
    Boolean(expansion.get(place, row)),
  );
  return [expanded, (open: boolean) => expansion.set(place, row, open)] as const;
}

/**
 * A row that opens to a list. What the reader has been shown since opening it stays: newer items
 * are added below. A group that forms around an item already open starts open and shows them all.
 */
export function useOpenGroup<Item extends { readonly key: string }>(
  turn: TurnRef,
  row: string,
  items: readonly Item[],
) {
  const { expansion } = useScope();
  const chosen = useSyncExternalStore(expansion.subscribe, () => expansion.get(turn, row));
  const itemOpen = useSyncExternalStore(expansion.subscribe, () =>
    items.some((item) => expansion.get(turn, item.key)),
  );
  const opened = chosen ?? itemOpen;
  const setOpened = (next: Opened) => expansion.set(turn, row, next);
  const from = firstShown(items, opened);
  return {
    expanded: Boolean(opened),
    earlier: items.slice(0, from),
    shown: items.slice(from),
    toggle: () => setOpened(opened ? false : openedFrom(items)),
    showAll: () => setOpened(true),
    /** Closing the item that opened the group must not close the group around it. */
    keepOpen: () => {
      if (chosen === undefined) setOpened(true);
    },
  };
}

/** `whole` is the text itself when the record carries all of it, so there is nothing to read. */
function useOutput(item: OutputItem, revision: OutputRevision, whole: string | null = null) {
  const { outputs } = useScope();
  const { machine, live } = useHost();
  const key = outputKey(item);
  const read = whole === null;
  const { copy, status } = useSyncExternalStore(
    (watcher) => outputs.subscribe(key, watcher),
    () => (read ? outputs.get(key) : NOTHING),
  );
  const epoch = useSyncExternalStore(machine.subscribe, () => machine.getState().cursor?.epoch);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read this item from the desktop while it is on screen and the connection is live, and again after the host restarts, or hand the store the text the record still carries whole
  useEffect(() => {
    if (whole !== null) outputs.keep(item, revision, whole);
    else if (live) void outputs.ensure(item, revision);
  }, [outputs, item, revision, whole, live, epoch]);

  const current = copy !== null && isCurrent(copy, { revision, epoch });
  const failed = status === "failed";
  return {
    copy,
    live,
    failed,
    loading: live && !failed && (status === "loading" || !current),
    /** The item changed after this was read, and the newer copy has not arrived. */
    outdated: copy !== null && !current,
    readMore: () => void outputs.more(item),
  };
}

/**
 * One text of a turn. The record already carries it whole unless the host cut it, so only a cut
 * text is read. Until it arrives, what was shown before the cut stands in, or else its start.
 */
export function useTurnText({ thread, turn }: TurnRef, source: TextSource, record: TurnText) {
  const { text, cut } = record;
  const { copy, ...output } = useOutput(
    { thread, turn, source },
    textRevision(record),
    cut ? null : text,
  );
  if (!cut) {
    const whole = { failed: false, loading: false, outdated: false, more: false, full: false };
    return { ...output, ...whole, text };
  }
  if (!copy || !standsFor(copy, text, !output.outdated))
    return { ...output, outdated: false, text, more: true, full: false };
  return { ...output, text: copy.text, more: copy.next !== null, full: copy.full };
}

/** Reads a text to its end while it is `wanted`. Gives undefined when that did not work, never a part of it. */
export function useWholeText() {
  const outputs = useContext(DisclosureContext)?.outputs;
  return async (
    { thread, turn }: TurnRef,
    source: TextSource,
    record: TurnText,
    wanted: () => boolean,
  ) => (record.cut ? outputs?.whole({ thread, turn, source }, record, wanted) : record.text);
}

export type ChangesRecord = Pick<Turn, "thread" | "turn" | "state" | "changes">;

export function useChangedFiles({ thread, turn, state, changes }: ChangesRecord) {
  const { copy, ...output } = useOutput({ thread, turn, source: "changes" }, [
    state,
    changes?.files ?? null,
    changes?.incomplete ?? null,
    changes?.with_others ?? null,
  ]);
  return { ...output, files: copy?.files };
}

/** The host gives no changes of an archived thread. */
export function useArchived(thread: string) {
  return useMachineValue(({ snapshot }) =>
    snapshot.threads.some(({ id, archived }) => archived && id === thread),
  );
}

/** Whether changed files open to their diffs: this host sends them, and this app can draw them. */
export function useCanReview() {
  return useMachineValue(
    ({ registration }) => canReviewDiffs && registration.features.includes("diffs"),
  );
}

/** Reads the diffs of `files` while mounted, or nothing without them. */
export function useFileDiffs({ thread, turn }: TurnRef, files: readonly ChangedFile[] | undefined) {
  const { diffs } = useScope();
  const states = useSyncExternalStore(
    (listener) => (files ? diffs.watch({ thread, turn }, files, listener) : () => {}),
    () => diffs.get({ thread, turn }),
  );
  return {
    states,
    /** Files on screen, which are read first. */
    prefer: (shown: readonly number[]) => diffs.prefer({ thread, turn }, shown),
    retry: () => diffs.retry({ thread, turn }),
  };
}

export function useReview(turn: TurnRef) {
  const { reviews } = useScope();
  const review = useSyncExternalStore(reviews.subscribe, () => reviews.get(turn));
  const { setFilter, jumpTo } = reviews;
  return {
    ...review,
    setFilter,
    jumpTo,
    toggle: (file: number) => reviews.toggle(turn, file),
    /** Not state: a pane reads it once, as it opens. */
    place: () => reviews.place(turn),
    setPlace: (place: ReviewPlace) => reviews.setPlace(turn, place),
  };
}
