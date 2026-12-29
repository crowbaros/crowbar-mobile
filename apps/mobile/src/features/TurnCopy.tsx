import { useState } from "react";
import { Alert } from "react-native";
import type { TextSource } from "@crowbar/contracts";
import { CopyControl, useCopy } from "../components/ui";
import { useTheme } from "../design/tokens";
import { openingWords, type TurnText } from "./content";
import { useWholeText, type TurnRef } from "./disclosures";

/** Text to copy. It names its `source` when the host may have sent only the start of it. */
export type CopySource =
  | (TurnText & { readonly source: TextSource })
  | { readonly text: string; readonly source?: undefined };

/** Copies all of a message or answer as it was written, and asks before it copies only a part. */
export function useTextCopy(turn: TurnRef, source: CopySource, noun: "message" | "answer") {
  const { mode } = useTheme();
  const { copied, copy } = useCopy();
  const readWhole = useWholeText();
  const [loading, setLoading] = useState(false);

  async function run() {
    if (loading) return;
    if (!source.source) return copy(source.text);
    setLoading(true);
    const whole = await readWhole(turn, source.source, source);
    setLoading(false);
    if (whole !== undefined) return copy(whole);
    Alert.alert(
      `Could not load the whole ${noun}`,
      "Only the start of it is on this device. The rest is on your desktop.",
      [
        {
          text: "Copy the start",
          onPress: () => void copy(source.text, `Copied the start of the ${noun}`),
        },
        { text: "Cancel", style: "cancel" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );
  }

  const title = `Copy ${noun}`;
  const words = openingWords(source.text);
  return {
    title,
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
