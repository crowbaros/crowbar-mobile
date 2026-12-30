import { StyleSheet, Text, TextInput, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";

/** Searches a list inside a sheet, where there is no navigation bar search. */
export function SearchField({
  value,
  onChangeText,
  placeholder,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly placeholder: string;
}) {
  const theme = useTheme();
  return (
    <View style={[searchStyles.field, { backgroundColor: theme.bg.surface }]}>
      <SFSymbol name="magnifyingglass" size={15} tone="muted" />
      <View style={{ flex: 1, justifyContent: "center" }}>
        {/* At large text sizes UIKit can leave its own small and too low, until something is typed. */}
        {value ? null : (
          <Text
            accessible={false}
            pointerEvents="none"
            numberOfLines={1}
            style={[searchStyles.placeholder, { color: theme.text.muted }]}
          >
            {placeholder}
          </Text>
        )}
        <TextInput
          accessibilityLabel={placeholder}
          selectionColor={theme.accent}
          value={value}
          onChangeText={onChangeText}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          style={[searchStyles.input, { color: theme.text.primary }]}
        />
      </View>
    </View>
  );
}

const searchStyles = StyleSheet.create({
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderCurve: "continuous",
  },
  input: {
    ...typography.body,
    minHeight: 48,
    fontSize: 16,
  },
  placeholder: {
    ...typography.body,
    position: "absolute",
    left: 0,
    right: 0,
    fontSize: 16,
  },
});
