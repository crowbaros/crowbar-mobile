import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";
import { CHIP_HEIGHT, CHIP_LINE, CHIP_PADDING, hasSuggestionRoom } from "./dockArrangement";
import { GlassSurface } from "./Glass";
import { SFSymbol } from "./NativeControls";

/** A message to put into the composer, above it where both fit. */
export function SuggestionChip({
  text,
  onTake,
  onDismiss,
}: {
  readonly text: string;
  readonly onTake: () => void;
  readonly onDismiss: () => void;
}) {
  const theme = useTheme();
  const room = useDockRoom();
  const { fontScale } = useWindowDimensions();
  if (!hasSuggestionRoom(room, fontScale)) return null;
  const pressedColor = ({ pressed }: { pressed: boolean }) => pressed && chipStyles.pressed;
  return (
    <GlassSurface interactive style={chipStyles.chip}>
      <View style={chipStyles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Insert suggested message: ${text}`}
          onPress={onTake}
          style={(state) => [chipStyles.take, pressedColor(state)]}
        >
          <Text numberOfLines={2} style={[chipStyles.text, { color: theme.text.primary }]}>
            {text}
          </Text>
          <SFSymbol name="arrow.up.left" size={14} weight="semibold" tone="primary" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss suggestion"
          onPress={onDismiss}
          style={(state) => [chipStyles.dismiss, pressedColor(state)]}
        >
          <SFSymbol name="xmark" size={13} weight="semibold" tone="primary" />
        </Pressable>
      </View>
    </GlassSurface>
  );
}

const chipStyles = StyleSheet.create({
  chip: { borderRadius: CHIP_HEIGHT / 2, borderCurve: "continuous" },
  row: { flexDirection: "row", alignItems: "stretch" },
  take: {
    flex: 1,
    minHeight: CHIP_HEIGHT,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: CHIP_PADDING,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  text: { ...typography.body, flex: 1, fontSize: 15, lineHeight: CHIP_LINE },
  dismiss: { width: 44, minHeight: CHIP_HEIGHT, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
});
