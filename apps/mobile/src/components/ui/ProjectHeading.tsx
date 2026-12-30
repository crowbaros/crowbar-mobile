import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";
import { MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";

/** A heading whose name opens the menu of its project. Without items it is a plain heading. */
export function ProjectHeading({
  name,
  icon,
  pinned = false,
  busy = false,
  items,
  onSelect,
  trailing,
}: {
  readonly name: string;
  readonly icon: string;
  readonly pinned?: boolean;
  /** A change is under way. */
  readonly busy?: boolean;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly trailing?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const spoken = [name, pinned && "pinned", busy && "changing", "project"].filter(Boolean);
  const label = (
    <View style={headingStyles.label}>
      <SFSymbol name={icon} size={14} tone="muted" />
      <Text
        numberOfLines={fontScale >= 1.4 ? 3 : 1}
        style={[headingStyles.name, { color: theme.text.muted }]}
      >
        {name}
      </Text>
      {pinned ? <SFSymbol name="pin.fill" size={10} tone="muted" /> : null}
      {busy ? (
        <ActivityIndicator size="small" color={theme.text.muted} />
      ) : items.length ? (
        <SFSymbol name="chevron.down" size={9} weight="semibold" tone="muted" />
      ) : null}
    </View>
  );
  return (
    <View style={headingStyles.row}>
      <View style={headingStyles.menu}>
        {items.length ? (
          <MenuTrigger
            heading
            items={items}
            onSelect={onSelect}
            accessibilityLabel={spoken.join(", ")}
          >
            {label}
          </MenuTrigger>
        ) : (
          <View accessible accessibilityRole="header" accessibilityLabel={spoken.join(", ")}>
            {label}
          </View>
        )}
      </View>
      <View style={headingStyles.trailing}>{trailing}</View>
    </View>
  );
}

const headingStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    minHeight: 44,
    marginTop: spacing.sm,
  },
  menu: { flexShrink: 1 },
  trailing: { flexShrink: 0 },
  label: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
  },
  name: { ...typography.label, fontSize: 13, lineHeight: 18, flexShrink: 1 },
});
