import type { ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { spacing, useTheme } from "../../design/tokens";
import { Button } from "./Button";
import { SFSymbol } from "./NativeControls";
import { Copy, styles } from "./primitives";

/**
 * How a turn failed, and the ways on from there. No alert, because an old one that scrolls back in
 * would be read out again. Details open below the buttons, so the one that opened them stays put.
 */
export function FailureCard({
  tone,
  summary,
  notes,
  actions,
  details,
}: {
  readonly tone: "error" | "warn";
  readonly summary: string;
  readonly notes: readonly string[];
  readonly actions?: ReactNode;
  readonly details?: {
    readonly open: boolean;
    readonly onToggle: () => void;
    readonly content: ReactNode;
  };
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const failed = tone === "error";
  return (
    <View
      style={[
        styles.surface,
        { backgroundColor: failed ? theme.bg.dangerSurface : theme.bg.warnSurface },
      ]}
    >
      <View style={cardStyles.header}>
        <View style={{ height: styles.note.lineHeight * fontScale, justifyContent: "center" }}>
          <SFSymbol
            name={failed ? "exclamationmark.circle" : "exclamationmark.triangle"}
            size={15 * Math.min(fontScale, 2)}
            weight="semibold"
            tone={failed ? "danger" : "warn"}
          />
        </View>
        <View style={cardStyles.text}>
          <Text selectable style={[styles.note, { color: theme.text.primary }]}>
            {summary}
          </Text>
          {notes.map((note) => (
            <Copy key={note} kind="note">
              {note}
            </Copy>
          ))}
        </View>
      </View>
      {actions ? <View style={styles.row}>{actions}</View> : null}
      {details ? (
        <View style={cardStyles.toggle}>
          <Button
            title={details.open ? "Hide technical details" : "Show technical details"}
            size="compact"
            variant="ghost"
            onPress={details.onToggle}
          />
        </View>
      ) : null}
      {details?.open ? details.content : null}
    </View>
  );
}

const cardStyles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  text: { flex: 1, gap: spacing.xs },
  // Its words line up with the symbol, and its height reaches into the space around it.
  toggle: { alignSelf: "flex-start", marginLeft: -spacing.md, marginVertical: -spacing.sm },
});
