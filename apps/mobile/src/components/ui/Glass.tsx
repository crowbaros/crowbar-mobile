import type { ReactNode } from "react";
import { Animated, StyleSheet, View, type ViewStyle } from "react-native";
import { GlassContainer, GlassView } from "expo-glass-effect";
import { useTheme } from "../../design/tokens";
import { useReduceMotion, useReduceTransparency } from "./accessibility";

/** How long glass takes to come and go. What is on it has to take as long. */
export const GLASS_MS = 240;

/** Liquid Glass for chrome that floats over content, or an opaque surface with Reduce Transparency. */
export function GlassSurface({
  children,
  interactive = false,
  visible = true,
  fade,
  style,
}: {
  readonly children?: ReactNode;
  readonly interactive?: boolean;
  /** Dissolves the glass when it goes. Fading it with opacity instead would make UIKit drop it. */
  readonly visible?: boolean;
  /** Opacity of what is on the glass, and of the opaque surface that stands in for it. */
  readonly fade?: Animated.Value | Animated.AnimatedInterpolation<number>;
  readonly style?: ViewStyle;
}) {
  const theme = useTheme();
  const still = useReduceMotion();
  const opaque = useReduceTransparency();
  if (opaque) {
    return (
      <Animated.View
        style={[
          style,
          {
            backgroundColor: theme.glass.solid,
            borderColor: theme.border.subtle,
            borderWidth: StyleSheet.hairlineWidth,
          },
          fade && { opacity: fade },
        ]}
      >
        {children}
      </Animated.View>
    );
  }
  return (
    <GlassView
      colorScheme={theme.mode === "Dark" ? "dark" : "light"}
      glassEffectStyle={{
        style: visible ? "regular" : "none",
        animate: !still,
        animationDuration: GLASS_MS / 1000,
      }}
      isInteractive={interactive}
      style={style}
    >
      {fade ? <Animated.View style={{ opacity: fade }}>{children}</Animated.View> : children}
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
