import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Alert } from "react-native";
import { QuoteButton } from "../components/ui";
import { useTheme } from "../design/tokens";
import { announcePoliteHint } from "../layout/platform";
import { useHost, useMachineValue } from "../layout/session";
import { sayBusy } from "./attachments";
import { openingWords } from "./content";
import { useWholeText, type TurnRef } from "./disclosures";
import type { CopySource } from "./TurnCopy";

/** Reads one text at a time for the open thread. It outlives rows, which unmount as they scroll away. */
export function createReader() {
  let current: { readonly id: string } | null = null;
  const watchers = new Set<() => void>();
  function hold(next: typeof current) {
    current = next;
    for (const watcher of watchers) watcher();
  }
  return {
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    /** What is being read now. */
    reading: () => current?.id,
    /** `then` is not called once the text is no longer wanted. */
    async read(
      id: string,
      whole: (wanted: () => boolean) => Promise<string | undefined>,
      then: (text: string | undefined) => void,
    ) {
      if (current) return;
      const own = { id };
      const wanted = () => current === own;
      hold(own);
      const text = await whole(wanted);
      if (!wanted()) return;
      hold(null);
      then(text);
    },
    drop: () => hold(null),
  };
}

type Quoting = {
  readonly quote: (passage: string) => void;
  readonly reader: ReturnType<typeof createReader>;
};

const QuoteContext = createContext<Quoting | undefined>(undefined);

/** Puts a passage into the open thread's draft. Undefined where a message could not take it. */
export const useQuote = () => useContext(QuoteContext)?.quote;

/** Decides once for the whole thread, not in every row, which also unmount as they scroll away. */
export function QuoteProvider({
  thread,
  watching,
  children,
}: {
  readonly thread: string;
  /** The thread is in front. What is still being read is dropped when that ends. */
  readonly watching: boolean;
  readonly children: ReactNode;
}) {
  const { machine } = useHost();
  const { mode } = useTheme();
  const quotable = useMachineValue(
    ({ registration: { features, scopes }, transport, snapshot }) =>
      transport !== "revoked" &&
      features.includes("attachments") &&
      scopes.includes("lever:operate") &&
      snapshot.threads.some(({ id, archived }) => id === thread && !archived),
  );
  const [reader] = useState(createReader);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- an answer still being read from the desktop must not reach the draft once this thread is left, archived or out of reach
  useEffect(() => () => reader.drop(), [reader, watching, thread, machine, quotable]);

  function quote(passage: string) {
    const result = machine.outbox.quote("thread:" + thread, passage);
    if (result === "added") announcePoliteHint("Quote added");
    if (result === "busy") sayBusy("Could not add the quote", mode);
  }
  return (
    <QuoteContext.Provider value={quotable ? { quote, reader } : undefined}>
      {children}
    </QuoteContext.Provider>
  );
}

/** Quotes a whole answer. A passage of it is quoted from the menu of the selected text. */
export function QuoteAnswer({
  turn,
  source,
}: {
  readonly turn: TurnRef;
  readonly source: CopySource;
}) {
  const { mode } = useTheme();
  const quoting = useContext(QuoteContext);
  const readWhole = useWholeText();
  if (!quoting) return null;
  return <QuoteWhole {...quoting} turn={turn} source={source} mode={mode} readWhole={readWhole} />;
}

function QuoteWhole({
  quote,
  reader,
  turn,
  source,
  mode,
  readWhole,
}: Quoting & {
  readonly turn: TurnRef;
  readonly source: CopySource;
  readonly mode: "Light" | "Dark";
  readonly readWhole: ReturnType<typeof useWholeText>;
}) {
  const reading = useSyncExternalStore(reader.subscribe, reader.reading);

  function run() {
    const { text } = source;
    if (!source.source || !source.cut) return quote(text);
    const cut = source;
    void reader.read(
      turn.turn,
      async (wanted) => readWhole(turn, cut.source, cut, wanted),
      (whole) => {
        if (whole !== undefined) return quote(whole);
        Alert.alert(
          "Could not load the whole answer",
          "Select the part you want to quote.",
          undefined,
          { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
        );
      },
    );
  }

  const words = openingWords(source.text);
  return (
    <QuoteButton
      label={words ? `Quote answer, ${words}` : "Quote answer"}
      loading={reading === turn.turn}
      disabled={reading !== undefined}
      onPress={run}
    />
  );
}
