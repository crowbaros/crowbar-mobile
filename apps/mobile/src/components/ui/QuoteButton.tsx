import { Pressable, StyleSheet, useWindowDimensions } from "react-native";
import { maxControlScale } from "./CopyButton";
import { SFSymbol } from "./NativeControls";

/** Stands beside the copy control below an answer, and looks and grows like it. */
export function QuoteButton({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [quoteStyles.button, { opacity: pressed ? 0.5 : 1 }]}
    >
      <SFSymbol
        name="text.quote"
        size={15 * Math.min(fontScale, maxControlScale)}
        weight="regular"
        tone="muted"
      />
    </Pressable>
  );
}

const quoteStyles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, justifyContent: "center" },
});
