import { createContext, useContext, type ComponentRef, type RefObject } from "react";
import { View } from "react-native";
import type { MessagePart } from "@crowbar/contracts";
import { Copy, Surface, visibleText } from "../components/ui";
import type { MatchTarget } from "../router/match";
import type { TurnRef } from "./disclosures";

type Passage = NonNullable<MatchTarget["passage"]>;

type OpenMatch = TurnRef & {
  readonly passage?: Passage;
  readonly row: RefObject<ComponentRef<typeof View> | null>;
  /** Where the note about it is, once that is on screen. */
  readonly note: RefObject<ComponentRef<typeof View> | null>;
};

/** The match that the transcript was opened at. */
export const MatchContext = createContext<OpenMatch | null>(null);

const labels = {
  message: "Match in the saved message",
  reply: "Match in the saved reply",
  steer: "Match in the saved follow-up",
};

function samePart(a: MessagePart, b: MessagePart) {
  return a.type === b.type && (a.type !== "steer" || b.type !== "steer" || a.index === b.index);
}

/** What was found in this part of the turn, if the transcript was opened at that. */
export function useMatchIn({ thread, turn }: TurnRef, part: MessagePart | undefined) {
  const match = useContext(MatchContext);
  if (!match?.passage || !part || match.thread !== thread || match.turn !== turn) return undefined;
  return samePart(match.passage.part, part) ? match.passage : undefined;
}

/** Goes right above the text it is about. The words can be out of sight there, or drawn as Markdown. */
export function MatchNote({ passage: { part, excerpt } }: { readonly passage: Passage }) {
  const match = useContext(MatchContext);
  return (
    <View ref={match?.note} collapsable={false} accessible>
      <Surface style={{ gap: 2 }}>
        <Copy kind="note">{labels[part.type]}</Copy>
        <Copy>{visibleText(excerpt)}</Copy>
      </Surface>
    </View>
  );
}
