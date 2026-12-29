import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { monogram } from "./monogram";

export type RailItem = {
  readonly id: string;
  readonly name: string;
  /** In use now, whichever one is being looked at. */
  readonly active: boolean;
};

/** A vertical rail to look through harnesses. Tapping one only shows what it offers. */
export function HarnessRail({
  items,
  shown,
  onShow,
}: {
  readonly items: readonly RailItem[];
  readonly shown: string | undefined;
  readonly onShow: (id: string) => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <ScrollView
      style={[
        railStyles.rail,
        { width: 84 * Math.min(Math.max(1, fontScale), 1.7), borderColor: theme.border.subtle },
      ]}
      contentContainerStyle={railStyles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {items.map(({ id, name, active }) => {
        const selected = id === shown;
        return (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={active ? `${name}, in use` : name}
            accessibilityState={{ selected }}
            onPress={() => onShow(id)}
            style={({ pressed }) => [
              railStyles.item,
              {
                backgroundColor: selected
                  ? theme.bg.accentSurface
                  : pressed
                    ? theme.bg.pressed
                    : "transparent",
              },
            ]}
          >
            <View
              style={[
                railStyles.badge,
                {
                  backgroundColor: active ? theme.accent : theme.bg.surface,
                  borderColor: active ? theme.accent : theme.border.subtle,
                },
              ]}
            >
              <Text
                style={[
                  railStyles.initials,
                  { color: active ? theme.text.onAccent : theme.text.primary },
                ]}
              >
                {monogram(name)}
              </Text>
            </View>
            <Text
              numberOfLines={2}
              style={[railStyles.name, { color: selected ? theme.text.primary : theme.text.muted }]}
            >
              {name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const railStyles = StyleSheet.create({
  rail: {
    flexGrow: 0,
    flexShrink: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  content: { padding: spacing.xs + 2, gap: spacing.xs },
  item: {
    minHeight: 64,
    paddingVertical: spacing.sm,
    paddingHorizontal: 2,
    borderRadius: radius.md,
    borderCurve: "continuous",
    alignItems: "center",
    gap: spacing.xs,
  },
  badge: {
    minWidth: 34,
    minHeight: 34,
    padding: spacing.xs,
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  initials: { ...typography.bold, fontSize: 13, lineHeight: 17 },
  name: { ...typography.body, fontSize: 11, lineHeight: 14, textAlign: "center" },
});
