import { useSyncExternalStore, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View, type ViewStyle } from "react-native";
import { GlassView } from "expo-glass-effect";
import { useTheme } from "../../design/tokens";

let reduced = false;

function watchTransparency(changed: () => void) {
  const set = (on: boolean) => {
    if (on === reduced) return;
    reduced = on;
    changed();
  };
  const listener = AccessibilityInfo.addEventListener("reduceTransparencyChanged", set);
  void AccessibilityInfo.isReduceTransparencyEnabled().then(set);
  return () => listener.remove();
}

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
  const opaque = useSyncExternalStore(watchTransparency, () => reduced);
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
