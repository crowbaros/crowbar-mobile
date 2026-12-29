import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";

/** A row that names a setting and its value, and opens a native menu to change it. */
export function ListMenuRow({
  title,
  value,
  items,
  onSelect,
  warn = false,
  loading = false,
  disabled = false,
}: {
  readonly title: string;
  readonly value: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  /** The value is one the person should keep in mind. */
  readonly warn?: boolean;
  /** The value was just chosen and is not confirmed yet. */
  readonly loading?: boolean;
  readonly disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <MenuTrigger
      menuTitle={title}
      items={items}
      onSelect={onSelect}
      disabled={disabled}
      accessibilityLabel={[title, value, loading ? "Changing" : ""].filter(Boolean).join(", ")}
    >
      <View style={menuRowStyles.row}>
        <Text style={[menuRowStyles.title, { color: theme.text.primary }]}>{title}</Text>
        <View
          style={[
            menuRowStyles.value,
            { backgroundColor: warn ? theme.bg.warnSurface : "transparent" },
          ]}
        >
          <Text
            style={[
              menuRowStyles.label,
              { color: warn ? theme.status.warn : theme.text.muted },
              warn && typography.label,
            ]}
          >
            {value}
          </Text>
          {loading ? (
            <ActivityIndicator size="small" color={theme.text.muted} />
          ) : (
            <SFSymbol
              name="chevron.up.chevron.down"
              size={11}
              weight="semibold"
              tone={warn ? "warn" : "muted"}
            />
          )}
        </View>
      </View>
    </MenuTrigger>
  );
}

const menuRowStyles = StyleSheet.create({
  row: {
    minHeight: 48,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "center",
    justifyContent: "space-between",
    columnGap: spacing.sm,
  },
  title: { ...typography.body, fontSize: 16, lineHeight: 22 },
  value: {
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 1,
  },
  label: { ...typography.body, fontSize: 16, lineHeight: 22 },
});
