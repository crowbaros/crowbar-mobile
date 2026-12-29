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
import { createOutputStore, outputKey, type OutputItem, type OutputRevision } from "./outputStore";

type TurnRef = Pick<Turn, "thread" | "turn">;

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

export function useExpanded(turn: TurnRef, row: string) {
  const { expansion } = useScope();
  const expanded = useSyncExternalStore(expansion.subscribe, () =>
    Boolean(expansion.get(turn, row)),
  );
  return [expanded, (open: boolean) => expansion.set(turn, row, open)] as const;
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

function useOutput(item: OutputItem, revision: OutputRevision, wanted: boolean) {
  const { outputs } = useScope();
  const { live } = useHost();
  const key = outputKey(item);
  const state = useSyncExternalStore(
    (watcher) => outputs.subscribe(key, watcher),
    () => outputs.get(key),
  );

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read this item from the desktop while it is on screen and the connection is live
  useEffect(() => {
    if (wanted && live) void outputs.ensure(item, revision);
  }, [outputs, item, revision, wanted, live]);

  const waiting = live && (state.status === "idle" || state.outdated);
  return {
    ...state,
    live,
    status: waiting && state.status !== "failed" ? ("loading" as const) : state.status,
    readMore: () => void outputs.more(item),
  };
}

/**
 * One text of a turn. The record already carries it whole unless the host cut it, so only a cut
 * text is read, and until it arrives the start of it stands in.
 */
export function useTurnText({ thread, turn }: TurnRef, source: TextSource, record: TurnText) {
  const { text, state, cut, turnState, rows } = record;
  const output = useOutput({ thread, turn, source }, [state, text, turnState, rows], cut);
  if (!cut) return { ...output, status: "ready" as const, text, more: false, full: false };
  return { ...output, text: output.text || text, more: output.next !== null };
}

export type ChangesRecord = Pick<Turn, "thread" | "turn" | "state" | "changes"> & {
  readonly rows: number;
};

export function changesRecord({ thread, turn, state, changes, rows }: Turn): ChangesRecord {
  return { thread, turn, state, changes, rows: rows.length };
}

export function useChangedFiles(record: ChangesRecord, wanted: boolean) {
  const { thread, turn, state, changes, rows } = record;
  return useOutput(
    { thread, turn, source: "changes" },
    [
      state,
      rows,
      changes?.files ?? null,
      changes?.incomplete ?? null,
      changes?.with_others ?? null,
    ],
    wanted,
  );
}

/** The turn as it is now, for a pane that outlives the row it was opened from. */
export function useTurnRecord({ thread, turn }: TurnRef) {
  const { machine } = useHost();
  return useSyncExternalStore(machine.subscribe, () =>
    machine.getState().snapshot.turns.find((row) => row.thread === thread && row.turn === turn),
  );
}
