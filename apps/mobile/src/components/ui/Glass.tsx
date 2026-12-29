import type { ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { GlassContainer, GlassView } from "expo-glass-effect";
import { useTheme } from "../../design/tokens";
import { useReduceTransparency } from "./accessibility";

/** Liquid Glass for chrome that floats over content, or an opaque surface with Reduce Transparency. */
export function GlassSurface({
  children,
  interactive = false,
  visible = true,
  style,
}: {
  readonly children?: ReactNode;
  readonly interactive?: boolean;
  /** Dissolves the glass when it goes. Fading it with opacity instead would make UIKit drop it. */
  readonly visible?: boolean;
  readonly style?: ViewStyle;
}) {
  const theme = useTheme();
  const opaque = useReduceTransparency();
  if (opaque) {
    return (
      <View
        style={[
          style,
          visible && {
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
      glassEffectStyle={{ style: visible ? "regular" : "none", animate: true }}
      isInteractive={interactive}
      style={style}
    >
      {children}
    </GlassView>
  );
}

/** Lets the `GlassSurface`s inside it flow together once they are closer than `reach`. */
export function GlassGroup({
  children,
  reach,
  style,
}: {
  readonly children: ReactNode;
  readonly reach: number;
  readonly style?: ViewStyle;
}) {
  const opaque = useReduceTransparency();
  if (opaque) {
    return (
      <View pointerEvents="box-none" style={style}>
        {children}
      </View>
    );
  }
  return (
    <GlassContainer pointerEvents="box-none" spacing={reach} style={style}>
      {children}
    </GlassContainer>
  );
}
