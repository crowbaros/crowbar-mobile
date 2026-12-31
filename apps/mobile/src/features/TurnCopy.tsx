import { useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import type { TextSource } from "@crowbar/contracts";
import { clipboard, CopyControl, useCopy, type PendingCopy } from "../components/ui";
import { useTheme } from "../design/tokens";
import { openingWords, type TurnText } from "./content";
import { useWholeText, type TurnRef } from "./disclosures";
import { ownWords } from "./messageParts";

/** Text to copy. It names its `source` when the host may have sent only the start of it. */
export type CopySource =
  | (TurnText & { readonly source: TextSource })
  | { readonly text: string; readonly source?: undefined };

/** Copies all of a message or answer as it was written, and asks before it copies only a part. */
export function useTextCopy(turn: TurnRef, source: CopySource, noun: "message" | "answer") {
  const { mode } = useTheme();
  const { copied, copy } = useCopy();
  const readWhole = useWholeText();
  const [pending, setPending] = useState<PendingCopy | null>(null);
  const loading = useSyncExternalStore(
    clipboard.subscribe,
    () => pending !== null && clipboard.awaits(pending),
  );

  async function run() {
    if (!source.source || !source.cut) return copy(source.text);
    const started = clipboard.begin(turn.thread);
    const wanted = () => clipboard.awaits(started);
    setPending(started);
    const whole = await readWhole(turn, source.source, source, wanted);
    setPending((current) => (current === started ? null : current));
    if (!wanted()) return;
    if (whole !== undefined) return copy(whole, undefined, started);
    Alert.alert(
      `Could not load the whole ${noun}`,
      "Only the start of it is on this device. The rest is on your desktop.",
      [
        {
          text: "Copy the start",
          onPress: () => {
            if (clipboard.holds(started)) void copy(source.text, `Copied the start of the ${noun}`);
          },
        },
        { text: "Cancel", style: "cancel" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  const title = `Copy ${noun}`;
  const words = openingWords(noun === "message" ? ownWords(source.text) : source.text);
  return {
    title,
    /** Tells it from others for VoiceOver. */
    words,
    label: words ? `${title}, ${words}` : title,
    copied,
    loading,
    run: () => void run(),
  };
}

export function CopyTextButton({
  copy: { label, copied, loading, run },
  place,
}: {
  readonly copy: ReturnType<typeof useTextCopy>;
  readonly place: "beside" | "below";
}) {
  return (
    <CopyControl label={label} copied={copied} loading={loading} place={place} onPress={run} />
  );
}
