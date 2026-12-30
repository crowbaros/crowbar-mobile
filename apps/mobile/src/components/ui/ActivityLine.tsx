import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";
import { ICON_SLOT, useSymbolScale } from "./DisclosureRow";
import { SFSymbol } from "./NativeControls";
import { Shimmer } from "./Output";
import { ElapsedText } from "./StatusBadge";

/** Something that happened between the rows of a turn and has no detail to open. */
export function ActivityLine({
  icon,
  title,
  tone = "muted",
  active = false,
  since,
}: {
  readonly icon: string;
  readonly title: string;
  readonly tone?: "muted" | "danger";
  /** It goes on right now. */
  readonly active?: boolean;
  /** When it began, if that is known. */
  readonly since?: number;
}) {
  const theme = useTheme();
  const scale = useSymbolScale();
  const { fontScale } = useWindowDimensions();
  const color = tone === "danger" ? theme.status.danger : theme.text.muted;
  return (
    <View accessible style={lineStyles.line}>
      <View
        style={[
          lineStyles.icon,
          { width: ICON_SLOT * scale, height: lineStyles.text.lineHeight * fontScale },
        ]}
      >
        <SFSymbol name={icon} size={13 * scale} weight="regular" tone={active ? "agent" : tone} />
      </View>
      <Shimmer active={active} style={lineStyles.title}>
        <Text style={[lineStyles.text, { color }]}>{title}</Text>
      </Shimmer>
      {since === undefined ? null : (
        <ElapsedText since={since} spoken style={[lineStyles.text, { color }]} />
      )}
    </View>
  );
}

const lineStyles = StyleSheet.create({
  line: {
    minHeight: 44,
    paddingVertical: spacing.md,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  icon: { alignItems: "center", justifyContent: "center" },
  title: { flexShrink: 1, minWidth: 0 },
  text: { ...typography.body, fontSize: 15, lineHeight: 20 },
});
