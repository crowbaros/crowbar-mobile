import { createContext, useContext, type ReactNode } from "react";
import { Alert } from "react-native";
import { IconButton } from "../components/ui";
import { useTheme } from "../design/tokens";
import { announcePoliteHint } from "../layout/platform";
import { useHost, useMachineValue } from "../layout/session";
import { openingWords } from "./content";
import { useWholeText, type TurnRef } from "./disclosures";
import type { CopySource } from "./TurnCopy";

type Quote = (passage: string) => void;

const QuoteContext = createContext<Quote | undefined>(undefined);

/** Puts a passage into the open thread's draft. Undefined where a message could not take it. */
export const useQuote = () => useContext(QuoteContext);

/** Decides once for the whole thread, not in every row. */
export function QuoteProvider({
  thread,
  children,
}: {
  readonly thread: string;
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
  function quote(passage: string) {
    const result = machine.outbox.quote("thread:" + thread, passage);
    if (result === "added") announcePoliteHint("Quote added");
    if (result === "busy")
      Alert.alert(
        "Could not add the quote",
        "A message is on its way. Try again once it is sent.",
        undefined,
        { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
      );
  }
  return (
    <QuoteContext.Provider value={quotable ? quote : undefined}>{children}</QuoteContext.Provider>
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
  const quote = useQuote();
  const readWhole = useWholeText();
  if (!quote) return null;
  const add = quote;

  async function run() {
    const whole = source.source
      ? await readWhole(turn, source.source, source, () => true)
      : source.text;
    if (whole !== undefined) return add(whole);
    Alert.alert(
      "Could not load the whole answer",
      "Select the part you want to quote.",
      undefined,
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  return (
    <IconButton
      icon="text.quote"
      accessibilityLabel={`Quote answer, ${openingWords(source.text)}`}
      variant="quiet"
      onPress={() => void run()}
    />
  );
}
