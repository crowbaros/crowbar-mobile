import { View } from "react-native";
import { spacing } from "../design/tokens";
import { Button, Copy, styles } from "../components/ui";
import type { HistoryPage } from "./content";
import { turnAfter, type Gap } from "./turnGaps";

/** Fewer than the host sends at once, so one read closes such a gap. */
const AT_ONCE = 32;

/** Stands where turns are missing between two others, so that those never seem to follow each other. */
export function GapRow({
  gap: { lower, upper, missing },
  live,
  page: { status, before },
  onLoad,
}: {
  readonly gap: Gap;
  readonly live: boolean;
  readonly page: Pick<HistoryPage, "status" | "before">;
  readonly onLoad: (before: string) => void;
}) {
  const choices =
    missing <= AT_ONCE
      ? [{ title: missing === 1 ? "Show 1 turn" : `Show ${missing} turns`, end: upper }]
      : [
          { title: "Next turns", end: turnAfter(lower, AT_ONCE + 1) },
          { title: "Earlier turns", end: upper },
        ];
  const failed = live && status === "failed" && choices.some(({ end }) => end === before);
  return (
    <View style={{ alignItems: "center", gap: spacing.xs }}>
      {missing > AT_ONCE || !live || failed ? (
        <Copy kind="note" style={{ textAlign: "center" }}>
          {failed
            ? "Could not load these turns."
            : missing === 1
              ? "1 turn not shown"
              : `${missing.toLocaleString()} turns not shown`}
        </Copy>
      ) : null}
      {live ? (
        <View style={[styles.row, { justifyContent: "center" }]}>
          {choices.map(({ title, end }) => {
            const asked = end === before;
            return (
              <Button
                key={title}
                title={asked && failed ? "Try again" : title}
                variant="ghost"
                size="compact"
                loading={asked && status === "loading"}
                // The newest page closes most gaps, and another read now would take its place.
                disabled={status === "loading" && before === undefined}
                onPress={() => onLoad(end)}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
