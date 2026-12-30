import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";

/** A document that went with a message. It says what was sent, because it can't be read back. */
export function FileChip({ name, detail }: { readonly name: string; readonly detail: string }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <View
      accessible
      accessibilityLabel={`File, ${name}, ${detail}`}
      style={[
        fileStyles.chip,
        { backgroundColor: theme.bg.surface, borderColor: theme.border.subtle },
      ]}
    >
      <SFSymbol name="doc" size={18 * Math.min(fontScale, 1.6)} weight="regular" tone="muted" />
      <View style={fileStyles.words}>
        <Text
          numberOfLines={2}
          ellipsizeMode="middle"
          style={[fileStyles.name, { color: theme.text.primary }]}
        >
          {name}
        </Text>
        <Text style={[fileStyles.detail, { color: theme.text.muted }]}>{detail}</Text>
      </View>
    </View>
  );
}

const fileStyles = StyleSheet.create({
  chip: {
    maxWidth: 280,
    minHeight: 48,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  words: { flexShrink: 1 },
  name: { ...typography.label, fontSize: 14, lineHeight: 18 },
  detail: { ...typography.body, fontSize: 12, lineHeight: 16 },
});
