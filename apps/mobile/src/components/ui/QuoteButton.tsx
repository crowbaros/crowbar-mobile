import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions } from "react-native";
import { useTheme } from "../../design/tokens";
import { maxControlScale } from "./CopyButton";
import { SFSymbol } from "./NativeControls";

/** Stands beside the copy control below an answer, and looks and grows like it. */
export function QuoteButton({
  label,
  loading = false,
  disabled = loading,
  onPress,
}: {
  readonly label: string;
  /** The rest of the answer is on its way. */
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: loading, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        quoteStyles.button,
        { opacity: pressed || (disabled && !loading) ? 0.5 : 1 },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={theme.text.muted} style={quoteStyles.spinner} />
      ) : (
        <SFSymbol
          name="text.quote"
          size={15 * Math.min(fontScale, maxControlScale)}
          weight="regular"
          tone="muted"
        />
      )}
    </Pressable>
  );
}

const quoteStyles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, justifyContent: "center" },
  spinner: { alignSelf: "flex-start" },
});
