import { StyleSheet, TextInput, View } from "react-native";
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
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={theme.text.muted}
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
    flex: 1,
    minHeight: 48,
    fontSize: 16,
  },
});
