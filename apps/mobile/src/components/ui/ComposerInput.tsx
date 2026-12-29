import { StyleSheet, TextInput } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";

/** The composer's text. Everything about editing belongs here, everything around it in the bar. */
export function ComposerInput({
  value,
  onChangeText,
  onFocus,
  onBlur,
  label,
  placeholder,
  editable = true,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  readonly label: string;
  readonly placeholder: string;
  readonly editable?: boolean;
}) {
  const theme = useTheme();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={theme.text.muted}
      selectionColor={theme.accent}
      multiline
      editable={editable}
      value={value}
      onChangeText={onChangeText}
      onFocus={onFocus}
      onBlur={onBlur}
      textAlignVertical="top"
      style={[inputStyles.input, { color: theme.text.primary }]}
    />
  );
}

const inputStyles = StyleSheet.create({
  input: {
    ...typography.body,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 44,
    maxHeight: 128,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
});
