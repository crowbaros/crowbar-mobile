import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { GlassView } from "expo-glass-effect";
import { useTheme } from "../../design/tokens";
import { useReduceTransparency } from "./accessibility";

/** Liquid Glass for chrome that floats over content, or an opaque surface with Reduce Transparency. */
export function GlassSurface({
  children,
  interactive = false,
  style,
}: {
  readonly children?: ReactNode;
  readonly interactive?: boolean;
  readonly style?: ViewStyle;
}) {
  const theme = useTheme();
  const opaque = useReduceTransparency();
  if (opaque) {
    return (
      <View
        style={[
          style,
          {
            backgroundColor: theme.glass.solid,
            borderColor: theme.border.subtle,
            borderWidth: StyleSheet.hairlineWidth,
          },
        ]}
      >
        {children}
      </View>
    );
  }
  return (
    <GlassView
      colorScheme={theme.mode === "Dark" ? "dark" : "light"}
      isInteractive={interactive}
      style={style}
    >
      {children}
    </GlassView>
  );
}
