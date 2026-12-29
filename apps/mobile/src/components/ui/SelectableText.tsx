import type { ReactNode } from "react";
import { TextInput, useWindowDimensions, type TextStyle } from "react-native";
import { useTheme } from "../../design/tokens";
import { styles } from "./primitives";

/**
 * Text the reader can select part of. A selectable `Text` on iOS only offers to copy all of it, so
 * this is a read-only text view, which has the system's own selection handles and menu. Use it for
 * settled text only: every change mounts a new view, because React Native measures an edited text view
 * one update late and hides the last words.
 */
export function SelectableText({
  text,
  code = false,
  style,
  children = text,
}: {
  readonly text: string;
  readonly code?: boolean;
  readonly style?: TextStyle;
  /** The same text in color. */
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <TextInput
      key={`${theme.mode}:${fontScale}:${text}`}
      editable={false}
      multiline
      scrollEnabled={false}
      rejectResponderTermination={false}
      selectionColor={theme.accent}
      keyboardAppearance={theme.mode === "Dark" ? "dark" : "light"}
      style={[
        code ? styles.code : styles.body,
        // A text view puts the extra line height above the letters; the offset centers them again.
        {
          color: theme.text.primary,
          padding: 0,
          paddingTop: 0,
          paddingBottom: 0,
          top: -2 * fontScale,
        },
        style,
      ]}
    >
      {children}
    </TextInput>
  );
}
