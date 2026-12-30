import { View } from "react-native";
import { Copy, styles } from "../components/ui";
import { GapRow } from "../features/GapRow";
import { MatchNote } from "../features/MatchNote";

const gap = { key: "gap:4", lower: "4", upper: "87", missing: 82 };
const ready = { status: "ready" } as const;

/** What a transcript shows around a match: a note above the text, and turns that are not here. */
export function SearchSpecimens() {
  const excerpt = "…ith **heavy snow** the whole northern loop is dropped, and riders ar…";
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        A match, and turns that are not here
      </Copy>
      <MatchNote passage={{ part: { type: "reply" }, offset: 109, excerpt }} />
      <GapRow gap={gap} live page={ready} onLoad={() => {}} />
      <GapRow gap={gap} live page={{ status: "loading", before: "87" }} onLoad={() => {}} />
      <GapRow gap={gap} live page={{ status: "failed", before: "37" }} onLoad={() => {}} />
      <GapRow gap={{ ...gap, missing: 12 }} live page={ready} onLoad={() => {}} />
      <GapRow gap={gap} live={false} page={ready} onLoad={() => {}} />
    </View>
  );
}
