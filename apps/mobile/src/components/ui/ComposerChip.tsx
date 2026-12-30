import { Pressable, StyleSheet, Text, View } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";

export type ComposerChipState = {
  readonly model: string;
  /** Effort, and every switch that is on. */
  readonly settings?: string;
  /** Said in amber below the model, for access or a missing choice that needs the person's attention. */
  readonly warning?: string;
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
};

/** How the Agent will work on the next message. It opens the sheet where that is chosen. */
export function ComposerChip({
  model,
  settings,
  warning,
  accessibilityLabel,
  disabled,
  onPress,
  afterAdd = false,
}: ComposerChipState & {
  /** The add button before it already leaves space, and the text needs all it can get. */
  readonly afterAdd?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[chipStyles.hitArea, disabled && chipStyles.disabled]}
    >
      {({ pressed }) => (
        <View
          style={[
            chipStyles.pill,
            // The amber of a warning needs space inside its edge.
            afterAdd && !warning && { paddingLeft: spacing.xs },
            {
              backgroundColor: pressed
                ? theme.bg.pressed
                : warning
                  ? theme.bg.warnSurface
                  : "transparent",
            },
          ]}
        >
          <View style={chipStyles.lines}>
            <Text numberOfLines={2} style={[chipStyles.model, { color: theme.text.primary }]}>
              {model}
              {settings ? <Text style={chipStyles.settings}>{` · ${settings}`}</Text> : null}
            </Text>
            {warning ? (
              <Text numberOfLines={2} style={[chipStyles.warning, { color: theme.status.warn }]}>
                {warning}
              </Text>
            ) : null}
          </View>
          <SFSymbol
            name="chevron.down"
            size={9}
            weight="bold"
            tone={warning ? "warn" : "primary"}
          />
        </View>
      )}
    </Pressable>
  );
}

const chipStyles = StyleSheet.create({
  hitArea: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
  },
  disabled: { opacity: 0.55 },
  pill: {
    minHeight: 36,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: 2,
    borderRadius: 22,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 1,
  },
  lines: { flexShrink: 1 },
  model: { ...typography.label, fontSize: 13, lineHeight: 17 },
  settings: { ...typography.body },
  warning: { ...typography.label, fontSize: 11, lineHeight: 14 },
});
