import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from "react-native";
import { useTheme } from "../../design/tokens";
import { maxControlScale } from "./CopyButton";
import { MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";

/**
 * A quiet menu that stands where a copy control would. `beside` a message it is one icon wide, and
 * `below` an answer the icon lines up with the controls before it.
 */
export function MoreButton({
  label,
  items,
  onSelect,
  place,
  loading = false,
  confirmed = false,
}: {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly place: "beside" | "below";
  readonly loading?: boolean;
  /** What was chosen last is done, such as a copy. */
  readonly confirmed?: boolean;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <MenuTrigger items={items} onSelect={onSelect} disabled={loading} accessibilityLabel={label}>
      <View style={[moreStyles.target, place === "beside" && moreStyles.beside]}>
        {loading ? (
          <ActivityIndicator size="small" color={theme.text.muted} />
        ) : (
          <SFSymbol
            name={confirmed ? "checkmark" : "ellipsis"}
            size={15 * Math.min(fontScale, maxControlScale)}
            weight={confirmed ? "semibold" : "regular"}
            tone={confirmed ? "primary" : "muted"}
          />
        )}
      </View>
    </MenuTrigger>
  );
}

const moreStyles = StyleSheet.create({
  target: { width: 44, height: 44, justifyContent: "center", alignItems: "flex-start" },
  beside: { alignItems: "center" },
});
