import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MachineClient } from "@crowbar/client-runtime";
import type { TextSource, Turn } from "@crowbar/contracts";
import { useHost, useSession } from "../layout/session";
import { firstShown, openedFrom, type TurnText } from "./content";
import { createExpansion, type Opened } from "./expansion";
import {
  createOutputStore,
  isCurrent,
  outputKey,
  type OutputItem,
  type OutputRevision,
} from "./outputStore";

export type TurnRef = Pick<Turn, "thread" | "turn">;

const NO_TURN: TurnRef = { thread: "", turn: "" };

function createScope(machine: MachineClient | undefined) {
  return {
    machine,
    expansion: createExpansion(),
    outputs: machine ? createOutputStore(machine) : null,
  };
}

const DisclosureContext = createContext<ReturnType<typeof createScope> | null>(null);

/** Holds what transcript rows must not lose when they unmount, for the selected machine only. */
export function DisclosureProvider({ children }: { readonly children: ReactNode }) {
  const { machine } = useSession();
  const [scope, setScope] = useState(() => createScope(machine));
  if (scope.machine !== machine) setScope(createScope(machine));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- drop text read from the machine as soon as its client reports this device revoked
  useEffect(() => {
    const { machine: source, outputs } = scope;
    return source?.subscribe(() => {
      if (source.getState().transport === "revoked") outputs?.clear();
    });
  }, [scope]);

  return <DisclosureContext.Provider value={scope}>{children}</DisclosureContext.Provider>;
}

function useScope() {
  const scope = useContext(DisclosureContext);
  if (!scope?.outputs) throw new Error("DisclosureProvider missing");
  return { expansion: scope.expansion, outputs: scope.outputs };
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

function useOutput(item: OutputItem, revision: OutputRevision, wanted = true) {
  const { outputs } = useScope();
  const { machine, live } = useHost();
  const key = outputKey(item);
  const { copy, status } = useSyncExternalStore(
    (watcher) => outputs.subscribe(key, watcher),
    () => outputs.get(key),
  );
  const epoch = useSyncExternalStore(machine.subscribe, () => machine.getState().cursor?.epoch);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read this item from the desktop while it is on screen and the connection is live, and again after the host restarts
  useEffect(() => {
    if (wanted && live) void outputs.ensure(item, revision);
  }, [outputs, item, revision, wanted, live, epoch]);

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
 * text is read, and until it arrives the start of it stands in.
 */
export function useTurnText({ thread, turn }: TurnRef, source: TextSource, record: TurnText) {
  const { text, state, cut } = record;
  const { copy, ...output } = useOutput({ thread, turn, source }, [state, text], cut);
  if (!cut) {
    const whole = { failed: false, loading: false, outdated: false, more: false, full: false };
    return { ...output, ...whole, text };
  }
  return {
    ...output,
    text: copy?.text ?? text,
    more: !copy || copy.next !== null,
    full: Boolean(copy?.full),
  };
}

/** Reads a text to its end. Gives undefined when that did not work, never a part of it. */
export function useWholeText() {
  const outputs = useContext(DisclosureContext)?.outputs;
  return async ({ thread, turn }: TurnRef, source: TextSource, { text, state, cut }: TurnText) =>
    cut ? outputs?.whole({ thread, turn, source }, [state, text]) : text;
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

/**
 * The turn as it is now, for a pane that outlives the row it was opened from. Once the turn leaves
 * the snapshot, this stays as the pane last saw it.
 */
export function useTurnRecord({ thread, turn }: TurnRef) {
  const { machine } = useHost();
  const found = useSyncExternalStore(machine.subscribe, () =>
    machine.getState().snapshot.turns.find((row) => row.thread === thread && row.turn === turn),
  );
  const [seen, setSeen] = useState(found);
  if (found && found !== seen) setSeen(found);
  return found ?? seen;
}
