import type { ReactNode } from "react";
import { TextInput, type TextStyle } from "react-native";
import { useTheme } from "../../design/tokens";
import { styles } from "./primitives";

/**
 * Text the reader can select part of. A selectable `Text` on iOS only offers to copy all of it, so
 * this is a read-only text view, which has the system's own selection handles and menu.
 */
export function SelectableText({
  code = false,
  style,
  children,
}: {
  readonly code?: boolean;
  readonly style?: TextStyle;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <TextInput
      // A native text view ignores a color-only change once the system has swapped in an emoji font.
      key={theme.mode}
      editable={false}
      multiline
      scrollEnabled={false}
      rejectResponderTermination={false}
      selectionColor={theme.accent}
      keyboardAppearance={theme.mode === "Dark" ? "dark" : "light"}
      style={[
        code ? styles.code : styles.body,
        { color: theme.text.primary, padding: 0, paddingTop: 0, paddingBottom: 0 },
        style,
      ]}
    >
      {children}
    </TextInput>
  );
}
